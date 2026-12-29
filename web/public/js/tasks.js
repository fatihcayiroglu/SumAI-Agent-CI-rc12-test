// @ts-check
// Tasks in which a model chooses its tools: from the chat, or with all settings in the workspace.
import {el, ask, toast} from './dom.js';
import {t, tCode, has, currentLang} from './i18n.js';
import {api, stream, explain, ApiError} from './api.js';
import {state, savePrefs, usableModels, modelLabel, provider, selected, sameModel, keyOf} from './state.js';
import {group, field, choose} from './settings.js';
import {usd, number, seconds, when} from './format.js';
import {renderMarkdown} from './markdown.js';
import {toolName, resultView} from './tools.js';

const START = ['calculate', 'table', 'json', 'text', 'compare', 'code_check', 'code_run', 'check_claim', 'find_sources', 'read_page'], TONE = {done: 'good', completed: 'good', failed: 'bad', stopped: 'warn', waiting_approval: 'warn'};
const blank = () => ({question: '', open: '', note: '', stop: /** @type {AbortController | null} */ (null), agreedUsd: 0});
let kept = blank();
export const taskBusy = () => kept.stop !== null;
export const stopTask = () => kept.stop?.abort();
export const forgetTasks = () => { stopTask(); kept = blank(); };
const list = (/** @type {string} */ s) => s.split(/[\s,]+/).filter(Boolean);
/** @param {any[]} tools every tool of this user */
const chosenTools = tools => { const want = state.prefs.taskTools ? list(state.prefs.taskTools) : START; return tools.filter(x => x.permission !== 'off' && want.includes(x.id) && !(state.prefs.localOnly && ['network', 'paid'].includes(x.risk))).map(x => x.id); };
const site = (/** @type {string} */ s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

/** What one call did, for the person. @param {any} c @param {any[]} tools */
function callView(c, tools) {
  const said = c.input === null ? t('toolHidden') : typeof c.input === 'object' ? Object.entries(c.input).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n') : '';
  return el('details', {class: 'fold call', dataset: {call: c.call}}, el('summary', null, `${c.helper ? t('taskHelper') + ' · ' : ''}${callName(c.tool, tools)} · ${t('step.' + (c.status === 'waiting' ? 'waiting' : c.status))}${c.ms ? ' · ' + t('sec', {v: seconds(c.ms)}) : ''}`),
    el('div', {class: 'fold-body'}, said && el('pre', {class: 'tool-text', tabIndex: 0}, said), c.error && el('div', {class: 'problem'}, tCode('err', c.error) + (c.detail ? ` (${c.detail})` : '')), c.text !== null && resultView(c.text, c)));
}
const callName = (/** @type {string} */ id, /** @type {any[]} */ tools) => has('tool.' + id) ? t('tool.' + id) : toolName(id, tools);
/** Every call of a task with its result. @param {any} run @param {any[]} [tools] */
export const callsView = (run, tools = []) => run.calls.length ? el('details', {class: 'fold', dataset: {calls: String(run.calls.length)}}, el('summary', null, t('taskCalls', {n: run.calls.length})), el('div', {class: 'fold-body'}, el('div', {class: 'hint'}, t('taskCallsHint')), ...run.calls.map((/** @type {any} */ c) => callView(c, tools)))) : el('div', {class: 'hint'}, t('taskNoCalls'));

/** Shows all waiting calls exactly as they would run. @param {any} plan @param {any[]} tools @returns {Promise<Record<string, string> | null>} */
async function decide(plan, tools) {
  /** @type {Record<string, string>} */
  const answers = Object.fromEntries(plan.calls.map((/** @type {any} */ c) => [c.call, 'no']));
  const rows = plan.calls.map((/** @type {any} */ c) => {
    const yes = el('input', {type: 'checkbox', disabled: Boolean(c.problem), dataset: {allow: c.call}, onchange: () => { answers[c.call] = yes.checked ? 'yes' : 'no'; }});
    const shown = Object.entries(c.input).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n\n');
    return el('div', {class: 'team-row'}, el('label', {class: 'check'}, yes, el('strong', null, callName(c.tool, tools))), el('div', {class: 'hint'}, t('toolRisk.' + c.risk)),
      c.problem && el('div', {class: 'notice bad'}, tCode('err', c.problem)), c.host && el('div', null, t('toolGoesTo', {host: c.host})), c.provider && el('div', null, `${modelLabel(c)} · ${c.sends ? t('toolCost', {cost: usd(c.estimatedUsd)}) : t('toolFreeLocal')}`),
      c.description && el('div', {class: 'hint'}, t('toolSays', {text: c.description})), c.unrestrictedNetwork && el('div', null, t('toolCodeNetwork')), c.uncertain && el('div', {class: 'notice bad'}, t('toolUncertain')), shown && el('pre', {class: 'tool-text', tabIndex: 0}, shown));
  });
  const said = await ask({title: t('taskAsk', {n: plan.calls.length}), small: false, body: [el('p', {class: 'hint'}, t('taskAskHint')), ...rows], actions: [{label: t('taskStop'), value: ''}, {label: t('taskNone'), value: 'none'}, {label: t('taskAllow'), value: 'go', kind: 'primary'}]});
  if (!said) return null;
  return said === 'go' ? answers : Object.fromEntries(Object.keys(answers).map(k => [k, 'no']));
}
/** Goes on until the task ends or the person leaves a question open. @param {any} run @param {any[]} tools @param {(e: any) => void} progress @param {AbortSignal} signal */
async function follow(run, tools, progress, signal) {
  while (run.status === 'waiting_approval') {
    const plan = await api('POST', `/api/tasks/${run.id}/approval`), answers = await decide(plan, tools);
    if (!answers) { await api('POST', `/api/tasks/${run.id}/stop`); return api('GET', '/api/tasks/' + run.id); }
    run = await stream(`/api/tasks/${run.id}/decide`, {planId: plan.planId, answers}, progress, {signal});
  }
  return run;
}
const earlier = () => {
  let text = '';
  for (const m of [...state.history].reverse().slice(0, 8)) { const line = `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 1500)}\n`; if (text.length + line.length > 6000) break; text = line + text; }
  return text;
};
/** @param {{question: string, mode: string, model: import('./state.js').Model, chat: boolean, tools?: string[], hosts?: string[]}} o @param {any} hooks @param {AbortSignal} signal @param {(e: any) => void} progress @param {() => void} [begin] */
async function run({question, mode, model, chat, tools, hosts}, hooks, signal, progress, begin = () => {}) {
  const {prefs} = state, d = await api('GET', '/api/tools', undefined, {signal}), cloud = !provider(model.provider).local;
  const consent = cloud ? await hooks.consentFor([model.provider]) : undefined;
  if (consent === null) throw new ApiError('cloud_consent_required', 0);
  const history = chat ? earlier() : '';
  const body = {question, lang: currentLang(), mode, model, tools: tools ? tools.filter(id => d.tools.some((/** @type {any} */ x) => x.id === id && x.permission !== 'off')) : chosenTools(d.tools), hosts: prefs.localOnly ? [] : hosts ?? list(prefs.taskHosts).map(site), helpers: prefs.taskHelpers, limits: {rounds: Number(prefs.taskRounds)}, maxTokens: Math.max(256, prefs.maxTokens), localOnly: prefs.localOnly, ...(history ? {history} : {}), ...(consent ? {consent} : {})};
  const plan = await api('POST', '/api/tasks/plan', body, {signal});
  // The price of a task is several calls, so it is agreed to once; again only when it could be higher.
  if (cloud && (prefs.confirmCost || plan.estimatedUsd > kept.agreedUsd)) {
    if (await ask({title: t('tabTask'), body: [el('p', null, t('taskPrice', {model: modelLabel(model), calls: plan.cloudCalls, cost: usd(plan.estimatedUsd)})), el('p', {class: 'hint'}, t(mode === 'auto' ? 'taskAutoHint' : 'taskAskEach')), body.hosts.length > 0 && el('p', {class: 'hint'}, t('taskSites', {hosts: body.hosts.join(', ')}))].filter(x => x instanceof Node), actions: [{label: t('cancel'), value: ''}, {label: t('taskStart'), value: 'yes', kind: 'primary'}]}) !== 'yes') throw new ApiError('cancelled', 0);
    kept.agreedUsd = Math.max(kept.agreedUsd, plan.estimatedUsd);
  }
  begin();
  return follow(await stream('/api/tasks', {...body, planId: plan.planId}, progress, {signal}), d.tools, progress, signal);
}
const line = (/** @type {any} */ e) => e.round ? t('taskRound', {n: e.round}) : e.call ? `${callName(e.tool, [])}: ${t('step.' + e.status)}` : '';
/** A chat question answered with tools. @param {string} question @param {AbortSignal} signal @param {() => void} begin @param {any} hooks */
export async function sendTask(question, signal, begin, hooks) {
  const usable = usableModels(), model = selected().find(m => usable.some(u => sameModel(u, m))) ?? usable[0];
  if (!model) throw new ApiError('missing_api_key', 0);
  const out = await run({question, mode: state.prefs.toolMode, model, chat: true}, hooks, signal, e => { const s = document.getElementById('typingText'); if (s) s.textContent = line(e); }, begin);
  const done = out.status === 'completed', {used} = out, usdValue = used.uncertainCost ? null : used.costUsd;
  return {task: out, status: done ? 'ok' : 'failed', error: out.reason, answer: done ? {provider: model.provider, model: model.model, text: out.answer} : null, latencyMs: used.ms, inputTokens: null, outputTokens: used.outputTokens, completion: out.truncated ? 'truncated' : 'complete', local: provider(model.provider).local, cost: {observedUsd: provider(model.provider).local ? 0 : usdValue, estimatedUsd: used.costUsd}};
}

/** A model looks for pages itself. Pages of the two indexes open without a question; every other page is asked about.
 * What it says is not taken as checked: only the addresses it read go on to the check.
 * @param {string} question @param {string[]} claims @param {import('./state.js').Model} model @param {any} hooks @param {(text: string) => void} progress */
export async function researchTask(question, claims, model, hooks, progress) {
  const lang = currentLang(), hosts = [...new Set([lang + '.wikipedia.org', 'en.wikipedia.org', 'api.crossref.org'])];
  if (await ask({title: t('researchRun'), body: [t('researchAsk', {hosts: hosts.join(', '), model: modelLabel(model)})], actions: [{label: t('cancel'), value: ''}, {label: t('sourcesAllow'), value: 'yes', kind: 'primary'}]}) !== 'yes') return null;
  const asked = `${t('researchPrompt')}\n\n${question.slice(0, 2000)}\n\n${claims.slice(0, 12).map((c, i) => `${i + 1}. ${c.slice(0, 400)}`).join('\n')}`, stop = new AbortController();
  const out = await run({question: asked, mode: 'auto', model, chat: false, tools: ['find_sources', 'read_page', 'check_claim'], hosts}, hooks, stop.signal, e => progress(line(e)));
  return {run: out, pages: [...new Set(out.calls.filter((/** @type {any} */ c) => c.tool === 'read_page' && c.status === 'done').map((/** @type {any} */ c) => c.input?.url).filter(Boolean))]};
}

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, close: () => void, redraw: () => void}} context */
export async function taskTab({hooks, close, redraw}) {
  /** @type {any} */
  let d;
  /** @type {any} */
  let mine;
  try { [d, mine] = await Promise.all([api('GET', '/api/tools'), api('GET', '/api/tasks')]); } catch (e) { return [el('div', {class: 'notice bad', role: 'alert'}, explain(e))]; }
  const {prefs} = state, models = usableModels(), busy = taskBusy(), status = el('div', {class: 'hint', role: 'status', id: 'taskStatus'}, kept.note);
  const save = (/** @type {Record<string, any>} */ x) => { Object.assign(prefs, x); savePrefs(); };
  const progress = (/** @type {any} */ e) => { const s = document.getElementById('taskStatus'); if (s) s.textContent = line(e); };
  const work = async (/** @type {(signal: AbortSignal) => Promise<any>} */ f) => {
    const me = kept, stop = me.stop = new AbortController();
    me.note = t('verifyBusy');
    redraw();
    try { const out = await f(stop.signal); me.open = out.id; me.note = t('run.' + out.status) + (out.reason ? ': ' + tCode('err', out.reason) : ''); if (out.status === 'completed') me.question = ''; } catch (e) { me.note = explain(e, p => provider(p).label); } finally { me.stop = null; if (me === kept) { redraw(); await hooks.refresh().catch(() => {}); } }
  };
  const act = async (/** @type {() => Promise<any>} */ f) => { try { await f(); } catch (e) { toast(explain(e)); } redraw(); };
  return [form(), toolPart(), listPart()];

  function form() {
    const q = el('textarea', {id: 'taskQuestion', maxlength: 8000, value: kept.question, disabled: busy, oninput: () => { kept.question = q.value; }});
    const pick = choose(models.map(m => ({value: keyOf(m), label: modelLabel(m)})), keyOf(selected().find(m => models.some(u => sameModel(u, m))) ?? models[0] ?? {provider: '', model: ''}), {id: 'taskModel', disabled: busy});
    const mode = choose(['ask', 'auto'].map(v => ({value: v, label: t('taskMode.' + v)})), prefs.toolMode === 'auto' ? 'auto' : 'ask', {id: 'taskMode', disabled: busy});
    return group(t('tabTask'), t('taskIntro'), field(t('taskQuestion'), q), field(t('toolField.model'), pick), field(t('taskModeLabel'), mode, t('taskModeHint')), status, el('div', {class: 'actions'}, busy ? el('button', {class: 'btn danger', type: 'button', id: 'taskStop', onclick: stopTask}, t('teamStop'))
      : el('button', {class: 'btn primary', type: 'button', id: 'taskRun', disabled: !models.length, onclick: () => { const m = models.find(x => keyOf(x) === pick.value); if (!q.value.trim() || !m) { q.focus(); return; } const chosenMode = mode.value; work(signal => run({question: q.value, mode: chosenMode, model: m, chat: false}, hooks, signal, progress)); }}, t('taskStart'))), !models.length && el('div', {class: 'hint'}, t('judgeNone')));
  }
  function toolPart() {
    const on = new Set(chosenTools(d.tools)), hosts = el('input', {type: 'text', id: 'taskHosts', value: prefs.taskHosts, placeholder: 'tr.wikipedia.org', disabled: busy, onchange: () => save({taskHosts: hosts.value})});
    const helpers = el('input', {type: 'checkbox', id: 'taskHelpers', checked: prefs.taskHelpers, disabled: busy, onchange: () => save({taskHelpers: helpers.checked})});
    const rounds = choose(['2', '4', '6', '9', '12'].map(v => ({value: v, label: v})), prefs.taskRounds, {id: 'taskRounds', disabled: busy, onchange: () => save({taskRounds: rounds.value})});
    return group(t('taskTools'), t('taskToolsHint'), ...d.tools.filter((/** @type {any} */ x) => x.permission !== 'off').map((/** @type {any} */ x) => {
      const c = el('input', {type: 'checkbox', checked: on.has(x.id), disabled: busy || prefs.localOnly && ['network', 'paid'].includes(x.risk), dataset: {offer: x.id}, onchange: () => { if (c.checked) on.add(x.id); else on.delete(x.id); save({taskTools: [...on].join(' ') || '-'}); }});
      return el('label', {class: 'check'}, c, el('span', null, callName(x.id, d.tools), ' ', el('span', {class: 'hint'}, t('toolRisk.' + x.risk))));
    }), field(`${t('taskHosts')} (${t('optional')})`, hosts, t('taskHostsHint')), field(t('taskRounds'), rounds, t('taskRoundsHint')), el('label', {class: 'check'}, helpers, el('span', null, t('taskHelpers'))));
  }
  function listPart() {
    return group(t('taskList'), null, ...mine.tasks.map((/** @type {any} */ r) => el('div', {class: 'note', dataset: {task: r.id}}, el('div', {class: 'tags'}, el('span', {class: 'tag ' + (TONE[/** @type {'done'} */ (r.status)] ?? '')}, t('run.' + (r.active ? 'running' : r.status)))), el('div', {class: 'note-text'}, r.question),
      el('div', {class: 'hint'}, [when(r.startedAt), modelLabel(r.model), t('taskUsed', {rounds: r.used.rounds, calls: r.used.calls}), r.used.costUsd ? (r.used.uncertainCost ? '≤ ' : '') + usd(r.used.costUsd) : '', r.reason ? tCode('err', r.reason) : ''].filter(Boolean).join(' · ')),
      el('div', {class: 'note-actions'}, r.status === 'waiting_approval' && el('button', {class: 'link-btn', type: 'button', disabled: busy, dataset: {act: 'review'}, onclick: () => work(signal => follow(r, d.tools, progress, signal))}, t('flowReview')),
        (r.active || r.status === 'waiting_approval') && el('button', {class: 'link-btn danger', type: 'button', dataset: {act: 'stop'}, onclick: () => act(() => api('POST', `/api/tasks/${r.id}/stop`))}, t('teamStop')),
        !r.active && ['failed', 'stopped'].includes(r.status) && r.used.rounds < mine.limits.rounds && el('button', {class: 'link-btn', type: 'button', disabled: busy, dataset: {act: 'more'}, onclick: () => work(signal => more(r, signal))}, t('flowContinue')),
        el('button', {class: 'link-btn', type: 'button', 'aria-expanded': String(kept.open === r.id), onclick: () => { kept.open = kept.open === r.id ? '' : r.id; redraw(); }}, t(kept.open === r.id ? 'flowHide' : 'flowShow')),
        !r.active && el('button', {class: 'link-btn danger', type: 'button', onclick: () => act(() => api('DELETE', '/api/tasks/' + r.id))}, t('delete'))), kept.open === r.id && details(r.id))), !mine.tasks.length && el('div', {class: 'hint'}, t('taskEmpty')));
  }
  async function more(/** @type {any} */ r, /** @type {AbortSignal} */ signal) {
    const plan = await api('POST', `/api/tasks/${r.id}/more/plan`);
    if (!provider(r.model.provider).local && await ask({title: t('flowContinue'), body: [t('taskMore', {calls: plan.rounds, cost: usd(plan.estimatedUsd)}), ...(plan.uncertain ? [el('p', {class: 'notice bad'}, t('taskMoreUncertain'))] : [])], actions: [{label: t('cancel'), value: ''}, {label: t('flowContinue'), value: 'yes', kind: 'primary'}]}) !== 'yes') throw new ApiError('cancelled', 0);
    return follow(await stream(`/api/tasks/${r.id}/more`, {planId: plan.planId}, progress, {signal}), d.tools, progress, signal);
  }
  function details(/** @type {string} */ id) {
    const box = el('div', {class: 'run-steps'});
    api('GET', '/api/tasks/' + id).then(r => box.replaceChildren(...[r.answer && el('div', {class: 'bubble'}, renderMarkdown(r.answer)), r.answer && el('div', {class: 'hint'}, t('teamNotTruth')), el('div', {class: 'hint'}, `${t('mTokens')}: ${number(r.used.outputTokens)} · ${t('sec', {v: seconds(r.used.ms)})}`), callsView(r, d.tools),
      r.answer && el('div', {class: 'actions'}, el('button', {class: 'btn', type: 'button', id: 'taskToChat', onclick: () => { if (hooks.addAnswer(r.question, r.answer, r.model)) { close(); toast(t('saved')); } }}, t('teamToChat')))].filter(x => x instanceof Node)), e => box.replaceChildren(explain(e)));
    return box;
  }
}
