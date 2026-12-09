import * as model from './store.mjs';

const byId = id => document.getElementById(id);
const view = byId('view');
const dialog = byId('dialog');
const toast = byId('toast');
const warning = byId('storage-warning');
let storage;
let storageStatus;
try {
  storage = window.localStorage;
  const probe = model.KEY + '.probe';
  storage.setItem(probe, '1');
  storage.removeItem(probe);
  storageStatus = 'ready';
} catch {
  storageStatus = 'unavailable';
}
const loaded = model.readStore(storage);
let state = loaded.state;
let blocked = Boolean(storage && loaded.broken);
if (blocked && storageStatus === 'ready') storageStatus = 'unreadable';
let today = model.dayAt();
let planDay = model.shiftDay(today,1);
let journeyDay = today;
let journeyMode = 'day';
let toastTimeout;
let dialogReturn;
let dialogSubmit;
let dialogAfterClose;
let drag;
let touchDrag;

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[char]));
const dateLabel = (day, options = {weekday:'long',month:'long',day:'numeric',year:'numeric'}) =>
  new Intl.DateTimeFormat('en-HK',{...options,timeZone:'UTC'}).format(new Date(day + 'T12:00:00Z'));
const timeLabel = value => new Intl.DateTimeFormat('en-HK',{timeZone:'Asia/Hong_Kong',hour:'numeric',minute:'2-digit'}).format(new Date(value));
const page = () => ['plan','journey','completed','settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
const dayTasks = (source,q,planned) => model.openTasks(source,q).filter(task =>
  planned ? task.plannedFor === planDay : model.isAvailable(task,today));
const item = (label,action,id = '',extra = '') =>
  `<button type="button" class="button ${extra}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const qTag = key => `<span class="tag ${key}">${model.quadrants[key].number} · ${model.quadrants[key].name}</span>`;
const qOptions = selected => Object.entries(model.quadrants).map(([key,q]) =>
  `<option value="${key}" ${key === selected ? 'selected' : ''}>${q.number} · ${q.name} — ${q.detail}</option>`).join('');
const empty = (title,detail) => `<div class="empty"><strong>${title}</strong><p>${detail}</p></div>`;

function updateStorageStatus() {
  const message = {
    ready:'',
    unavailable:'Browser storage is unavailable. Changes are only held in this open tab. Export a backup before you close or reload it.',
    failed:'Your latest changes could not be saved to this browser. Export a backup before you close or reload this tab.',
    unreadable:'The saved data could not be read. It has been left in place. You can restore a backup or reset local data in Settings.',
  }[storageStatus];
  warning.textContent = message;
  warning.hidden = !message;
  byId('rail-status').textContent = storageStatus === 'ready' ? 'Local storage active' : 'Local saving unavailable';
  byId('rail-status').parentElement.classList.toggle('offline', storageStatus !== 'ready');
}
function change(update,{redraw = true,replace = false} = {}) {
  if (!replace && storageStatus === 'ready') {
    const latest = model.readStore(storage);
    if (!latest.broken) state = latest.state;
    else {
      blocked = true;
      storageStatus = 'unreadable';
    }
  }
  update(state);
  if (replace) blocked = false;
  if (!blocked) storageStatus = model.writeStore(storage,state) ? 'ready' : 'failed';
  updateStorageStatus();
  if (redraw) render();
}
function announce(message,undoId) {
  window.clearTimeout(toastTimeout);
  toast.innerHTML = `<span>${esc(message)}</span>${undoId ? item('Undo','reopen',undoId,'toast-undo') : ''}${item('Dismiss','dismiss','','toast-dismiss')}`;
  toast.hidden = false;
  toastTimeout = window.setTimeout(() => { toast.hidden = true; }, undoId ? 14000 : 5000);
}
function focusPanel() {
  const focus = state.focus;
  const task = focus && model.findTask(state,focus.taskId);
  const running = task && focus.startedAt !== null;
  return `<section class="focus-panel" aria-labelledby="focus-title">
    <div class="focus-art" aria-hidden="true"><i></i><i></i><i></i><b></b></div>
    <div class="focus-body">
      <div class="focus-kicker"><span aria-hidden="true">✦</span> INTENTIONAL ACTION</div>
      <h2 id="focus-title">What matters most right now?</h2>
      ${task ? `<div class="focus-current">
        <div class="focus-meta">${qTag(task.quadrant)}<span>${running ? 'In focus' : 'Paused'}</span>${state.settings.timer ? '<time id="timer" aria-label="Elapsed focus time"></time>' : ''}</div>
        <h3>${esc(task.title)}</h3>
        <p>${task.nextAction ? `<strong>Next action</strong> ${esc(task.nextAction)}` : 'Add a next action when you know your next step.'}</p>
      </div>
      <div class="actions focus-actions">
        ${item('Complete','complete',task.id,'focus-primary')}
        ${item('Record Progress','progress',task.id,'focus-secondary')}
        ${item(running ? 'Pause' : 'Resume',running ? 'pause' : 'resume',task.id,'focus-secondary')}
        ${item('Switch Task','choose','','focus-secondary')}
      </div>` : `<p>Choose one task from your matrix and give it your attention.</p>
      ${item('Choose a task','choose','','focus-primary')}`}
    </div>
  </section>`;
}
function taskCard(task,tasks,planned) {
  const id = esc(task.id);
  const focused = state.focus?.taskId === task.id;
  const index = tasks.indexOf(task);
  return `<article class="task" data-task="${id}">
    <span class="handle" draggable="true" data-drag="${id}" title="Drag to move or reorder" aria-hidden="true">⠿</span>
    ${item('✓','complete',task.id,'check')}
    <div class="task-main">
      ${item(esc(task.title),'edit',task.id,'task-title')}
      ${task.nextAction ? `<p>${esc(task.nextAction)}</p>` : ''}
      ${task.deadline ? `<time datetime="${esc(task.deadline)}" class="deadline">Due ${dateLabel(task.deadline,{day:'numeric',month:'short',year:'numeric'})}</time>` : ''}
      ${focused ? '<span class="task-focus">Current focus</span>' : ''}
    </div>
    <details class="task-menu">
      <summary aria-label="Task actions for ${esc(task.title)}" title="Task actions">···</summary>
      <div class="menu">
        ${planned ? '' : item('Start focus','focus',task.id)}
        ${planned ? '' : item('Record progress','progress',task.id)}
        ${item('Edit details','edit',task.id)}
        ${item('Change quadrant','move',task.id)}
        ${index > 0 ? item('Move up','up',task.id) : ''}
        ${index < tasks.length - 1 ? item('Move down','down',task.id) : ''}
        ${item('Delete task','delete-task',task.id,'danger')}
      </div>
    </details>
  </article>`;
}
function matrix(planned = false) {
  return `<section aria-labelledby="matrix-title">
    <div class="section-head"><div><h2 id="matrix-title">Priority matrix</h2><p>${planned ? dateLabel(planDay) : 'Decide what deserves your attention.'}</p></div>${item('+ Add task','add','','primary')}</div>
    <div class="matrix">${Object.entries(model.quadrants).map(([key,q]) => {
      const tasks = dayTasks(state,key,planned);
      return `<section class="quadrant ${key}" data-quadrant="${key}" aria-labelledby="title-${key}">
        <div class="quad-head"><span class="quad-icon" aria-hidden="true">${q.icon}</span><div><h3 id="title-${key}"><span>${q.number}</span> ${q.name}</h3><p>${q.detail}</p></div>
        <button type="button" class="quad-add" data-action="add" data-id="${key}" aria-label="Add task to ${q.name}">+</button></div>
        <div class="task-list">${tasks.length ? tasks.map(task => taskCard(task,tasks,planned)).join('') : `<p class="quad-empty">${q.hint}</p>`}</div>
      </section>`;
    }).join('')}</div>
    <p class="privacy-note">Use anonymised descriptions. Leave out names, policy numbers and medical details.</p>
  </section>`;
}
function eventsFor(day) {
  return state.events.filter(event => event.day === day).sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
}
function timeline(events,showEmpty = true) {
  if (!events.length) return showEmpty ? empty('Nothing recorded yet','Completed tasks and progress notes appear here.') : '';
  return `<ol class="timeline">${events.map(event => `<li class="${event.type}">
    <span class="timeline-mark" aria-hidden="true">${event.type === 'completed' ? '✓' : '·'}</span>
    <div><div class="event-meta">${event.dateOnly ? '<span>Logged by date</span>' : `<time datetime="${esc(event.at)}">${timeLabel(event.at)}</time>`}<span>${event.type === 'completed' ? 'Completed' : 'Progress'}</span></div>
      <strong>${esc(event.title)}</strong>${event.note ? `<p>${esc(event.note)}</p>` : ''}</div>
    ${event.type === 'progress' ? item('Delete note','delete-event',event.id,'quiet') : ''}
  </li>`).join('')}</ol>`;
}
function reflection(day,editable) {
  const answers = state.reflections[day]?.answers ?? [];
  if (!editable && !answers.some(Boolean)) return '<p class="muted reflection-empty">No reflection recorded.</p>';
  return `<div class="reflection-fields">${model.questions.map((question,i) => {
    const value = answers[i] ?? '';
    return editable ? `<label for="reflection-${i}"><span>${question}</span>
      <textarea id="reflection-${i}" rows="2" data-reflection="${i}" data-day="${day}" placeholder="Optional">
${esc(value)}</textarea></label>` :
      (value ? `<div><strong>${question}</strong><p>${esc(value)}</p></div>` : '');
  }).join('')}</div>`;
}
function todayView() {
  return `<header class="page-head"><div><p class="eyebrow date">${dateLabel(today)}</p><h1>Today</h1><p>Choose intentionally. Act accordingly. Trust yourself again.</p></div></header>
  ${focusPanel()}
  ${matrix()}
  <div class="day-grid">
    <section class="surface" aria-labelledby="accomplishments-title"><div class="section-head"><div><h2 id="accomplishments-title">Daily accomplishments</h2><p>Notice the work you moved forward.</p></div></div>${timeline(eventsFor(today))}</section>
    <section class="surface" aria-labelledby="reflection-title"><div class="section-head"><div><h2 id="reflection-title">Evening reflection</h2><p>Optional · Saves as you write when storage is available</p></div></div>${reflection(today,true)}</section>
  </div>`;
}
function planView() {
  const tomorrow = model.shiftDay(today,1);
  const upcoming = [...new Set(model.openTasks(state).map(task => task.plannedFor).filter(day => day > today))].sort();
  return `<header class="page-head"><div><h1>Plan ahead</h1><p>Choose a day and set its priorities. Planned tasks appear in Today on their planned date and carry forward until completed.</p></div></header>
  <div class="surface journey-controls plan-controls">
    <label class="date-picker">Plan date <input type="date" id="plan-date" value="${planDay}" min="${tomorrow}" max="9999-12-31"></label>
    <div class="actions">
      <button type="button" class="button" data-action="plan-step" data-id="-1" ${planDay === tomorrow ? 'disabled' : ''}>Previous day</button>
      <button type="button" class="button" data-action="plan-step" data-id="1" ${planDay === '9999-12-31' ? 'disabled' : ''}>Next day</button>
      ${item('Tomorrow','plan-tomorrow')}
    </div>
    ${upcoming.length ? `<label class="date-picker">Upcoming plans <select id="upcoming-date">
      <option value="">Choose a date</option>${upcoming.map(day => `<option value="${day}" ${day === planDay ? 'selected' : ''}>${dateLabel(day)}</option>`).join('')}
    </select></label>` : ''}
  </div>
  ${matrix(true)}`;
}
function journeyView() {
  const dow = new Date(journeyDay + 'T12:00:00Z').getUTCDay();
  const monday = model.shiftDay(journeyDay,-((dow + 6) % 7));
  const sunday = model.shiftDay(monday,6);
  const days = journeyMode === 'week' ? Array.from({length:7},(_,i) => model.shiftDay(monday,i)) : [journeyDay];
  const short = {month:'short',day:'numeric',year:'numeric'};
  const hasData = day => eventsFor(day).length || state.reflections[day]?.answers.some(Boolean);
  return `<header class="page-head"><div><h1>Journey</h1><p>Look back at what you moved forward and what helped you act on your priorities.</p></div></header>
  <div class="surface journey-controls">
    <div class="segmented" aria-label="Review period">${['day','week'].map(mode => `<button type="button" data-action="mode" data-id="${mode}" aria-pressed="${mode === journeyMode}">${mode === 'day' ? 'Day' : 'Week'}</button>`).join('')}</div>
    <div class="actions">${item('Previous','date-step','-1')}${item('Next','date-step','1')}${item('Today','date-today')}
      <label class="date-picker">Go to date <input type="date" id="journey-date" value="${journeyDay}" min="1900-01-01" max="9999-12-31"></label>
      ${journeyMode === 'day' && journeyDay <= today ? item('Log a completed task','log-completed',journeyDay) : ''}
    </div>
  </div>
  <h2 class="range">${journeyMode === 'week' ? `${dateLabel(monday,short)} – ${dateLabel(sunday,short)}` : dateLabel(journeyDay)}</h2>
  <div class="journey-days">${days.map(day => `<section class="surface">
    ${journeyMode === 'week' ? `<h3>${dateLabel(day,{weekday:'long',month:'short',day:'numeric'})}</h3>` : ''}
    ${hasData(day) || journeyMode === 'day' ? `<h4>Accomplishments</h4>${timeline(eventsFor(day))}<h4>Reflection</h4>${reflection(day,false)}` : '<p class="muted">No entries.</p>'}
  </section>`).join('')}</div>`;
}
function completedView() {
  const done = state.tasks.filter(task => task.status === 'completed').sort((a,b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  return `<header class="page-head completed-head"><div><h1>Completed</h1><p>Review finished tasks or log one you completed earlier.</p></div>${item('Log a completed task','log-completed','','primary')}</header>
    <section class="surface completed-list" aria-label="Completed tasks">${done.length ? done.map(task => `<article>
      <div><div class="event-meta">${qTag(task.quadrant)} <time datetime="${esc(task.completedAt)}">${dateLabel(model.dayAt(task.completedAt),{day:'numeric',month:'short',year:'numeric'})}</time></div>
        <h3>${esc(task.title)}</h3>${task.notes ? `<p>${esc(task.notes)}</p>` : ''}</div>
      <div class="actions">${item('Reopen','reopen',task.id)}${item('Delete','delete-task',task.id,'danger')}</div>
    </article>`).join('') : empty('No completed tasks yet','Tasks you complete appear here and in your Journey.')}</section>`;
}
function settingsView() {
  return `<header class="page-head"><div><h1>Settings</h1><p>Choose how Self-Trust looks and manage your local data.</p></div></header>
    <div class="settings-grid">
      <section class="surface"><h2>Appearance &amp; focus</h2>
        <label class="setting-row">Appearance<select id="theme">${['system','light','dark'].map(theme => `<option ${theme === state.settings.theme ? 'selected' : ''}>${theme}</option>`).join('')}</select></label>
        <label class="setting-row">Show elapsed focus time <input id="show-timer" type="checkbox" ${state.settings.timer ? 'checked' : ''}></label>
      </section>
      <section class="surface"><h2>Local data &amp; backups</h2>
        <p>Your data stays in this browser profile. It does not automatically sync between browsers or devices. Clearing site data can remove your records.</p>
        <p>Export a JSON backup to keep a copy or move your data. Importing replaces the current data after confirmation.</p>
        <div class="actions">${item('Export JSON backup','export','','primary')}${item('Import JSON backup','import')}
          <input type="file" id="backup-file" accept=".json,application/json" hidden></div>
        <div class="settings-delete">${item('Delete all local data','reset','','danger')}</div>
      </section>
    </div>`;
}
function render() {
  const active = page();
  document.documentElement.dataset.theme = state.settings.theme;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  view.innerHTML = {today:todayView,plan:planView,journey:journeyView,completed:completedView,settings:settingsView}[active]();
  for (const button of view.querySelectorAll('.check')) {
    const task = model.findTask(state,button.dataset.id);
    button.setAttribute('aria-label','Complete ' + task.title);
    button.title = 'Complete task';
  }
  tickTimer();
}
function tickTimer() {
  const timer = byId('timer');
  if (!timer || !state.focus) return;
  const total = Math.floor(model.elapsed(state.focus) / 1000);
  const parts = [Math.floor(total / 3600),Math.floor(total / 60) % 60,total % 60];
  timer.textContent = (parts[0] ? parts : parts.slice(1)).map(value => String(value).padStart(2,'0')).join(':');
}

function openDialog(title,body,submitLabel,onSubmit,{danger = false,cancelLabel = 'Cancel',afterClose} = {}) {
  if (dialog.open) dialog.close();
  dialogReturn = document.activeElement;
  dialogSubmit = onSubmit;
  dialogAfterClose = afterClose;
  dialog.innerHTML = `<form id="dialog-form"><div class="dialog-head"><h2 id="dialog-title">${title}</h2>
    <button type="button" data-action="close" class="close" aria-label="Close dialog">×</button></div>
    ${body}<div class="actions dialog-actions">${item(cancelLabel,'close')}<button class="button ${danger ? 'destructive' : 'primary'}" type="submit">${submitLabel}</button></div></form>`;
  dialog.showModal();
}
function confirmAction(title,description,label,action) {
  openDialog(title,`<p>${description}</p>`,label,action,{danger:true});
}
const field = (label,name,value,attrs = '') =>
  `<label class="field">${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const area = (label,name,value,attrs = '') =>
  `<label class="field">${label}<textarea name="${name}" rows="3" ${attrs}>
${esc(value)}</textarea></label>`;
const quadrantField = (selected = 'q2') => `<label class="field">Quadrant<select name="quadrant">${qOptions(selected)}</select></label>`;
function requiredText(data,form,name,message) {
  const value = data.get(name).trim();
  if (value) return value;
  form.elements[name].setCustomValidity(message);
  form.elements[name].reportValidity();
  return '';
}
function taskDialog(id,quadrant) {
  const task = id && model.findTask(state,id);
  const planned = page() === 'plan';
  const plannedFor = task ? task.plannedFor : (planned ? planDay : '');
  const minDate = planned ? model.shiftDay(today,1) : (task?.plannedFor && task.plannedFor < today ? task.plannedFor : today);
  openDialog(task ? 'Edit task' : 'Add a task', `
    ${field('Task name','title',task?.title,'required autofocus maxlength="240" placeholder="e.g. Prepare claim follow-up"')}
    ${quadrantField(task?.quadrant ?? quadrant)}
    ${field(planned ? 'Planned date' : 'Planned date (optional)','plannedFor',plannedFor,`type="date" min="${minDate}" max="9999-12-31" ${planned ? 'required' : ''}`)}
    <details class="optional-fields" ${task && (task.nextAction || task.deadline || task.notes) ? 'open' : ''}>
      <summary>Next action, deadline and notes</summary>
      ${field('Next action','nextAction',task?.nextAction,'placeholder="e.g. Review the outstanding documents"')}
      ${field('Deadline','deadline',task?.deadline,'type="date" min="1900-01-01" max="9999-12-31"')}
      ${area('Notes','notes',task?.notes)}
    </details>
    <p class="muted">Use an anonymised description.</p>`, task ? 'Save changes' : 'Add task', (data,form) => {
      const title = requiredText(data,form,'title','Enter a task name.');
      if (!title) return false;
      const fields = Object.fromEntries(data);
      if (planned) planDay = fields.plannedFor;
      change(draft => model.saveTask(draft,id,{...fields,title}));
    });
}
function logCompletedDialog(day) {
  openDialog('Log a completed task',`
    ${field('Task name','title','','required autofocus maxlength="240"')}
    ${field('Completion date','day',day || today,`type="date" required min="1900-01-01" max="${today}"`)}
    ${quadrantField()}
    ${area('Notes (optional)','notes','')}`,'Log completion',(data,form) => {
      const title = requiredText(data,form,'title','Enter a task name.');
      if (!title) return false;
      const day = data.get('day');
      if (page() === 'journey') journeyDay = day;
      let logged;
      change(draft => { logged = model.logCompletedTask(draft,{title,quadrant:data.get('quadrant'),notes:data.get('notes'),deadline:'',nextAction:''},day); });
      if (logged) announce('Completion logged for ' + dateLabel(day,{month:'short',day:'numeric',year:'numeric'}) + '.');
    });
}
function completeWithFollowUp(id) {
  let completed;
  change(draft => { completed = model.completeTask(draft,id); });
  if (!completed) return;
  const tomorrow = model.shiftDay(today,1);
  let scheduled = '';
  openDialog('Plan the next action',`<p class="muted">Task completed. Is there a next action you want to plan?</p>
    ${field('Next action','title',completed.nextAction,'required autofocus maxlength="240"')}
    ${field('Planned date','plannedFor',tomorrow,`type="date" required min="${tomorrow}" max="9999-12-31"`)}
    ${quadrantField()}`,'Add to plan',(data,form) => {
      const title = requiredText(data,form,'title','Enter a next action, or choose Skip.');
      if (!title) return false;
      scheduled = data.get('plannedFor');
      change(draft => model.saveTask(draft,null,{title,quadrant:data.get('quadrant'),plannedFor:scheduled,deadline:'',notes:'',nextAction:''}));
      planDay = scheduled;
      if (page() === 'plan') render();
    },{cancelLabel:'Skip',afterClose:() => announce(scheduled ? 'Next action added to your plan.' : 'Task completed.',id)});
}
function focusDialog(id) {
  const active = state.focus;
  const switching = Boolean(active && active.taskId !== id);
  if (id && !switching) {
    change(draft => model.startFocus(draft,id));
    byId('focus-title').scrollIntoView({block:'nearest'});
    return;
  }
  const available = model.openTasks(state).filter(task => model.isAvailable(task,today) && task.id !== active?.taskId);
  if (!available.length) {
    announce(active ? 'Add another open task to switch focus.' : 'Add a task to the matrix first.');
    return;
  }
  openDialog(switching ? 'Switch task' : 'Choose a task', `
    ${switching ? '<p class="switch-question">Am I consciously adjusting my priorities, or automatically choosing an easier task?</p>' : ''}
    <label class="field">Task<select required autofocus name="task">${Object.keys(model.quadrants).map(q => {
      const tasks = available.filter(task => task.quadrant === q);
      return tasks.length ? `<optgroup label="${model.quadrants[q].number} · ${model.quadrants[q].name}">${tasks.map(task =>
        `<option value="${esc(task.id)}" ${task.id === id ? 'selected' : ''}>${esc(task.title)}</option>`).join('')}</optgroup>` : '';
    }).join('')}</select></label>`, switching ? 'Switch focus' : 'Start focus', data => {
      change(draft => model.startFocus(draft,data.get('task')));
      byId('focus-title').scrollIntoView({block:'nearest'});
    });
}
function progressDialog(id) {
  const task = model.findTask(state,id);
  if (!task) return;
  openDialog('Record progress',`<p class="muted">${esc(task.title)}</p>
    ${area('What moved forward?','note','','required autofocus placeholder="e.g. Confirmed which documents are outstanding"')}
    ${field('Next action (optional)','nextAction',task.nextAction)}`, 'Record progress', (data,form) => {
      const note = data.get('note').trim();
      if (!note) {
        form.elements.note.setCustomValidity('Enter a progress note.');
        form.elements.note.reportValidity();
        return false;
      }
      change(draft => model.recordProgress(draft,id,note,data.get('nextAction').trim()));
      announce('Progress recorded.');
    });
}
function exportBackup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = `self-trust-${model.dayAt()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
function stepDate(id) {
  const next = model.shiftDay(journeyDay,(journeyMode === 'week' ? 7 : 1) * Number(id));
  if (next >= '1900-01-01' && next <= '9999-12-31') {
    journeyDay = next;
    render();
  }
}
function moveRelative(id,offset) {
  const task = model.findTask(state,id);
  if (!task) return;
  change(draft => {
    const tasks = dayTasks(draft,task.quadrant,page() === 'plan');
    const index = tasks.findIndex(entry => entry.id === id);
    model.moveTask(draft,id,task.quadrant,tasks[index + offset]?.id);
  });
  Array.from(view.querySelectorAll('.task-title')).find(button => button.dataset.id === id)?.focus();
}

const actions = {
  add: q => taskDialog(null,q || undefined),
  edit: id => taskDialog(id),
  choose: () => focusDialog(),
  focus: id => focusDialog(id),
  pause: () => change(draft => model.pauseFocus(draft)),
  resume: id => change(draft => model.startFocus(draft,id)),
  progress: id => progressDialog(id),
  complete: completeWithFollowUp,
  'log-completed': logCompletedDialog,
  reopen: id => {
    change(draft => model.reopenTask(draft,id));
    announce('Task reopened.');
  },
  move: id => {
    const task = model.findTask(state,id);
    openDialog('Change quadrant',`<p class="muted">${esc(task.title)}</p><label class="field">Move to
      <select name="quadrant" autofocus>${qOptions(task.quadrant)}</select></label>`,'Move task',data => {
      const next = data.get('quadrant');
      if (next !== task.quadrant) change(draft => model.moveTask(draft,id,next));
    });
  },
  up: id => moveRelative(id,-1),
  down: id => moveRelative(id,2),
  'delete-task': id => confirmAction('Delete this task?',
    'The task will be removed from the matrix or completed list. Its existing accomplishments will remain in your Journey.',
    'Delete task',() => change(draft => model.removeTask(draft,id))),
  'delete-event': id => confirmAction('Delete this progress note?',
    'This will remove the note from your accomplishments and Journey.','Delete note',() => change(draft => model.deleteEvent(draft,id))),
  close: () => dialog.close(),
  dismiss: () => { toast.hidden = true; },
  mode: mode => { journeyMode = mode; render(); view.querySelector('[aria-pressed="true"]')?.focus(); },
  'date-step': stepDate,
  'date-today': () => { journeyDay = today; render(); },
  'plan-step': offset => { planDay = model.shiftDay(planDay,Number(offset)); render(); },
  'plan-tomorrow': () => { planDay = model.shiftDay(today,1); render(); },
  export: exportBackup,
  import: () => byId('backup-file').click(),
  reset: () => confirmAction('Delete all local data?',
    'All tasks, progress notes and reflections in this browser will be removed. Export a backup first if you want to retain a copy.',
    'Delete all local data',() => change(() => { state = model.initial(); },{replace:true})),
};
document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('[data-action]');
  const ownMenu = event.target.closest('.task-menu');
  for (const menu of view.querySelectorAll('.task-menu[open]')) {
    if (menu !== ownMenu || button) menu.open = false;
  }
  if (button) actions[button.dataset.action]?.(button.dataset.id);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || dialog.open) return;
  const menu = view.querySelector('.task-menu[open]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
dialog.addEventListener('submit', event => {
  event.preventDefault();
  if (dialogSubmit(new FormData(event.target),event.target) !== false) dialog.close();
});
dialog.addEventListener('close', () => {
  if (dialogReturn?.isConnected) dialogReturn.focus({preventScroll:true});
  else view.querySelector('.section-head .primary, [data-action="choose"]')?.focus({preventScroll:true});
  const afterClose = dialogAfterClose;
  dialogAfterClose = undefined;
  afterClose?.();
});
document.addEventListener('input', event => {
  const target = event.target;
  if (target.form?.id === 'dialog-form') target.setCustomValidity?.('');
  if ('reflection' in target.dataset) {
    change(draft => model.reflect(draft,target.dataset.day,Number(target.dataset.reflection),target.value),{redraw:false});
  }
});
document.addEventListener('change', async event => {
  const target = event.target;
  if (target.id === 'journey-date' && target.value && target.validity.valid) {
    journeyDay = target.value;
    render();
  }
  if ((target.id === 'plan-date' || target.id === 'upcoming-date') && target.value && target.validity.valid) {
    planDay = target.value;
    render();
  }
  if (target.id === 'theme') change(draft => { draft.settings.theme = target.value; });
  if (target.id === 'show-timer') change(draft => { draft.settings.timer = target.checked; });
  if (target.id === 'backup-file' && target.files.length) {
    const file = target.files[0];
    target.value = '';
    try {
      const backup = model.parseBackup(await file.text());
      confirmAction('Replace local data?',
        'This backup will replace the tasks, progress notes, reflections and settings currently held by Self-Trust.',
        'Restore backup',() => {
          change(() => { state = backup; },{replace:true});
          announce(storageStatus === 'ready' ? 'Backup restored.' : 'Backup opened in this tab. Browser saving failed.');
        });
    } catch {
      announce('Could not read this backup. Choose a valid Self-Trust 1.0 JSON file.');
    }
  }
});
window.addEventListener('hashchange', () => {
  render();
  byId('main').focus({preventScroll:true});
  window.scrollTo(0,0);
});
window.addEventListener('storage', event => {
  if ((event.key !== model.KEY && event.key !== null) || storageStatus !== 'ready') return;
  const latest = model.readStore(storage);
  if (!latest.broken) {
    state = latest.state;
    if (!document.activeElement?.matches('[data-reflection]')) render();
  }
});
function targetAt(element,y,id) {
  const quadrant = element?.closest('[data-quadrant]');
  if (!quadrant) return null;
  const card = Array.from(quadrant.querySelectorAll('[data-task]')).find(task => {
    const rect = task.getBoundingClientRect();
    return task.dataset.task !== id && y < rect.top + rect.height / 2;
  });
  return {quadrant,card};
}
function clearDrop() {
  view.querySelectorAll('.drop-zone, .drop-before').forEach(el => el.classList.remove('drop-zone','drop-before'));
}
function showDrop(target) {
  clearDrop();
  target?.quadrant.classList.add('drop-zone');
  target?.card?.classList.add('drop-before');
}
function finishDrop(target,id) {
  clearDrop();
  if (target) change(draft => model.moveTask(draft,id,target.quadrant.dataset.quadrant,target.card?.dataset.task));
}
view.addEventListener('dragstart', event => {
  const handle = event.target.closest('[data-drag]');
  if (!handle) return;
  drag = handle.dataset.drag;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain',drag);
});
view.addEventListener('dragover', event => {
  if (!drag) return;
  const target = targetAt(event.target,event.clientY,drag);
  if (target) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }
  showDrop(target);
});
view.addEventListener('drop', event => {
  if (!drag) return;
  event.preventDefault();
  finishDrop(targetAt(event.target,event.clientY,drag),drag);
  drag = null;
});
view.addEventListener('dragend', () => { drag = null; clearDrop(); });
view.addEventListener('pointerdown', event => {
  const handle = event.target.closest('[data-drag]');
  if (!handle || event.pointerType === 'mouse' || !event.isPrimary) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  touchDrag = {pointer:event.pointerId,id:handle.dataset.drag,x:event.clientX,y:event.clientY,active:false};
});
view.addEventListener('pointermove', event => {
  if (touchDrag?.pointer !== event.pointerId) return;
  touchDrag.active ||= Math.hypot(event.clientX - touchDrag.x,event.clientY - touchDrag.y) > 8;
  if (!touchDrag.active) return;
  if (event.clientY < 112) window.scrollBy(0,-14);
  else if (event.clientY > window.innerHeight - 86) window.scrollBy(0,14);
  showDrop(targetAt(document.elementFromPoint(event.clientX,event.clientY),event.clientY,touchDrag.id));
});
view.addEventListener('pointerup', event => {
  if (touchDrag?.pointer !== event.pointerId) return;
  if (touchDrag.active) finishDrop(targetAt(document.elementFromPoint(event.clientX,event.clientY),event.clientY,touchDrag.id),touchDrag.id);
  touchDrag = null;
});
view.addEventListener('pointercancel', () => { touchDrag = null; clearDrop(); });

updateStorageStatus();
render();
function refreshClock() {
  const day = model.dayAt();
  if (day !== today) {
    today = day;
    if (planDay <= today) planDay = model.shiftDay(today,1);
    if (page() === 'today' || page() === 'plan') render();
  }
  tickTimer();
}
setInterval(refreshClock,1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshClock(); });
