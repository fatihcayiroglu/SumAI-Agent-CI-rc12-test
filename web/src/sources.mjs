// @ts-check
// Internet sources for answers (RC105). Reading pages is free but contacts other servers, so it is
// planned, shown host by host and approved each time. The browser holds the texts; nothing is stored.
import {AppError} from './errors.mjs';
import {assemble, assessSource, checkGrounded, checkSources, groundedPrompt, meaningPrompt, readMeaning, research, researchPlan} from './engine.mjs';
import {digest} from './plan-store.mjs';
import {answersOf, only} from './verify.mjs';

/** @param {import('./verify.mjs').Deps & {transport?: any}} deps */
export function sourceResearch({config, plans, service, now, transport}) {
  /** @param {any} list */
  const sourcesOf = list => {
    if (!Array.isArray(list) || list.length > 12) throw new AppError('invalid_source_check');
    return list.map(s => only(s, ['url', 'title', 'text', 'publishedOn', 'type', 'meta']) ? s : (() => { throw new AppError('invalid_source_check'); })());
  };
  /** @param {string} uid @param {any} body */
  const prepare = (uid, body) => {
    if (!config.research) throw new AppError('research_disabled', 403);
    if (!only(body, ['urls', 'search', 'localOnly', 'planId'])) throw new AppError('invalid_research');
    const input = {...(body.urls?.length ? {urls: body.urls} : {}), ...(body.search ? {search: body.search} : {}), privacy: {localOnly: body.localOnly === true}}, options = {knownKeys: service.secrets(uid)};
    return {input, options, plan: researchPlan(input, /** @type {any} */ (options)), approval: digest({kind: 'research', uid, input})};
  };
  /** @param {string} uid @param {any} body */
  const prepareAnswer = (uid, body) => {
    if (!only(body, ['question', 'sources', 'model', 'lang', 'consent', 'localOnly', 'budgetUsd', 'planId']) || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 8000) throw new AppError('invalid_source_check');
    const sources = sourcesOf(body.sources).map(s => assessSource(s, {query: body.question, nowMs: now()}));
    if (!sources.length) throw new AppError('invalid_source_check');
    return {sources, call: service.once(uid, body.model, body, {kind: 'grounded', prompt: groundedPrompt(body.question, sources, {lang: body.lang === 'en' ? 'en' : 'tr'}), maxTokens: 1500})};
  };
  /** One model reads for meaning; every passage it names is looked up in the sources. @param {string} uid @param {any} body */
  const prepareMeaning = (uid, body) => {
    if (!only(body, ['claims', 'sources', 'model', 'lang', 'consent', 'localOnly', 'budgetUsd', 'planId'])) throw new AppError('invalid_source_check');
    const sources = sourcesOf(body.sources).map(s => assessSource(s, {nowMs: now()}));
    if (!sources.length) throw new AppError('invalid_source_check');
    return {sources, call: service.once(uid, body.model, body, {kind: 'meaning', prompt: meaningPrompt(body.claims, sources, {lang: body.lang === 'en' ? 'en' : 'tr'}), maxTokens: 2000})};
  };
  return {
    /** @param {string} uid @param {any} body */
    meaningPlan: (uid, body) => prepareMeaning(uid, body).call.plan(),
    /** @param {{uid: string, body: any, signal: AbortSignal}} call */
    async meaning({uid, body, signal}) {
      const {sources, call} = prepareMeaning(uid, body), {text, ...out} = await call.run(body.planId, signal);
      return {...out, reading: text === null ? null : readMeaning(text, body.claims, sources)};
    },
    /** @param {string} uid @param {any} body */
    plan(uid, body) {
      const {plan, approval} = prepare(uid, body);
      return {...plans.issue(uid, approval), hosts: plan.hosts, query: plan.query, requests: plan.requests};
    },
    /** @param {{uid: string, body: any, signal: AbortSignal}} call */
    async fetch({uid, body, signal}) {
      const {input, options, plan, approval} = prepare(uid, body);
      plans.redeem(uid, body.planId, approval);
      return research({...input, approveWebAccess: true, approvedHosts: plan.hosts}, {...transport, ...options, signal});
    },
    /** Offline: rates given sources and ties the claims to them. @param {any} body */
    check(body) {
      if (body?.links !== undefined && !Array.isArray(body.links)) throw new AppError('invalid_source_check');
      if (!only(body, ['question', 'answers', 'sources', 'links'])) throw new AppError('invalid_source_check');
      const {question, answers} = answersOf(body);
      const out = checkSources({question, answers: answers.map((/** @type {any} */ a) => ({id: a.id, text: a.text})), sources: sourcesOf(body.sources), ...(body.links ? {links: body.links.slice(0, 30).map((/** @type {any} */ l) => ({url: l?.url, status: l?.status, ...(l?.finalUrl ? {finalUrl: l.finalUrl} : {})}))} : {})}, {nowMs: now()});
      return {...out, assembled: assemble(out)};
    },
    /** @param {string} uid @param {any} body */
    answerPlan: (uid, body) => prepareAnswer(uid, body).call.plan(),
    /** @param {{uid: string, body: any, signal: AbortSignal}} call */
    async answer({uid, body, signal}) {
      const {sources, call} = prepareAnswer(uid, body), out = await call.run(body.planId, signal);
      return {...out, grounding: out.text === null ? null : checkGrounded(out.text, sources)};
    },
  };
}
