// @ts-check
// Tasks in which a model chooses its tools (RC111). The person approves the model, the tools, the
// sites, the limits and the highest price once; every call with an effect is approved on its own.
import {randomBytes} from 'node:crypto';
import {AppError, safeCode} from './errors.mjs';
import {UserStore} from './store.mjs';
import {digest} from './plan-store.mjs';
import {only} from './verify.mjs';
import {checkedModel} from './catalog.mjs';
import {offerTools, startTask, advanceTask, reopenTask, turnSize, supports, sumEstimates, isPure, sensitiveKinds, publicUrl, isLocalProvider, TASK_LIMITS, TASK_DEFAULTS} from './engine.mjs';

const KEPT = 20, TOTAL_CHARS = 3_000_000, FIELDS = ['question', 'lang', 'mode', 'tools', 'hosts', 'limits', 'helpers', 'history', 'native', 'model', 'maxTokens', 'localOnly', 'consent', 'planId'];
const CODES = new Set(['invalid_task', 'invalid_task_tools', 'invalid_task_hosts', 'invalid_task_limits', 'unknown_tool', 'tool_schema_unusable', 'task_finished', 'task_context_full']);
/** @template T @param {() => T} work @returns {T} */
const checked = work => { try { return work(); } catch (e) { const code = safeCode(e); if (e instanceof AppError || !code || !CODES.has(code)) throw e; throw new AppError(code); } };

