// @ts-check
// Tools: run one, decide what each may do, connect tool servers, and see what was done.
import {el, ask, toast, copyText} from './dom.js';
import {t, tCode, has} from './i18n.js';
import {api, explain, ApiError} from './api.js';
import {state, usableModels, modelLabel, keyOf} from './state.js';
import {group, field, choose} from './settings.js';
import {usd, seconds, when} from './format.js';

/** @typedef {{id: string, risk: string, input: string[], permission: string, label?: string, server?: string, fields?: {name: string, type: string, required: boolean, description: string}[]}} Tool */
export const toolName = (/** @type {string} */ id, /** @type {Tool[]} */ tools = []) => has('tool.' + id) ? t('tool.' + id) : tools.find(x => x.id === id)?.label ?? id.split(':').at(-1) ?? id;
export const toolProblem = (/** @type {unknown} */ e) => explain(e, id => id);
const fieldName = (/** @type {string} */ tool, /** @type {string} */ name) => t('toolField.' + (name === 'name' && tool.startsWith('file') ? 'file' : name));
const LONG = new Set(['text', 'before', 'after', 'code', 'cases', 'prompt', 'schema']), FILES = new Set(['text', 'before', 'after']);
const OPTIONS = {output: ['summary', 'markdown', 'json']}, OPTIONAL = new Set(['path', 'schema', 'find', 'separator', 'output']);
const blank = () => ({tool: 'calculate', input: /** @type {Record<string, any>} */ ({}), result: /** @type {any} */ (null), url: ''});
let kept = blank();
export const forgetTools = () => { kept = blank(); };

