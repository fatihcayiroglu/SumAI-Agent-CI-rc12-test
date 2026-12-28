// @ts-check
// Checks answers claim by claim (RC104). The first pass is free and stays on this server; asking
// one more model is a separate, planned and approved call; running code needs its own approval.
import {AppError} from './errors.mjs';
import {checkClaims, assemble, claimsForReview, claimReview, claimReviewPlan, runIsolatedTests, isolationCapabilities, citationsIn} from './engine.mjs';
import {assertWithinDailyBudget} from './ledger.mjs';
import {digest} from './plan-store.mjs';
import {checkedModel, modelKey} from './catalog.mjs';

/** @typedef {{config: import('./config.mjs').Config, store: import('./store.mjs').UserStore, plans: ReturnType<typeof import('./plan-store.mjs').planStore>,
 *   service: ReturnType<typeof import('./service.mjs').chatService>, fetcher?: typeof fetch, now: () => number}} Deps */
/** @param {any} x @param {string[]} keys */
export const only = (x, keys) => x !== null && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k => keys.includes(k));

/** @param {any} body */
export function answersOf(body) {
  if (!Array.isArray(body?.answers) || body.answers.length < 1 || body.answers.length > 6 || typeof body.question !== 'string' || body.question.length > 20_000) throw new AppError('invalid_claim_check');
  return {question: body.question, answers: body.answers.map((/** @type {any} */ a) => {
    const {provider, model} = checkedModel(a?.provider, a?.model);
    if (typeof a.text !== 'string' || !a.text.trim() || a.text.length > 400_000) throw new AppError('invalid_claim_check');
    return {provider, id: modelKey(provider, model), text: a.text};
  })};
}
/** @param {Deps} deps */
export function verification({config, store, plans, service, fetcher}) {
  /** @param {any} body */
  const report = body => {
    const {question, answers} = answersOf(body);
    return {answers, question, report: checkClaims({question, answers: answers.map((/** @type {any} */ a) => ({id: a.id, text: a.text}))})};
  };
  /** @param {string} uid @param {any} body */
  function prepare(uid, body) {
    if (!only(body, ['question', 'answers', 'reviewer', 'consent', 'localOnly', 'budgetUsd', 'planId'])) throw new AppError('invalid_claim_check');
    const checked = report(body), open = claimsForReview(checked.report);
    // The free check already settled everything: another model would only cost money.
    if (!open.length) throw new AppError('claim_review_not_needed', 409);
    const {target, env, day, allowCloud, privacy, paid} = service.single(uid, body.reviewer, body);
    const input = {question: checked.question.slice(0, 8000) || '-', claims: open.map((/** @type {any} */ c, /** @type {number} */ i) => ({id: 'c' + (i + 1), text: c.text})), reviewer: target,
      authorProviders: [...new Set(checked.answers.map((/** @type {any} */ a) => a.provider))], approveClaimTransfer: true, allowCloud, privacy, ...paid};
    const plannedUsd = claimReviewPlan(input, env).plannedEstimatedUsd;
    assertWithinDailyBudget(store.get(uid), day, plannedUsd);
    return {input, env, day, open, plannedUsd, approval: digest({kind: 'claim-review', uid, input, keys: service.fingerprint(env)})};
  }
  return {
    capabilities: {...isolationCapabilities(), enabled: config.codeRun},
    /** @param {any} body */
    check(body) {
      if (!only(body, ['question', 'answers'])) throw new AppError('invalid_claim_check');
      const {report: out, answers} = report(body);
      return {...out, assembled: assemble(out), citations: answers.map((/** @type {any} */ a) => ({answerId: a.id, ...citationsIn(a.text)}))};
    },
    /** @param {string} uid @param {any} body */
    reviewPlan(uid, body) {
      const p = prepare(uid, body);
      return {...plans.issue(uid, p.approval), estimatedUsd: p.plannedUsd, cloudCalls: p.input.allowCloud ? 1 : 0, claims: p.open.length};
    },
    /** @param {{uid: string, body: any, signal: AbortSignal}} call */
    async review({uid, body, signal}) {
      const p = prepare(uid, body);
      plans.redeem(uid, body.planId, p.approval);
      const out = await service.billed(uid, p.day, p.plannedUsd, async () => {
        /** @type {any} */
        const value = await claimReview(p.input, /** @type {any} */ ({env: p.env, fetcher, signal}));
        return {value, calls: p.input.allowCloud ? [{observedUsd: value.budget.observedEstimatedUsd, reservedUsd: p.plannedUsd}] : []};
      });
      return {status: out.status, reason: out.reason ?? null, reviewer: p.input.reviewer, latencyMs: out.latencyMs,
        inputTokens: out.usage?.inputTokens ?? null, outputTokens: out.usage?.outputTokens ?? null, cost: {estimatedUsd: p.plannedUsd, observedUsd: p.input.allowCloud ? out.budget.observedEstimatedUsd : 0},
        claims: (out.claims ?? []).map((/** @type {any} */ c, /** @type {number} */ i) => ({claimId: p.open[i].claimId, text: p.open[i].text, verdict: c.verdict, reason: c.reason}))};
    },
    /** Runs one JavaScript answer against the user's own examples. @param {any} body */
    async runCode(body) {
      if (!config.codeRun) throw new AppError('code_run_disabled', 403);
      if (!only(body, ['source', 'name', 'cases', 'approved', 'acceptNetwork']) || typeof body.source !== 'string' || body.source.length > 100_000 || typeof body.name !== 'string' || !/^[A-Za-z_$][\w$]{0,63}$/.test(body.name) || !Array.isArray(body.cases) || body.cases.length > 20) throw new AppError('invalid_isolated_test');
      if (body.approved !== true) throw new AppError('execution_authorization_required', 403);
      const {name} = body, exported = new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function\\s*\\*?|const|let|var|class)\\s*${name.replaceAll('$', '\\$')}(?![\\w$])|\\bexport\\s*\\{[^}]*\\b${name.replaceAll('$', '\\$')}\\b`).test(body.source);
      /** @type {any} */
      const out = await runIsolatedTests({source: exported ? body.source : `${body.source}\nexport {${name}};\n`, timeoutMs: 5000, memoryMb: 128,
        cases: body.cases.map((/** @type {any} */ c, /** @type {number} */ i) => ({name: 'case ' + (i + 1), export: name, args: c?.args, expected: c?.expected})),
        authorization: {approved: true, scope: 'run_candidate_code_in_isolated_child', acceptUnrestrictedNetwork: body.acceptNetwork === true}});
      return {status: out.status, error: out.error ?? null, passed: out.passed ?? 0, total: body.cases.length, cases: (out.cases ?? []).map((/** @type {any} */ c) => ({status: c.status, error: c.error ?? c.reason ?? null})), isolation: out.isolation};
    },
  };
}
