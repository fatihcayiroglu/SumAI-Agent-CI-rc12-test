// @ts-check
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import multer from 'multer';
import {AppError, safeCode} from './errors.mjs';
import {accessTokens} from './auth.mjs';
import {buildId, proof, NONCE} from './instance.mjs';
import {rateLimiter, concurrencyGate} from './limits.mjs';
import {planStore} from './plan-store.mjs';
import {responseCache} from './response-cache.mjs';
import {incidentLog} from './incidents.mjs';
import {keyVault} from './vault.mjs';
import {UserStore} from './store.mjs';
import {chatService} from './service.mjs';
import {verification} from './verify.mjs';
import {sourceResearch} from './sources.mjs';
import {agentTeams} from './agents.mjs';
import {learning} from './learning.mjs';
import {toolbox} from './tools.mjs';
import {only} from './verify.mjs';
import {backgroundService} from './background.mjs';
import {taskRunner} from './tasks.mjs';
import {memories} from './memory.mjs';
import {extractDocument, imageMime} from './documents.mjs';
import {evidenceSummary} from './evidence.mjs';
import {committedUsd, utcDay} from './ledger.mjs';
import {modelCatalog, checkedModel, modelKey, LABELS, priceOf, pricingFor} from './catalog.mjs';
import {EXECUTABLE_PROVIDER_IDS, PROVIDERS, isLocalProvider, release, customEndpoint} from './engine.mjs';

const UPLOAD_BYTES = 10 * 1024 * 1024;
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;
// Engine and app codes that say "you asked for something not possible" rather than "we broke".
const CLIENT_CODES = new Set(['cloud_consent_required', 'estimated_budget_exceeded', 'missing_price_estimate', 'no_qualified_provider', 'no_capable_provider', 'fresh_evidence_required', 'insufficient_accuracy',
  'credential_in_input', 'duplicate_model', 'invalid_prompt', 'invalid_check', 'invalid_limits', 'invalid_providers', 'invalid_routing', 'invalid_qualification', 'invalid_cascade', 'invalid_retry', 'retry_budget_exceeded',
  'total_limit_exceeded', 'cloud_call_limit', 'custom_key_reuse', 'invalid_custom_endpoint', 'invalid_gemini_model', 'invalid_context_budget', 'required_context_exceeds_budget', 'invalid_accuracy_profile', 'evidence_day_changed',
  'performance_day_changed', 'invalid_judge_input', 'invalid_judge_candidates', 'duplicate_judge_model', 'judge_provider_not_distinct', 'judge_cloud_approval_and_budget_required', 'privacy_local_only_violation',
  'privacy_provider_not_allowed', 'invalid_claim_check', 'invalid_claim_review', 'claim_review_not_needed', 'reviewer_provider_not_distinct', 'invalid_isolated_test', 'execution_authorization_required',
  'isolation_unavailable', 'isolation_insufficient_network_unrestricted', 'invalid_source_check', 'invalid_source_url', 'duplicate_source', 'invalid_research', 'invalid_search_query', 'invalid_search_engine',
  'invalid_agent_run', 'invalid_agent_plan', 'agent_dependency_cycle', 'agent_limit_exceeded', 'agent_prompt_too_long', 'invalid_agent_resume']);

/** @param {{config: import('./config.mjs').Config}} deps @returns {import('express').RequestHandler} */
function securityHeaders({config}) {
  // Everything the page needs comes from this server, so opening it contacts nobody else.
  const csp = ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'",
    "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "connect-src 'self'"].join('; ');
  return (_req, res, next) => {
    res.set({
      'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
      ...(config.production ? {'Strict-Transport-Security': 'max-age=31536000'} : {}),
    });
    next();
  };
}
/** Tokens travel in a header, so classic CSRF has no cookie to ride on. Foreign origins are still
 * refused. @param {import('./config.mjs').Config} config @returns {import('express').RequestHandler} */
