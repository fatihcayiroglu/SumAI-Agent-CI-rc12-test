// @ts-check
// What could and could not be verified in the answers on screen.
import {el, ask} from './dom.js';
import {t} from './i18n.js';
import {api, explain} from './api.js';
import {state, modelLabel, provider, selected, sameModel} from './state.js';
import {usd, reviewProblem} from './format.js';
import {sourcesBox} from './sources.js';

/** @type {{consentFor: (providers: string[]) => Promise<any>, refresh: () => Promise<void>, metrics: (m: any) => HTMLElement}} */
let hooks;
export const askConsent = (/** @type {string[]} */ providers) => hooks.consentFor(providers);
export const useVerifyHooks = (/** @type {typeof hooks} */ h) => { hooks = h; };
const TONE = {verified: 'good', refuted: 'bad', contradicted: 'warn', agreed_unverified: '', unverified: '', sourced: 'good', source_conflict: 'warn'};
const splitId = (/** @type {string} */ id) => { const [p, ...rest] = id.split(':'); return {provider: p, model: rest.join(':')}; };
export const nameOf = (/** @type {string} */ id) => modelLabel(splitId(id));
export const statusTag = (/** @type {string} */ s) => el('span', {class: 'tag ' + (TONE[/** @type {'verified'} */ (s)] ?? '')}, t('claim.' + s));
export const listOf = (/** @type {Node[]} */ items) => el('ul', {class: 'claims'}, ...items);
/** Models that wrote none of the answers and could be asked. @param {Set<string>} busy @returns {import('./state.js').Model[]} */
export function outsiders(busy) {
  /** @type {import('./state.js').Model[]} */
  const options = [];
  for (const m of [...selected(), ...(state.prefs.models ?? []), ...state.me.models]) if (!busy.has(m.provider) && provider(m.provider).key !== 'missing' && !(state.prefs.localOnly && !provider(m.provider).local) && !options.some(o => sameModel(o, m))) options.push({provider: m.provider, model: m.model});
  return options;
}
/** @param {any} c @param {any} [opinion] */
export function claimRow(c, opinion) {
  const wrong = c.arithmetic?.find((/** @type {any} */ a) => a.status === 'refuted');
  return el('li', {dataset: {status: c.status}}, statusTag(c.status), ' ', c.text, wrong && el('strong', null, ' ' + t('claimComputed', {v: wrong.computed})), el('span', {class: 'hint'}, ' — ' + [c.answerId, ...c.agreesWith].map(nameOf).join(', ')),
    opinion && el('div', {class: 'hint opinion'}, t('verdict.' + opinion.verdict, {model: opinion.model}) + '. ' + opinion.reason));
}
/** @param {any[]} conflicts */
export const conflictList = conflicts => el('div', {class: 'conflicts'}, ...conflicts.map(c => el('div', {class: 'conflict'}, el('span', {class: 'tag warn'}, c.kinds.map((/** @type {string} */ k) => t('conflict.' + k)).join(', ')),
  ...c.claims.map((/** @type {any} */ x) => el('div', null, el('strong', null, nameOf(x.answerId) + ': '), x.text)))));
/** @param {any} a */
function assembled(a) {
  const lines = (/** @type {any[]} */ rows) => listOf(rows.map(r => el('li', null, r.text, el('span', {class: 'hint'}, ' — ' + r.sources.map(nameOf).join(', ')))));
  return el('details', {class: 'inner', open: a.supported.length > 0}, el('summary', null, t('assembledTitle')), el('div', {class: 'hint'}, t('assembledHint')),
    a.result && el('p', null, el('strong', null, `${a.result.expression} = ${a.result.value}`)),
    el('h3', null, t('assembledSupported')), a.supported.length ? lines(a.supported) : el('div', {class: 'hint'}, t('assembledNone')),
    a.conflicts.length > 0 && el('h3', null, t('conflictsTitle')), a.conflicts.length > 0 && listOf(a.conflicts.map((/** @type {any} */ c) => el('li', null, c.sides.map((/** @type {any} */ s) => `${s.text} (${nameOf(s.source)})`).join(' ↔ ')))),
    a.unverified.length > 0 && el('h3', null, t('assembledOpen')), a.unverified.length > 0 && lines(a.unverified),
    a.removed.length > 0 && el('h3', null, t('assembledRemoved')), a.removed.length > 0 && listOf(a.removed.map((/** @type {any} */ r) => el('li', null, el('s', null, r.text), r.computed && ' ' + t('claimComputed', {v: r.computed}), el('span', {class: 'hint'}, ' — ' + nameOf(r.source))))));
}
/** What one extra call cost. @param {any} r @param {import('./state.js').Model} m */
export const showMetrics = (r, m) => hooks.metrics({latencyMs: r.latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, local: provider(m.provider).local, observedUsd: r.cost.observedUsd, estimatedUsd: r.cost.estimatedUsd});
/** One cloud or local call that the user picks a model for and confirms with its price.
 * @param {{options: import('./state.js').Model[], label: string, url: string, body: (m: import('./state.js').Model) => any, confirm: (plan: any, m: import('./state.js').Model) => string, done: (out: any, m: import('./state.js').Model) => void}} o */
