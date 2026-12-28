// @ts-check
// A small team of models for one goal (RC106). The task list and its models are shown and can be
// edited first; one approval covers the whole fixed graph and its full reservation.
import {AppError} from './errors.mjs';
import {agentPlan, agentRun, assignModels, draftTasks, isLocalProvider, parseTasks, plannerPrompt} from './engine.mjs';
import {digest} from './plan-store.mjs';
import {checkedModel, modelKey, priceOf, pricingFor} from './catalog.mjs';
import {assertWithinDailyBudget, utcDay} from './ledger.mjs';
import {consentFor, engineEnv} from './request.mjs';
import {evidenceSummary, TASKS} from './evidence.mjs';
import {only} from './verify.mjs';

const MAX_CALLS = 16;
/** @param {import('./verify.mjs').Deps} deps */
export function agentTeams({config, store, plans, service, fetcher, now}) {
  /** Candidates with what is known about them: price, and accuracy only once it is measured well enough.
   * @param {string} uid @param {any} list @param {string} task @param {string} difficulty */
  const candidates = (uid, list, task, difficulty) => {
    if (!Array.isArray(list) || list.length < 1 || list.length > 6) throw new AppError('invalid_targets');
    const user = store.get(uid), pricing = pricingFor(config, user), {accuracy} = evidenceSummary(user, now());
    return list.map(m => {
      const {provider, model} = checkedModel(m?.provider, m?.model), measured = accuracy.find(a => a.provider === provider && a.model === model && a.task === task && a.difficulty === difficulty && a.sufficient);
      return {provider, model, local: isLocalProvider(provider), price: priceOf(pricing, provider, model, now())?.rates.outputUsdPerMillion, accuracyLower: measured?.interval95?.lower};
    });
  };
  /** @param {any} body @param {string[]} extra */
  const head = (body, extra) => {
    if (!only(body, ['goal', 'lang', 'models', 'task', ...extra]) || typeof body.goal !== 'string' || !body.goal.trim() || body.goal.length > 6000) throw new AppError('invalid_agent_run');
    return {goal: body.goal, lang: /** @type {'tr' | 'en'} */ (body.lang === 'en' ? 'en' : 'tr'), task: TASKS.includes(body.task) ? body.task : 'general'};
  };
  /** @param {string} uid @param {any} body @param {{difficulty: string, tasks: any[], finalTaskId: string}} plan */
  const staffed = (uid, body, plan) => ({difficulty: plan.difficulty, finalTaskId: plan.finalTaskId, tasks: plan.tasks, models: assignModels(plan.tasks, /** @type {any} */ (candidates(uid, body.models, body.task ?? 'general', plan.difficulty)), {difficulty: plan.difficulty})});
  /** @param {string} uid @param {any} body */
  function prepare(uid, body) {
    const {goal, lang} = head(body, ['tasks', 'maxTokens', 'maxParallel', 'sources', 'resume', 'consent', 'localOnly', 'budgetUsd', 'planId']);
    if (body.models === null || typeof body.models !== 'object' || Array.isArray(body.models)) throw new AppError('invalid_targets');
    const nowMs = now(), user = store.get(uid), pricing = pricingFor(config, user);
    /** @type {Record<string, any>} */
    const models = {}, /** @type {{provider: string, model: string}[]} */ used = [];
    for (const [id, m] of Object.entries(body.models).slice(0, 20)) {
      const one = (/** @type {any} */ x) => { const y = checkedModel(x?.provider, x?.model), target = {provider: y.provider, model: y.model}; used.push(target); return target; };
      models[id] = {...one(m), ...(m?.fallback ? {fallback: one(m.fallback)} : {})};
    }
    if (!config.localModels && used.some(m => isLocalProvider(m.provider))) throw new AppError('local_models_disabled', 403);
    const {allowCloud, privacy} = consentFor(body.consent, used, body.localOnly === true), env = engineEnv(used, p => service.keyOf(uid, p)?.key ?? null, user, config);
    /** @type {Record<string, any>} */
    const rates = {};
    for (const m of used) if (!isLocalProvider(m.provider)) {
      const price = priceOf(pricing, m.provider, m.model, nowMs);
      if (!price) throw new AppError('missing_price_estimate');
      rates[modelKey(m.provider, m.model)] = {inputUsdPerMillion: price.rates.inputUsdPerMillion, outputUsdPerMillion: price.rates.outputUsdPerMillion};
    }
    const caps = [user.budget.perRequestUsd, typeof body.budgetUsd === 'number' ? body.budgetUsd : null].filter(x => x !== null);
    const input = {goal, lang, tasks: body.tasks, models, allowCloud, approveHandoff: true, privacy, ...(allowCloud ? {rates} : {}), ...(body.sources?.length ? {sources: body.sources} : {}), ...(body.resume?.length ? {resume: body.resume} : {}),
      limits: {maxCalls: MAX_CALLS, maxCloudCalls: allowCloud ? MAX_CALLS : 0, maxTokens: 400_000, outputTokensPerTask: Number.isInteger(body.maxTokens) ? body.maxTokens : 1024, maxParallel: Number.isInteger(body.maxParallel) ? body.maxParallel : 2,
        taskTimeoutMs: 90_000, totalTimeoutMs: Math.max(1000, config.totalDeadlineMs - 5000), ...(allowCloud ? {estimatedBudgetUsd: caps.length ? Math.min(...caps) : 1000} : {})}};
    const plan = agentPlan(/** @type {any} */ (input), env), day = utcDay(nowMs), plannedUsd = plan.reserved.estimatedUsd;
    assertWithinDailyBudget(user, day, plannedUsd);
    return {input, env, day, plan, plannedUsd, approval: digest({kind: 'agents', uid, input, keys: service.fingerprint(env)})};
  }
  /** @param {string} uid @param {any} body */
  const planner = (uid, body) => {
    const {goal, lang} = head(body, ['planner', 'consent', 'localOnly', 'budgetUsd', 'planId']);
    candidates(uid, body.models, 'general', 'standard');
    return service.once(uid, body.planner, body, {kind: 'agent-planner', prompt: plannerPrompt(goal, {lang}), maxTokens: 1200, json: true});
  };
  return {
    /** Free: a task list from fixed rules. @param {string} uid @param {any} body */
    draft(uid, body) {
      const {goal, lang, task} = head(body, ['difficulty']);
      return {source: 'rules', ...staffed(uid, body, draftTasks(goal, {difficulty: body.difficulty ?? 'auto', lang, task}))};
    },
    /** @param {string} uid @param {any} body */
    plannerPlan: (uid, body) => planner(uid, body).plan(),
    /** One paid call that drafts the task list; the result is only a proposal. @param {{uid: string, body: any, signal: AbortSignal}} call */
    async plannerRun({uid, body, signal}) {
      const out = await planner(uid, body).run(body.planId, signal), {text, ...rest} = out;
      let draft = null, problem = out.error;
      if (text !== null) try { draft = staffed(uid, body, {...parseTasks(text), difficulty: 'complex'}); } catch { problem = 'invalid_planner_output'; }
      return {...rest, source: 'model', draft, error: problem};
    },
    /** @param {string} uid @param {any} body */
    plan(uid, body) {
      const {plan, approval, input} = prepare(uid, body);
      return {...plans.issue(uid, approval), tasks: plan.tasks, finalTaskId: plan.finalTaskId, reserved: plan.reserved, estimatedUsd: plan.reserved.estimatedUsd, cloudCalls: plan.reserved.cloudCalls, limits: {totalTimeoutMs: input.limits.totalTimeoutMs, outputTokensPerTask: input.limits.outputTokensPerTask}};
    },
    /** @param {{uid: string, body: any, signal: AbortSignal, emit: (event: unknown) => void}} call */
    async run({uid, body, signal, emit}) {
      const p = prepare(uid, body);
      plans.redeem(uid, body.planId, p.approval);
      return service.billed(uid, p.day, p.plannedUsd, async () => {
        /** @type {any} */
        const value = await agentRun(/** @type {any} */ (p.input), /** @type {any} */ ({env: p.env, fetcher, signal, onEvent: emit}));
        return {value, calls: value.tasks.flatMap((/** @type {any} */ t) => t.attempts).filter((/** @type {any} */ a) => !isLocalProvider(a.provider)).map((/** @type {any} */ a) => ({observedUsd: a.observedUsd, reservedUsd: a.estimatedUsd}))};
      });
    },
  };
}
