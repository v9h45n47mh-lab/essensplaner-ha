from __future__ import annotations

from asyncio import Lock
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse
import json
import logging
import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.const import MODE_STORAGE
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from .family_access import allows, register
from .const import DOMAIN, PEOPLE, STORAGE_KEY, STORAGE_VERSION, VERSION

_LOGGER = logging.getLogger(__name__)
PLATFORMS = ["sensor"]
TARGET_FIELDS = {vol.Optional("entity_id"): cv.entity_ids}
IMPORT_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Required("catalog"): dict})
MEAL_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Optional("id"): str, vol.Required("name"): vol.All(str, vol.Length(min=1,max=120)), vol.Required("meat"): bool, vol.Required("eaters"): [str]})
DELETE_MEAL_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Required("id"): str})
PLAN_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Required("date"): cv.date, vol.Optional("meal_id"): str, vol.Optional("text"): vol.All(str, vol.Length(min=1,max=240)), vol.Optional("link"): vol.All(str, vol.Length(max=2048)), vol.Optional("clear", default=False): bool})
WEEK_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Optional("date"): cv.date})
ATTENDANCE_SCHEMA = vol.Schema({**TARGET_FIELDS, vol.Required("date"): cv.date, vol.Required("attending"): bool})


async def async_validate_target(hass: HomeAssistant, entry: ConfigEntry, call: ServiceCall) -> None:
    """Bind each action to this planner, including renamed sensor entities."""
    registry = er.async_get(hass)
    entity_id = registry.async_get_entity_id("sensor", DOMAIN, f"{entry.entry_id}_week")
    targets = call.data.get("entity_id")
    if targets is not None and (not entity_id or targets != [entity_id]):
        raise HomeAssistantError("Als Ziel muss der Wochenplan-Sensor dieses Essensplaners angegeben werden.")
    if call.context.user_id:
        user = await hass.auth.async_get_user(call.context.user_id)
        if not user or not entity_id or not user.permissions.check_entity(entity_id, POLICY_CONTROL):
            raise HomeAssistantError("Keine Berechtigung zum Bedienen des Essensplaner-Wochenplans.")