/** Reads a text, table or document file into a field. @param {(text: string) => void} use */
function fileButton(use) {
  return el('button', {class: 'link-btn', type: 'button', onclick: () => {
    const file = el('input', {type: 'file', accept: '.txt,.csv,.tsv,.json,.md,.js,.mjs,.ts,.log,.pdf,.docx,.xlsx,text/*', onchange: async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        if (/\.(?:pdf|docx|xlsx)$/i.test(f.name)) { const form = new FormData(); form.append('file', f); use((await api('POST', '/api/upload', form)).text); } else if (f.size > 1_600_000) throw new ApiError('file_too_large', 0); else use(await f.text());
      } catch (e) { toast(toolProblem(e)); }
    }});
    file.click();
  }}, t('toolFromFile'));
}
/** The fields of one tool; every change is written to `input`. @param {Tool} tool @param {Record<string, any>} input @param {boolean} [references] whether {{…}} stands for a value filled in later */
export function toolFields(tool, input, references = false) {
  if (tool.id === 'ask_model') {
    const models = usableModels(), all = models.map(m => ({value: keyOf(m), label: modelLabel(m)}));
    const chosen = input.provider ? keyOf(/** @type {any} */ (input)) : all[0]?.value ?? '';
    const set = (/** @type {string} */ v) => { const m = models.find(x => keyOf(x) === v); if (m) Object.assign(input, {provider: m.provider, model: m.model}); };
    if (!input.provider) set(chosen);
    if (input.provider && !all.some(o => o.value === chosen)) all.push({value: chosen, label: chosen});
    const pick = choose(all, chosen, {onchange: () => set(pick.value)});
    return [field(t('toolField.model'), pick), text('prompt')];
  }
  if (tool.fields) return tool.fields.map(f => {
    if (f.type === 'boolean') { const c = el('input', {type: 'checkbox', checked: input[f.name] === true, onchange: () => { input[f.name] = c.checked; }}); return el('label', {class: 'check'}, c, el('span', null, f.name + (f.description ? ' — ' + f.description : ''))); }
    const value = input[f.name], c = el('textarea', {class: 'short', value: value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value), required: f.required, oninput: () => {
      const v = c.value;
      if (v === '') delete input[f.name]; else if (f.type === 'string' || f.type === 'any' || references && v.includes('{{')) input[f.name] = v; else try { input[f.name] = JSON.parse(v); } catch { input[f.name] = v; }
    }});
    return field(f.name + (f.required ? ' *' : ''), c, f.description);
  });
  return tool.input.filter(x => x !== 'separator').map(text);
  /** @param {string} name */
  function text(name) {
    const label = fieldName(tool.id, name) + (OPTIONAL.has(name) ? ` (${t('optional')})` : '');
    if (name === 'output') { const pick = choose(OPTIONS.output.map(v => ({value: v, label: t('toolOutput.' + v)})), input.output ?? 'summary', {onchange: () => { input.output = pick.value; }}); return field(label, pick); }
    const set = () => { if (c.value) input[name] = c.value; else delete input[name]; };
    const props = {value: input[name] ?? '', name: 'tool-' + name, oninput: set, ...(name === 'cases' ? {placeholder: '[{"args":[2,3],"expected":5}]'} : {})};
    const c = LONG.has(name) ? el('textarea', props) : el('input', {type: 'text', ...props});
    return el('div', null, field(label, c), FILES.has(name) && fileButton(v => { c.value = v; set(); }));
  }
}
/** Shows exactly what would leave or happen. @param {any} plan @param {any} input @param {Tool[]} tools @returns {Promise<boolean>} */
export async function approve(plan, input, tools) {
  const shown = Object.entries(input).filter(([k]) => plan.tool !== 'ask_model' || k === 'prompt').map(([k, v]) => `${has('toolField.' + k) && !plan.tool.startsWith('mcp:') ? fieldName(plan.tool, k) : k}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n\n'), facts = [
    plan.provider && `${t('toolField.model')}: ${modelLabel(plan)}`, plan.host && t('toolGoesTo', {host: plan.host}), plan.risk === 'paid' && (plan.sends ? t('toolCost', {cost: usd(plan.estimatedUsd)}) : t('toolFreeLocal')),
    plan.unrestrictedNetwork && t('toolCodeNetwork'), plan.uncertain && t('toolUncertain')].filter(Boolean);
  return await ask({title: t('toolApprove', {tool: toolName(plan.tool, tools)}), wide: shown.length > 400, small: shown.length <= 400,
    body: [el('p', null, t('toolRisk.' + plan.risk)), plan.description && el('p', {class: 'hint'}, t('toolSays', {text: plan.description})), ...facts.map(x => el('p', null, /** @type {string} */ (x))), el('pre', {class: 'tool-text', tabIndex: 0}, shown)],
    actions: [{label: t('cancel'), value: ''}, {label: t('toolAllowOnce'), value: 'yes', kind: 'primary'}]}) === 'yes';
}
/** @param {string} text @param {{outside?: boolean, truncated?: boolean, removedParts?: number}} [facts] */
export const resultView = (text, facts = {}) => el('div', {class: 'tool-result'}, facts.outside && el('div', {class: 'hint'}, t('toolOutside')), (facts.removedParts ?? 0) > 0 && el('div', {class: 'notice bad'}, t('toolCleaned')), el('pre', {class: 'tool-text', tabIndex: 0}, text || t('toolNothing')), facts.truncated && el('div', {class: 'hint'}, t('toolCut')),
  el('button', {class: 'link-btn', type: 'button', onclick: async () => toast(t(await copyText(text) ? 'copied' : 'copyFailed'))}, t('copy')));

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, redraw: () => void}} context */
export async function toolsTab({hooks, redraw}) {
  /** @type {any} */
  let d;
  try { d = await api('GET', '/api/tools'); } catch (e) { return [el('div', {class: 'notice bad', role: 'alert'}, toolProblem(e))]; }
  /** @type {Tool[]} */
  const tools = d.tools, usable = tools.filter(x => x.permission !== 'off');
  if (!usable.some(x => x.id === kept.tool)) Object.assign(kept, {tool: usable[0]?.id ?? '', input: {}, result: null});
  const act = async (/** @type {() => Promise<any>} */ work) => { try { await work(); } catch (e) { toast(toolProblem(e)); } redraw(); };
  let history = historyPart();
  return [runPart(), policyPart(), d.localTools && filePart(), serverPart(), history];

  function filePart() {
    const list = el('div'), show = (/** @type {any} */ r) => list.replaceChildren(...(r.files.length ? r.files.map((/** @type {any} */ f) => el('div', {class: 'note', dataset: {file: f.name}}, el('div', {class: 'note-text'}, f.name), el('div', {class: 'hint'}, `${Math.ceil(f.bytes / 1024)} KB · ${when(f.changedAt)}`), el('div', {class: 'note-actions'},
      el('button', {class: 'link-btn', type: 'button', onclick: () => act2(async () => { const x = await api('GET', '/api/files/' + encodeURIComponent(f.name)); await ask({title: f.name, wide: true, small: false, body: [resultView(x.text)], actions: [{label: t('close'), value: ''}]}); })}, t('workFileOpen')),
      el('button', {class: 'link-btn danger', type: 'button', onclick: () => act2(async () => { if (await ask({title: t('delete'), body: [f.name], actions: [{label: t('cancel'), value: ''}, {label: t('delete'), value: 'yes', kind: 'danger'}]}) === 'yes') show(await api('DELETE', '/api/files/' + encodeURIComponent(f.name))); })}, t('delete'))))) : [el('div', {class: 'hint'}, t('workFilesEmpty'))]));
    const act2 = async (/** @type {() => Promise<any>} */ work) => { try { await work(); } catch (e) { toast(toolProblem(e)); } };
    act2(async () => show(await api('GET', '/api/files')));
    const file = el('input', {type: 'file', accept: 'text/*,.csv,.json,.md,.txt', hidden: true, onchange: () => act2(async () => { const f = file.files?.[0]; if (f) show(await api('PUT', '/api/files/' + encodeURIComponent(f.name), {text: await f.text()})); file.value = ''; })});
    return group(t('workFiles'), t('workFilesHint'), list, file, el('div', {class: 'actions'}, el('button', {class: 'btn', type: 'button', onclick: () => file.click()}, t('workFileAdd'))));
  }

  function runPart() {
    const tool = usable.find(x => x.id === kept.tool), status = el('div', {class: 'hint', role: 'status'}), out = el('div', {id: 'toolOut'});
    if (!tool) return group(t('tabTools'), t('toolIntro'), el('div', {class: 'hint'}, t('toolAllOff')));
    const pick = choose(usable.map(x => ({value: x.id, label: toolName(x.id, tools) + (x.server ? ` (${x.server})` : '')})), kept.tool, {id: 'toolPick', onchange: () => { Object.assign(kept, {tool: pick.value, input: {}, result: null}); redraw(); }});
    if (kept.result) out.append(resultView(kept.result.text, kept.result));
    const go = el('button', {class: 'btn primary', type: 'button', id: 'toolRun', onclick: async () => {
      const asked = kept, body = {tool: tool.id, input: structuredClone(asked.input), localOnly: state.prefs.localOnly};
      go.disabled = true;
      status.textContent = '';
      try {
        let planId;
        if (tool.permission !== 'allow') {
          const plan = await api('POST', '/api/tools/plan', body);
          if (!await approve(plan, body.input, tools)) { status.textContent = t('toolNotRun'); return; }
          planId = plan.planId;
        }
        status.textContent = t('verifyBusy');
        const r = await api('POST', '/api/tools/run', {...body, ...(planId ? {planId} : {})});
        if (asked !== kept) return; // signed out meanwhile
        kept.result = r;
        status.textContent = r.cost?.observedUsd ? t('toolPaid', {cost: usd(r.cost.observedUsd)}) : '';
        out.replaceChildren(resultView(r.text, r));
        if (tool.risk === 'paid') await hooks.refresh().catch(() => {});
      } catch (e) { status.textContent = toolProblem(e); out.replaceChildren(); kept.result = null; } finally { go.disabled = false; }
      // Only the history changes; the result stays where the person is reading it.
      try { d = await api('GET', '/api/tools'); const next = historyPart(); history.replaceWith(next); history = next; } catch { /* shown when the tab is opened again */ }
    }}, t('toolRun'));
    return group(t('tabTools'), t('toolIntro'), field(t('toolPick'), pick), el('div', {class: 'hint'}, has('toolAbout.' + tool.id) ? t('toolAbout.' + tool.id) : t('toolRisk.' + tool.risk)), el('div', {class: 'tool-fields'}, ...toolFields(tool, kept.input)), el('div', {class: 'actions'}, go), status, out);
  }
  function policyPart() {
    return group(t('toolPolicy'), t('toolPolicyHint'), ...tools.filter(x => !x.id.startsWith('mcp:')).map(x => {
      const pick = choose([...(x.risk === 'none' ? ['allow'] : []), 'ask', 'off'].map(v => ({value: v, label: t('toolMay.' + v)})), x.permission, {dataset: {policy: x.id}, onchange: () => act(() => api('PUT', '/api/tools/policy', {tool: x.id, value: pick.value}))});
      return field(toolName(x.id), pick);
    }));
  }
  function serverPart() {
    const url = el('input', {type: 'url', id: 'serverUrl', value: kept.url, placeholder: 'https://', oninput: () => { kept.url = url.value; }}), token = el('input', {type: 'password', autocomplete: 'off'});
    const connect = (/** @type {string} */ address, /** @type {string} */ secret) => act(async () => {
      if (state.prefs.localOnly && !/^http:/.test(address)) throw new ApiError('privacy_local_only_violation', 0);
      const plan = await api('POST', '/api/tools/servers/plan', {url: address});
      if (await ask({title: t('serverConnect'), body: [t('serverAsk', {host: plan.host})], actions: [{label: t('cancel'), value: ''}, {label: t('serverConnect'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      await api('POST', '/api/tools/servers', {url: address, ...(secret ? {token: secret} : {}), planId: plan.planId});
      kept.url = '';
    });
    return group(t('serverTitle'), t(d.localTools ? 'serverHintLocal' : 'serverHint'), ...d.servers.map((/** @type {any} */ s) => el('div', {class: 'note', dataset: {server: s.id}}, el('div', {class: 'note-text'}, el('strong', null, s.name), ' ' + s.host),
      ...s.tools.map((/** @type {any} */ x) => { const on = el('input', {type: 'checkbox', checked: x.enabled, onchange: () => act(() => api('PUT', '/api/tools/servers/' + s.id, {tool: x.name, enabled: on.checked}))}); return el('div', null, el('label', {class: 'check'}, on, el('span', null, x.name)), x.description && el('div', {class: 'hint'}, x.description), x.suspicious.length > 0 && el('div', {class: 'notice bad'}, t('serverSuspicious'))); }),
      !s.tools.length && el('div', {class: 'hint'}, t('serverNoTools')),
      el('div', {class: 'note-actions'}, el('button', {class: 'link-btn', type: 'button', onclick: () => connect(s.url, '')}, t('serverRefresh')), el('button', {class: 'link-btn danger', type: 'button', onclick: () => act(() => api('DELETE', '/api/tools/servers/' + s.id))}, t('serverRemove'))))),
    field(t('serverUrl'), url), field(`${t('serverToken')} (${t('optional')})`, token, t('serverTokenHint')), el('div', {class: 'actions'}, el('button', {class: 'btn', type: 'button', id: 'serverAdd', onclick: () => { if (!url.value.trim()) { url.focus(); return; } connect(url.value.trim(), token.value); }}, t('serverConnect'))));
  }
  function historyPart() {
    return group(t('toolHistory'), t('toolHistoryHint'), ...d.history.slice(0, 50).map((/** @type {any} */ h) => el('div', {class: 'note'}, el('div', {class: 'tags'}, el('span', {class: 'tag ' + (h.status === 'done' ? 'good' : 'bad')}, t(h.status === 'done' ? 'step.done' : 'step.failed')), el('strong', null, toolName(h.tool, tools))),
      el('div', {class: 'hint'}, [when(h.at), t('toolTook', {s: seconds(h.ms)}), h.from, h.cost ? usd(h.cost) : '', h.error ? tCode('err', h.error) : ''].filter(Boolean).join(' · ')), el('div', {class: 'note-text'}, h.input === null ? t('toolHidden') : h.input.slice(0, 200)), h.result && el('div', {class: 'hint'}, h.result.slice(0, 200)))),
    d.history.length ? el('div', {class: 'actions'}, el('button', {class: 'btn danger', type: 'button', id: 'historyClear', onclick: () => act(() => api('DELETE', '/api/tools/history'))}, t('toolHistoryClear'))) : el('div', {class: 'hint'}, t('toolHistoryEmpty')));
  }
}
