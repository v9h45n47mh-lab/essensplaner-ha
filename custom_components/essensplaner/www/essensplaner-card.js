import {UI_CSS, UI_VERSION, navigation, section, row, button, iconButton, toggle, filterButton, field, selectField, dialog, notice, versionInfo, bindUI, escapeHtml, combobox, weekCalendar, confirmDialog, downloadJSON, bindGestures} from './family-ui/1.18.0/family-ui.js';
function observeFamilyAccess(host, application, changed) {
  const hass=host._hass,uid=hass?.user?.id;
  if(!uid||typeof hass.callWS!=='function')return;
  if(host._familyAccessUser!==uid){host._familyAccessUnsub?.();host._familyAccessUser=uid;host._familyAccessWatching=false;host._familyAccessEpoch=(host._familyAccessEpoch||0)+1;host._familyAccess=null;}
  if(host._familyAccessWatching||Date.now()<(host._familyAccessRetry||0))return;
  host._familyAccessWatching=true;
  const epoch=host._familyAccessEpoch;
  const accept=result=>{if(epoch!==host._familyAccessEpoch)return;host._familyAccess=result.permissions||{};changed?.();};
  const request=hass.connection?.subscribeMessage?hass.connection.subscribeMessage(accept,{type:'family_access/subscribe',application}):hass.callWS({type:'family_access/application_permissions',application}).then(accept);
  Promise.resolve(request).then(unsub=>{if(typeof unsub==='function'){if(epoch===host._familyAccessEpoch)host._familyAccessUnsub=unsub;else unsub();}}).catch(()=>{if(epoch===host._familyAccessEpoch){host._familyAccess={};host._familyAccessWatching=false;host._familyAccessRetry=Date.now()+10000;changed?.();}});
}
function releaseFamilyAccess(host){host._familyAccessUnsub?.();host._familyAccessUnsub=null;host._familyAccessWatching=false;host._familyAccessEpoch=(host._familyAccessEpoch||0)+1;}


const ESSENSPLANER_VERSION = '1.7.1';

class EssensplanerCard extends HTMLElement {
  setConfig(config) {
    this.config = config || {};
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this._view = 'week';
    this._modal = null;
    this._notice = '';
    this._noticeError = false;
    this._people = [];
    this._randomPeople = ['Vera', 'Manuel', 'Maximilian', 'Paul'];
    this._shownSuggestionIds = [];
    this._suggestion = null;
    this._pendingMeal = null;
    this._attendancePending = new Set();
    this._attendanceOverrides = new Map();
    this.ensureUI();
    this.render();
  }

  connectedCallback() {
    if (this.shadowRoot) { this.ensureUI(); this.render(); }
    this._onVisibilityChange ||= () => { if (!document.hidden) { this.render(); this.scheduleDayRefresh(); } };
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this.scheduleDayRefresh();
  }
  disconnectedCallback() {
    releaseFamilyAccess(this);
    this._unbindUI?.(); this._unbindUI = null;
    this._unbindGestures?.(); this._unbindGestures = null;
    clearTimeout(this._dayTimer);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
  }
  scheduleDayRefresh() {
    clearTimeout(this._dayTimer);
    const now = new Date(), before = this.plannerNow(now);
    // Recheck at minute boundaries; render only at 09:00 or a local day change.
    // This also handles daylight-saving changes without assuming 24-hour days.
    this._dayTimer = setTimeout(() => {
      if (this.isConnected) {
        const after = this.plannerNow();
        if (before.date !== after.date || (before.hour < 9) !== (after.hour < 9)) this.render();
        this.scheduleDayRefresh();
      }
    }, 60000 - now.getTime() % 60000 + 50);
  }

