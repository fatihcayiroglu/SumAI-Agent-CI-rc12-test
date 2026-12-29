// @ts-check
import {callsView} from './tasks.js';
import {el, $, ask, copyText, icon} from './dom.js';
import {t} from './i18n.js';
import {api, explain} from './api.js';
import {renderMarkdown} from './markdown.js';
import {state, modelLabel, provider, sameModel, keyOf, reliability, recordSession} from './state.js';
import {offer} from './memory.js';
import {when, usd, number, seconds, interval, failure, skipReason, reviewProblem} from './format.js';
import {verifyBox, useVerifyHooks, outsiders} from './verify.js';

const MAX_SHOWN = 120;
/** @type {{quick: (text: string) => void, consentFor: (providers: string[]) => Promise<any>, refresh: () => Promise<void>, openSettings: (tab: string) => void}} */
let hooks;
export const useHooks = (/** @type {typeof hooks} */ h) => { hooks = h; useVerifyHooks({...h, metrics}); };
function wrap() {
  const box = $('messages');
  let inner = box.querySelector('.msg-wrap');
  if (!inner || $('welcome')) { inner = el('div', {class: 'msg-wrap'}); box.replaceChildren(inner); }
  return inner;
}
/** The first answer that arrived below while the reader was elsewhere. @type {HTMLElement | null} */
let unread = null;
const atEnd = (/** @type {HTMLElement} */ box) => box.scrollHeight - box.scrollTop - box.clientHeight < 80;
function mark(/** @type {HTMLElement | null} */ node) { unread = node; $('newAnswerBtn').hidden = !node; }
export function watchScroll() {
  $('messages').addEventListener('scroll', () => { if (unread && atEnd($('messages'))) mark(null); }, {passive: true});
  $('newAnswerBtn').addEventListener('click', () => { const node = unread; mark(null); node?.scrollIntoView({block: 'start'}); $('messages').focus({preventScroll: true}); });
}
let bulk = false; // a whole chat is being drawn; place it once at the end
const MAX_IMAGES = 4; // each can hold 13 MB of text
/** @param {'user' | 'ai'} role @param {...(Node | string)} parts */
function add(role, ...parts) {
  const box = $('messages'), follow = role === 'user' || atEnd(box);
  const inner = wrap(), node = el('div', {class: 'message ' + role}, el('h2', {class: 'sr-only'}, t(role === 'user' ? 'you' : 'answer')), el('div', {class: 'msg-body'}, ...parts));
  inner.append(node);
  // Long chats: drop the oldest nodes so the page does not grow without limit.
  const shown = inner.querySelectorAll('.message');
  if (shown.length > MAX_SHOWN) {
    for (let i = 0; i < shown.length - MAX_SHOWN; i++) shown[i].remove();
    if (!inner.querySelector('.older')) inner.prepend(el('div', {class: 'hint older'}, t('olderHidden')));
  }
  const images = inner.querySelectorAll('.msg-img');
  for (let i = 0; i < images.length - MAX_IMAGES; i++) images[i].remove();
  if (bulk) return node;
  // Never move someone who is reading further up. A long answer starts at its first line.
  if (!follow) { if (!node.querySelector('.typing')) mark(unread?.isConnected ? unread : node); } else if (role === 'ai' && node.offsetHeight > box.clientHeight) node.scrollIntoView({block: 'start'});
  else box.scrollTop = box.scrollHeight;
  return node;
}
export function showWelcome() {
  mark(null);
  $('messages').replaceChildren(el('div', {class: 'msg-wrap'}, el('div', {class: 'welcome', id: 'welcome'},
    el('h2', null, t('welcomeTitle')), el('p', null, t('welcomeSub')),
    el('div', {class: 'quick-grid'}, ...[1, 2, 3, 4].map(i => el('button', {class: 'quick-card', type: 'button', onclick: () => hooks.quick(t(`q${i}Q`))},
      el('div', {class: 'qc-title'}, t(`q${i}T`)), el('div', {class: 'qc-sub'}, t(`q${i}S`))))))));
}
/** @param {string} text @param {string} [imageUrl] */
export function showUser(text, imageUrl) {
  const bubble = el('div', {class: 'bubble'}, renderMarkdown(text));
  if (imageUrl) bubble.prepend(el('img', {class: 'msg-img', src: imageUrl, alt: ''}));
  return add('user', bubble);
}
export const showTyping = () => add('ai', el('div', {class: 'bubble'}, el('div', {class: 'typing', role: 'status', 'aria-label': t('connecting')}, el('span'), el('span'), el('span')), el('div', {class: 'hint', id: 'typingText'})));

