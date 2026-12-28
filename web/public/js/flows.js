// @ts-check
// Workflows: a fixed list of tool steps that can be saved, repeated, timed, stopped and continued.
import {el, ask, toast} from './dom.js';
import {t, tCode, currentLang} from './i18n.js';
import {api, stream, explain, ApiError} from './api.js';
import {group, field, choose} from './settings.js';
import {seconds, when} from './format.js';
import {toolName, toolProblem, toolFields, approve, resultView} from './tools.js';

/** @typedef {{id: string | null, name: string, inputs: string, localOnly: boolean, steps: {id: string, tool: string, input: Record<string, any>, onError: string, retries: number}[]}} Draft */
const blank = () => ({edit: /** @type {Draft | null} */ (null), open: '', note: '', busy: false});
let kept = blank();
export const forgetFlows = () => { kept = blank(); };
const TONE = {done: 'good', completed: 'good', failed: 'bad', missed: 'warn', waiting_approval: 'warn', skipped: 'warn'};
const copyOf = (/** @type {any} */ w) => ({name: w.name, inputs: w.inputs, localOnly: w.localOnly, steps: w.steps});

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, redraw: () => void}} context */
export async function flowsTab({hooks, redraw}) {
  /** @type {any} */
  let d;
  try { d = await api('GET', '/api/tools'); } catch (e) { return [el('div', {class: 'notice bad', role: 'alert'}, toolProblem(e))]; }
  const status = el('div', {class: 'hint', role: 'status', id: 'flowStatus'}, kept.note), usable = d.tools.filter((/** @type {any} */ x) => x.permission !== 'off');
  const act = async (/** @type {() => Promise<any>} */ work) => { kept.note = ''; try { await work(); } catch (e) { kept.note = toolProblem(e); toast(kept.note); } redraw(); };
  if (kept.edit) return editor(kept.edit);
  return [listPart(), runsPart()];

  /** Follows a run and asks at each step that needs it, until it ends or the person declines. @param {() => Promise<any>} first */
  async function follow(first) {
    const mine = kept;
    mine.busy = true;
    mine.note = t('verifyBusy');
    redraw();
    try {
      let run = await first();
      while (run.status === 'waiting_approval' && mine === kept) {
        const plan = await api('POST', `/api/runs/${run.id}/approval`);
        if (!await approve(plan, plan.input, d.tools)) break;
        run = await stream(`/api/runs/${run.id}/approve`, {planId: plan.planId}, progress);
      }
      mine.open = run.id;
      mine.note = t('run.' + run.status) + (run.reason ? ': ' + tCode('err', run.reason) : '');
      await hooks.refresh().catch(() => {});
    } catch (e) { mine.note = explain(e); } finally { mine.busy = false; if (mine === kept) redraw(); }
  }
  /** @param {any} e */
  function progress(e) { if (e.id) { const s = document.getElementById('flowStatus'); if (s) s.textContent = `${e.id}: ${t('step.' + e.status)}`; } }
  function listPart() {
    const add = (/** @type {Draft} */ x) => { kept.edit = x; kept.note = ''; redraw(); }, full = d.workflows.length >= d.limits.workflows;
    return group(t('tabFlows'), t('flowIntro'), ...d.workflows.map((/** @type {any} */ w) => el('div', {class: 'note', dataset: {flow: w.id}}, el('div', {class: 'note-text'}, el('strong', null, w.name)), el('div', {class: 'hint'}, w.steps.map((/** @type {any} */ s) => toolName(s.tool, d.tools)).join(' → ')),
      w.schedule && el('div', {class: 'hint'}, w.schedule.paused ? t('flowPaused') : t('flowNext', {when: when(new Date(w.schedule.nextAt).toISOString())})),
      el('div', {class: 'note-actions'}, el('button', {class: 'link-btn', type: 'button', disabled: kept.busy, dataset: {act: 'run'}, onclick: () => start(w)}, t('flowRun')), el('button', {class: 'link-btn', type: 'button', onclick: () => add({...structuredClone(copyOf(w)), id: w.id, inputs: w.inputs.join(', ')})}, t('memEdit')),
        el('button', {class: 'link-btn', type: 'button', dataset: {act: 'time'}, onclick: () => timetable(w)}, t('flowSchedule')), el('button', {class: 'link-btn', type: 'button', onclick: () => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(copyOf(w), null, 2)], {type: 'application/json'})), a = el('a', {href: url, download: 'sumai-workflow.json'});
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        }}, t('memExport')), el('button', {class: 'link-btn danger', type: 'button', onclick: async () => { if (await ask({title: t('delete'), body: [t('flowDeleteAsk', {name: w.name})], actions: [{label: t('cancel'), value: ''}, {label: t('delete'), value: 'yes', kind: 'danger'}]}) === 'yes') await act(() => api('DELETE', '/api/workflows/' + w.id)); }}, t('delete'))))),
    !d.workflows.length && el('div', {class: 'hint'}, t('flowEmpty')), status, el('div', {class: 'actions'}, el('button', {class: 'btn primary', type: 'button', id: 'flowNew', disabled: full, onclick: () => add({id: null, name: '', inputs: '', localOnly: false, steps: [step([])]})}, t('flowNew')),
      el('button', {class: 'btn', type: 'button', id: 'flowExample', disabled: full, onclick: () => add({id: null, name: t('flowExampleName'), inputs: currentLang() === 'tr' ? 'tablo' : 'table', localOnly: false, steps: [
        {id: 'step1', tool: 'table', input: {text: currentLang() === 'tr' ? '{{input.tablo}}' : '{{input.table}}', output: 'summary'}, onError: 'stop', retries: 0}, {id: 'step2', tool: 'ask_model', input: {prompt: t('flowExamplePrompt') + '\n\n{{step1}}'}, onError: 'stop', retries: 0}]})}, t('flowExample')),
      el('button', {class: 'btn', type: 'button', disabled: full, onclick: () => {
        const file = el('input', {type: 'file', accept: '.json,application/json', onchange: () => act(async () => {
          const f = file.files?.[0];
          if (!f) return;
          let data;
          try { data = f.size > 1_500_000 ? null : JSON.parse(await f.text()); } catch { data = null; }
          if (!data || typeof data !== 'object') throw new ApiError('invalid_workflow', 0);
          await api('POST', '/api/workflows', data);
        })});
        file.click();
      }}, t('memImport'))));
  }
  /** Asks for the inputs of a workflow. @param {any} w @param {any} [before] @param {(Node | string)[]} [more] @returns {Promise<any>} */
  async function inputsOf(w, before = {}, more = []) {
    /** @type {Record<string, string>} */
    const values = Object.fromEntries(w.inputs.map((/** @type {string} */ i) => [i, before[i] ?? '']));
    if (!w.inputs.length && !more.length) return values;
    const nodes = w.inputs.map((/** @type {string} */ i) => { const c = el('textarea', {value: values[i], name: 'flow-' + i, oninput: () => { values[i] = c.value; }}); return field(i, c); });
    return await ask({title: w.name, body: [...more, ...nodes], small: false, actions: [{label: t('cancel'), value: ''}, {label: t(more.length ? 'save' : 'flowRun'), value: 'yes', kind: 'primary'}]}) === 'yes' ? values : null;
  }
  async function start(/** @type {any} */ w) {
    const inputs = await inputsOf(w);
    if (inputs) await follow(() => stream(`/api/workflows/${w.id}/runs`, {inputs}, progress));
  }
  async function timetable(/** @type {any} */ w) {
    const s = w.schedule, every = choose([{value: '', label: t('every.never')}, ...['hour', 'day', 'week'].map(v => ({value: v, label: t('every.' + v)}))], s?.every ?? '', {id: 'flowEvery', onchange: () => show()});
    const at = el('input', {type: 'time', value: s?.at ?? '09:00', required: true}), names = new Intl.DateTimeFormat(currentLang(), {weekday: 'long', timeZone: 'UTC'});
    const day = choose([1, 2, 3, 4, 5, 6, 7].map(n => ({value: String(n), label: names.format(Date.UTC(2024, 0, n))})), String(s?.weekday ?? 1)), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const atField = field(t('flowAt'), at), dayField = field(t('flowDay'), day);
    const show = () => { atField.hidden = !every.value; dayField.hidden = every.value !== 'week'; };
    show();
    const inputs = await inputsOf(w, s?.inputs, [el('p', {class: 'hint'}, t('flowScheduleHint', {zone})), field(t('flowEvery'), every), atField, dayField]);
    if (inputs) await act(() => api('PUT', `/api/workflows/${w.id}/schedule`, every.value ? {schedule: {every: every.value, at: at.value, timeZone: zone, ...(every.value === 'week' ? {weekday: Number(day.value)} : {})}, inputs} : {schedule: null}));
  }
  function runsPart() {
    return group(t('flowRuns'), null, ...d.runs.map((/** @type {any} */ r) => el('div', {class: 'note', dataset: {run: r.id}}, el('div', {class: 'tags'}, el('span', {class: 'tag ' + (TONE[/** @type {'done'} */ (r.status)] ?? '')}, t('run.' + (r.active ? 'running' : r.status))), el('strong', null, r.name)),
      el('div', {class: 'hint'}, [when(r.startedAt), t(r.by === 'schedule' ? 'flowBySchedule' : 'flowByYou'), r.reason ? tCode('err', r.reason) : ''].filter(Boolean).join(' · ')), r.waiting && el('div', {class: 'hint'}, t('flowWaits', {tool: toolName(r.waiting.tool, d.tools)})),
      el('div', {class: 'note-actions'}, r.status === 'waiting_approval' && el('button', {class: 'link-btn', type: 'button', disabled: kept.busy, dataset: {act: 'review'}, onclick: () => follow(async () => r)}, t('flowReview')),
        (r.active || r.status === 'waiting_approval') && el('button', {class: 'link-btn danger', type: 'button', dataset: {act: 'stop'}, onclick: () => act(() => api('POST', `/api/runs/${r.id}/stop`))}, t('teamStop')),
        ['failed', 'stopped'].includes(r.status) && el('button', {class: 'link-btn', type: 'button', disabled: kept.busy, dataset: {act: 'retry'}, onclick: () => follow(() => stream(`/api/runs/${r.id}/retry`, null, progress))}, t('flowContinue')),
        r.steps.length > 0 && el('button', {class: 'link-btn', type: 'button', 'aria-expanded': String(kept.open === r.id), onclick: () => { kept.open = kept.open === r.id ? '' : r.id; redraw(); }}, t(kept.open === r.id ? 'flowHide' : 'flowShow')),
        !r.active && el('button', {class: 'link-btn danger', type: 'button', onclick: () => act(() => api('DELETE', '/api/runs/' + r.id))}, t('delete'))), kept.open === r.id && results(r.id))), !d.runs.length && el('div', {class: 'hint'}, t('flowNoRuns')));
  }
  function results(/** @type {string} */ id) {
    const box = el('div', {class: 'run-steps'});
    api('GET', '/api/runs/' + id).then(r => box.replaceChildren(...r.steps.map((/** @type {any} */ s, /** @type {number} */ i) => el('div', {class: 'team-row'}, el('div', {class: 'team-head'}, el('strong', null, `${i + 1}. ${toolName(s.tool, d.tools)}`), el('span', {class: 'tag ' + (TONE[/** @type {'done'} */ (s.status)] ?? '')}, t('step.' + s.status))),
      s.ms > 0 && el('div', {class: 'hint'}, t('toolTook', {s: seconds(s.ms)}) + (s.attempts > 1 ? ' · ' + t('flowAttempts', {n: s.attempts}) : '')), s.error && el('div', {class: 'hint'}, tCode('err', s.error)), s.text !== null && resultView(s.text, s)))), e => box.replaceChildren(toolProblem(e)));
    return box;
  }
  /** @param {Draft['steps']} steps */
  function step(steps) { let n = steps.length + 1; while (steps.some(s => s.id === 'step' + n)) n++; return {id: 'step' + n, tool: usable[0]?.id ?? 'text', input: {}, onError: 'stop', retries: 0}; }
  /** @param {Draft} x */
  function editor(x) {
    const name = el('input', {type: 'text', id: 'flowName', maxlength: 80, value: x.name, oninput: () => { x.name = name.value; }}), inputs = el('input', {type: 'text', id: 'flowInputs', value: x.inputs, oninput: () => { x.inputs = inputs.value; }}), local = el('input', {type: 'checkbox', checked: x.localOnly, onchange: () => { x.localOnly = local.checked; }});
    return [group(t(x.id ? 'flowEdit' : 'flowNew'), t('flowEditHint'), field(t('flowName'), name), field(`${t('flowInputs')} (${t('optional')})`, inputs, t('flowInputsHint')), el('label', {class: 'check'}, local, el('span', null, t('flowLocal')))),
      group(t('teamSteps'), t('flowRefHint'), ...x.steps.map((s, i) => {
        const tool = d.tools.find((/** @type {any} */ o) => o.id === s.tool), risk = tool?.risk ?? 'external', again = ['none', 'network'].includes(risk);
        const pick = choose([...usable, ...(usable.includes(tool) ? [] : [{id: s.tool}])].map((/** @type {any} */ o) => ({value: o.id, label: toolName(o.id, d.tools)})), s.tool, {'aria-label': t('toolPick'), onchange: () => { Object.assign(s, {tool: pick.value, input: {}, retries: 0}); redraw(); }});
        const onError = choose(['stop', 'skip'].map(v => ({value: v, label: t('flowError.' + v)})), s.onError, {onchange: () => { s.onError = onError.value; }}), retries = choose(['0', '1', '2'].map(v => ({value: v, label: v})), String(s.retries), {onchange: () => { s.retries = Number(retries.value); }});
        return el('div', {class: 'team-row', dataset: {step: s.id}}, el('div', {class: 'team-head'}, el('strong', null, s.id), pick, x.steps.length > 1 && el('button', {class: 'link-btn', type: 'button', 'aria-label': `${t('teamRemove')}: ${s.id}`, onclick: () => { x.steps.splice(i, 1); redraw(); }}, t('teamRemove'))),
          risk !== 'none' && el('div', {class: 'hint'}, t('toolRisk.' + risk)), tool ? el('div', {class: 'tool-fields'}, ...toolFields(tool, s.input, true)) : el('div', {class: 'notice bad'}, t('err.tool_switched_off')), field(t('flowOnError'), onError), again && field(t('flowRetries'), retries));
      }), el('div', {class: 'actions'}, el('button', {class: 'btn', type: 'button', id: 'flowAddStep', disabled: x.steps.length >= d.limits.steps, onclick: () => { x.steps.push(step(x.steps)); redraw(); }}, t('flowAddStep')))), status,
      el('div', {class: 'actions'}, el('button', {class: 'btn primary', type: 'button', id: 'flowSave', onclick: () => {
        if (!name.value.trim()) { name.focus(); return; }
        act(async () => { await api(x.id ? 'PUT' : 'POST', '/api/workflows' + (x.id ? '/' + x.id : ''), {name: x.name, inputs: x.inputs.split(/[,\s]+/).filter(Boolean), localOnly: x.localOnly, steps: x.steps}); kept.edit = null; });
      }}, t('save')), el('button', {class: 'btn', type: 'button', onclick: () => { kept.edit = null; kept.note = ''; redraw(); }}, t('cancel')))];
  }
}