  set hass(hass) {
    this._hass = hass;
    for (const [date, value] of this._attendanceOverrides || []) {
      if (value.userId !== hass.user?.id || Object.hasOwn(this.getState()?.attributes.attendance?.[date] || {}, value.userId) === !value.attending) this._attendanceOverrides.delete(date);
    }
    observeFamilyAccess(this,"essensplaner",()=>this.render());
    if (!this.isManager() && this._view === 'settings') this._view = 'week';
    if (!this._modal) this.render();
  }
  getCardSize() { return 10; }
  getState() {
    const states = this._hass?.states || {};
    const valid = (s) => s?.attributes?.week_start && Array.isArray(s.attributes.days) && Array.isArray(s.attributes.meals);
    const exact = states['sensor.essensplaner_wochenplan'];
    return valid(exact) ? exact : Object.values(states).find(valid) || null;
  }
  can(permission){return Boolean(this._hass?.user?.is_admin||this._familyAccess?.[permission]);}
  isManager() {return this.can('manage_catalog');}
  canDeleteEntry(entry) {
    if (!entry) return false;
    if (this.can('delete_others')) return true;
    if(!this.can('plan'))return false;
    const user = this._hass?.user;
    if (!user?.id) return false;
    if (Object.hasOwn(entry, 'planned_by_user_id')) return entry.planned_by_user_id === user.id;
    return Boolean(entry.planned_by && String(entry.planned_by).trim().toLocaleLowerCase() === String(user.name || '').trim().toLocaleLowerCase());
  }
  canSaveFreeMeal(entry) {
    if (!this.isManager() || !entry?.title || entry.meal_id) return false;
    const name = entry.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
    return !(this.getState()?.attributes.meals || []).some(meal => meal.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE') === name);
  }
  newMealId() {
    return 'meal-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  dateKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
  plannerNow(now = new Date()) {
    const zone = this._hass?.config?.time_zone;
    if (!this._plannerClock || this._plannerClockZone !== zone) {
      this._plannerClockZone = zone;
      this._plannerClock = new Intl.DateTimeFormat('en-CA', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
    }
    const parts = Object.fromEntries(this._plannerClock.formatToParts(now).map(part => [part.type, part.value]));
    return {date:`${parts.year}-${parts.month}-${parts.day}`,hour:Number(parts.hour)};
  }
  isPastDate(date) { return Boolean(date && date < this.plannerNow().date); }
  canChangeAttendance(date) {
    const now = this.plannerNow();
    return Boolean(date && (date > now.date || (date === now.date && now.hour < 9)));
  }
  entryFor(date) {
    const attributes = this.getState()?.attributes || {};
    return attributes.entries ? attributes.entries[date] || null : (attributes.days || []).find((day) => day.date === date)?.entry || null;
  }
  nonEaters(date) {
    const absent = {...(this.getState()?.attributes.attendance?.[date] || {})};
    const override = this._attendanceOverrides?.get(date);
    if (override?.userId === this._hass?.user?.id) {
      if (override.attending) delete absent[override.userId];
      else absent[override.userId] = override.name;
    }
    return absent;
  }
  attendanceLabel(date) {
    const order = ['Manuel','Vera','Maximilian','Paul'];
    const names = Object.values(this.nonEaters(date)).sort((a, b) => {
      const ai = order.indexOf(a), bi = order.indexOf(b);
      return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi) || a.localeCompare(b, 'de');
    });
    if (!names.length) return 'Alle essen mit';
    if (names.length === 1) return `${names[0]} isst nicht mit`;
    return `${names.slice(0, -1).join(', ')} und ${names.at(-1)} essen nicht mit`;
  }
  attendanceButton(date) {
    if (!this.can('view') || !this._hass?.user?.id || !this.canChangeAttendance(date)) return '';
    const absent = Object.hasOwn(this.nonEaters(date), this._hass.user.id);
    return iconButton({icon:absent?'meal':'meal-off',label:absent?'Ich esse wieder mit':'Ich esse nicht mit',action:'set-attendance',data:{date},pressed:absent,disabled:this._attendancePending?.has(date)});
  }
  async setAttendance(date) {
    if (!this.can('view') || !this._hass?.user?.id || !this.canChangeAttendance(date) || this._attendancePending?.has(date)) return;
    const user = this._hass.user, attending = Object.hasOwn(this.nonEaters(date), user.id);
    this._attendancePending.add(date); this.render();
    try {
      await this.call('set_attendance', {date,attending});
      if (this._hass?.user?.id === user.id) this._attendanceOverrides.set(date, {userId:user.id,name:user.name || 'Unbenannter Benutzer',attending});
    } catch (error) {
      this.notify(error.message || 'Essensbeteiligung konnte nicht gespeichert werden.', true);
    } finally {
      this._attendancePending.delete(date); this.render();
    }
  }
  upcomingDays() {
    if (!this.getState()) return [];
    const today = this.plannerNow().date;
    return Array.from({ length: 10 }, (_, offset) => {
      const day = new Date(`${today}T12:00:00`);
      day.setDate(day.getDate() + offset);
      const date = this.dateKey(day);
      return { date, entry: this.entryFor(date) };
    });
  }
  pastDays() {
    const attributes = this.getState()?.attributes || {}, today = this.plannerNow().date;
    const entries = attributes.entries || Object.fromEntries((attributes.days || []).map(day => [day.date, day.entry]));
    return Object.entries(entries).filter(([date, entry]) => date < today && entry?.title)
      .sort(([a], [b]) => b.localeCompare(a)).map(([date, entry]) => ({date, entry}));
  }
  entryActions(day) {
    return this.attendanceButton(day.date)
      + (!day.entry && this.can('plan') ? iconButton({icon:'add',label:'Essen einplanen',action:'open-day',data:{date:day.date}}) : '')
      + (day.entry && this.can('edit_others')?iconButton({icon:'edit',label:'Eintrag bearbeiten',action:'open-day',data:{date:day.date}}):'')
      + (this.canSaveFreeMeal(day.entry) ? iconButton({icon:'save',label:'Als Gericht speichern',action:'save-free-meal',data:{date:day.date}}) : '')
      + (this.canDeleteEntry(day.entry) ? iconButton({icon:'trash',label:'Eintrag löschen',action:'confirm-delete-day',data:{date:day.date},danger:true}) : '');
  }
  renderCalendar(days, id, {readOnly = false} = {}) {
    if (!days.length) return '';
    const entries = days.map(day => ({date:day.date,title:day.entry?.title,
      description:this.attendanceLabel(day.date),
      detail:day.entry?`Eingetragen von ${day.entry.planned_by}${day.entry.planned_at?' · '+this.time(day.entry.planned_at):''}`:'',
      link:day.entry?.link,actions:readOnly?'':this.entryActions(day)}));
    // Compose the unchanged UI Kit calendar rows for arbitrary date ranges.
    const template = document.createElement('template'), rows = new Map();
    let calendar;
    for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
      if (rows.has(day.date)) continue;
      template.innerHTML = weekCalendar({id,start:day.date,entries,readOnly,today:this.plannerNow().date,emptyLabel:'Essen einplanen'});
      calendar ||= template.content.firstElementChild.cloneNode(false);
      for (const element of template.content.firstElementChild.children) {
        if (readOnly) {
          element.removeAttribute('data-control-action');
          element.querySelector('.toolbar')?.replaceChildren();
        }
        rows.set(element.dataset.uiCalendarDay, element);
      }
    }
    calendar.replaceChildren(...days.map(day => rows.get(day.date)));
    return calendar.outerHTML;
  }
  renderHistory(block) {
    const months = new Map();
    for (const day of this.pastDays()) {
      const month = day.date.slice(0, 7);
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(day);
    }
    const content = [...months].map(([month, days]) => block({id:`history-${month}`,
      title:new Date(month + '-01T12:00:00').toLocaleDateString('de-DE', {month:'long',year:'numeric'}),
      expanded:false,content:this.renderCalendar(days, `history-days-${month}`, {readOnly:true})})).join('');
    return block({id:'history',title:'Historie',content:content || notice('Noch keine vergangenen Essenseinträge vorhanden.')});
  }
  async call(service, data = {}) {
    if(this._familyAccess&&!this.can('view'))throw new Error('Der Essensplaner ist für deine Rolle nicht freigegeben.');
    const state = this.getState();
    const entityId = state?.entity_id || Object.entries(this._hass?.states || {}).find(([, value]) => value === state)?.[0];
    if (!entityId) throw new Error('Der Wochenplan-Sensor ist nicht verfügbar. Bitte in Access Control zum Lesen und Bedienen freigeben.');
    return this._hass.callService('essensplaner', service, { ...data, entity_id: entityId });
  }
  esc(value) { return escapeHtml(value); }
  time(value) { return value ? new Date(value).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  rangeLabel(start, end) {
    return start && end ? `${new Date(start + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })} – ${new Date(end + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Wird geladen …';
  }
  ensureUI() {
    if (!this.shadowRoot.querySelector('[data-shell]')) {
      this.shadowRoot.innerHTML = `<style>${UI_CSS}</style><ha-card><div data-shell></div></ha-card><div data-dialog-host></div>`;
    }
    this._unbindUI ||= bindUI(this.shadowRoot, ({action, data, checked, element, originalEvent, value, label, date}) => {
      originalEvent.stopPropagation();
      if (action === 'navigate') { this.action('view', {view:data.page}); return; }
      if (action === 'select-meal' && this._modal?.type === 'day') {
        this._modal.mealId = value; this._modal.mealName = label; return;
      }
      if (action === 'random-person') {
        this._randomPeople = checked ? [...new Set([...this._randomPeople, data.person])] : this._randomPeople.filter(person => person !== data.person);
        this._suggestion = null; this.render(); return;
      }
      if (action === 'meal-eater' || action === 'new-eater' || action === 'save-to-catalog') {
        element.setAttribute('aria-checked', String(checked)); element.classList.toggle('on', checked);
        if (action === 'save-to-catalog') {
          this._modal.saveToCatalog = checked;
          this.shadowRoot.querySelector('[data-catalog-extra]').hidden = !checked;
        }
        return;
      }
      this.action(action, {...data, ...(date ? {date} : {})});
    });
  }
  focusKey(element) {
    if (!element?.dataset?.action) return null;
    return Object.fromEntries(['action','date','id','page'].filter(key => element.dataset[key] !== undefined).map(key => [key,element.dataset[key]]));
  }
  restoreFocus(key) {
    if (!key) return;
    const buttons = [...this.shadowRoot.querySelectorAll('[data-shell] button')];
    const match = buttons.find(element => Object.entries(key).every(([name,value]) => element.dataset[name] === value))
      || (key.date && buttons.find(element => element.dataset.action === 'open-day' && element.dataset.date === key.date))
      || buttons.find(element => element.dataset.action === 'new-meal')
      || buttons.find(element => element.getAttribute('aria-current') === 'page');
    match?.focus({preventScroll:true});
  }
  render() {
    if (!this.shadowRoot || !this._hass) return;
    this.ensureUI();
    if(this._familyAccess&&!this.can('view')){this.shadowRoot.querySelector('[data-shell]').innerHTML=notice('Der Essensplaner ist für deine Rolle nicht freigegeben.',{error:true});this.shadowRoot.querySelector('[data-dialog-host]').replaceChildren();this._modal=null;return;}
    const oldDialog = this.shadowRoot.querySelector('dialog');
    const closing = Boolean(oldDialog && !this._modal);
    if (closing) oldDialog.close();
    const focus = closing ? this._dialogFocus : this.focusKey(this.shadowRoot.activeElement);
    const state = this.getState();
    const a = state?.attributes || {};
    const meals = a.meals || [];
    const shell = this.shadowRoot.querySelector('[data-shell]');
    if (!this._modal || !shell.childElementCount) {
      this._folds ||= {};
      for (const fold of shell.querySelectorAll('[data-ui="collapse"]')) this._folds[fold.getAttribute('aria-controls')] = fold.getAttribute('aria-expanded') === 'true';
      const block = props => section({...props,expanded:this._folds[props.id+'-content'] ?? props.expanded ?? true});
      const days = this.upcomingDays();
      const week = days.length ? row({title:this.rangeLabel(days[0].date,days.at(-1).date)})
        + this.renderCalendar(days, 'meal-days')
        : notice('Der Wochenplan-Sensor ist nicht geladen. Bitte Integration und Home-Assistant-Protokoll prüfen.',{error:true});
      const mealRows = meals.map(meal => row({title:meal.name,description:`${meal.meat?'Mit Fleisch':'Vegetarisch'} · Isst gern: ${(meal.eaters || []).join(', ') || 'Keine Personen zugeordnet'}`,trailing:iconButton({icon:'edit',label:'Gericht bearbeiten',action:'edit-meal',data:{id:meal.id}})+iconButton({icon:'trash',label:'Gericht löschen',action:'confirm-delete-meal',data:{id:meal.id},danger:true})})).join('');
      const settings = block({id:'meals',title:'Gerichte',trailing:button({label:'Gericht hinzufügen',icon:'add',action:'new-meal',variant:'primary'}),content:mealRows || notice('Noch keine Gerichte gespeichert. Füge ein Gericht hinzu.')})
        + block({id:'export',title:'Sicherung',content:button({label:'Gerichte exportieren',icon:'save',action:'export-meals'})})
        + (this._view === 'settings' && this.isManager() ? this.renderHistory(block) : '')
        + versionInfo({frontend:ESSENSPLANER_VERSION,backend:a.integration_version,ui:UI_VERSION});
      const randomMeal = this._suggestion?.meal;
      const random = `<div class="grid"><div class="full">${notice('Wähle aus, wer mitisst. Der Vorschlag kommt aus euren gespeicherten Gerichten.')}</div><div class="full">${block({id:'random-people',title:'Wer isst mit?',content:`<div class="toolbar">${['Vera','Manuel','Maximilian','Paul'].map(person => toggle({label:person,action:'random-person',checked:this._randomPeople.includes(person),data:{person}})).join('')}</div>`})}</div><div class="toolbar full">${button({label:this._suggestion?'Gericht vorschlagen':'Zufallsgericht vorschlagen',action:'suggest',variant:'primary'})}${this._suggestion?button({label:'Anderes Gericht',action:'another'}):''}</div>${randomMeal?'<div class="full">'+block({id:'suggestion',title:'Vorschlag',content:row({title:randomMeal.name,description:`${randomMeal.meat?'Mit Fleisch':'Vegetarisch'} · Isst gern: ${(randomMeal.eaters || []).join(', ')}`})+notice(this._suggestion.reason)+button({label:'Im Essensplan einplanen',action:'plan-suggestion',variant:'primary'})})+'</div>':''}</div>`;
      shell.innerHTML = `${navigation({label:'Essensplaner',items:[{id:'week',label:'Essensplan'},{id:'random',label:'Zufallsrezept'}],active:this._view,settings:this.isManager(),help:false})}<main>${this._view==='week'?week:this._view==='random'?random:settings}<div data-feedback${this._notice?'':' hidden'}>${this._notice?notice(this._notice,{error:this._noticeError}):''}</div></main>`;
      this.bindSwipe();
    }
    const host = this.shadowRoot.querySelector('[data-dialog-host]');
    if (this._modal) {
      if (!oldDialog) {this._dialogFocus = this.focusKey(this.shadowRoot.activeElement);this._dialogNotice='';}
      oldDialog?.close();
      host.innerHTML = this.renderModal(meals);
      const modalElement = host.querySelector('dialog');
      modalElement.onclose = () => {
        if (!modalElement.isConnected || host.querySelector('dialog') !== modalElement) return;
        this._modal = null; this.render();
      };
      this.bindDialogFields();
      modalElement.showModal();
    } else {
      host.replaceChildren();
      this.restoreFocus(focus);
      this._dialogFocus = null;
    }
  }
  formField(key, label, value, {type='text',placeholder='',maxlength,required=false} = {}) {
    return field({id:`ep-${key}`,label,value,type,required,placeholder,maxLength:maxlength,autocomplete:'off'}).replace('class="field"','class="field full"').replace('<input ',`<input data-field="${key}" `);
  }
  typeField(id, value, requireChoice = false) {
    return selectField({id,label:'Art des Gerichts',value:requireChoice && value === undefined ? '' : value?'meat':'veg',required:requireChoice,options:[...(requireChoice ? [{value:'',label:'Bitte auswählen'}] : []),{value:'veg',label:'Vegetarisch'},{value:'meat',label:'Mit Fleisch'}]}).replace('class="field"','class="field full"');
  }
  eaterFields(action, attribute, eaters) {
    return `<div class="full"><span class="hint">Wer isst das Gericht gern?</span><div class="toolbar">${['Vera','Manuel','Maximilian','Paul'].map(person => toggle({label:person,action,checked:eaters.includes(person),data:{[attribute]:person}})).join('')}</div></div>`;
  }
  renderModal() {
    const modal = this._modal;
    const feedback = `<div data-dialog-feedback${this._dialogNotice?'':' hidden'}>${this._dialogNotice?notice(this._dialogNotice,{error:this._dialogNoticeError}):''}</div>`;
    const cancel = button({label:'Abbrechen',action:'close-modal'});
    let title, content, actions;
    if (modal.type==='meal-confirm' || modal.type==='day-confirm') {
      title = modal.type==='meal-confirm'?'Gericht löschen?':'Tageseintrag löschen?';
      const message = modal.type==='meal-confirm'?`Soll „${modal.meal.name}“ wirklich aus der Gerichte-Liste entfernt werden?`:`Soll der Essenseintrag für ${modal.date} gelöscht werden?`;
      return confirmDialog({id:'planner-dialog',title,message,confirmAction:'delete-confirmed',cancelAction:'close-modal'})
        .replace('<div class="modal-body">',`<div class="modal-body">${feedback}`);
    } else if (modal.type==='meal') {
      const meal = modal.meal || {};
      title = modal.fromFree?'Freies Gericht speichern':meal.id?'Gericht bearbeiten':'Neues Gericht';
      content = `<div class="grid">${this.formField('name','Name des Gerichts',meal.name || '',{maxlength:120,required:true,placeholder:'z. B. Gemüse-Lasagne'})}${this.typeField('meal-type',meal.meat,Boolean(modal.fromFree))}${this.eaterFields('meal-eater','eater',meal.eaters || [])}<small class="hint full">Die Vorlieben helfen bei passenden Vorschlägen. Maximilian isst vegetarisch.</small></div>`;
      actions = cancel + button({label:'Speichern',icon:'save',action:'save-meal',variant:'primary'});
    } else {
      const free = modal.kind !== 'saved';
      title = modal.entry?.title?'Eintrag bearbeiten':'Essen einplanen';
      const choices = `<div class="full"><p class="hint">Für ${this.esc(new Date(modal.date+'T12:00:00').toLocaleDateString('de-DE',{weekday:'long',day:'numeric',month:'long'}))}</p><div class="toolbar" role="group" aria-label="Art des Eintrags">${filterButton({label:'Frei eintragen',action:'plan-kind',selected:free,data:{value:'free'}})}${filterButton({label:'Aus Gerichten auswählen',action:'plan-kind',selected:!free,data:{value:'saved'}})}</div></div>`;
      const link = this.formField('link','Link (optional)',modal.link || '',{type:'url',placeholder:'https://…'});
      content = `<div class="grid">${choices}${free?this.formField('text','Mahlzeit',modal.freeText || '',{maxlength:240,required:true,placeholder:'Essen eintragen'})+link+(this.isManager()?`<div class="full">${toggle({label:'Auch in Gerichte speichern',action:'save-to-catalog',checked:modal.saveToCatalog,data:{field:'save-to-catalog'}})}</div><div class="grid full" data-catalog-extra ${modal.saveToCatalog?'':'hidden'}>${this.typeField('new-meal-type',modal.newMeat)}${this.eaterFields('new-eater','new-eater',modal.newEaters || ['Vera','Manuel','Paul'])}</div>`:''):this.renderMealPicker()+link}</div>`;
      actions = cancel + button({label:'Einplanen',icon:'save',action:'save-day',variant:'primary'});
    }
    return dialog({id:'planner-dialog',title,content:feedback+content,actions});
  }
  renderMealPicker() {
    const items = (this.getState()?.attributes?.meals || []).map(meal => ({id:meal.id,label:meal.name,description:`${meal.meat?'Fleisch':'Vegetarisch'} · ${(meal.eaters || []).join(', ')}`}));
    return `<div class="full">${combobox({id:'meal-search',label:'Gericht auswählen',items,value:this._modal.mealName || '',selected:this._modal.mealId || '',action:'select-meal',placeholder:'Gericht suchen, z. B. Reis …',emptyLabel:'Keine passenden Gerichte gefunden.'})}</div>`;
  }
  bindDialogFields() {
    const search = this.shadowRoot.querySelector('#meal-search');
    if (search) search.oninput = () => {this._modal.mealName=search.value;this._modal.mealId=null;};
    const text = this.shadowRoot.querySelector('[data-field="text"]');
    if (text) text.oninput = () => {this._modal.freeText=text.value;};
    const link = this.shadowRoot.querySelector('[data-field="link"]');
    if (link) link.oninput=()=>{this._modal.link=link.value;};
  }
  bindSwipe() {
    this._unbindGestures?.(); this._unbindGestures = null;
    const days = this.shadowRoot?.querySelector('.days');
    if (days) this._unbindGestures = bindGestures(days, {
      onPullDown:()=>this.action('today',{}),canPull:()=>!this._modal,pullThreshold:70
    });
  }

  notify(message, error = false) {
    if (this._modal) {
      this._dialogNotice = message; this._dialogNoticeError = error;
      const target = this.shadowRoot.querySelector('[data-dialog-feedback]');
      if (target) {target.hidden=false;target.innerHTML = notice(message, {error});}
      return;
    }
    this._notice = message; this._noticeError = error; this.render();
  }
  openDay(date) {
    if (this.isPastDate(date)) return;
    const state = this.getState()?.attributes || {};
    const entry = this.entryFor(date) || {};
    const savedMeal = (state.meals || []).find((meal) => meal.id === entry.meal_id);
    const pending = this._pendingMeal;
    this._modal = { type: 'day', date, entry, kind: pending || entry.meal_id || !entry.title ? 'saved' : 'free', mealId: pending?.id || entry.meal_id || null, mealName: pending?.name || savedMeal?.name || '', freeText: entry.meal_id || pending ? '' : (entry.title || ''), link: entry.link || '', saveToCatalog: false };
    this.render();
    if (this._modal.kind === 'free') this.shadowRoot.querySelector('[data-field="text"]')?.focus();
  }
  async action(action, data) {
    if (action === 'set-attendance') { await this.setAttendance(data.date); return; }
    if(['new-meal','edit-meal','confirm-delete-meal','save-to-catalog'].includes(action)&&!this.isManager())return;
    if (action === 'view') { if (data.view === 'settings' && !this.isManager()) return; this._view = data.view; this._modal = null; this._notice = ''; this.render(); return; }
    if (action === 'today') {
      this.render();
      return;
    }
    if (action === 'open-day') { if(this.entryFor(data.date)?!this.can('edit_others'):!this.can('plan'))return;this.openDay(data.date); return; }
    if (action === 'save-free-meal') {
      if (this.isPastDate(data.date)) return;
      const entry = this.entryFor(data.date);
      if (!this.canSaveFreeMeal(entry)) return;
      this._modal = {type:'meal',fromFree:true,meal:{id:this.newMealId(),name:entry.title,eaters:[]}};
      this.render(); this.shadowRoot.querySelector('#meal-type')?.focus(); return;
    }
    if (action === 'suggest' || action === 'another') {
      const selected = this._randomPeople || [];
      if (!selected.length) { this.notify('Bitte mindestens eine mitessende Person auswählen.', true); return; }
      let candidates = (this.getState()?.attributes?.meals || []).filter((meal) => (!meal.meat || !selected.includes('Maximilian')) && selected.every((person) => (meal.eaters || []).includes(person)) && !this._shownSuggestionIds.includes(meal.id));
      if (!candidates.length && this._shownSuggestionIds.length) { this._shownSuggestionIds = []; candidates = (this.getState()?.attributes?.meals || []).filter((meal) => (!meal.meat || !selected.includes('Maximilian')) && selected.every((person) => (meal.eaters || []).includes(person))); }
      if (!candidates.length) { this._suggestion = null; this.notify('Kein passendes gespeichertes Gericht für diese Auswahl gefunden.', true); return; }
      const absentees = ['Vera', 'Manuel', 'Maximilian', 'Paul'].filter((person) => !selected.includes(person));
      const ranked = candidates.map((meal) => ({ meal, misses: absentees.filter((person) => !(meal.eaters || []).includes(person)).length })).sort((x, y) => y.misses - x.misses || (selected.includes('Maximilian') ? 0 : Number(y.meal.meat) - Number(x.meal.meat)));
      const best = ranked.filter((item) => item.misses === ranked[0].misses && (selected.includes('Maximilian') || Boolean(item.meal.meat) === Boolean(ranked[0].meal.meat)));
      const chosen = best[Math.floor(Math.random() * best.length)].meal;
      this._suggestion = { meal: chosen, reason: `Passt zu ${selected.join(', ')}. ${absentees.length ? 'Personen, die heute nicht mitessen, sind beim Vorschlag berücksichtigt.' : 'Alle essen mit.'}` };
      this._shownSuggestionIds.push(chosen.id); this.render(); return;
    }
    if (action === 'plan-suggestion') { if (!this._suggestion?.meal) return; this._pendingMeal = this._suggestion.meal; this._view = 'week'; this._notice = 'Wähle den Tag, an dem du das Gericht einplanen möchtest.'; this._noticeError = false; this.render(); return; }
    if (action === 'new-meal') { this._modal = { type: 'meal', meal: null }; this.render(); this.shadowRoot.querySelector('[data-field="name"]')?.focus(); return; }
    if (action === 'edit-meal') { const meal = (this.getState()?.attributes.meals || []).find((m) => m.id === data.id); if (meal) { this._modal = { type: 'meal', meal: { ...meal, eaters: [...(meal.eaters || [])] } }; this.render(); this.shadowRoot.querySelector('[data-field="name"]')?.focus(); } return; }
    if (action === 'confirm-delete-meal') { const meal = (this.getState()?.attributes.meals || []).find((m) => m.id === data.id); if (meal) { this._modal = { type: 'meal-confirm', meal }; this.render(); } return; }
    if (action === 'confirm-delete-day') {
      if (this.isPastDate(data.date)) return;
      if (!this.canDeleteEntry(this.entryFor(data.date))) { this.notify('Du darfst nur eigene Einträge löschen.', true); return; }
      this._modal = { type: 'day-confirm', date: data.date }; this.render(); return;
    }
    if (action === 'close-modal') { this._modal = null; this.render(); return; }
    if (action === 'plan-kind') {
      if (!this._modal || !['free', 'saved'].includes(data.value)) return;
      this._modal.freeText = this.shadowRoot.querySelector('[data-field="text"]')?.value ?? this._modal.freeText ?? '';
      this._modal.link = this.shadowRoot.querySelector('[data-field="link"]')?.value ?? this._modal.link ?? '';
      this._modal.mealId = this._modal.mealId || null;
      const saveToggle = this.shadowRoot.querySelector('[data-field="save-to-catalog"]');
      if (saveToggle) this._modal.saveToCatalog = saveToggle.getAttribute('aria-checked') === 'true';
      const mealType = this.shadowRoot.querySelector('#new-meal-type');
      if (mealType) this._modal.newMeat = mealType.value === 'meat';
      if (this.shadowRoot.querySelector('[data-new-eater]')) this._modal.newEaters = [...this.shadowRoot.querySelectorAll('[data-new-eater][aria-checked="true"]')].map((e) => e.dataset.newEater);
      this._modal.kind = data.value; this.render(); return;
    }
    if (action === 'save-meal') { if(!this.isManager())return;await this.saveMeal(); return; }
    if (action === 'export-meals') { this.exportMeals(); return; }
    if (action === 'save-day') { await this.saveDay(); return; }
    if (action === 'delete-confirmed') { await this.deleteConfirmed(); return; }
  }

  exportMeals() {
    if (!this.isManager()) return;
    const state = this.getState();
    if (!state) { this.notify('Die Gerichte sind noch nicht geladen.', true); return; }
    const meals = state.attributes.meals.map((meal) => ({ id: meal.id, name: meal.name, meat: meal.meat, eaters: [...(meal.eaters || [])] }));
    const catalog = { format: 'essensplaner-ha-meals', version: 1, people: ['Vera', 'Manuel', 'Maximilian', 'Paul'], meals };
    try {
      downloadJSON(catalog,{filename:`Essensplaner-Gerichte-${this.dateKey(new Date())}.json`});
      this.notify(`Export mit ${meals.length} ${meals.length === 1 ? 'Gericht' : 'Gerichten'} erstellt.`);
    } catch (error) {
      this.notify(error.message || 'Die Gerichte konnten nicht exportiert werden.', true);
    }
  }

  async saveMeal() {
    if(!this.isManager()){this.notify('Gerichte verwalten ist für deine Rolle nicht freigegeben.',true);return;}
    const name = this.shadowRoot.querySelector('[data-field="name"]')?.value.trim() || '';
    const mealType = this.shadowRoot.querySelector('#meal-type')?.value;
    const meat = mealType === 'meat';
    const eaters = [...this.shadowRoot.querySelectorAll('[data-eater][aria-checked="true"]')].map((e) => e.dataset.eater);
    if (!name) { this.notify('Bitte einen Namen für das Gericht eingeben.', true); return; }
    if (this._modal.fromFree && !['meat','veg'].includes(mealType)) { this.notify('Bitte auswählen, ob das Gericht Fleisch enthält oder vegetarisch ist.', true); return; }
    if (!eaters.length) { this.notify('Bitte mindestens eine Person auswählen, die das Gericht gern isst.', true); return; }
    if (meat && eaters.includes('Maximilian')) { this.notify('Maximilian isst vegetarisch. Bitte entferne ihn bei einem Fleischgericht.', true); return; }
    try { await this.call('save_meal', { ...(this._modal.meal?.id ? { id: this._modal.meal.id } : {}), name, meat, eaters }); this._modal = null; this._notice = 'Gericht gespeichert.'; this._noticeError = false; this.render(); }
    catch (error) { this.notify(error.message || 'Gericht konnte nicht gespeichert werden.', true); }
  }

  async saveDay() {
    if (this.isPastDate(this._modal?.date)) { this.notify('Vergangene Kalendereinträge sind schreibgeschützt.', true); return; }
    const modal = this._modal; const state = this.getState()?.attributes || {}; const link = this.shadowRoot.querySelector('[data-field="link"]')?.value.trim() || '';
    const saveToCatalog = this.isManager() && (this.shadowRoot.querySelector('[data-field="save-to-catalog"]')?.getAttribute('aria-checked') === 'true') || false;
    const kind = modal.kind;
    const payload = { date: modal.date };
    if (kind === 'saved') {
      const mealId = modal.mealId;
      const meal = (state.meals || []).find((m) => m.id === mealId);
      if (!meal) { this.notify('Bitte ein gespeichertes Gericht aus der Liste auswählen.', true); return; }
      payload.meal_id = meal.id;
    } else {
      const text = this.shadowRoot.querySelector('[data-field="text"]')?.value.trim() || '';
      if (!text) { this.notify('Bitte ein Essen eintragen.', true); return; }
      if (saveToCatalog) {
        const meat = this.shadowRoot.querySelector('#new-meal-type')?.value === 'meat';
        const eaters = [...this.shadowRoot.querySelectorAll('[data-new-eater][aria-checked="true"]')].map((e) => e.dataset.newEater);
        if (!eaters.length) { this.notify('Bitte auswählen, wer das Gericht gern isst.', true); return; }
        if (meat && eaters.includes('Maximilian')) { this.notify('Maximilian isst vegetarisch. Bitte entferne ihn bei einem Fleischgericht.', true); return; }
        try { const id = modal.catalogMealId ||= this.newMealId(); await this.call('save_meal', { id, name: text, meat, eaters }); payload.meal_id = id; }
        catch (error) { this.notify(error.message || 'Gericht konnte nicht gespeichert werden.', true); return; }
      } else payload.text = text;
    }
    if (link) payload.link = link;
    try { await this.call('plan_day', payload); this._pendingMeal = null; this._modal = null; this._notice = 'Essen eingeplant.'; this._noticeError = false; this.render(); }
    catch (error) { this.notify(error.message || 'Essen konnte nicht eingeplant werden.', true); }
  }

  async deleteConfirmed() {
    const modal = this._modal;
    if (modal.type === 'day-confirm' && this.isPastDate(modal.date)) { this.notify('Vergangene Kalendereinträge sind schreibgeschützt.', true); return; }
    try {
      if (modal.type === 'meal-confirm') await this.call('delete_meal', { id: modal.meal.id });
      else await this.call('plan_day', { date: modal.date, clear: true });
      this._modal = null; this._notice = 'Eintrag gelöscht.'; this._noticeError = false; this.render();
    } catch (error) { this.notify(error.message || 'Löschen fehlgeschlagen.', true); }
  }
}
if (!customElements.get('essensplaner-card')) customElements.define('essensplaner-card', EssensplanerCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === 'essensplaner-card')) {
  window.customCards.push({ type: 'essensplaner-card', name: 'Essensplaner', description: 'Heute, die nächsten 9 Tage und Zufallsrezept' });
}