function sameOrigin(config) {
  return (req, _res, next) => {
    if (!config.users && !LOOPBACK_HOST.test(req.get('host') ?? '')) throw new AppError('forbidden_host', 403); // DNS rebinding
    const origin = req.get('origin');
    if (origin !== undefined) {
      let host = null;
      try { host = new URL(origin).host; } catch { /* "null" and malformed origins are foreign */ }
      if (host !== req.get('host') && !config.allowedOrigins.includes(origin)) throw new AppError('forbidden_origin', 403);
    } else if (req.get('sec-fetch-site') === 'cross-site') throw new AppError('forbidden_origin', 403);
    next();
  };
}

/**
 * @param {{config: import('./config.mjs').Config, fetcher?: typeof fetch, now?: () => number, log?: (entry: Record<string, unknown>) => void, transport?: any, service?: {self?: boolean, stop?: () => Promise<void>, run?: import('./background.mjs').Runner, platform?: string, home?: string}}} options service: how this process was started; transport: tests replace the network that reads web pages
 */
export function createApp({config, fetcher, now = Date.now, log = entry => console.log(JSON.stringify(entry)), transport, service: host = {}}) {
  const access = accessTokens(config), store = new UserStore({dir: config.dataDir});
  const vault = keyVault({store, vaultKey: config.vaultKey, now});
  const plans = planStore({ttlMs: config.planTtlMs, now}), cache = responseCache({ttlMs: config.cacheTtlMs, now}), incidents = incidentLog({now});
  const service = chatService({config, store, vault, plans, cache, incidents, fetcher, now});
  const verify = verification({config, store, plans, service, fetcher, now}), sources = sourceResearch({config, store, plans, service, now, transport});
  const learned = learning({store, now}), memory = memories({store, now});
  const tools = toolbox({config, store, plans, service, vault, fetcher, verify, now, transport, log, dataDir: config.dataDir});
  const tasks = taskRunner({config, store, plans, service, fetcher, now, tools, dataDir: config.dataDir});
  const agents = agentTeams({config, store, plans, service, fetcher, now});
  const background = backgroundService({config, startedAt: new Date(now()).toISOString(), ...host});
  const {limits} = config, build = buildId();
  const perIp = rateLimiter({perMinute: limits.ipPerMinute, now}), perUser = rateLimiter({perMinute: limits.userPerMinute, now});
  const perExecution = rateLimiter({perMinute: limits.executePerMinute, now}), perUpload = rateLimiter({perMinute: limits.uploadsPerMinute, now});
  const running = concurrencyGate({perUser: limits.concurrentPerUser, global: limits.concurrentGlobal}), parsing = concurrencyGate({perUser: 1, global: 3});
  const shutdown = new AbortController();

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxy);
  app.use(securityHeaders({config}));
  app.get('/healthz', (_req, res) => { res.set('Cache-Control', 'no-store').json({status: 'ok', engine: release.version}); });
  // Lets the launcher recognise this user's running copy. Without the token it proves nothing.
  if (access.single) app.get('/instance', (req, res, next) => {
    const {nonce} = req.query;
    if (typeof nonce !== 'string' || !NONCE.test(nonce) || !LOOPBACK_HOST.test(req.get('host') ?? '')) { next(); return; }
    res.set('Cache-Control', 'no-store').json({build, proof: proof(/** @type {string} */ (access.single), nonce, build, req.socket.localPort ?? 0)});
  });

  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); perIp(req.ip ?? 'unknown'); next(); });
  api.use(sameOrigin(config));
  api.use(access.authenticate);
  api.use((_req, res, next) => { perUser(res.locals.uid); next(); });
  const json = express.json({limit: '2mb', strict: true}), large = express.json({limit: '4mb', strict: true});

  /** What a browser may learn about an error. @param {any} error @param {import('express').Request} req @returns {{status: number, code: string, details?: Record<string, unknown>}} */
  function failure(error, req) {
    if (error instanceof AppError) return {status: error.status, code: error.code, details: error.details};
    const type = typeof error?.type === 'string' ? error.type : '', engineCode = safeCode(error);
    if (type === 'entity.too.large') return {status: 413, code: 'request_too_large'};
    if (type.startsWith('entity.') || type.startsWith('encoding.') || type.startsWith('charset.') || error?.status === 400) return {status: 400, code: 'invalid_request'};
    if (engineCode && (CLIENT_CODES.has(engineCode) || /^missing_or_invalid_(?:key|model)_[a-z]+$/.test(engineCode))) return {status: 400, code: engineCode};
    // Unknown failures are logged by code and place only; messages may quote user text.
    log({event: 'request_failed', method: req.method, path: req.route?.path ?? 'unmatched', code: engineCode ?? 'unknown', name: typeof error?.name === 'string' ? error.name.slice(0, 40) : 'unknown', at: String(error?.stack ?? '').split('\n').find(l => l.includes('/src/'))?.trim().replace(/^at .*\/src\//, 'src/').slice(0, 80) ?? null});
    return {status: 500, code: 'internal_error'};
  }
  /** Work stops when the browser goes away, on shutdown, or at the overall deadline.
   * `emit` sends progress lines ahead of the result, for work that takes minutes.
   * @template T @param {import('express').Response} res @param {(signal: AbortSignal, emit: (event: unknown) => void) => Promise<T>} work */
  async function execute(res, work) {
    const {uid} = res.locals;
    perExecution(uid);
    const leave = running.enter(uid), gone = new AbortController();
    const onClose = () => { if (!res.writableEnded) gone.abort(); };
    const onShutdown = () => gone.abort();
    // A plain timer instead of AbortSignal.any/timeout: nothing outlives the request.
    const deadline = setTimeout(() => gone.abort(), config.totalDeadlineMs);
    res.on('close', onClose);
    shutdown.signal.addEventListener('abort', onShutdown, {once: true});
    const line = (/** @type {unknown} */ data) => { if (res.destroyed) return; if (!res.headersSent) res.type('application/x-ndjson'); res.write(JSON.stringify(data) + '\n'); };
    try {
      const out = await work(gone.signal, event => line({event}));
      if (res.headersSent) { line({done: out}); res.end(); } else if (!res.destroyed) res.json(out);
    } catch (error) {
      if (!res.headersSent) throw error;
      line({error: failure(error, res.req).code});
      res.end();
    } finally {
      clearTimeout(deadline);
      res.off('close', onClose);
      shutdown.signal.removeEventListener('abort', onShutdown);
      leave();
    }
  }

  api.get('/me', (_req, res) => {
    const {uid} = res.locals, user = store.get(uid), nowMs = now(), pricing = pricingFor(config, user);
    /** @param {{provider: string, model: string}} m */
    const price = m => {
      if (isLocalProvider(m.provider)) return null;
      const entry = priceOf(pricing, m.provider, m.model, nowMs);
      return entry ? {input: entry.rates.inputUsdPerMillion, output: entry.rates.outputUsdPerMillion, source: entry.source.reference, checkedOn: entry.retrievedAt, own: entry.source.kind === 'operator_entry'} : null;
    };
    res.json({
      user: uid, engine: release.version, build,
      providers: EXECUTABLE_PROVIDER_IDS.filter((/** @type {string} */ p) => (config.localModels || !isLocalProvider(p)) && (p !== 'custom' || config.customHosts.length)).map((/** @type {string} */ p) => {
        const key = isLocalProvider(p) ? null : service.keyOf(uid, p);
        return {id: p, label: LABELS[/** @type {'openai'} */ (p)], local: isLocalProvider(p), key: isLocalProvider(p) ? 'not_needed' : key?.source ?? 'missing', kind: PROVIDERS[/** @type {'openai'} */ (p)].kind};
      }),
      models: modelCatalog(config).map((/** @type {any} */ m) => ({provider: m.provider, model: m.model, label: m.label, default: m.default === true, vision: m.vision === true, shutdownOn: m.shutdownOn ?? null, price: price(m)})),
      rates: user.rates, custom: user.custom, customHosts: config.customHosts, keysPersistent: vault.persistent,
      budget: user.budget, spentTodayUsd: committedUsd(user, utcDay(nowMs)), usageToday: user.ledger[utcDay(nowMs)] ? {calls: user.ledger[utcDay(nowMs)].calls, unpricedCalls: user.ledger[utcDay(nowMs)].unpricedCalls, uncertainCalls: user.ledger[utcDay(nowMs)].uncertainCalls} : {calls: 0, unpricedCalls: 0, uncertainCalls: 0},
      votes: user.votes, totalChats: user.totalChats, codeRun: {enabled: verify.capabilities.enabled && verify.capabilities.permissionModel, network: verify.capabilities.network}, research: config.research, learning: user.learning.enabled, memory: {enabled: user.memory.enabled, projects: user.memory.projects},
    });
  });
  api.get('/evidence', (_req, res) => { res.json(evidenceSummary(store.get(res.locals.uid), now())); });

  api.put('/keys/:provider', json, async (req, res) => {
    const {uid} = res.locals;
    await vault.save(uid, req.params.provider, req.body?.key);
    incidents.clear(uid, String(req.params.provider));
    res.json({saved: true, persistent: vault.persistent});
  });
  api.delete('/keys/:provider', async (req, res) => {
    await vault.remove(res.locals.uid, req.params.provider);
    incidents.clear(res.locals.uid, String(req.params.provider));
    res.json({removed: true});
  });
  api.put('/settings', json, async (req, res) => {
    const {uid} = res.locals, b = req.body;
    if (b === null || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['budget', 'custom', 'rate'].includes(k))) throw new AppError('invalid_settings');
    const user = store.get(uid), usd = (/** @type {any} */ v, /** @type {number} */ max) => v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
    if (b.budget !== undefined && (!b.budget || !usd(b.budget.perRequestUsd, 1000) || !usd(b.budget.dailyUsd, 100_000))) throw new AppError('invalid_budget');
    if (b.custom !== undefined && b.custom !== null) {
      if (typeof b.custom?.host !== 'string' || !config.customHosts.includes(b.custom.host)) throw new AppError('custom_host_not_allowed', 403);
      customEndpoint({SUMAI_CUSTOM_TRUSTED_HOST: b.custom.host, SUMAI_CUSTOM_ENDPOINT: `https://${b.custom.host}/v1/chat/completions`});
    }
    let rateKey = null;
    if (b.rate !== undefined) {
      const m = checkedModel(b.rate?.provider, b.rate?.model);
      rateKey = modelKey(m.provider, m.model);
      if (isLocalProvider(m.provider) || !(b.rate.inputUsdPerMillion === null || typeof b.rate.inputUsdPerMillion === 'number' && usd(b.rate.inputUsdPerMillion, 100_000) && typeof b.rate.outputUsdPerMillion === 'number' && usd(b.rate.outputUsdPerMillion, 100_000)) ||
        !Object.hasOwn(user.rates, rateKey) && Object.keys(user.rates).length >= 50) throw new AppError('invalid_rate');
    }
    // Everything is valid; apply it together.
    if (b.budget) user.budget = {perRequestUsd: b.budget.perRequestUsd, dailyUsd: b.budget.dailyUsd};
    if (b.custom !== undefined) user.custom = b.custom && {host: b.custom.host};
    if (rateKey) {
      if (b.rate.inputUsdPerMillion === null) delete user.rates[rateKey];
      else user.rates[rateKey] = {inputUsdPerMillion: b.rate.inputUsdPerMillion, outputUsdPerMillion: b.rate.outputUsdPerMillion, setOn: utcDay(now())};
    }
    await store.save(uid);
    res.json({saved: true});
  });
  api.post('/vote', json, async (req, res) => { res.json(await learned.vote(res.locals.uid, req.body)); });
  api.get('/learning', (_req, res) => { res.json(learned.view(res.locals.uid)); });
  api.put('/learning', json, async (req, res) => { res.json(await learned.configure(res.locals.uid, req.body)); });
  api.delete('/learning', async (_req, res) => { res.json(await learned.reset(res.locals.uid)); });
  api.get('/tools', (_req, res) => { res.json(tools.view(res.locals.uid)); });
  api.put('/tools/policy', json, async (req, res) => { res.json(await tools.setPolicy(res.locals.uid, req.body)); });
  api.post('/tools/plan', large, (req, res) => { res.json(tools.plan(res.locals.uid, req.body)); });
  api.post('/tools/run', large, (req, res) => execute(res, (signal, emit) => tools.run({uid: res.locals.uid, body: req.body, signal, emit})));
  api.delete('/tools/history', async (_req, res) => { res.json(await tools.clearHistory(res.locals.uid)); });
  api.post('/tools/servers/plan', json, async (req, res) => { res.json(await tools.servers.plan(res.locals.uid, req.body)); });
  api.post('/tools/servers', json, (req, res) => execute(res, (signal, emit) => tools.servers.connect({uid: res.locals.uid, body: req.body, signal, emit}).then(() => tools.view(res.locals.uid))));
  api.get('/tools/servers/discover', async (_req, res) => { res.json(await tools.servers.discover()); });
  api.get('/tools/servers/isolation', async (_req, res) => { res.json(await tools.servers.isolation()); });
  api.post('/tools/servers/:id/test', (req, res) => execute(res, (signal, emit) => tools.servers.test({uid: res.locals.uid, id: String(req.params.id), body: null, signal, emit})));
  api.post('/tools/servers/:id/read', json, (req, res) => execute(res, (signal, emit) => tools.servers.read({uid: res.locals.uid, id: String(req.params.id), body: req.body, signal, emit})));
  api.put('/tools/servers/:id', json, async (req, res) => { await tools.servers.change(res.locals.uid, req.params.id, req.body); res.json(tools.view(res.locals.uid)); });
  api.delete('/tools/servers/:id', async (req, res) => { await tools.servers.remove(res.locals.uid, req.params.id); res.json(tools.view(res.locals.uid)); });
  api.post('/workflows', json, async (req, res) => { res.json(await tools.saveWorkflow(res.locals.uid, req.body)); });
  api.put('/workflows/:id', json, async (req, res) => { res.json(await tools.saveWorkflow(res.locals.uid, req.body, req.params.id)); });
  api.delete('/workflows/:id', async (req, res) => { res.json(await tools.removeWorkflow(res.locals.uid, req.params.id)); });
  // Only where the computer belongs to the one user.
  const own = () => { if (config.users) throw new AppError('service_single_user', 403); };
  api.get('/background', async (_req, res) => { own(); res.json(await background.status()); });
  api.put('/background', json, async (req, res) => {
    own();
    if (!only(req.body, ['autostart']) || typeof req.body.autostart !== 'boolean') throw new AppError('invalid_request');
    await background.install(req.body);
    res.json(await background.status());
  });
  // When this process is the service, it answers first and ends then.
  const leave = (/** @type {import('express').Response} */ res) => { if (host.self) res.once('finish', () => { setTimeout(() => { void host.stop?.(); }, 100); }); };
  api.delete('/background', async (_req, res) => { own(); await background.unregister(); leave(res); res.json({...await background.status(), ending: host.self === true}); });
  api.post('/background/stop', (_req, res) => { own(); if (!host.self) throw new AppError('service_not_running', 409); leave(res); res.json({ending: true, pid: process.pid}); });
  api.put('/automation', json, async (req, res) => { res.json(await tools.automation(res.locals.uid, req.body)); });
  api.put('/workflows/:id/schedule', json, async (req, res) => { res.json(await tools.schedule(res.locals.uid, req.params.id, req.body)); });
  api.post('/workflows/:id/runs', json, (req, res) => execute(res, (signal, emit) => tools.start({uid: res.locals.uid, workflowId: String(req.params.id), body: req.body, signal, emit})));
  api.get('/runs/:id', (req, res) => { res.json(tools.show(res.locals.uid, req.params.id)); });
  api.delete('/runs/:id', async (req, res) => { res.json(await tools.removeRun(res.locals.uid, req.params.id)); });
  api.post('/runs/:id/approval', (req, res) => { res.json(tools.approval(res.locals.uid, req.params.id)); });
  api.post('/runs/:id/approve', json, (req, res) => execute(res, (signal, emit) => tools.approve({uid: res.locals.uid, runId: String(req.params.id), body: req.body, signal, emit})));
  api.post('/runs/:id/retry', (req, res) => execute(res, (signal, emit) => tools.retry({uid: res.locals.uid, runId: String(req.params.id), body: null, signal, emit})));
  api.post('/runs/:id/stop', async (req, res) => { res.json(await tools.stop(res.locals.uid, req.params.id)); });
  api.get('/tasks', (_req, res) => { res.json(tasks.list(res.locals.uid)); });
  api.post('/tasks/plan', json, (req, res) => { res.json(tasks.plan(res.locals.uid, req.body)); });
  api.post('/tasks', json, (req, res) => execute(res, (signal, emit) => tasks.start({uid: res.locals.uid, body: req.body, signal, emit})));
  api.get('/tasks/:id', (req, res) => { res.json(tasks.show(res.locals.uid, req.params.id)); });
  api.delete('/tasks/:id', async (req, res) => { res.json(await tasks.remove(res.locals.uid, req.params.id)); });
  api.post('/tasks/:id/approval', (req, res) => { res.json(tasks.approval(res.locals.uid, req.params.id)); });
  api.post('/tasks/:id/decide', json, (req, res) => execute(res, (signal, emit) => tasks.decide({uid: res.locals.uid, id: String(req.params.id), body: req.body, signal, emit})));
  api.post('/tasks/:id/more/plan', (req, res) => { res.json(tasks.resumePlan(res.locals.uid, req.params.id)); });
  api.post('/tasks/:id/more', json, (req, res) => execute(res, (signal, emit) => tasks.resume({uid: res.locals.uid, id: String(req.params.id), body: req.body, signal, emit})));
  api.post('/tasks/:id/stop', async (req, res) => { res.json(await tasks.stop(res.locals.uid, req.params.id)); });
  const ownFiles = (/** @type {string} */ uid) => { if (!config.localTools) throw new AppError('files_disabled', 403); return uid; };
  api.get('/files', async (_req, res) => { res.json({files: await tools.files.list(ownFiles(res.locals.uid))}); });
  api.get('/files/:name', async (req, res) => { res.json({name: req.params.name, text: await tools.files.read(ownFiles(res.locals.uid), req.params.name)}); });
  api.put('/files/:name', json, async (req, res) => { const uid = ownFiles(res.locals.uid); await tools.files.write(uid, req.params.name, req.body?.text); res.json({files: await tools.files.list(uid)}); });
  api.delete('/files/:name', async (req, res) => { const uid = ownFiles(res.locals.uid); await tools.files.remove(uid, req.params.name); res.json({files: await tools.files.list(uid)}); });
  api.get('/memory', (_req, res) => { res.json(memory.view(res.locals.uid)); });
  api.put('/memory', json, async (req, res) => { res.json(await memory.configure(res.locals.uid, req.body)); });
  api.post('/memory', json, async (req, res) => { res.json(await memory.add(res.locals.uid, req.body)); });
  api.delete('/memory', async (req, res) => { res.json(await memory.clear(res.locals.uid, req.query.scope)); });
  api.get('/memory/export', (_req, res) => { res.json(memory.export(res.locals.uid)); });
  api.post('/memory/import', json, async (req, res) => { res.json(await memory.import(res.locals.uid, req.body)); });
  api.post('/memory/summary', json, (req, res) => { res.json(memory.summary(req.body)); });
  api.post('/memory/projects', json, async (req, res) => { res.json(await memory.addProject(res.locals.uid, req.body)); });
  api.delete('/memory/projects/:id', async (req, res) => { res.json(await memory.removeProject(res.locals.uid, req.params.id)); });
  api.put('/memory/notes/:id', json, async (req, res) => { res.json(await memory.change(res.locals.uid, req.params.id, req.body)); });
  api.delete('/memory/notes/:id', async (req, res) => { res.json(await memory.remove(res.locals.uid, req.params.id)); });
  api.delete('/data', async (_req, res) => {
    const {uid} = res.locals;
    vault.forget(uid);
    cache.forget(uid);
    plans.forget(uid);
    incidents.clear(uid);
    await tasks.erase(uid);
    await tools.erase(uid);
    await store.erase(uid);
    res.json({erased: true});
  });

  api.post('/plan', json, (req, res) => { res.json(service.plan(res.locals.uid, req.body)); });
  api.post('/chat', json, (req, res) => execute(res, signal => service.execute({uid: res.locals.uid, body: req.body, signal})));
  api.post('/judge/plan', json, (req, res) => { res.json(service.judgePlan(res.locals.uid, req.body)); });
  api.post('/judge', json, (req, res) => execute(res, signal => service.judge({uid: res.locals.uid, body: req.body, signal})));

  api.post('/verify', json, (req, res) => execute(res, async () => verify.check(req.body)));
  api.post('/verify/review/plan', json, (req, res) => { res.json(verify.reviewPlan(res.locals.uid, req.body)); });
  api.post('/verify/review', json, (req, res) => execute(res, signal => verify.review({uid: res.locals.uid, body: req.body, signal})));
  api.post('/verify/code', json, (req, res) => execute(res, () => verify.runCode(req.body)));
  api.post('/agents/draft', json, (req, res) => { res.json(agents.draft(res.locals.uid, req.body)); });
  api.post('/agents/planner/plan', json, (req, res) => { res.json(agents.plannerPlan(res.locals.uid, req.body)); });
  api.post('/agents/planner', json, (req, res) => execute(res, signal => agents.plannerRun({uid: res.locals.uid, body: req.body, signal})));
  api.post('/agents/plan', large, (req, res) => { res.json(agents.plan(res.locals.uid, req.body)); });
  api.post('/agents', large, (req, res) => execute(res, (signal, emit) => agents.run({uid: res.locals.uid, body: req.body, signal, emit})));
  api.post('/sources/plan', json, (req, res) => { res.json(sources.plan(res.locals.uid, req.body)); });
  api.post('/sources', json, (req, res) => execute(res, signal => sources.fetch({uid: res.locals.uid, body: req.body, signal})));
  api.post('/sources/check', large, (req, res) => execute(res, async () => sources.check(req.body)));
  api.post('/sources/meaning/plan', large, (req, res) => { res.json(sources.meaningPlan(res.locals.uid, req.body)); });
  api.post('/sources/meaning', large, (req, res) => execute(res, signal => sources.meaning({uid: res.locals.uid, body: req.body, signal})));
  api.post('/sources/answer/plan', large, (req, res) => { res.json(sources.answerPlan(res.locals.uid, req.body)); });
  api.post('/sources/answer', large, (req, res) => execute(res, signal => sources.answer({uid: res.locals.uid, body: req.body, signal})));

  // Uploads stay in memory: no file with a user's content is ever left on the server's disk.
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: UPLOAD_BYTES, files: 1, fields: 2, fieldSize: 64_000, parts: 4, headerPairs: 50}});
  /** @param {string} field @returns {import('express').RequestHandler} */
  const single = field => {
    const parse = upload.single(field);
    return (req, res, next) => {
      perUpload(res.locals.uid);
      const leave = parsing.enter(res.locals.uid);
      res.once('close', leave);
      parse(req, res, error => {
        if (!error) { next(); return; }
        next(new AppError(error?.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'invalid_upload', error?.code === 'LIMIT_FILE_SIZE' ? 413 : 400));
      });
    };
  };
  api.post('/upload', single('file'), async (req, res) => {
    if (!req.file) throw new AppError('invalid_upload');
    // multer hands over the raw header bytes as latin1; restore non-ASCII names.
    const filename = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(-200);
    const out = await extractDocument(req.file.buffer, filename);
    res.json({...out, filename});
  });
  api.post('/image/plan', json, (req, res) => {
    const {image, request} = req.body ?? {};
    if (!/^[0-9a-f]{64}$/.test(image?.sha256 ?? '') || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(image?.mimeType) || !Number.isSafeInteger(image?.bytes) || !request || typeof request !== 'object') throw new AppError('invalid_upload');
    res.json(service.imagePlan(res.locals.uid, request, {sha256: image.sha256, mimeType: image.mimeType, bytes: image.bytes}));
  });
  api.post('/image', single('image'), async (req, res) => {
    if (!req.file) throw new AppError('invalid_upload');
    const mimeType = imageMime(req.file.buffer);
    if (!mimeType) throw new AppError('unsupported_file', 415);
    /** @type {any} */
    let body;
    try { body = JSON.parse(req.body.request); } catch { throw new AppError('invalid_upload'); }
    if (!body || typeof body !== 'object') throw new AppError('invalid_upload');
    const data = req.file.buffer, image = {sha256: createHash('sha256').update(data).digest('hex'), mimeType, bytes: data.length};
    await execute(res, signal => service.image({uid: res.locals.uid, body, image, data, signal}));
  });
  api.use((_req, _res, next) => { next(new AppError('not_found', 404)); });
  app.use('/api', api);

  // A build older than the program would mix two versions, so the unbundled page is served instead.
  const built = () => { try { return readFileSync(join(config.distDir, '.build'), 'utf8'); } catch { return null; } };
  const site = config.production && built() === build ? config.distDir : config.publicDir;
  // Formulas in answers. The page loads it only when it needs it.
  app.get('/vendor/katex.mjs', (_req, res) => { res.sendFile(fileURLToPath(import.meta.resolve('katex/dist/katex.mjs')), {headers: {'Cache-Control': 'no-cache'}, dotfiles: 'allow'}); });
  app.use(express.static(site, {index: 'index.html', dotfiles: 'deny', setHeaders: (res, path) => { res.set('Cache-Control', /-[A-Z0-9]{8}\.(?:js|css)$/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'); }}));
  app.use((_req, res) => { res.status(404).json({error: 'not_found'}); });

  /** @param {any} error @param {import('express').Request} _req @param {import('express').Response} res @param {import('express').NextFunction} next @returns {void} */
  const onError = (error, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    const {status, code, details} = failure(error, res.req);
    if (details?.retryAfterSeconds) res.set('Retry-After', String(details.retryAfterSeconds));
    if (status === 401) res.set('WWW-Authenticate', 'Bearer');
    res.status(status).json({error: code, ...(details ? {details} : {})});
  };
  app.use(onError);

  return {
    app, store, localToken: access.single, staleBuild: config.production && ![null, build].includes(built()),
    internals: {plans, cache, running},
    async close() { shutdown.abort(); await tasks.close(); await tools.close(); await store.close(); },
    /** Starts scheduled workflows that are due. */
    tick: () => tools.tick(),
  };
}
