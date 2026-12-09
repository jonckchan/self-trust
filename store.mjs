export const KEY = 'self-trust.v1';
export const questions = [
  'Did I respect my priorities today?',
  'What helped me or prevented me from acting according to my decisions?',
  'What is one thing I appreciate about myself today?',
];
export const quadrants = {
  q1: {number: 'Q1', name:'Do', detail:'Important & Urgent', icon:'!', hint:'Handle time-sensitive priorities.'},
  q2: {number: 'Q2', name:'Schedule', detail:'Important & Not Urgent', icon:'◷', hint:'Make time for work that matters.'},
  q3: {number: 'Q3', name:'Batch', detail:'Not Important & Urgent', icon:'▤', hint:'Group routine follow-ups together.'},
  q4: {number: 'Q4', name:'Eliminate', detail:'Not Important & Not Urgent', icon:'−', hint:'Decide what you can let go.'},
};
const hkDate = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Hong_Kong', year:'numeric', month:'2-digit', day:'2-digit'});
export function dayAt(value = Date.now()) {
  const parts = Object.fromEntries(hkDate.formatToParts(new Date(value)).map(({type,value}) => [type,value]));
  return [parts.year,parts.month,parts.day].join('-');
}
export function shiftDay(day, offset) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0,10);
}
export const initial = () => ({version:1, tasks:[], events:[], reflections:{}, focus:null, settings:{theme:'system', timer:true}});
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
export const findTask = (state,id) => state.tasks.find(task => task.id === id);
export const openTasks = (state,q) => state.tasks.filter(task => task.status === 'open' && (!q || task.quadrant === q));
export const isAvailable = (task,day) => Boolean(task?.status === 'open' && (!task.plannedFor || task.plannedFor <= day));
export function saveTask(state,id,fields) {
  const task = findTask(state,id);
  if (task) {
    Object.assign(task,fields,{updatedAt:now()});
    if (state.focus?.taskId === id && !isAvailable(task,dayAt())) state.focus = null;
    return task;
  }
  const createdAt = now();
  const created = {plannedFor:'',...fields,id:uid(),status:'open',createdAt,updatedAt:createdAt,completedAt:null,externalSource:null,externalId:null};
  state.tasks.push(created);
  return created;
}
export function moveTask(state,id,quadrant,beforeId) {
  const task = findTask(state,id);
  if (!task || task.status !== 'open' || beforeId === id) return;
  state.tasks = state.tasks.filter(item => item.id !== id);
  const index = state.tasks.findIndex(item => item.id === beforeId && item.quadrant === quadrant && item.status === 'open');
  Object.assign(task,{quadrant,updatedAt:now()});
  state.tasks.splice(index < 0 ? state.tasks.length : index,0,task);
}
export function removeTask(state,id) {
  state.tasks = state.tasks.filter(task => task.id !== id);
  if (state.focus?.taskId === id) state.focus = null;
}
export function startFocus(state,id,at = Date.now()) {
  if (!isAvailable(findTask(state,id),dayAt(at))) return;
  if (state.focus?.taskId === id) {
    state.focus.startedAt ??= at;
    return;
  }
  state.focus = {taskId:id,startedAt:at,elapsedMs:0};
}
export const elapsed = (focus,at = Date.now()) => focus.elapsedMs + (focus.startedAt === null ? 0 : Math.max(0,at - focus.startedAt));
export function pauseFocus(state,at = Date.now()) {
  if (state.focus) Object.assign(state.focus,{elapsedMs:elapsed(state.focus,at),startedAt:null});
}
function addEvent(state,task,type,note,day) {
  const at = day ? new Date(day + 'T12:00:00+08:00').toISOString() : now();
  const event = {id:uid(),taskId:task.id,title:task.title,quadrant:task.quadrant,type,note,at,day:dayAt(at)};
  if (day) event.dateOnly = true;
  state.events.push(event);
  return event;
}
export function completeTask(state,id,day) {
  const task = findTask(state,id);
  if (task?.status !== 'open' || (day && (!date(day) || day > dayAt()))) return null;
  const event = addEvent(state,task,'completed',day ? task.notes : '',day);
  Object.assign(task,{status:'completed',completedAt:event.at,updatedAt:now()});
  if (state.focus?.taskId === id) state.focus = null;
  return task;
}
export function logCompletedTask(state,fields,day) {
  if (!date(day) || day > dayAt()) return null;
  return completeTask(state,saveTask(state,null,fields).id,day);
}
export function reopenTask(state,id) {
  const task = findTask(state,id);
  if (task?.status !== 'completed') return;
  state.events = state.events.filter(event => !(event.taskId === id && event.type === 'completed' && event.at === task.completedAt));
  Object.assign(task,{status:'open',completedAt:null,updatedAt:now()});
}
export function recordProgress(state,id,note,nextAction) {
  const task = findTask(state,id);
  if (task?.status !== 'open' || !note.trim()) return;
  addEvent(state,task,'progress',note.trim());
  Object.assign(task,{nextAction,updatedAt:now()});
}
export function deleteEvent(state,id) {
  state.events = state.events.filter(event => event.id !== id);
}
export function reflect(state,day,index,value) {
  const answers = state.reflections[day]?.answers ?? questions.map(() => '');
  answers[index] = value;
  if (answers.some(Boolean)) state.reflections[day] = {answers,updatedAt:now()};
  else delete state.reflections[day];
}
const string = value => typeof value === 'string';
const nonempty = value => string(value) && value.trim().length > 0;
const stamp = value => string(value) && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const date = value => string(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && shiftDay(value,0) === value;
const q = value => Object.hasOwn(quadrants,value);
const nullableText = value => value == null || string(value);
const nonnegative = value => Number.isFinite(value) && value >= 0;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const uniqueIds = items => new Set(items.map(item => item.id)).size === items.length;
export function parseBackup(raw) {
  const state = JSON.parse(raw);
  const validTask = task => object(task) && nonempty(task.id) && nonempty(task.title) && q(task.quadrant) &&
    ['notes','nextAction'].every(key => string(task[key])) && (task.deadline === '' || date(task.deadline)) &&
    (task.plannedFor === undefined || task.plannedFor === '' || date(task.plannedFor)) &&
    stamp(task.createdAt) && stamp(task.updatedAt) && nullableText(task.externalSource) && nullableText(task.externalId) &&
    ((task.status === 'open' && task.completedAt === null) || (task.status === 'completed' && stamp(task.completedAt)));
  const validEvent = event => object(event) && nonempty(event.id) && nonempty(event.taskId) && nonempty(event.title) &&
    q(event.quadrant) && ['completed','progress'].includes(event.type) && string(event.note) &&
    (event.dateOnly === undefined || (event.dateOnly === true && event.type === 'completed')) &&
    stamp(event.at) && date(event.day) && event.day === dayAt(event.at);
  const validReflection = ([day,entry]) => date(day) && object(entry) && stamp(entry.updatedAt) &&
    Array.isArray(entry.answers) && entry.answers.length === questions.length && entry.answers.every(string);
  if (!object(state) || state.version !== 1 || !Array.isArray(state.tasks) || !state.tasks.every(validTask) ||
    !uniqueIds(state.tasks) || !Array.isArray(state.events) || !state.events.every(validEvent) || !uniqueIds(state.events) ||
    !object(state.reflections) || !Object.entries(state.reflections).every(validReflection) ||
    !object(state.settings) || !['system','light','dark'].includes(state.settings.theme) || typeof state.settings.timer !== 'boolean') {
    throw new Error('This file is not a valid Self-Trust 1.0 backup.');
  }
  const focus = state.focus;
  if (focus !== null && (!object(focus) || findTask(state,focus.taskId)?.status !== 'open' ||
      !nonnegative(focus.elapsedMs) || !(focus.startedAt === null || nonnegative(focus.startedAt)))) {
    throw new Error('This backup contains an invalid focus session.');
  }
  return state;
}
export function readStore(storage) {
  try {
    const raw = storage.getItem(KEY);
    const state = raw === null ? initial() : parseBackup(raw);
    return {state,broken:false};
  } catch {
    return {state:initial(),broken:true};
  }
}
export function writeStore(storage,state) {
  try {
    storage.setItem(KEY,JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