async def async_is_entry_owner(hass: HomeAssistant, item: dict, user_id: str | None) -> bool:
    """Use stored user IDs; resolve legacy names only if they are unique."""
    if not user_id:
        return False
    if "planned_by_user_id" in item:
        return item["planned_by_user_id"] == user_id
    user = await hass.auth.async_get_user(user_id)
    name = str(item.get("planned_by") or "").strip().casefold()
    if not user or not name or (user.name or "").strip().casefold() != name:
        return False
    users = await hass.auth.async_get_users()
    return {account.id for account in users if (account.name or "").strip().casefold() == name} == {user_id}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    def legacy(user):
        configured={x.strip().casefold() for x in entry.options.get('manager_names','Vera, Manuel').split(',') if x.strip()}
        admin=user.is_admin or (user.name or '').casefold() in configured
        return {'view':True,'plan':True,'edit_others':admin,'delete_others':admin,'manage_catalog':admin}
    await register(hass, DOMAIN, ('view','plan','edit_others','delete_others','manage_catalog'), legacy, entry=entry)
    store = Store(hass, STORAGE_VERSION, f"{STORAGE_KEY}_{entry.entry_id}")
    data = await store.async_load() or {"meals": [], "days": {}, "history": []}
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {"store": store, "data": data, "week": date.today()}
    plan_lock = Lock()
    entry.async_on_unload(entry.add_update_listener(_options_updated))
    async def update():
        await store.async_save(data)
        async_dispatcher_send(hass, f"{DOMAIN}_updated_{entry.entry_id}")
    async def can_manage(call, permission='manage_catalog'):
        if not call.context.user_id:return permission in {'view','plan'}
        user = await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
        configured = {x.strip().casefold() for x in entry.options.get("manager_names", "Vera, Manuel").split(",") if x.strip()}
        return allows(hass,user,DOMAIN,permission,permission in {"view","plan"} or bool(user and (user.is_admin or (user.name or "").casefold() in configured)),audit=True)
    async def import_catalog(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        payload = call.data["catalog"]
        if isinstance(payload.get("catalog"), dict):
            payload = payload["catalog"]
        if payload.get("format") not in (None, "essensplaner-ha-meals") or payload.get("version") not in (None, 1) or not isinstance(payload.get("meals"), list):
            raise HomeAssistantError("Ungültiger Export. Erwartet wird eine JSON-Datei mit einer Liste 'meals'.")
        meals=[]
        for index, m in enumerate(payload["meals"], start=1):
            if not isinstance(m, dict) or not isinstance(m.get("name", m.get("title")), str):
                raise HomeAssistantError(f"Gericht {index} enthält keinen gültigen Namen.")
            raw_eaters=m.get("eaters", m.get("people", m.get("likedBy", m.get("likes", []))))
            if isinstance(raw_eaters, dict):
                eaters=[p for p, liked in raw_eaters.items() if liked is True or str(liked).casefold() in ("x", "j", "ja", "true", "1")]
            elif isinstance(raw_eaters, str):
                eaters=[p.strip() for p in raw_eaters.replace(";", ",").split(",") if p.strip()]
            elif isinstance(raw_eaters, list):
                eaters=raw_eaters
            else:
                eaters=[]
            if not eaters or any(p not in PEOPLE for p in eaters):
                raise HomeAssistantError(f"Gericht {index} ({m.get('name', m.get('title'))}) benötigt mindestens eine gültige Person unter eaters.")
            name=m.get("name", m.get("title"))
            raw_meat=m.get("meat", m.get("is_meat", m.get("isMeat", m.get("fleisch", False))))
            meat = raw_meat if isinstance(raw_meat, bool) else str(raw_meat).strip().casefold() in ("j", "ja", "yes", "true", "1", "fleisch")
            if meat and "Maximilian" in eaters: raise HomeAssistantError(f"Gericht '{name}' ist als Fleischgericht markiert und Maximilian zugeordnet.")
            meals.append({"id":m.get("id") if isinstance(m.get("id"),str) and m.get("id") else __import__("uuid").uuid4().hex,"name":" ".join(name.split()),"meat":meat,"eaters":[p for p in PEOPLE if p in eaters]})
        if not await can_manage(call): raise HomeAssistantError("Die Gerichtskatalog-Verwaltung ist für deine Rolle nicht freigegeben.")
        data["meals"]=meals
        await update()
    async def save_meal(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        if not await can_manage(call): raise HomeAssistantError("Die Gerichtskatalog-Verwaltung ist für deine Rolle nicht freigegeben.")
        item=call.data
        name=" ".join(item["name"].split()); eaters=item["eaters"]
        if not eaters or any(p not in PEOPLE for p in eaters): raise HomeAssistantError("Bitte mindestens eine gültige Person auswählen.")
        if item["meat"] and "Maximilian" in eaters: raise HomeAssistantError("Maximilian isst vegetarisch.")
        meal={"id":item.get("id") or __import__("uuid").uuid4().hex,"name":name,"meat":item["meat"],"eaters":[p for p in PEOPLE if p in eaters]}
        meals=data["meals"]
        existing=next((i for i,m in enumerate(meals) if m["id"]==meal["id"]),None)
        if existing is None: meals.append(meal)
        else: meals[existing]=meal
        await update()
    async def delete_meal(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        if not await can_manage(call): raise HomeAssistantError("Die Gerichtskatalog-Verwaltung ist für deine Rolle nicht freigegeben.")
        meal=next((m for m in data["meals"] if m["id"]==call.data["id"]),None)
        if not meal: raise HomeAssistantError("Gericht nicht gefunden.")
        data["meals"]=[m for m in data["meals"] if m["id"]!=meal["id"]]
        for item in data["days"].values():
            if item.get("meal_id")==meal["id"]: item["meal_id"]=None
        await update()
    async def show_week(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        if not await can_manage(call, "view"): raise HomeAssistantError("Der Essensplan ist für deine Rolle nicht freigegeben.")
        hass.data[DOMAIN][entry.entry_id]["week"] = call.data.get("date", date.today())
        await update()
    async def plan_day(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        async with plan_lock:
            await apply_plan_day(call)
    async def set_attendance(call: ServiceCall):
        await async_validate_target(hass, entry, call)
        user = await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
        if not user:
            raise HomeAssistantError("Die Essensbeteiligung kann nur für das eigene angemeldete Konto geändert werden.")
        async with plan_lock:
            if not await can_manage(call, 'view'):
                raise HomeAssistantError("Der Essensplan ist für deine Rolle nicht freigegeben.")
            now = dt_util.now()
            if call.data['date'] < now.date():
                raise HomeAssistantError("Vergangene Kalendereinträge sind schreibgeschützt.")
            if call.data['date'] == now.date() and now.hour >= 9:
                raise HomeAssistantError("Die Essensbeteiligung für heute kann nur vor 09:00 Uhr geändert werden (Home-Assistant-Zeitzone).")
            target = call.data['date'].isoformat()
            current = data.get('attendance', {}).get(target, {})
            updated = dict(current)
            if call.data['attending']:
                updated.pop(user.id, None)
            else:
                updated[user.id] = (user.name or 'Unbenannter Benutzer').strip() or 'Unbenannter Benutzer'
            if updated == current:
                return
            had_attendance = 'attendance' in data
            attendance = data.setdefault('attendance', {})
            if updated:
                attendance[target] = updated
            else:
                attendance.pop(target, None)
            try:
                await update()
            except Exception:
                if current:
                    attendance[target] = current
                else:
                    attendance.pop(target, None)
                if not had_attendance and not attendance:
                    data.pop('attendance', None)
                raise
    async def apply_plan_day(call: ServiceCall):
        if call.data["date"] < dt_util.now().date():
            raise HomeAssistantError("Vergangene Kalendereinträge sind schreibgeschützt.")
        target=call.data["date"].isoformat(); old=data["days"].get(target)
        if call.data.get("clear"):
            if not await can_manage(call,'plan') and not await can_manage(call,'delete_others'):raise HomeAssistantError('Einträge löschen ist für deine Rolle nicht freigegeben.')
            if old and not await can_manage(call,'delete_others') and not await async_is_entry_owner(hass, old, call.context.user_id):
                raise HomeAssistantError("Du darfst nur eigene Einträge löschen. Zum Löschen fremder Einträge benötigt deine Rolle die Freigabe in Family Access.")
            if old: data["days"].pop(target)
            title=old.get("title","") if old else ""
            action="remove"
        else:
            if not old and not await can_manage(call,'plan'):raise HomeAssistantError('Essen eintragen ist für deine Rolle nicht freigegeben.')
            if old and not await can_manage(call,'edit_others'): raise HomeAssistantError("Zum Ändern bestehender Einträge benötigt deine Rolle die Freigabe in Family Access.")
            meal_id=call.data.get("meal_id"); meal=next((m for m in data["meals"] if m["id"]==meal_id),None) if meal_id else None
            if meal_id and not meal: raise HomeAssistantError("Das gespeicherte Gericht wurde nicht gefunden.")
            title=meal["name"] if meal else " ".join(call.data.get("text","").split())
            if not title: raise HomeAssistantError("Bitte ein Gericht wählen oder Freitext eingeben.")
            link=call.data.get("link","").strip()
            if link:
                parsed=urlparse(link)
                if parsed.scheme not in ("http","https") or not parsed.netloc or parsed.username or parsed.password: raise HomeAssistantError("Der Link muss mit http:// oder https:// beginnen.")
            user=await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
            by=user.name if user else "Home Assistant"
            data["days"][target]={"title":title,"meal_id":meal["id"] if meal else None,"link":link,"planned_by":by,"planned_by_user_id":call.context.user_id,"planned_at":datetime.now().astimezone().isoformat()}
            action="replace" if old else "create"
        data.setdefault("history",[]).insert(0,{"date":target,"action":action,"before":old.get("title","") if old else "","after":title if action!="remove" else "","by":(await hass.auth.async_get_user(call.context.user_id)).name if call.context.user_id else "Home Assistant","at":datetime.now().astimezone().isoformat()})
        del data["history"][200:]
        await update()
    from homeassistant.helpers.dispatcher import async_dispatcher_send
    hass.services.async_register(DOMAIN,"import_catalog",import_catalog, schema=IMPORT_SCHEMA)
    hass.services.async_register(DOMAIN,"show_week",show_week, schema=WEEK_SCHEMA)
    hass.services.async_register(DOMAIN,"save_meal",save_meal, schema=MEAL_SCHEMA)
    hass.services.async_register(DOMAIN,"delete_meal",delete_meal, schema=DELETE_MEAL_SCHEMA)
    hass.services.async_register(DOMAIN,"plan_day",plan_day, schema=PLAN_SCHEMA)
    hass.services.async_register(DOMAIN,"set_attendance",set_attendance, schema=ATTENDANCE_SCHEMA)
    frontend_dir = Path(__file__).parent / "www"
    paths = [
        StaticPathConfig("/essensplaner", str(frontend_dir), cache_headers=True),
        StaticPathConfig("/essensplaner-card.js", str(frontend_dir / "essensplaner-card-loader.js"), cache_headers=True),
    ]
    for static_path in paths:
        try:
            await hass.http.async_register_static_paths([static_path])
        except RuntimeError:
            # The path is already registered during a config-entry reload.
            pass
    lovelace = hass.data.get("lovelace")
    if lovelace and lovelace.resource_mode == MODE_STORAGE:
        resources = lovelace.resources
        await resources.async_get_info()
        resource_url = f"/essensplaner/essensplaner-card.js?v={VERSION}"
        found_resource = False
        for resource in resources.async_items():
            current_url = resource.get("url", "")
            if current_url.split("?", 1)[0] in ("/essensplaner-card.js", "/essensplaner/essensplaner-card.js"):
                if current_url == resource_url and not found_resource:
                    found_resource = True
                else:
                    await resources.async_delete_item(resource["id"])
        if not found_resource:
            await resources.async_create_item({"url": resource_url, "res_type": "module"})
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True

async def _options_updated(hass, entry):
    await hass.config_entries.async_reload(entry.entry_id)

async def async_unload_entry(hass, entry):
    ok=await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok: hass.data[DOMAIN].pop(entry.entry_id, None)
    return ok

