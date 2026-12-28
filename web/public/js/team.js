// @ts-check
// The task team: draft the steps, change them, approve one price, watch them run.
import {el, ask, toast} from './dom.js';
import {t, currentLang} from './i18n.js';
import {api, stream, explain} from './api.js';
import {state, modelLabel, provider, selected, sameModel} from './state.js';
import {usd, number, seconds, failure} from './format.js';
import {group, field, choose} from './settings.js';
import {renderMarkdown} from './markdown.js';

/** @typedef {{goal: string, tasks: any[], models: Record<string, any>, live: Record<string, any>, result: any, stop: AbortController | null, fallback: boolean, parallel: string, size: string, note: string}} Team */
/** @returns {Team} */
const blank = () => ({goal: '', tasks: [], models: {}, live: {}, result: null, stop: null, fallback: true, parallel: '2', size: 'auto', note: ''});
let team = blank();
export const teamBusy = () => team.stop !== null;
export const stopTeam = () => team.stop?.abort();
export const forgetTeam = () => { stopTeam(); team = blank(); };
const isLocal = (/** @type {string} */ p) => provider(p).local;
const usable = () => selected().filter(m => provider(m.provider).key !== 'missing' && !(state.prefs.localOnly && !isLocal(m.provider)));
const TONE = {done: 'good', reused: 'good', failed: 'bad', skipped: 'warn', stopped: 'warn'};
const roleName = (/** @type {string} */ id) => { const x = team.tasks.find(s => s.id === id); return x ? t('role.' + x.role) : id; };
const problem = (/** @type {unknown} */ e) => explain(e, p => provider(p).label);

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, close: () => void, redraw: () => void}} context */
export function teamTab({hooks, close, redraw}) {
  const mine = team, models = usable(), status = el('div', {class: 'hint', role: 'status'}, mine.note);
  const goal = el('textarea', {id: 'teamGoal', maxlength: 6000, value: mine.goal, oninput: () => { mine.goal = goal.value; }});
  const size = choose(['auto', 'simple', 'standard', 'complex'].map(v => ({value: v, label: t('teamSize.' + v)})), mine.size, {id: 'teamSize', onchange: () => { mine.size = size.value; }});
  const base = () => ({goal: mine.goal, lang: currentLang(), localOnly: state.prefs.localOnly});
  const take = (/** @type {any} */ d) => { Object.assign(mine, {tasks: d.tasks.map((/** @type {any} */ x) => ({id: x.id, role: x.role, instruction: x.instruction, after: x.after, optional: x.optional, level: x.level})), models: d.models, live: {}, result: null, note: ''}); redraw(); };
  const act = async (/** @type {() => Promise<void>} */ work) => {
    if (!mine.goal.trim()) { goal.focus(); return; }
    if (!models.length) { status.textContent = t('judgeNone'); return; }
    for (const b of buttons) b.disabled = true;
    status.textContent = '';
    try { await work(); } catch (e) { status.textContent = mine.note = problem(e); } finally { for (const b of buttons) b.disabled = false; }
  };
  const task = state.prefs.task === 'auto' ? {} : {task: state.prefs.task};
  const buttons = [
    el('button', {class: 'btn primary', type: 'button', onclick: () => act(async () => take(await api('POST', '/api/agents/draft', {goal: mine.goal, lang: currentLang(), models, ...task, difficulty: mine.size})))}, t('teamDraft')),
    el('button', {class: 'btn', type: 'button', onclick: () => act(async () => {
      const m = models[0], consent = isLocal(m.provider) ? undefined : await hooks.consentFor([m.provider]);
      if (consent === null) { status.textContent = t('consentDenied'); return; }
      const body = {...base(), models, ...task, planner: m, ...(consent ? {consent} : {})}, plan = await api('POST', '/api/agents/planner/plan', body);
      if (!isLocal(m.provider) && await ask({title: t('teamPlanner'), body: [t('teamPlannerConfirm', {model: modelLabel(m), cost: usd(plan.estimatedUsd)})], actions: [{label: t('cancel'), value: ''}, {label: t('planSend'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      status.textContent = t('verifyBusy');
      const out = await api('POST', '/api/agents/planner', {...body, planId: plan.planId});
      await hooks.refresh().catch(() => {});
      if (out.draft) take(out.draft); else status.textContent = t('teamPlannerFailed', {why: out.error ?? out.status});
    })}, t('teamPlanner')),
  ];
  const nodes = [group(t('tabTeam'), t('teamIntro'), field(t('teamGoal'), goal), field(t('teamSize'), size), el('div', {class: 'actions'}, ...buttons), status)];
  if (mine.tasks.length) nodes.push(stepsView());
  if (mine.result) nodes.push(resultView(mine.result));
  return nodes;

  function stepsView() {
    const busy = mine.stop !== null, rows = mine.tasks.map(x => {
      const chosen = mine.models[x.id], live = mine.live[x.id], options = [...models, ...(models.some(m => sameModel(m, chosen)) ? [] : [chosen])];
      const pick = choose(options.map((m, i) => ({value: String(i), label: modelLabel(m)})), String(options.findIndex(m => sameModel(m, chosen))), {'aria-label': t('teamModel', {role: t('role.' + x.role)}), disabled: busy, onchange: () => { const m = options[Number(pick.value)]; mine.models[x.id] = {...chosen, provider: m.provider, model: m.model, reason: 'user', ...(chosen.fallback && sameModel(chosen.fallback, m) ? {fallback: {provider: chosen.provider, model: chosen.model}} : {})}; redraw(); }});
      const text = el('textarea', {value: x.instruction, maxlength: 1200, readOnly: busy, 'aria-label': t('teamInstruction', {role: t('role.' + x.role)}), oninput: () => { x.instruction = text.value; }});
      return el('div', {class: 'team-row', dataset: {step: x.id}}, el('div', {class: 'team-head'}, el('strong', null, `${x.level}. ${t('role.' + x.role)}`), el('span', {class: 'tag ' + (TONE[/** @type {'done'} */ (live?.status)] ?? '')}, t('step.' + (live?.status ?? 'waiting'))), pick,
        !busy && mine.tasks.length > 1 && (x.role !== 'implementer' || mine.tasks.filter(o => o.role === 'implementer').length > 1) && el('button', {class: 'link-btn', type: 'button', 'aria-label': `${t('teamRemove')}: ${t('role.' + x.role)} ${x.level}`, onclick: () => {
          // Whoever waited for this step now waits for what it waited for.
          mine.tasks = mine.tasks.filter(o => o !== x).map(o => ({...o, after: [...new Set(o.after.flatMap((/** @type {string} */ a) => a === x.id ? x.after : [a]))]}));
          delete mine.models[x.id];
          redraw();
        }}, t('teamRemove'))), text, el('div', {class: 'hint'}, t('assign.' + chosen.reason)));
    });
    const fallback = el('input', {type: 'checkbox', checked: mine.fallback, disabled: busy, onchange: () => { mine.fallback = fallback.checked; }});
    const parallel = choose(['1', '2', '3', '4'].map(v => ({value: v, label: v})), mine.parallel, {disabled: busy, onchange: () => { mine.parallel = parallel.value; }});
    return group(t('teamSteps'), t('teamStepsHint'), el('div', null, ...rows), el('label', {class: 'check'}, fallback, el('span', null, t('teamFallback'))), field(t('teamParallel'), parallel),
      el('div', {class: 'actions'}, busy ? el('button', {class: 'btn danger', type: 'button', id: 'teamStop', onclick: stopTeam}, t('teamStop')) : el('button', {class: 'btn primary', type: 'button', id: 'teamRun', onclick: () => start([])}, t('teamRun'))));
  }
  /** @param {any[]} resume finished steps of an earlier run */
  async function start(resume) {
    const ids = new Set(mine.tasks.map(x => x.id)), chosen = Object.fromEntries(Object.entries(mine.models).filter(([id]) => ids.has(id)).map(([id, m]) => [id, {provider: m.provider, model: m.model, ...(mine.fallback && m.fallback && !(state.prefs.localOnly && !isLocal(m.fallback.provider)) ? {fallback: m.fallback} : {})}]));
    const cloud = [...new Set(Object.values(chosen).flatMap(m => [m.provider, ...(m.fallback ? [m.fallback.provider] : [])]).filter(p => !isLocal(p)))];
    try {
      const consent = cloud.length ? await hooks.consentFor(cloud) : undefined;
      if (consent === null) { status.textContent = t('consentDenied'); return; }
      const body = {...base(), tasks: mine.tasks.map(({level: _level, ...x}) => x), models: chosen, maxTokens: state.prefs.maxTokens, maxParallel: Number(mine.parallel), ...(resume.length ? {resume} : {}), ...(consent ? {consent} : {})}, plan = await api('POST', '/api/agents/plan', body);
      if (await ask({title: t('teamRun'), body: [el('p', null, t('teamConfirm', {calls: plan.reserved.calls, tokens: number(plan.reserved.tokens), expected: usd(plan.reserved.expectedUsd), cost: usd(plan.reserved.estimatedUsd)})), cloud.length > 0 && el('p', {class: 'hint'}, t('teamHandoff', {providers: cloud.map(p => provider(p).label).join(', ')}))].filter(x => x instanceof Node), actions: [{label: t('cancel'), value: ''}, {label: t('teamRun'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      mine.stop = new AbortController();
      Object.assign(mine, {live: Object.fromEntries(resume.map(r => [r.id, {status: 'reused'}])), result: null, note: ''});
      redraw();
      const shown = (/** @type {any} */ e) => {
        mine.live[e.id] = e;
        const tag = document.querySelector(`#workspaceDialog [data-step="${CSS.escape(e.id)}"] .tag`);
        if (tag) { tag.textContent = t('step.' + e.status); tag.className = 'tag ' + (TONE[/** @type {'done'} */ (e.status)] ?? ''); }
      };
      const out = await stream('/api/agents', {...body, planId: plan.planId}, shown, {signal: mine.stop.signal});
      mine.result = out;
      for (const r of out.tasks) mine.live[r.id] = r;
    } catch (e) { mine.note = problem(e); for (const x of Object.values(mine.live)) if (['running', 'fallback'].includes(x.status)) x.status = 'stopped'; } finally {
      mine.stop = null;
      if (team === mine) { redraw(); await hooks.refresh().catch(() => {}); }
    }
  }
  /** @param {any} r */
  function resultView(r) {
    const final = r.tasks.find((/** @type {any} */ x) => x.id === r.finalTaskId), cost = (/** @type {number | null} */ v) => v === null ? t('unknown') : usd(v);
    return group(t('teamResult'), null, el('div', {class: 'notice' + (r.status === 'completed' ? '' : ' warn'), role: 'status'}, t('team.' + r.status)), r.result && el('div', {class: 'bubble'}, renderMarkdown(r.result)),
      el('div', {class: 'hint'}, t('teamTotals', {calls: r.totals.calls, tokens: number(r.totals.inputTokens + r.totals.outputTokens), time: t('sec', {v: seconds(r.totals.durationMs)}), cost: cost(r.totals.observedUsd)})), r.result && el('div', {class: 'hint'}, t('teamNotTruth')),
      el('div', {class: 'actions'}, r.result && el('button', {class: 'btn primary', type: 'button', id: 'teamToChat', onclick: () => { if (hooks.addAnswer(mine.goal, r.result, final)) { close(); toast(t('saved')); } }}, t('teamToChat')),
        r.resumable && el('button', {class: 'btn', type: 'button', id: 'teamContinue', onclick: () => start(r.tasks.filter((/** @type {any} */ x) => x.text).map((/** @type {any} */ x) => ({id: x.id, key: x.key, text: x.text, provider: x.provider, model: x.model})))}, t('teamContinue'))),
      el('h4', null, t('teamWho')), ...r.tasks.map((/** @type {any} */ x) => el('details', {class: 'fold'}, el('summary', null, `${t('role.' + x.role)} · ${t('step.' + x.status)}${x.model ? ' · ' + modelLabel(x) : ''} · ${t('sec', {v: seconds(x.durationMs)})} · ${cost(x.cost.observedUsd)}`),
        el('div', {class: 'fold-body'}, el('div', {class: 'hint'}, x.usedBy.length ? t('teamUsedBy', {who: x.usedBy.map(roleName).join(', ')}) : x.text ? t('teamUnused') : ''), x.missing.length > 0 && el('div', {class: 'hint'}, t('teamMissing', {who: x.missing.map(roleName).join(', ')})),
          ...x.attempts.filter((/** @type {any} */ a) => a.error).map((/** @type {any} */ a) => el('div', {class: 'problem'}, `${modelLabel(a)}: ${failure({status: 'error', error: a.error})}`)), x.text && el('div', {class: 'bubble'}, renderMarkdown(x.text))))));
  }
}