export function pickAndRun({options, label, url, body, confirm, done}) {
  const pick = el('select', {'aria-label': label}, ...options.map((m, i) => el('option', {value: String(i)}, modelLabel(m)))), note = el('div', {class: 'hint', role: 'status'});
  const run = el('button', {class: 'btn', type: 'button', onclick: async () => {
    const m = options[Number(pick.value)], local = provider(m.provider).local;
    run.disabled = true;
    note.textContent = '';
    try {
      const consent = local ? undefined : await hooks.consentFor([m.provider]);
      if (consent === null) { note.textContent = t('consentDenied'); return; }
      const request = {...body(m), localOnly: state.prefs.localOnly, ...(consent ? {consent} : {})}, plan = await api('POST', url + '/plan', request);
      if (!local && await ask({title: label, body: [confirm(plan, m)], actions: [{label: t('cancel'), value: ''}, {label: t('planSend'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      note.textContent = t('verifyBusy');
      const out = await api('POST', url, {...request, planId: plan.planId});
      note.textContent = '';
      done(out, m);
      await hooks.refresh().catch(() => {});
    } catch (e) { note.textContent = explain(e, p => provider(p).label); } finally { run.disabled = false; }
  }}, label);
  return el('div', null, el('div', {class: 'judge-row'}, pick, run), note);
}
/** `[1, 2] => 3` per line. @param {string} text */
export function parseExamples(text) {
  return text.split('\n').map((line, i) => ({line: line.trim(), n: i + 1})).filter(x => x.line).map(({line, n}) => {
    const at = line.lastIndexOf('=>');
    try {
      const args = JSON.parse(line.slice(0, at)), expected = JSON.parse(line.slice(at + 2));
      if (at > 0 && Array.isArray(args)) return {args, expected};
    } catch { /* reported below */ }
    throw new Error(t('runInvalid', {n}));
  });
}
const JS_BLOCK = /^[ \t]*```[ \t]*(?:js|javascript|mjs)[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
/** @param {string} source */
function runBox(source) {
  const name = el('input', {type: 'text', value: /(?:function\s*\*?|const|let)\s+([A-Za-z_$][\w$]*)/.exec(source)?.[1] ?? '', spellcheck: false, autocomplete: 'off', maxlength: 64}), cases = el('textarea', {placeholder: '[1, 2] => 3', spellcheck: false});
  const approve = el('input', {type: 'checkbox'}), network = el('input', {type: 'checkbox'}), open = state.me.codeRun.network !== 'denied', result = el('div', {role: 'status'});
  const run = el('button', {class: 'btn', type: 'button', onclick: async () => {
    result.textContent = '';
    try {
      const list = parseExamples(cases.value);
      if (!list.length) throw new Error(t('runInvalid', {n: 1}));
      run.disabled = true;
      const out = await api('POST', '/api/verify/code', {source, name: name.value.trim(), cases: list, approved: approve.checked, acceptNetwork: network.checked});
      result.textContent = out.status === 'timeout' ? t('runTimeout') : out.status === 'error' ? t('runFailed', {code: out.error}) : t('runResult', out);
      if (out.cases.length) result.append(listOf(out.cases.map((/** @type {any} */ c, /** @type {number} */ i) => el('li', null, el('span', {class: 'tag ' + (c.status === 'passed' ? 'good' : 'bad')}, c.status === 'passed' ? '✓' : c.error ?? '✗'), ' ', JSON.stringify(list[i].args) + ' => ' + JSON.stringify(list[i].expected)))));
    } catch (e) { result.textContent = /** @type {any} */ (e)?.code ? explain(e) : /** @type {Error} */ (e).message; } finally { gate(); }
  }}, t('runStart'));
  const gate = () => { run.disabled = !approve.checked || open && !network.checked; };
  for (const x of [approve, network]) x.addEventListener('change', gate);
  gate();
  return el('details', {class: 'inner'}, el('summary', null, t('runTitle')), el('div', {class: 'hint'}, t('runHint')),
    el('label', {class: 'field'}, el('span', null, t('runName')), name), el('label', {class: 'field'}, el('span', null, t('runCases')), cases),
    el('label', {class: 'check'}, approve, el('span', null, t('runApprove'))), open && el('label', {class: 'check'}, network, el('span', null, t('runNetwork'))), el('div', {class: 'actions'}, run), result);
}
/** @param {string} question @param {any[]} answers @param {HTMLElement} box */
async function fill(question, answers, box) {
  box.replaceChildren(el('div', {class: 'hint'}, t('verifyHow')), el('div', {role: 'status'}, t('verifyBusy')));
  const request = {question, answers: answers.map(a => ({provider: a.provider, model: a.model, text: a.text}))};
  const out = await api('POST', '/api/verify', request);
  const all = el('details', {class: 'inner', open: out.claims.length <= 8}, el('summary', null, t('claimsTitle', {n: out.claims.length})));
  const draw = (/** @type {any[]} */ opinions, /** @type {string} */ model) => { all.querySelector('ul')?.remove(); all.append(listOf(out.claims.map((/** @type {any} */ c) => { const o = opinions.find(x => x.text === c.text); return claimRow(c, o && {...o, model}); }))); };
  draw([], '');
  const omitted = out.coverage.answers.reduce((/** @type {number} */ n, /** @type {any} */ a) => n + a.omittedClaims, 0), counts = Object.entries(out.totals).filter(([, n]) => n), code = out.code.length ? out.code : null;
  const options = outsiders(new Set(answers.map(a => a.provider))), result = el('div'), needed = ['recommended', 'optional'].includes(out.review);
  box.replaceChildren(...[
    el('div', {class: 'hint'}, t('verifyHow')),
    out.reference && el('div', {class: 'notice'}, t('verifyReference', {e: out.reference.expression, v: out.reference.computed}), listOf(out.reference.answers.map((/** @type {any} */ a) => el('li', null, `${nameOf(a.answerId)}: ${t('reference.' + a.status)}`)))),
    out.claims.length ? el('div', {class: 'verdicts'}, ...counts.map(([s, n]) => el('span', null, statusTag(s), ' ' + n))) : !code && el('div', null, t('verifyNothing')),
    out.conflicts.length > 0 && el('div', null, el('h3', null, t('conflictsTitle')), el('div', {class: 'hint'}, t('conflictsHint')), conflictList(out.conflicts)),
    out.claims.length > 0 && all, omitted > 0 && el('div', {class: 'hint'}, t('claimsOmitted', {n: omitted})),
    code && el('div', null, el('h3', null, t('codeTitle')), listOf(code.map((/** @type {any} */ c) => el('li', null, el('span', {class: 'tag ' + (c.status === 'passed' ? 'good' : c.status === 'failed' ? 'bad' : '')}, t('code.' + c.status)), ` ${t('codeBlock', {n: c.block, lang: c.language})}`, answers.length > 1 && ` — ${nameOf(c.answerId)}`))), el('div', {class: 'hint'}, t('codeSyntaxOnly'))),
    ...(state.me.codeRun?.enabled ? answers.flatMap(a => [...a.text.matchAll(JS_BLOCK)].slice(0, 2).map(m => runBox(m[1]))) : []),
    out.claims.length > 0 && assembled(out.assembled),
    sourcesBox({question, answers: request.answers, citations: out.citations}),
    out.claims.length > 0 && el('div', null, el('h3', null, t('reviewTitle')), el('div', {class: 'hint'}, t(!needed ? 'reviewNotNeeded' : options.length ? 'reviewHint' : 'judgeNone')),
      needed && options.length > 0 && pickAndRun({options, label: t('reviewRun'), url: '/api/verify/review', body: m => ({...request, reviewer: m}), confirm: (plan, m) => t('reviewConfirm', {n: plan.claims, model: modelLabel(m), cost: usd(plan.estimatedUsd)}), done: (r, m) => {
        if (r.status === 'reviewed') { all.open = true; draw(r.claims, modelLabel(m)); }
        result.replaceChildren(...(r.status === 'reviewed' ? [] : [t('judgeFailed', {why: reviewProblem(r.reason)})]), showMetrics(r, m));
      }}), result),
  ].filter(x => x instanceof Node));
}
/** Opens on demand, so nothing is computed for answers nobody checks. @param {string} question @param {() => any[]} answers */
export function verifyBox(question, answers) {
  const box = el('div', {class: 'fold-body'});
  let shown = '';
  const fold = el('details', {class: 'fold verify-fold', ontoggle: async () => {
    const list = answers(), key = JSON.stringify(list.map(a => a.text));
    if (!fold.open || key === shown) return;
    shown = key;
    try { await fill(question, list, box); } catch (e) { shown = ''; box.replaceChildren(el('div', {role: 'alert'}, explain(e))); }
  }}, el('summary', null, t('verify')), box);
  return fold;
}