/** @param {unknown} error */
export function showError(error) {
  const code = /** @type {any} */ (error)?.code;
  const go = ['missing_api_key', 'custom_host_not_allowed'].includes(code) || /^missing_or_invalid_key_/.test(code ?? '') ? ['openKeys', 'keys']
    : ['estimated_budget_exceeded', 'daily_budget_exceeded', 'missing_price_estimate', 'image_cost_unknown'].includes(code) ? ['openBudget', 'budget']
      : ['fresh_evidence_required', 'no_qualified_provider', 'insufficient_accuracy'].includes(code) ? ['openEvidence', 'evidence'] : code === 'retry_unsupported_for_policy' ? ['tabRouting', 'routing'] : null;
  return add('ai', el('div', {class: 'bubble', role: 'alert'}, el('p', null, icon('alert'), ' ' + explain(error, p => provider(p).label))),
    el('div', {class: 'msg-meta'}, el('span', {class: 'model-badge error'}, t('errPrefix')), go && el('button', {class: 'link-btn', type: 'button', onclick: () => hooks.openSettings(go[1])}, t(go[0]))));
}
/** @param {any} meta */
function votes(meta) {
  const send = async (/** @type {number} */ vote) => {
    if (meta.vote === vote) return;
    try {
      const out = await api('POST', '/api/vote', {provider: meta.provider, model: meta.model, vote, previous: meta.vote ?? null, ...(meta.receipt ? {receipt: meta.receipt} : {})});
      meta.vote = vote;
      state.me.votes = out.votes;
      show();
      if (state.session !== -1) recordSession('');
      await hooks.refresh();
    } catch (e) { console.error(/** @type {any} */ (e)?.code); }
  };
  const button = (/** @type {number} */ v, /** @type {string} */ name, /** @type {string} */ label) => el('button', {class: 'vote-btn', type: 'button', title: t(label), 'aria-label': t(label), onclick: () => send(v)}, icon(name));
  const up = button(1, 'up', 'voteUp'), down = button(-1, 'down', 'voteDown');
  const show = () => { for (const [b, v] of /** @type {const} */ ([[up, 1], [down, -1]])) { b.classList.toggle('voted', meta.vote === v); b.setAttribute('aria-pressed', String(meta.vote === v)); } };
  show();
  return el('div', {class: 'vote-btns'}, up, down);
}
/** @param {any} m */
function metrics(m) {
  const box = el('div', {class: 'metrics'});
  /** @param {string} name @param {string} label @param {string} value @param {string} [title] */
  const item = (name, label, value, title) => box.append(el('span', {class: 'metric', title, dataset: {metric: name}}, el('span', {class: 'metric-label'}, label), ' ', el('span', {class: 'metric-value'}, value)));
  // Time and tokens of a cached answer belong to the call that produced it.
  const measured = (/** @type {string} */ v) => m.cached ? t('mFirstCall', {v}) : v;
  item('latency', t('mLatency'), m.latencyMs === null || m.latencyMs === undefined ? t('unknown') : measured(t('sec', {v: seconds(m.latencyMs)})));
  item('tokens', t('mTokens'), (m.inputTokens ?? m.outputTokens ?? null) === null ? t('unknown')
    : measured(t('mTokensValue', {in: number(m.inputTokens), out: number(m.outputTokens)}) + (m.reasoningTokens ? ' ' + t('mReasoning', {v: number(m.reasoningTokens)}) : '')));
  // The bill covers every contacted model, not only the one whose answer is shown.
  if (m.cached) item('cost', t('mCost'), t('mCostCached'));
  else if (m.local && !(m.models > 1)) item('cost', t('mCost'), t('free'));
  else item('cost', m.models > 1 ? t('mCostAll', {n: m.models}) : t('mCost'), t('mCostValue', {obs: usd(m.observedUsd), est: usd(m.estimatedUsd)}), t('observedNote'));
  return box;
}
/** @param {any} m */
function trust(m) {
  const r = reliability(m, m.task, m.difficulty), names = {task: t('task.' + m.task), diff: t('difficulty.' + m.difficulty)};
  const i = r.interval && interval(r.interval);
  return el('div', {class: 'reliability ' + (i ? 'good' : 'none'), dataset: {reliability: i ? 'measured' : 'insufficient'}},
    i ? t('relGood', {c: r.correct, n: r.cases, ...i, ...names}) : t('relNone', {n: r.cases, min: r.min}), m.completion === 'truncated' && ' ' + t('relNoneTruncated'));
}
/** @param {any} out */
function why(out) {
  const {routing, context} = out, winner = modelLabel(out.answer), body = el('div', {class: 'fold-body'});
  const line = (/** @type {string} */ text) => body.append(el('div', null, text));
  if (!routing) { line(t('whyModeImage')); return el('details', {class: 'fold'}, el('summary', null, t('why')), body); }
  line(t({fastest_complete: 'whyFastest', only_model: 'whyOnly', first_complete_in_order: 'whyOrder'}[/** @type {'only_model'} */ (out.selection)] ?? 'whyOrder', {model: winner}));
  if (routing.policy) line(t('whyPolicy', {policy: t('policy.' + routing.policy)}));
  line(t('whyDifficulty', {task: t('task.' + routing.task), diff: t('difficulty.' + routing.difficulty), src: t(routing.difficultySource === 'caller_selected' ? 'srcUser' : 'srcAuto')}));
  if (routing.preference) line(t('taste.' + routing.preference.reason));
  if (routing.session?.kept) line(t('whySession'));
  if (routing.retryDisabled) line(t('whyRetryOff'));
  if (routing.skippedPolicies.length) body.append(el('div', null, t('whySkipped') + ':'), el('ul', {class: 'hint'}, ...routing.skippedPolicies.map((/** @type {any} */ s) => el('li', null, `${t('policy.' + s.policy)} — ${t('why.' + s.reason)}`))));
  if (routing.evidence) body.append(el('div', null, t('whyEvidence') + ':'), el('ul', {class: 'hint'}, ...routing.evidence.targets.map((/** @type {any} */ e) => {
    const i = e.interval95 && interval(e.interval95), reasons = e.reasons.length ? e.reasons : e.status.startsWith('meets') || e.status === 'insufficient_evidence' || e.status === 'below_threshold' ? [e.status] : [];
    return el('li', null, `${modelLabel(e)}${i ? ` · %95: ${i.lo}–${i.hi}%` : ''}${reasons.length ? ' — ' + reasons.map((/** @type {string} */ x) => t('why.' + (x === 'meets_preference' ? 'meets_threshold' : x))).join(', ') : ''}`);
  })));
  if (context.summary) line(t('ctxSummary', {turns: context.summary.turns, n: context.summary.sentences}));
  if (out.memory?.used.length) body.append(el('div', null, t('memUsed') + ':'), el('ul', {class: 'hint'}, ...out.memory.used.map((/** @type {any} */ x) => el('li', null, `${x.text} (${when(x.updatedAt)}${x.stale ? ', ' + t('memStale') : ''})`))));
  if (out.memory?.withheld) line(t('memWithheld', {n: out.memory.withheld}));
  if (context.omittedTurns || context.omittedDocumentParts) line(context.dropped ? t('ctxDropped') : t('ctxOmitted', {turns: context.omittedTurns, docs: context.omittedDocumentParts}));
  if (context.documentClipped) line(t('ctxClipped'));
  return el('details', {class: 'fold'}, el('summary', null, t('why')), body);
}
/** @param {any} out @param {string} question */
function judgeBox(out, question) {
  const answered = out.results.filter((/** @type {any} */ r) => r.completion === 'complete');
  if (answered.length < 2) return null;
  const options = outsiders(new Set(answered.map((/** @type {any} */ r) => r.provider)));
  const result = el('div', {role: 'status'}), box = el('div', {class: 'fold-body'}, el('h4', null, t('judge')), el('div', {class: 'hint'}, options.length ? t('judgeHint') : t('judgeNone')));
  if (options.length) {
    const pick = el('select', {'aria-label': t('judge')}, ...options.map((m, i) => el('option', {value: String(i)}, modelLabel(m))));
    const run = el('button', {class: 'btn', type: 'button', onclick: async () => {
      const judge = options[Number(pick.value)];
      run.disabled = true;
      try {
        const consent = provider(judge.provider).local ? undefined : await hooks.consentFor([judge.provider]);
        if (consent === null) { result.textContent = t('consentDenied'); return; }
        const body = {question, judge, candidates: answered.map((/** @type {any} */ r) => ({text: r.text, provider: r.provider, model: r.model})), localOnly: state.prefs.localOnly, ...(consent ? {consent} : {})};
        const plan = await api('POST', '/api/judge/plan', body);
        const done = await api('POST', '/api/judge', {...body, planId: plan.planId});
        const names = {judge: modelLabel(judge), model: done.preferred ? modelLabel(done.preferred) : ''};
        result.replaceChildren(el('div', null, done.status === 'advisory_verdict' ? t(done.preferred ? 'judgePrefers' : 'judgeTie', names) : t('judgeFailed', {why: reviewProblem(done.reason)})));
        if (done.rationale) result.append(renderMarkdown(done.labels.reduce((/** @type {string} */ s, /** @type {any} */ l) => s.replaceAll(l.label, modelLabel(l)), done.rationale)));
        if (done.synthesis?.trim()) result.append(el('h4', null, t('judgeSummary')), renderMarkdown(done.synthesis));
        result.append(metrics({latencyMs: done.latencyMs, inputTokens: null, outputTokens: null, local: provider(judge.provider).local, observedUsd: done.cost.observedUsd, estimatedUsd: done.cost.estimatedUsd}));
        await hooks.refresh();
      } catch (e) { result.textContent = explain(e, p => provider(p).label); } finally { run.disabled = false; }
    }}, t('judgeRun'));
    box.append(el('div', {class: 'judge-row'}, pick, run), result);
  }
  return box;
}
/** @param {() => string} text */
function copyButton(text) {
  const button = el('button', {class: 'link-btn', type: 'button', onclick: async () => {
    button.textContent = t(await copyText(text()) ? 'copied' : 'copyFailed');
    setTimeout(() => { button.textContent = t('copyAnswer'); }, 2000);
  }}, t('copyAnswer'));
  return button;
}
/** One model's whole answer in all the room the window has. @param {any} r */
const expand = r => ask({title: modelLabel(r), wide: true, body: [el('div', {class: 'bubble'}, renderMarkdown(r.text)), el('div', {class: 'msg-meta'}, copyButton(() => r.text), metrics(r))], actions: [{label: t('close'), value: ''}]});
/** Why a contacted model has no answer, in a word. @param {any} r */
const ending = r => t(r.error === 'timeout' ? 'timedOut' : r.error === 'cancelled' ? 'stoppedTag' : 'failed');
/** @param {any} out @param {string} question @param {(r: any) => void} choose */
function compare(out, question, choose) {
  // Cards lie below each other on a phone, so only the most useful one starts open there.
  const narrow = window.matchMedia('(max-width: 600px)').matches;
  const cards = el('div', {class: 'compare'}, ...out.results.map((/** @type {any} */ r, /** @type {number} */ at) => {
    const won = out.answer && sameModel(r, out.answer);
    const status = r.status === 'not_called' ? el('span', {class: 'tag'}, t('notCalled')) : r.status === 'error' ? el('span', {class: 'tag ' + (['timeout', 'cancelled'].includes(r.error) ? 'warn' : 'bad')}, ending(r)) : r.completion === 'complete' ? null : el('span', {class: 'tag warn'}, t('truncated'));
    return el('details', {class: 'compare-card' + (won ? ' chosen' : ''), dataset: {model: keyOf(r)}, open: !narrow || (out.answer ? won : at === 0)},
      el('summary', {class: 'compare-head'}, el('span', {class: 'provider-dot ' + r.provider}), modelLabel(r), won && el('span', {class: 'tag accent'}, t('chosen')), status, r.attempts > 1 && el('span', {class: 'tag'}, t('attempts', {n: r.attempts})), icon('chevron')),
      el('div', {class: 'card-body'}, r.status === 'ok' ? el('div', {class: 'text bubble-text'}, renderMarkdown(r.text)) : el('div', {class: r.status === 'error' ? 'problem' : 'hint'}, r.status === 'error' ? failure(r) : skipReason(r)),
      r.status !== 'not_called' && metrics({...r, cached: out.cached}),
      r.status === 'ok' && trust({...r, task: out.routing.task, difficulty: out.routing.difficulty}),
      ...r.similarTo.map((/** @type {any} */ s) => el('div', {class: 'hint', title: t('similarityNote')}, t('similarity', {model: modelLabel(s), p: Math.round(s.similarity * 100)}))),
      r.status === 'ok' && el('div', {class: 'card-actions'}, el('button', {class: 'link-btn', type: 'button', onclick: () => expand({...r, cached: out.cached})}, icon('expand'), t('expand')), !won && el('button', {class: 'link-btn use-btn', type: 'button', onclick: () => choose(r)}, t('useThis')))));
  }));
  return el('details', {class: 'fold compare-fold', open: !out.answer}, el('summary', null, t('compare', {n: out.results.length})), el('div', {class: 'fold-body'}, cards, judgeBox(out, question)));
}
/** @param {any} out A finished /api/chat reply. */
export const metaOf = out => {
  const r = out.results?.find((/** @type {any} */ x) => sameModel(x, out.answer)) ?? out;
  return {provider: out.answer.provider, model: out.answer.model, latencyMs: r.latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, reasoningTokens: r.reasoningTokens ?? null, completion: r.completion, local: r.local ?? false, receipt: r.receipt ?? null,
    observedUsd: out.cost.observedUsd, estimatedUsd: out.cost.estimatedUsd, cached: out.cached === true, models: out.results?.filter((/** @type {any} */ x) => x.status !== 'not_called').length ?? 1, ...(out.task ? {tools: {rounds: out.task.used.rounds, calls: out.task.used.calls}} : {}), task: out.routing?.task ?? 'analysis', difficulty: out.routing?.difficulty ?? 'standard'};
};
/** @param {string} text @param {any} [meta] @param {{out: any, question: string, turn: import('./state.js').Turn}} [live] @param {string} [asked] the question of a saved answer */
export function showAnswer(text, meta, live, asked = '') {
  const bubble = el('div', {class: 'bubble'}, renderMarkdown(text));
  if (!meta) return add('ai', bubble);
  let current = text;
  const copy = copyButton(() => current);
  const badge = el('span'), trustBox = el('div'), voteBox = el('div');
  const head = () => {
    badge.className = 'model-badge ' + meta.provider;
    badge.textContent = modelLabel(meta);
    trustBox.replaceChildren(trust(meta));
    voteBox.replaceChildren(votes(meta));
  };
  head();
  /** @type {HTMLElement[]} */
  const parts = [bubble, el('div', {class: 'msg-meta'}, badge, meta.cached && el('span', {class: 'cached-badge'}, t('cached')), voteBox, copy), metrics(meta), trustBox];
  if (meta.tools) parts.push(el('div', {class: 'hint'}, t('taskUsed', meta.tools)));
  if (live) {
    const {out, question, turn} = live;
    if (out.results?.length > 1) parts.push(el('div', {class: 'race-bar'}, ...out.results.filter((/** @type {any} */ r) => r.latencyMs !== null).map((/** @type {any} */ r) =>
      el('span', {class: 'race-item'}, el('span', {class: 'race-dot provider-dot ' + r.provider}), el('span', {class: sameModel(r, meta) ? 'race-winner' : ''}, `${modelLabel(r)} ${t('sec', {v: seconds(r.latencyMs)})}${r.status === 'error' ? ' · ' + ending(r) : ''}`)))));
    if (out.task) parts.push(callsView(out.task), el('div', {class: 'hint'}, t('taskAnswerNote'))); else parts.push(why(out));
    if (out.remember?.length) parts.push(offer(out.remember));
    if (out.results?.length > 1) parts.push(compare(out, question, r => {
      turn.content = current = r.text;
      Object.assign(meta, {provider: r.provider, model: r.model, completion: r.completion, latencyMs: r.latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, reasoningTokens: r.reasoningTokens, vote: undefined, receipt: r.receipt ?? null});
      bubble.replaceChildren(renderMarkdown(r.text));
      head();
      if (state.session !== -1) recordSession('');
      bubble.scrollIntoView({block: 'nearest'});
    }));
  }
  const all = live?.out.results?.filter((/** @type {any} */ r) => r.status === 'ok' && r.text?.trim());
  parts.push(verifyBox(live?.question ?? asked, () => all?.length > 1 ? all : [{provider: meta.provider, model: meta.model, text: current}]));
  return add('ai', ...parts);
}
/** Every contacted model failed or stopped early. @param {any} out @param {string} question @param {(r: any) => void} choose */
export function showNoAnswer(out, question, choose) {
  const first = out.results?.find((/** @type {any} */ r) => r.status === 'error');
  const text = out.results ? t('noAnswer') + (first && out.results.length === 1 ? ' ' + failure(first) : '') : failure(out);
  return add('ai', el('div', {class: 'bubble', role: 'alert'}, el('p', null, icon('alert'), ' ' + text)), ...(out.task ? [callsView(out.task)] : []), ...(out.results ? [compare({...out, answer: null}, question, choose)] : []));
}
export function showStopped() { return add('ai', el('div', {class: 'bubble', role: 'status'}, el('p', null, t('stopped')))); }
/** @param {import('./state.js').Turn[]} history */
export function showHistory(history) {
  $('messages').replaceChildren(el('div', {class: 'msg-wrap'}));
  mark(null);
  bulk = true;
  let asked = '';
  try { for (const m of history.slice(-MAX_SHOWN)) if (m.role === 'user') showUser(asked = m.content); else showAnswer(m.content, m.meta, undefined, asked); } finally { bulk = false; }
  $('messages').scrollTop = $('messages').scrollHeight;
}
