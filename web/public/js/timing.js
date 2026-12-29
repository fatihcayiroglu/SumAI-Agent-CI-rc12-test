// @ts-check
// When a workflow starts by itself, and the service that keeps SumAI working without a window.
import {el, ask, toast} from './dom.js';
import {t, tCode, currentLang} from './i18n.js';
import {api, explain} from './api.js';
import {group, field, choose} from './settings.js';
import {when} from './format.js';

/** @param {any} s @param {any[]} flows @returns {string} */
export function timing(s, flows) {
  if (s.paused) return t(s.failures >= 3 ? 'flowPausedErrors' : 'flowPaused');
  if (s.event === 'start') return t('flowOnStart');
  if (s.event === 'file') return t('flowOnFile', {match: s.match});
  if (s.event === 'flow') return t('flowOnFlow', {name: flows.find(w => w.id === s.after)?.name ?? '?'});
  return s.nextAt === null ? t('flowOver') : t('flowNext', {when: when(new Date(s.nextAt).toISOString())});
}
/** Asks when a workflow should start. @param {any} w @param {any[]} flows @param {(body: any) => Promise<void>} save */
export async function timetable(w, flows, save) {
  const s = w.schedule, others = flows.filter(x => x.id !== w.id), zone = s?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const kinds = ['never', 'once', 'hour', 'day', 'week', 'month', 'start', 'file', ...(others.length ? ['flow'] : [])], event = (/** @type {string} */ v) => ['start', 'file', 'flow'].includes(v);
  const every = choose(kinds.map(v => ({value: v, label: t((event(v) ? 'on.' : 'every.') + v)})), s?.event ?? s?.every ?? 'never', {id: 'flowEvery', onchange: () => show()});
  const at = el('input', {type: 'time', id: 'flowAt', value: s?.at ?? '09:00', required: true}), names = new Intl.DateTimeFormat(currentLang(), {weekday: 'long', timeZone: 'UTC'});
  const tomorrow = new Date(Date.now() + 86_400_000), date = el('input', {type: 'date', id: 'flowDate', value: s?.date ?? `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`});
  const weekday = choose([1, 2, 3, 4, 5, 6, 7].map(n => ({value: String(n), label: names.format(Date.UTC(2024, 0, n))})), String(s?.weekday ?? 1)), day = el('input', {type: 'number', min: '1', max: '31', value: String(s?.day ?? 1)});
  const match = el('input', {type: 'text', id: 'flowMatch', value: s?.match ?? '*.csv'}), after = choose(others.map(x => ({value: x.id, label: x.name})), s?.after ?? others[0]?.id ?? ''), on = choose(['completed', 'failed'].map(v => ({value: v, label: t('on.' + v)})), s?.on ?? 'completed');
  const into = choose([{value: '', label: t('flowIntoNone')}, ...w.inputs.map((/** @type {string} */ i) => ({value: i, label: i}))], s?.into ?? '', {id: 'flowInto', onchange: () => show()});
  const missed = choose(['skip', 'run'].map(v => ({value: v, label: t('missed.' + v)})), s?.missed ?? 'skip', {id: 'flowMissed'}), retries = choose(['0', '1', '2', '3'].map(v => ({value: v, label: v})), String(s?.retries ?? 0), {id: 'flowTries'});
  const allow = new Map(w.grantable.map((/** @type {string} */ id) => { const step = w.steps.find((/** @type {any} */ x) => x.id === id), c = el('input', {type: 'checkbox', checked: s?.allow?.includes(id) ?? false}); return [id, el('label', {class: 'check'}, c, el('span', null, `${id}: ${step.tool === 'read_page' ? step.input.url : step.input.provider + ' ' + step.input.model}`))]; }));
  /** @type {Record<string, string>} */
  const values = Object.fromEntries(w.inputs.map((/** @type {string} */ i) => [i, s?.inputs?.[i] ?? '']));
  const inputs = w.inputs.map((/** @type {string} */ i) => { const c = el('textarea', {value: values[i], name: 'flow-' + i, oninput: () => { values[i] = c.value; }}); return field(i, c); });
  const timed = ['once', 'hour', 'day', 'week', 'month'], always = [...timed, 'start', 'file', 'flow'];
  /** @type {[string[], HTMLElement | false][]} */
  const parts = [[['once'], field(t('flowDate'), date)], [['week'], field(t('flowDay'), weekday)], [['month'], field(t('flowMonthDay'), day, t('flowMonthHint'))], [timed, field(t('flowAt'), at)], [['file'], field(t('flowMatch'), match, t('flowMatchHint'))], [['flow'], field(t('flowAfter'), after)], [['flow'], field(t('flowOn'), on)],
    [['file', 'flow'], w.inputs.length > 0 && field(t('flowInto'), into)], [timed, field(t('flowMissed'), missed)], [always, field(t('flowTries'), retries, t('flowTriesHint'))], [always, allow.size > 0 && el('fieldset', null, el('legend', null, t('flowAllow')), ...allow.values(), el('div', {class: 'hint'}, t('flowAllowHint')))]];
  const show = () => { for (const [kinds, node] of parts) if (node) node.hidden = !kinds.includes(every.value); inputs.forEach((/** @type {HTMLElement} */ n, /** @type {number} */ i) => { n.hidden = every.value === 'never' || event(every.value) && into.value === w.inputs[i]; }); };
  show();
  if (await ask({title: w.name, small: false, body: [el('p', {class: 'hint'}, t('flowScheduleHint', {zone})), field(t('flowEvery'), every), ...parts.map(p => p[1]).filter(x => x instanceof Node), ...inputs], actions: [{label: t('cancel'), value: ''}, {label: t('save'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
  const v = every.value, pass = into.value ? {into: into.value} : {};
  await save(v === 'never' ? {schedule: null} : {inputs: Object.fromEntries(Object.entries(values).filter(([k]) => !(event(v) && k === into.value))), missed: missed.value, retries: Number(retries.value), allow: [...allow].filter(([, n]) => /** @type {HTMLInputElement} */ (n.querySelector('input')).checked).map(([id]) => id),
    schedule: v === 'start' ? {event: 'start'} : v === 'file' ? {event: 'file', match: match.value, ...pass} : v === 'flow' ? {event: 'flow', after: after.value, on: on.value, ...pass} : {every: v, at: at.value, timeZone: zone, ...(v === 'once' ? {date: date.value} : v === 'week' ? {weekday: Number(weekday.value)} : v === 'month' ? {day: Number(day.value)} : {})}});
}
/** @param {{act: (work: () => Promise<any>) => Promise<void>, paused: boolean}} context */
export function backgroundPart({act, paused}) {
  const box = el('div', {id: 'background'}, el('div', {class: 'hint'}, t('verifyBusy'))), all = el('input', {type: 'checkbox', id: 'pauseAll', checked: paused, onchange: () => act(() => api('PUT', '/api/automation', {paused: all.checked}))});
  const change = async (/** @type {() => Promise<any>} */ work) => { for (const b of box.querySelectorAll('button, input')) /** @type {HTMLButtonElement} */ (b).disabled = true; try { draw(await work()); } catch (e) { toast(explain(e)); await load(); } };
  const load = () => api('GET', '/api/background').then(draw, e => box.replaceChildren(explain(e)));
  /** @param {any} b */
  function draw(b) {
    if (b.ending) { box.replaceChildren(el('div', {class: 'notice', role: 'status'}, t('bgEnding'))); return; }
    const auto = el('input', {type: 'checkbox', id: 'bgAuto', checked: b.installed ? b.autostart : true, onchange: () => { if (b.installed) void change(() => api('PUT', '/api/background', {autostart: auto.checked})); }}), usable = b.supported || b.installed;
    box.replaceChildren(...[el('div', {class: 'tags'}, el('span', {class: 'tag ' + (b.installed ? 'good' : '')}, t(b.installed ? 'bgOn' : 'bgOff'))), b.reason && el('div', {class: 'hint'}, tCode('err', b.reason)), b.installed && el('div', {class: 'hint'}, b.self ? t('bgSelf', {when: when(b.startedAt)}) : t('bgWindow')), usable && el('label', {class: 'check'}, auto, el('span', null, t('bgAuto'))),
      usable && !b.persistentKeys && el('div', {class: 'notice'}, t('bgKeys')),
      usable && el('div', {class: 'actions'}, !b.installed && el('button', {class: 'btn primary', type: 'button', id: 'bgInstall', onclick: () => change(() => api('PUT', '/api/background', {autostart: auto.checked}))}, t('bgInstall')),
        b.installed && el('button', {class: 'btn', type: 'button', id: 'bgRemove', onclick: async () => { if (await ask({title: t('bgRemove'), body: [t('bgRemoveAsk')], actions: [{label: t('cancel'), value: ''}, {label: t('bgRemove'), value: 'yes', kind: 'danger'}]}) === 'yes') await change(() => api('DELETE', '/api/background')); }}, t('bgRemove')),
        b.self && el('button', {class: 'btn', type: 'button', onclick: () => change(() => api('POST', '/api/background/stop'))}, t('bgStop'))),
      b.log.length > 0 && el('details', null, el('summary', null, t('bgProblems')), ...b.log.map((/** @type {any} */ e) => el('div', {class: 'hint'}, `${when(e.at)} · ${e.code ? tCode('err', e.code) : e.event}`)))].filter(x => x instanceof Node));
  }
  void load();
  return group(t('bgTitle'), t('bgHint'), el('label', {class: 'check'}, all, el('span', null, t('bgPauseAll'))), box);
}