/** @param {import('./verify.mjs').Deps & {dataDir: string, tools: any}} deps */
export function taskRunner({store, plans, service, tools, now, dataDir}) {
  // A task is saved at every step. Those that are not at work do not change, so their text is kept and not made again.
  /** @type {WeakMap<any, string>} */
  const texts = new WeakMap();
  const textOf = (/** @type {any} */ e) => { if (active.has(e.id)) return JSON.stringify(e); let x = texts.get(e); if (x === undefined) texts.set(e, x = JSON.stringify(e)); return x; };
  /** @type {any} */
  const records = new UserStore({dir: dataDir, folder: 'tasks', empty: () => ({schemaVersion: 1, tasks: []}), text: r => `{"schemaVersion":${JSON.stringify(r.schemaVersion)},"tasks":[${r.tasks.map(textOf).join(',')}]}`});
  /** @type {Map<string, {uid: string, stop: AbortController}>} */
  const active = new Map();
  const find = (/** @type {string} */ uid, /** @type {string} */ id) => tools.missing(records.get(uid).tasks.find((/** @type {any} */ x) => x.id === id));
  const chosen = (/** @type {any} */ m) => { const {provider, model} = checkedModel(m?.provider, m?.model); return {provider, model}; };
  /** Checks a request and prices its worst case. Nothing is sent. @param {string} uid @param {any} b */
  function prepare(uid, b) {
    if (!only(b, FIELDS)) throw new AppError('invalid_task');
    const model = chosen(b.model), localOnly = b.localOnly === true, view = tools.view(uid);
    if (!Array.isArray(b.tools)) throw new AppError('invalid_task_tools');
    // Switched off, not connected or leaving this computer in local-only mode: the model never hears of it.
    const known = b.tools.map((/** @type {any} */ id) => {
      const x = view.tools.find((/** @type {any} */ o) => o.id === id);
      if (!x || x.permission === 'off') throw new AppError('tool_switched_off', 400, {tool: String(id).slice(0, 150)});
      const server = x.server && view.servers.find((/** @type {any} */ s) => id.startsWith(`mcp:${s.id}:`));
      if (localOnly && (['network', 'paid'].includes(x.risk) || server && !server.local)) throw new AppError('privacy_local_only_violation', 403);
      return x;
    });
    const native = b.native ?? supports(model.provider, 'tools');
    const {model: _m, maxTokens: _t, localOnly: _l, consent: _c, planId: _p, ...rest} = b;
    const run = checked(() => startTask({...rest, native, hosts: b.hosts ?? [], tools: offerTools(b.tools, known.filter((/** @type {any} */ x) => x.server).map((/** @type {any} */ x) => ({id: x.id, name: x.label, description: x.description, schema: x.schema})))}));
    const maxTokens = b.maxTokens ?? 1024;
    if (!Number.isInteger(maxTokens) || maxTokens < 64 || maxTokens > 2048) throw new AppError('invalid_limits');
    const spend = {localOnly, ...(b.consent ? {consent: b.consent} : {})};
    // Filled to the last allowed character, a turn cannot cost more than this.
    const full = service.turn(uid, model, spend, {messages: [{role: 'user', text: 'x'.repeat(23_000)}], tools: [], final: false, native, maxTokens}).plannedUsd;
    if (turnSize({target: model, messages: run.messages, tools: run.tools, native}) > 20_000) throw new AppError('task_context_full');
    const worst = sumEstimates(Array(run.limits.rounds).fill(full)).value, {perRequestUsd} = store.get(uid).budget;
    const caps = [worst, run.limits.costUsd, perRequestUsd].filter(x => x !== null);
    run.limits.costUsd = Math.min(...caps);
    return {run, model, maxTokens, spend, native, cloud: !isLocalProvider(model.provider)};
  }
  const bound = (/** @type {string} */ uid, /** @type {any} */ p) => digest({kind: 'task', uid, model: p.model, maxTokens: p.maxTokens, spend: p.spend, run: {question: p.run.question, messages: p.run.messages, mode: p.run.mode, tools: p.run.tools, hosts: p.run.hosts, limits: p.run.limits, helpers: p.run.helpers, native: p.run.native}});
  const broken = (/** @type {any} */ e) => ['ready', 'running'].includes(e.run.status) && !active.has(e.id);
  /** What the page shows. Raw messages and call digests stay here. @param {any} e @param {boolean} [full] */
  function view(e, full = false) {
    const {run} = e, off = broken(e);
    return {id: e.id, question: run.question.slice(0, full ? undefined : 200), model: e.model, mode: run.mode, startedAt: e.startedAt, endedAt: e.endedAt, active: active.has(e.id), localOnly: e.spend.localOnly, by: e.by ?? 'user',
      status: off ? 'stopped' : run.status, reason: off ? 'server_was_off' : run.reason, answer: full ? run.answer : null, truncated: run.answeredBy?.truncated ?? false, used: run.used, limits: run.limits, tools: run.tools.map((/** @type {any} */ x) => x.id), hosts: run.hosts,
      waiting: run.waiting?.map((/** @type {any} */ w) => ({call: w.call, tool: w.tool, risk: w.risk})) ?? [],
      calls: full ? run.calls.map((/** @type {any} */ c) => ({call: c.key, tool: c.tool, risk: c.risk, helper: c.helper ?? null, round: c.round, status: c.status, error: c.error, detail: c.detail ?? null, ms: c.ms, outside: c.outside, removedParts: c.removedParts ?? 0, cost: c.cost ?? null,
        input: sensitiveKinds(JSON.stringify(c.input).slice(0, 20_000)).length ? null : c.input, text: c.text?.slice(0, 20_000) ?? null})) : [], callCount: run.calls.length};
  }
  /** @param {string} uid @param {any} entry @param {{answers?: Record<string, string>, signal: AbortSignal, emit?: (event: unknown) => void}} o */
  async function drive(uid, entry, {answers = {}, signal, emit = () => {}}) {
    if (active.has(entry.id)) throw new AppError('task_running', 409);
    const stop = new AbortController(), forward = () => stop.abort();
    if (signal.aborted) stop.abort(); else signal.addEventListener('abort', forward, {once: true});
    active.set(entry.id, {uid, stop});
    texts.delete(entry);
    const save = async () => { const list = records.get(uid).tasks, at = list.findIndex((/** @type {any} */ x) => x.id === entry.id); if (at < 0) throw new AppError('not_found', 404); list[at] = entry; await records.save(uid); };
    const turn = (/** @type {any} */ r, /** @type {AbortSignal} */ s) => service.turn(uid, entry.model, entry.spend, {messages: r.messages, tools: r.tools, final: r.final, native: r.native, maxTokens: entry.maxTokens}, s);
    try {
      await advanceTask(entry.run, /** @type {any} */ ({
        answers, signal: stop.signal, policy: tools.policy(uid), trusted: (/** @type {string} */ id) => tools.mayRun(uid, id) === 'allow', now, save, onEvent: emit,
        measure: (/** @type {any} */ r) => turnSize({target: entry.model, messages: r.messages, tools: r.tools, final: r.final, native: r.native}),
        price: (/** @type {any} */ r) => turn(r, stop.signal).plannedUsd,
        async ask(/** @type {any} */ r) {
          /** @type {any} */
          const out = await turn(r, r.signal).run();
          // A model on this computer that has no tool interface gets the written form instead. Free, so one more try is fine.
          if (out.status === 'error' && out.error === 'http_400' && r.native && !entry.run.calls.length && r.tools.length && isLocalProvider(entry.model.provider)) { entry.run.native = false; return turn({...r, native: false}, r.signal).run(); }
          return out;
        },
        invoke: (/** @type {string} */ tool, /** @type {any} */ input, /** @type {any} */ {signal: s}) => tools.noted(uid, tool, input, 'task', () => tools.effect(uid, tool, input, entry.spend.localOnly).run(s)).finally(() => tools.save(uid)),
      }));
    } finally { signal.removeEventListener('abort', forward); active.delete(entry.id); }
    if (['completed', 'failed', 'stopped'].includes(entry.run.status)) entry.endedAt = new Date(now()).toISOString();
    await save();
    return view(entry, true);
  }
  /** @param {string} uid @param {any} p @param {string} by */
  function add(uid, p, by) {
    const entry = {id: 't' + randomBytes(6).toString('hex'), by, startedAt: new Date(now()).toISOString(), endedAt: null, model: p.model, maxTokens: p.maxTokens, spend: p.spend, run: p.run}, r = records.get(uid);
    let size = 0, waiting = 0;
    r.tasks = [entry, ...r.tasks].filter((/** @type {any} */ x) => {
      if (x === entry || active.has(x.id)) return true;
      size += textOf(x).length;
      return ++waiting < KEPT && size <= TOTAL_CHARS;
    });
    return entry;
  }
  /** Each waiting call exactly as it would run. @param {string} uid @param {any} e */
  function waitingFor(uid, e) {
    if (!e.run.waiting || active.has(e.id)) throw new AppError('nothing_to_approve', 409);
    return e.run.waiting.map((/** @type {any} */ w) => {
      try { return {...w, ...(isPure(w.tool) ? {sends: false} : tools.effect(uid, w.tool, w.input, e.spend.localOnly).details)}; } catch (error) { return {...w, sends: false, problem: safeCode(error) ?? 'tool_failed'}; }
    });
  }
  const approvalOf = (/** @type {string} */ uid, /** @type {any} */ e, /** @type {any[]} */ calls) => digest({kind: 'task-calls', uid, id: e.id, calls});
  /** @param {string} uid */
  const stopAll = uid => { for (const a of active.values()) if (a.uid === uid) a.stop.abort(); };
  return {
    limits: {...TASK_LIMITS, defaults: TASK_DEFAULTS},
    prepare, add, drive, view,
    /** @param {string} uid */
    list: uid => ({limits: {...TASK_LIMITS, defaults: TASK_DEFAULTS}, tasks: records.get(uid).tasks.map((/** @type {any} */ x) => view(x))}),
    /** @param {string} uid @param {string} id */
    show: (uid, id) => view(find(uid, id), true),
    /** @param {string} uid @param {any} b */
    plan(uid, b) {
      const p = prepare(uid, b);
      return {...plans.issue(uid, bound(uid, p)), estimatedUsd: p.cloud ? p.run.limits.costUsd : 0, cloudCalls: p.cloud ? p.run.limits.rounds : 0, limits: p.run.limits, native: p.native, tools: p.run.tools.map((/** @type {any} */ x) => x.id)};
    },
    /** @param {import('./tools.mjs').Call} call */
    async start({uid, body, signal, emit}) {
      const p = prepare(uid, body);
      plans.redeem(uid, body.planId, bound(uid, p));
      const entry = add(uid, p, 'user');
      emit({task: entry.id});
      return drive(uid, entry, {signal, emit});
    },
    /** @param {string} uid @param {string} id */
    approval(uid, id) {
      const e = find(uid, id), calls = waitingFor(uid, e);
      return {...plans.issue(uid, approvalOf(uid, e, calls)), calls: calls.map((/** @type {any} */ {digest: _d, ...c}) => c)};
    },
    /** @param {import('./tools.mjs').Call & {id: string}} call */
    async decide({uid, id, body, signal, emit}) {
      const e = find(uid, id), calls = waitingFor(uid, e);
      if (!only(body, ['planId', 'answers']) || !body.answers || typeof body.answers !== 'object' || calls.some((/** @type {any} */ c) => !['yes', 'no'].includes(body.answers[c.call])) || Object.keys(body.answers).length !== calls.length) throw new AppError('invalid_task');
      plans.redeem(uid, body.planId, approvalOf(uid, e, calls));
      return drive(uid, e, {answers: Object.fromEntries(calls.map((/** @type {any} */ c) => [c.call, body.answers[c.call] === 'yes' && !c.problem ? c.digest : 'no'])), signal, emit});
    },
    /** What going on may cost, after a stop or an error. @param {string} uid @param {string} id */
    resumePlan(uid, id) {
      const e = find(uid, id), n = Math.min(3, TASK_LIMITS.rounds - e.run.used.rounds);
      if (active.has(id) || !broken(e) && !['failed', 'stopped'].includes(e.run.status)) throw new AppError('task_finished', 409);
      if (n < 1) throw new AppError('task_round_limit', 409);
      const each = service.turn(uid, e.model, e.spend, {messages: [{role: 'user', text: 'x'.repeat(23_000)}], tools: [], final: false, native: e.run.native, maxTokens: e.maxTokens}).plannedUsd;
      return {...plans.issue(uid, digest({kind: 'task-more', uid, id, n, each, used: e.run.used.rounds})), rounds: n, estimatedUsd: sumEstimates(Array(n).fill(each)).value, uncertain: e.run.asking};
    },
    /** @param {import('./tools.mjs').Call & {id: string}} call */
    async resume({uid, id, body, signal, emit}) {
      const e = find(uid, id), n = Math.min(3, TASK_LIMITS.rounds - e.run.used.rounds);
      if (active.has(id) || n < 1) throw new AppError('task_running', 409);
      const each = service.turn(uid, e.model, e.spend, {messages: [{role: 'user', text: 'x'.repeat(23_000)}], tools: [], final: false, native: e.run.native, maxTokens: e.maxTokens}).plannedUsd;
      plans.redeem(uid, body?.planId, digest({kind: 'task-more', uid, id, n, each, used: e.run.used.rounds}));
      if (!broken(e)) checked(() => reopenTask(e.run));
      e.run.limits.rounds = e.run.used.rounds + n + (e.run.asking ? 1 : 0);
      e.run.limits.costUsd = sumEstimates([e.run.used.costUsd, ...Array(n).fill(each)]).value;
      e.run.limits.outputTokens = Math.max(e.run.limits.outputTokens, e.run.used.outputTokens + n * e.maxTokens);
      e.endedAt = null;
      return drive(uid, e, {signal, emit});
    },
    /** @param {string} uid @param {string} id */
    async stop(uid, id) {
      const e = find(uid, id), a = active.get(id);
      if (a) a.stop.abort(); else if (e.run.status === 'waiting_approval') await drive(uid, e, {signal: AbortSignal.abort()});
      return {stopped: true};
    },
    /** @param {string} uid @param {string} id */
    async remove(uid, id) { if (active.has(id)) throw new AppError('task_running', 409); const r = records.get(uid); r.tasks = r.tasks.filter((/** @type {any} */ x) => x.id !== id); await records.save(uid); return {removed: true}; },
    /** @param {string} uid */
    async erase(uid) { stopAll(uid); await records.erase(uid); },
    async close() { for (const a of active.values()) a.stop.abort(); await records.close(); },
  };
}
export const siteOf = (/** @type {string} */ url) => publicUrl(url).host ?? null;
