// @ts-check
// Tools, connected tool servers, saved workflows and their timetable (RC109). Tools without effects
// run inside this process on text only. Everything else is planned, shown with its exact input and
// approved for one call; a timetable can never give that approval.
import {randomBytes} from 'node:crypto';
import {AppError, safeCode} from './errors.mjs';
import {UserStore} from './store.mjs';
import {digest} from './plan-store.mjs';
import {only} from './verify.mjs';
import {workFiles} from './files.mjs';
import {TOOLS, toolInfo, permission, setPermission, checkToolInput, callDigest, runBuiltIn, isPure, bounded, checkWorkflow, startRun, advance, reopen, checkSchedule, nextRun, WORKFLOW_LIMITS,
  listMcpTools, callMcpTool, mcpEndpoint, readSource, publicUrl, sensitiveKinds, isLocalProvider, isolationCapabilities} from './engine.mjs';

/** @typedef {{id: string, url: string, host: string, local: boolean, name: string, tools: any[]}} Server */
/** @typedef {{uid: string, body: any, signal: AbortSignal, emit: (event: unknown) => void}} Call */
const LIMITS = {servers: 8, workflows: 20, runs: 30, history: 100, schedules: 5, runChars: 4_000_000, workflowChars: 200_000}, HOUR = 3600_000;
const CODES = new Set(['unknown_tool', 'tool_needs_approval', 'invalid_tool_policy', 'invalid_tool_input', 'tool_switched_off', 'invalid_json', 'invalid_schema', 'json_path_not_found', 'table_too_large', 'table_not_closed', 'table_needs_rows', 'invalid_expression', 'division_by_zero', 'number_too_large', 'expression_too_deep', 'invalid_number', 'undefined_result', 'unsupported_exponent', 'unsupported_factorial',
  'invalid_workflow', 'unknown_reference', 'retry_not_allowed', 'invalid_workflow_input', 'workflow_finished', 'invalid_schedule', 'invalid_mcp_url', 'local_mcp_not_allowed', 'invalid_mcp_token', 'mcp_needs_access', 'mcp_http_error', 'mcp_bad_response', 'mcp_response_too_large', 'mcp_error', 'mcp_version_unsupported',
  'mcp_timeout', 'mcp_unreachable', 'mcp_tool_missing', 'mcp_tool_changed', 'mcp_tool_failed', 'unsafe_address', 'host_not_found', 'credential_in_input', 'invalid_source_url', 'host_not_approved', 'source_timeout', 'source_http_error', 'source_unreachable', 'source_too_large', 'source_has_no_text', 'unsupported_content',
  'invalid_file_name', 'file_not_found', 'file_too_large', 'too_many_files', 'file_not_text', 'files_disabled', 'redirect_to_other_host', 'too_many_redirects', 'unsafe_redirect']);
/** @param {unknown} e @returns {never} */
const known = e => { const code = safeCode(e); if (e instanceof AppError || !code || !CODES.has(code)) throw e; throw new AppError(code, code === 'workflow_finished' ? 409 : 400, /** @type {any} */ (e).host ? {host: /** @type {any} */ (e).host} : undefined); };
/** @template T @param {() => T} work @returns {T} */
const checked = work => { try { return work(); } catch (e) { return known(e); } };
const id = (/** @type {string} */ p) => p + randomBytes(6).toString('hex');
const empty = () => ({schemaVersion: 1, policy: {}, servers: [], workflows: [], runs: [], history: []});
/** Kept for the person to look back at; secrets are not written down. @param {unknown} x @param {number} max */
const note = (x, max) => { const s = typeof x === 'string' ? x : JSON.stringify(x) ?? ''; return sensitiveKinds(s.slice(0, 20_000)).length ? null : s.slice(0, max); };

