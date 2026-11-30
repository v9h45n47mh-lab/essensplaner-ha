"""Exercise the shipped attendance handler with authenticated identities and roles."""
import ast
import asyncio
from copy import deepcopy
from datetime import date, datetime, timedelta
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace as NS
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]

class Rejected(Exception):
    pass

async def main():
    source = ast.parse((ROOT/'custom_components/essensplaner/__init__.py').read_text())
    setup = next(node for node in source.body if isinstance(node,ast.AsyncFunctionDef) and node.name=='async_setup_entry')
    nodes = [node for node in source.body if isinstance(node,ast.AsyncFunctionDef) and node.name in {'async_validate_target','async_is_entry_owner'}]
    nodes += [node for node in setup.body if isinstance(node,ast.AsyncFunctionDef) and node.name in {'can_manage','set_attendance','plan_day','apply_plan_day'}]
    for node in nodes:
        node.returns=None
        for arg in node.args.args:arg.annotation=None
    users={name:NS(id=name,name=name,is_admin=False,is_active=True,system_generated=False,permissions=NS(check_entity=lambda entity,policy:entity=='sensor.family_meals')) for name in ['Manuel','Vera','Maximilian','Paul']}
    grants={uid:{'view':True} for uid in users}
    grants['Manuel'].update(plan=True,edit_others=True,delete_others=True)
    provider=NS(application_protocol=1,application_permissions=lambda user,app:grants.get(user.id,{}))
    async def get_user(uid):return users.get(uid)
    async def get_users():return list(users.values())
    hass=NS(auth=NS(async_get_user=get_user,async_get_users=get_users),data={'family_access_manager':provider})
    data={'meals':[],'days':{},'history':[]}
    saved=[]
    async def update():saved.append(json.loads(json.dumps(ns['data'])))
    spec=importlib.util.spec_from_file_location('attendance_access',ROOT/'custom_components/essensplaner/family_access.py')
    access=importlib.util.module_from_spec(spec);spec.loader.exec_module(access)
    lock=asyncio.Lock()
    clock=NS(value=datetime(2026,11,30,8,30,tzinfo=ZoneInfo('Europe/Berlin')))
    ns={'hass':hass,'entry':NS(options={},entry_id='test'),'data':data,'update':update,'plan_lock':lock,
        'HomeAssistantError':Rejected,'allows':access.allows,'DOMAIN':'essensplaner','POLICY_CONTROL':'control',
        'er':NS(async_get=lambda _:NS(async_get_entity_id=lambda *args:'sensor.family_meals')),
        'dt_util':NS(now=lambda:clock.value), 'datetime':datetime,'urlparse':urlparse}
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual attendance handlers>','exec'),ns)
    def call(user,day='2026-11-30',attending=False,**extra):
        return NS(context=NS(user_id=user),data={'entity_id':['sensor.family_meals'],'date':date.fromisoformat(day),'attending':attending,**extra})
    async def denied(item):
        before=deepcopy(ns['data']);count=len(saved)
        try:await ns['set_attendance'](item)
        except Rejected:pass
        else:raise AssertionError('Attendance call should have been denied')
        assert ns['data']==before and len(saved)==count
    # Every viewer can only change their own identity, even without planning rights.
    await ns['set_attendance'](call('Paul',attending=True));assert saved==[] and 'attendance' not in data
    await ns['set_attendance'](call('Paul'));assert data['attendance']['2026-11-30']=={'Paul':'Paul'}
    await ns['set_attendance'](call('Paul'));assert len(saved)==1
    await ns['set_attendance'](call('Manuel',user_id='Vera',name='Vera'))
    assert data['attendance']['2026-11-30']=={'Paul':'Paul','Manuel':'Manuel'}
    await ns['set_attendance'](call('Paul',attending=True));assert data['attendance']['2026-11-30']=={'Manuel':'Manuel'}
    await ns['set_attendance'](call('Manuel',attending=True));assert data['attendance']=={}
    print('PASS defaults, explicit idempotent updates, view-only accounts and context-bound self identity')
    await asyncio.gather(*(ns['set_attendance'](call(uid)) for uid in users))
    assert set(data['attendance']['2026-11-30'])==set(users)
    await ns['set_attendance'](call('Paul','2026-12-01'))
    await ns['set_attendance'](call('Paul','2026-11-30',True))
    assert data['attendance']['2026-12-01']=={'Paul':'Paul'} and 'Paul' not in data['attendance']['2026-11-30']
    assert data['days']=={} and data['history']==[]
    before_failure=deepcopy(data)
    async def failed_save():raise RuntimeError('Speichern fehlgeschlagen')
    ns['update']=failed_save
    try:await ns['set_attendance'](call('Paul','2026-12-02'))
    except RuntimeError:pass
    else:raise AssertionError('Failed save was not reported')
    assert data==before_failure
    ns['update']=update
    snapshot=deepcopy(data['attendance'])
    planned=call('Manuel');planned.data={'date':date(2026,11,30),'entity_id':['sensor.family_meals'],'text':'Pasta'}
    await ns['plan_day'](planned);planned.data['text']='Suppe';await ns['plan_day'](planned)
    assert data['attendance']==snapshot and data['days']['2026-11-30']['title']=='Suppe'
    planned.data={'date':date(2026,11,30),'entity_id':['sensor.family_meals'],'clear':True};await ns['plan_day'](planned)
    assert data['attendance']==snapshot and data['days']=={}
    ns['data']=json.loads(json.dumps(saved[-1]));assert ns['data']['attendance']==snapshot
    print('PASS concurrent users, per-date isolation, empty days, dish replacement/deletion and persisted reload')
    await denied(call(None));await denied(call('missing'))
    await denied(call('Paul',entity_id=['sensor.foreign']))
    users['Paul'].permissions=NS(check_entity=lambda *args:False);await denied(call('Paul'))
    users['Paul'].permissions=NS(check_entity=lambda *args:True)
    grants['Paul']={};await denied(call('Paul'));grants['Paul']={'view':True}
    users['Paul'].is_active=False;await denied(call('Paul'));users['Paul'].is_active=True
    for uid in users:await denied(call(uid,'2026-11-29'))
    # A permission revoked while queued is checked under the same storage lock.
    await lock.acquire();queued=asyncio.create_task(ns['set_attendance'](call('Paul')));await asyncio.sleep(0)
    grants['Paul']={};lock.release()
    try:await queued
    except Rejected:pass
    else:raise AssertionError('Queued update ignored permission revocation')
    print('PASS target/control validation, unauthenticated/disabled accounts, role revocation and read-only history')
    # The real sensor publishes an independent attendance snapshot for live updates.
    sensor_source=ast.parse((ROOT/'custom_components/essensplaner/sensor.py').read_text())
    sensor_class=next(node for node in sensor_source.body if isinstance(node,ast.ClassDef))
    refresh=next(node for node in sensor_class.body if isinstance(node,ast.FunctionDef) and node.name=='_refresh')
    sensor_ns={'DOMAIN':'essensplaner','VERSION':'test','deepcopy':deepcopy,'timedelta':timedelta,'callback':lambda fn:fn}
    exec(compile(ast.Module(body=[refresh],type_ignores=[]),'<actual sensor refresh>','exec'),sensor_ns)
    hass.data['essensplaner']={'test':{'data':ns['data'],'week':date(2026,11,30)}}
    entity=NS(hass=hass,entry=NS(entry_id='test'),async_write_ha_state=lambda:None)
    sensor_ns['_refresh'](entity);previous=entity._attr_extra_state_attributes
    assert previous['attendance']==ns['data']['attendance']
    ns['data']['attendance']['2026-12-01']['Vera']='Vera';sensor_ns['_refresh'](entity)
    assert 'Vera' not in previous['attendance']['2026-12-01'] and 'Vera' in entity._attr_extra_state_attributes['attendance']['2026-12-01']
    print('PASS independent sensor snapshots for immediate live updates')
    grants['Paul']={'view':True}
    clock.value=datetime(2026,11,30,8,59,59,999999,tzinfo=ZoneInfo('Europe/Berlin'))
    await ns['set_attendance'](call('Paul'))
    clock.value=clock.value.replace(hour=9,minute=0,second=0,microsecond=0)
    for uid in users:
        await denied(call(uid));await denied(call(uid,attending=True))
    # Calendar planning has no attendance deadline; future attendance stays editable.
    planned.data={'date':date(2026,11,30),'entity_id':['sensor.family_meals'],'text':'Nach der Teilnahmefrist'}
    await ns['plan_day'](planned);assert ns['data']['days']['2026-11-30']['title']=='Nach der Teilnahmefrist'
    await ns['set_attendance'](call('Paul','2026-12-01',True))
    await ns['set_attendance'](call('Paul','2026-12-01'))
    # The cutoff is checked when the storage lock is acquired, not when queued.
    clock.value=clock.value.replace(hour=8,minute=59,second=59)
    before=deepcopy(ns['data']);count=len(saved)
    await lock.acquire();queued=asyncio.create_task(ns['set_attendance'](call('Paul',attending=True)));await asyncio.sleep(0)
    clock.value=clock.value.replace(hour=9,minute=0,second=0);lock.release()
    try:await queued
    except Rejected as error:assert '09:00' in str(error)
    else:raise AssertionError('Queued update bypassed the 09:00 deadline')
    assert ns['data']==before and len(saved)==count
    for day in [date(2027,3,28),date(2027,10,31)]:
        clock.value=datetime.combine(day,datetime.min.time(),tzinfo=ZoneInfo('Europe/Berlin')).replace(hour=8,minute=59,second=59)
        await ns['set_attendance'](call('Paul',day.isoformat()))
        clock.value=clock.value.replace(hour=9,minute=0,second=0)
        await denied(call('Paul',day.isoformat(),True))
        await ns['set_attendance'](call('Paul',(day+timedelta(days=1)).isoformat()))
    clock.value=datetime.fromisoformat('2026-11-30T23:30:00+00:00').astimezone(ZoneInfo('Europe/Berlin'))
    await denied(call('Paul','2026-11-30'))
    await ns['set_attendance'](call('Paul','2026-12-01',True))
    print('PASS 08:59:59/09:00 deadline, both states, queued calls, future days, unchanged planning rights, HA local date and DST')

asyncio.run(main())