/** @param {import('./verify.mjs').Deps & {dataDir: string, verify: any, transport?: any}} deps */
export function toolbox({config, plans, service, verify, now, transport, dataDir}) {
  /** @type {any} */
  const records = new UserStore({dir: dataDir, folder: 'tools', empty});
  /** @type {Map<string, string>} access tokens of tool servers: this process only, never on disk */
  const tokens = new Map();
  /** @type {Map<string, {uid: string, stop: AbortController}>} */
  const active = new Map();
  const get = (/** @type {string} */ uid) => records.get(uid);
  const missing = (/** @type {any} */ x) => { if (!x) throw new AppError('not_found', 404); return x; };
  const mcpOf = (/** @type {string} */ uid, /** @type {string} */ tool) => {
    const [, server, ...rest] = tool.split(':'), s = get(uid).servers.find((/** @type {Server} */ x) => x.id === server), one = s?.tools.find((/** @type {any} */ x) => x.name === rest.join(':'));
    if (!one?.enabled) throw new AppError('tool_switched_off');
    return {server: /** @type {Server} */ (s), one};
  };
  const files = workFiles(dataDir);
  const mcpOptions = (/** @type {string} */ uid, /** @type {string | null} */ server) => ({...transport, allowLocal: config.localTools, token: server === null ? null : tokens.get(uid + ' ' + server) ?? null});
  /** What one call with an effect would do, and the call itself.
   * @param {string} uid @param {string} tool @param {any} raw @param {boolean} localOnly */
  function effect(uid, tool, raw, localOnly) {
    const input = checked(() => checkToolInput(tool, raw)), leaves = () => { if (localOnly) throw new AppError('privacy_local_only_violation', 403); };
    if (tool === 'ask_model') {
      const cloud = !isLocalProvider(input.provider);
      if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20_000) throw new AppError('invalid_tool_input');
      // The approval of this one call names the provider and shows the text, so it is the consent.
      const call = service.once(uid, input, {localOnly, ...(cloud ? {consent: {allowCloud: true, providers: [input.provider]}} : {})}, {kind: 'tool', prompt: input.prompt, maxTokens: 1500});
      return {details: {provider: input.provider, model: input.model, estimatedUsd: call.plannedUsd, sends: cloud}, run: async (/** @type {AbortSignal} */ signal) => {
        const out = await call.run(call.plan().planId, signal);
        if (out.text === null) throw Object.assign(new AppError('model_gave_no_answer'), {cost: out.cost});
        return {...bounded(/** @type {any} */ ({text: out.text}), true), cost: out.cost};
      }};
    }
    if (tool === 'read_page') {
      if (!config.research) throw new AppError('research_disabled', 403);
      leaves();
      const url = publicUrl(input.url);
      if (!url.ok) throw new AppError('invalid_source_url');
      return {details: {host: url.host, sends: true}, run: async (/** @type {AbortSignal} */ signal) => { const page = await readSource(/** @type {string} */ (url.url), {...transport, approvedHosts: [url.host], knownKeys: service.secrets(uid), signal}); return bounded(/** @type {any} */ ({text: page.title + '\n' + page.text}), true); }};
    }
    if (tool === 'code_run') {
      if (!config.codeRun) throw new AppError('code_run_disabled', 403);
      const caps = isolationCapabilities();
      let cases = input.cases;
      if (typeof cases === 'string') try { cases = JSON.parse(cases); } catch { throw new AppError('invalid_isolated_test'); }
      return {details: {sends: false, unrestrictedNetwork: caps.network !== 'denied'}, run: async () => bounded(/** @type {any} */ ({text: JSON.stringify(await verify.runCode({source: input.code, name: input.name, cases, approved: true, acceptNetwork: true}), null, 2)}), true)};
    }
    if (tool.startsWith('file')) {
      if (!config.localTools) throw new AppError('files_disabled', 403);
      const work = files.prepare(uid, tool, input);
      return {details: work.details, run: async () => bounded(/** @type {any} */ ({text: await work.run()}), tool === 'file_read')};
    }
    const {server, one} = mcpOf(uid, tool);
    if (!server.local) leaves();
    return {details: {host: server.host, server: server.name, description: one.description, claims: one.claims, sends: !server.local}, run: (/** @type {AbortSignal} */ signal) => callMcpTool(server.url, {name: one.name, args: input, digest: one.digest}, /** @type {any} */ ({...mcpOptions(uid, server.id), approved: true, knownKeys: service.secrets(uid), signal}))};
  }
  const bind = (/** @type {string} */ uid, /** @type {string} */ tool, /** @type {any} */ input, /** @type {boolean} */ localOnly, /** @type {any} */ details, run = '') => digest({kind: 'tool', uid, tool, call: callDigest(tool, input), localOnly, details, run});
  /** @param {string} uid @param {any} row */
  const log = (uid, row) => { const r = get(uid); r.history = [{at: new Date(now()).toISOString(), ...row}, ...r.history].slice(0, LIMITS.history); };
  /** @param {string} uid @param {string} tool @param {any} input @param {string} from @param {() => Promise<any>} work */
  async function noted(uid, tool, input, from, work) {
    const began = now(), row = {tool, from, input: note(input, 200)};
    try { const out = await work(); log(uid, {...row, status: 'done', ms: now() - began, result: note(out.text, 400), ...(out.cost ? {cost: out.cost.observedUsd} : {})}); return out; } catch (e) {
      log(uid, {...row, status: 'failed', ms: now() - began, error: safeCode(e) ?? 'tool_failed', result: null, .../** @type {any} */ (e).cost ? {cost: /** @type {any} */ (e).cost.observedUsd} : {}}); throw e;
    }
  }
  // The server ended while this run was working.
  const broken = (/** @type {any} */ r) => ['ready', 'running'].includes(r.run?.status) && !active.has(r.id);
  const cut = (/** @type {any} */ r) => broken(r) ? {status: 'stopped', reason: 'server_was_off'} : {status: r.run?.status ?? 'missed', reason: r.run?.reason ?? r.reason ?? null};
  /** @param {any} r @param {boolean} [full] */
  const runView = (r, full = false) => ({id: r.id, workflowId: r.workflowId, name: r.name, by: r.by, startedAt: r.startedAt, endedAt: r.endedAt, ...cut(r), active: active.has(r.id),
    steps: (r.run?.steps ?? []).map((/** @type {any} */ s) => ({...s, text: full ? s.text?.slice(0, 20_000) ?? null : null, hasText: Boolean(s.text)})), waiting: r.run?.waiting ? {step: r.run.waiting.step, tool: r.run.waiting.tool, risk: r.run.waiting.risk, uncertain: r.run.waiting.uncertain} : null});
  /** Drives a run until it ends or waits. @param {string} uid @param {string} runId @param {{approval?: string | null, signal: AbortSignal, emit?: (event: unknown) => void}} options */
  async function drive(uid, runId, {approval = null, signal, emit = () => {}}) {
    if (active.has(runId)) throw new AppError('workflow_running', 409);
    const entry = missing(get(uid).runs.find((/** @type {any} */ r) => r.id === runId)), stop = new AbortController(), forward = () => stop.abort();
    if (signal.aborted) stop.abort(); else signal.addEventListener('abort', forward, {once: true});
    active.set(runId, {uid, stop});
    // The record may have been reloaded, or erased by its owner, since the last step.
    const save = async () => { const list = get(uid).runs, at = list.findIndex((/** @type {any} */ r) => r.id === runId); if (at < 0) throw new AppError('not_found', 404); list[at] = entry; await records.save(uid); };
    try {
      await advance(entry.run, /** @type {any} */ ({approval, signal: stop.signal, policy: get(uid).policy, now, save, onEvent: emit,
        invoke: (/** @type {string} */ tool, /** @type {any} */ input) => noted(uid, tool, input, entry.name, () => effect(uid, tool, input, entry.localOnly).run(stop.signal))}));
    } catch (e) { known(e); } finally {
      signal.removeEventListener('abort', forward);
      active.delete(runId);
    }
    if (['completed', 'failed', 'stopped'].includes(entry.run.status)) entry.endedAt = new Date(now()).toISOString();
    await save();
    return runView(entry, true);
  }
  /** @param {string} uid @param {any} w @param {any} inputs @param {string} by */
  function create(uid, w, inputs, by) {
    const run = checked(() => startRun({name: w.name, inputs: w.inputs, steps: w.steps}, inputs)), r = get(uid);
    const entry = {id: id('r'), workflowId: w.id, name: w.name, by, localOnly: w.localOnly === true, startedAt: new Date(now()).toISOString(), endedAt: null, run};
    // Runs that still wait for an answer are the last to go.
    r.runs = [entry, ...r.runs];
    // Results can be long: the oldest runs go when the record becomes too large.
    let size = 0;
    r.runs = r.runs.filter((/** @type {any} */ x) => { size += JSON.stringify(x).length; return x === entry || active.has(x.id) || size <= LIMITS.runChars; });
    while (r.runs.length > LIMITS.runs) { const at = r.runs.findLastIndex((/** @type {any} */ x) => !active.has(x.id) && x.run?.status !== 'waiting_approval'); r.runs.splice(at < 1 ? r.runs.length - 1 : at, 1); }
    return entry;
  }
  /** @param {any} b @param {any} [old] */
  function definition(b, old) {
    if (!only(b, ['name', 'inputs', 'steps', 'localOnly']) || ![undefined, true, false].includes(b.localOnly) || JSON.stringify(b).length > LIMITS.workflowChars) throw new AppError('invalid_workflow');
    const {localOnly, ...w} = b;
    return {...(old ?? {id: id('w'), createdAt: new Date(now()).toISOString(), schedule: null}), ...checked(() => checkWorkflow(w)), localOnly: localOnly === true, updatedAt: new Date(now()).toISOString()};
  }
  /** @param {string} uid */
  const view = uid => {
    const r = get(uid);
    return {limits: {...LIMITS, steps: WORKFLOW_LIMITS.steps}, localTools: config.localTools, history: r.history, runs: r.runs.map((/** @type {any} */ x) => runView(x)), workflows: r.workflows,
      servers: r.servers.map((/** @type {Server} */ s) => ({...s, hasToken: tokens.has(uid + ' ' + s.id)})),
      tools: [...Object.values(TOOLS).filter(x => (x.id !== 'code_run' || config.codeRun && isolationCapabilities().permissionModel) && (x.id !== 'read_page' || config.research) && (!x.id.startsWith('file') || config.localTools)).map(x => ({...x, permission: permission(x.id, r.policy)})),
        ...r.servers.flatMap((/** @type {Server} */ s) => s.tools.filter(x => x.enabled).map(x => ({id: `mcp:${s.id}:${x.name}`, risk: 'external', input: x.fields.map((/** @type {any} */ f) => f.name), fields: x.fields, schema: x.schema, description: x.description, label: x.name, server: s.name, permission: 'ask'})))]};
  };
  /** @param {string} uid */
  const stopAll = uid => { for (const a of active.values()) if (a.uid === uid) a.stop.abort(); };
  return {
    view, effect, noted, missing, checked, bind, files, save: (/** @type {string} */ uid) => records.save(uid), policy: (/** @type {string} */ uid) => get(uid).policy,
    /** @param {string} uid @param {any} b */
    async setPolicy(uid, b) {
      if (!only(b, ['tool', 'value']) || typeof b.tool !== 'string' || b.tool.startsWith('mcp:')) throw new AppError('invalid_tool_policy');
      get(uid).policy = checked(() => setPermission(get(uid).policy, b.tool, b.value));
      await records.save(uid);
      return view(uid);
    },
    /** What a call would do; nothing happens yet. @param {string} uid @param {any} b */
    plan(uid, b) {
      if (!only(b, ['tool', 'input', 'localOnly', 'planId']) || typeof b.tool !== 'string' || !toolInfo(b.tool)) throw new AppError('unknown_tool');
      const risk = toolInfo(b.tool)?.risk, p = checked(() => permission(b.tool, get(uid).policy));
      if (p === 'off') throw new AppError('tool_switched_off');
      const {details} = isPure(b.tool) ? {details: {sends: false}} : effect(uid, b.tool, b.input, b.localOnly === true);
      return {...plans.issue(uid, bind(uid, b.tool, b.input, b.localOnly === true, details)), tool: b.tool, risk, permission: p, ...details};
    },
    /** @param {Call} call */
    async run({uid, body: b, signal}) {
      if (!only(b, ['tool', 'input', 'localOnly', 'planId']) || typeof b.tool !== 'string' || !toolInfo(b.tool)) throw new AppError('unknown_tool');
      const p = checked(() => permission(b.tool, get(uid).policy)), none = isPure(b.tool);
      if (p === 'off') throw new AppError('tool_switched_off');
      const call = none ? null : effect(uid, b.tool, b.input, b.localOnly === true);
      if (p !== 'allow') plans.redeem(uid, b.planId, bind(uid, b.tool, b.input, b.localOnly === true, call?.details ?? {sends: false}));
      try { return await noted(uid, b.tool, b.input, '', async () => call ? call.run(signal) : runBuiltIn(b.tool, b.input, get(uid).policy)); } catch (e) { return known(e); } finally { await records.save(uid); }
    },
    /** @param {string} uid */
    async clearHistory(uid) { get(uid).history = []; await records.save(uid); return view(uid); },

    /** @param {string} uid @param {any} b */
    serverPlan(uid, b) {
      if (!only(b, ['url'])) throw new AppError('invalid_mcp_url');
      const e = checked(() => mcpEndpoint(b.url, {allowLocal: config.localTools}));
      return {...plans.issue(uid, digest({kind: 'mcp', uid, url: e.url})), host: e.host, local: e.local};
    },
    /** Reads a server's list of tools. All of them start switched off. @param {Call} call */
    async connect({uid, body: b, signal}) {
      if (!only(b, ['url', 'token', 'planId']) || ![undefined, null].includes(b.token) && typeof b.token !== 'string') throw new AppError('invalid_mcp_url');
      const e = checked(() => mcpEndpoint(b.url, {allowLocal: config.localTools})), old = get(uid).servers.find((/** @type {Server} */ s) => s.url === e.url);
      if (!old && get(uid).servers.length >= LIMITS.servers) throw new AppError('too_many_servers');
      plans.redeem(uid, b.planId, digest({kind: 'mcp', uid, url: e.url}));
      const token = b.token || (old ? tokens.get(uid + ' ' + old.id) : null) || null, serverId = old?.id ?? id('s');
      const found = await listMcpTools(e.url, /** @type {any} */ ({...mcpOptions(uid, null), token, signal})).catch(known);
      const before = get(uid).servers.find((/** @type {Server} */ s) => s.id === serverId), entry = {id: serverId, ...e, name: found.name, tools: found.tools.map((/** @type {any} */ x) => ({...x, enabled: before?.tools.some((/** @type {any} */ o) => o.digest === x.digest && o.enabled) ?? false}))};
      get(uid).servers = [...get(uid).servers.filter((/** @type {Server} */ s) => s.id !== serverId), entry];
      if (token) tokens.set(uid + ' ' + serverId, token);
      await records.save(uid);
      return view(uid);
    },
    /** @param {string} uid @param {string} serverId @param {any} b */
    async enable(uid, serverId, b) {
      const s = missing(get(uid).servers.find((/** @type {Server} */ x) => x.id === serverId));
      if (!only(b, ['tool', 'enabled']) || typeof b.enabled !== 'boolean') throw new AppError('invalid_tool_policy');
      missing(s.tools.find((/** @type {any} */ x) => x.name === b.tool)).enabled = b.enabled;
      await records.save(uid);
      return view(uid);
    },
    /** @param {string} uid @param {string} serverId */
    async disconnect(uid, serverId) { get(uid).servers = get(uid).servers.filter((/** @type {Server} */ s) => s.id !== serverId); tokens.delete(uid + ' ' + serverId); await records.save(uid); return view(uid); },

    /** @param {string} uid @param {any} b @param {string} [workflowId] */
    async saveWorkflow(uid, b, workflowId) {
      const r = get(uid), old = workflowId ? missing(r.workflows.find((/** @type {any} */ w) => w.id === workflowId)) : undefined;
      if (!old && r.workflows.length >= LIMITS.workflows) throw new AppError('too_many_workflows');
      const w = definition(b, old);
      // A timetable was made for the old inputs.
      if (old?.schedule && JSON.stringify(old.inputs) !== JSON.stringify(w.inputs)) w.schedule = null;
      r.workflows = old ? r.workflows.map((/** @type {any} */ x) => x === old ? w : x) : [...r.workflows, w];
      await records.save(uid);
      return {id: w.id, ...view(uid)};
    },
    /** @param {string} uid @param {string} workflowId */
    async removeWorkflow(uid, workflowId) { const r = get(uid); r.workflows = r.workflows.filter((/** @type {any} */ w) => w.id !== workflowId); await records.save(uid); return view(uid); },
    /** @param {string} uid @param {string} workflowId @param {any} b */
    async schedule(uid, workflowId, b) {
      const r = get(uid), w = missing(r.workflows.find((/** @type {any} */ x) => x.id === workflowId));
      if (!only(b, ['schedule', 'inputs'])) throw new AppError('invalid_schedule');
      if (b.schedule === null) w.schedule = null; else {
        const s = checked(() => checkSchedule(b.schedule));
        if (!w.schedule && r.workflows.filter((/** @type {any} */ x) => x.schedule).length >= LIMITS.schedules) throw new AppError('too_many_schedules');
        checked(() => startRun({name: w.name, inputs: w.inputs, steps: w.steps}, b.inputs ?? {}));
        w.schedule = {...s, inputs: b.inputs ?? {}, nextAt: nextRun(s, now()), failures: 0, paused: false};
      }
      await records.save(uid);
      return view(uid);
    },
    /** @param {Call & {workflowId: string}} call */
    async start({uid, workflowId, body: b, signal, emit}) {
      if (!only(b, ['inputs'])) throw new AppError('invalid_workflow_input');
      const w = missing(get(uid).workflows.find((/** @type {any} */ x) => x.id === workflowId)), entry = create(uid, w, b.inputs ?? {}, 'user');
      emit({run: entry.id});
      return drive(uid, entry.id, {signal, emit});
    },
    /** @param {string} uid @param {string} runId */
    show: (uid, runId) => runView(missing(get(uid).runs.find((/** @type {any} */ r) => r.id === runId)), true),
    /** The waiting step with its exact input and price. @param {string} uid @param {string} runId */
    approval(uid, runId) {
      const r = missing(get(uid).runs.find((/** @type {any} */ x) => x.id === runId)), w = r.run?.waiting;
      if (!w || active.has(runId)) throw new AppError('nothing_to_approve', 409);
      const {details} = isPure(w.tool) ? {details: {sends: false}} : effect(uid, w.tool, w.input, r.localOnly);
      return {...plans.issue(uid, bind(uid, w.tool, w.input, r.localOnly, details, runId + w.step)), tool: w.tool, risk: w.risk, step: w.step, input: w.input, uncertain: w.uncertain, ...details};
    },
    /** @param {Call & {runId: string}} call */
    async approve({uid, runId, body: b, signal, emit}) {
      const r = missing(get(uid).runs.find((/** @type {any} */ x) => x.id === runId)), w = r.run?.waiting;
      if (!w || active.has(runId)) throw new AppError('nothing_to_approve', 409);
      const {details} = isPure(w.tool) ? {details: {sends: false}} : effect(uid, w.tool, w.input, r.localOnly);
      plans.redeem(uid, b?.planId, bind(uid, w.tool, w.input, r.localOnly, details, runId + w.step));
      return drive(uid, runId, {approval: w.digest, signal, emit});
    },
    /** Goes on after an error or a stop; finished steps are kept. @param {Call & {runId: string}} call */
    async retry({uid, runId, signal, emit}) {
      const r = missing(get(uid).runs.find((/** @type {any} */ x) => x.id === runId));
      if (active.has(runId) || !r.run) throw new AppError('workflow_running', 409);
      if (!broken(r)) checked(() => reopen(r.run));
      r.endedAt = null;
      return drive(uid, runId, {signal, emit});
    },
    /** @param {string} uid @param {string} runId */
    async stop(uid, runId) {
      const r = missing(get(uid).runs.find((/** @type {any} */ x) => x.id === runId)), a = active.get(runId);
      if (a?.uid === uid) a.stop.abort();
      else if (r.run?.status === 'waiting_approval') await drive(uid, runId, {signal: AbortSignal.abort()});
      return {stopped: true};
    },
    /** @param {string} uid @param {string} runId */
    async removeRun(uid, runId) { if (active.has(runId)) throw new AppError('workflow_running', 409); const r = get(uid); r.runs = r.runs.filter((/** @type {any} */ x) => x.id !== runId); await records.save(uid); return view(uid); },

    /** Starts what is due. Called every half minute while the server runs. */
    async tick() {
      const started = [];
      for (const uid of Object.keys(config.users ?? {local: 1})) for (const w of get(uid).workflows) {
        const s = w.schedule, r = get(uid);
        if (!s || s.paused || s.nextAt > now()) continue;
        const due = s.nextAt, mine = r.runs.filter((/** @type {any} */ x) => x.workflowId === w.id);
        s.nextAt = nextRun({every: s.every, at: s.at, timeZone: s.timeZone, ...(s.weekday ? {weekday: s.weekday} : {})}, now());
        const reason = now() - due > HOUR ? 'server_was_off' : mine.some((/** @type {any} */ x) => active.has(x.id) || x.run?.status === 'waiting_approval') ? 'previous_not_finished' : null;
        if (reason) { r.runs = [{id: id('r'), workflowId: w.id, name: w.name, by: 'schedule', startedAt: new Date(due).toISOString(), endedAt: new Date(due).toISOString(), run: null, reason}, ...r.runs].slice(0, LIMITS.runs); await records.save(uid); continue; }
        const entry = create(uid, w, s.inputs, 'schedule'), stop = new AbortController();
        started.push(drive(uid, entry.id, {signal: stop.signal}).then(out => out.status === 'failed', () => true).then(async failed => {
          const now2 = get(uid).workflows.find((/** @type {any} */ x) => x.id === w.id)?.schedule;
          // Three failures in a row pause the timetable instead of failing for ever.
          if (now2) { now2.failures = failed ? now2.failures + 1 : 0; now2.paused = now2.failures >= 3; await records.save(uid); }
        }));
      }
      await Promise.all(started);
      return started.length;
    },
    /** @param {string} uid */
    async erase(uid) { stopAll(uid); for (const k of tokens.keys()) if (k.startsWith(uid + ' ')) tokens.delete(k); await files.erase(uid); await records.erase(uid); },
    async close() { for (const a of active.values()) a.stop.abort(); await records.close(); },
  };
}
