// @ts-check
// Personal preferences (RC107): off until the user turns them on. What is kept per vote is the
// model, the kind of task, the time and a random answer id; no question and no answer text.
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {AppError} from './errors.mjs';
import {preferenceProfile, PREFERENCE_RULES} from './engine.mjs';
import {evidenceSummary, TASKS} from './evidence.mjs';
import {checkedModel, modelKey} from './catalog.mjs';

/** @typedef {{answer: string, at: string, task: string, provider: string, model: string, vote: number}} Vote */
/** @typedef {import('./store.mjs').UserRecord} User */
const mac = (/** @type {string} */ secret, /** @type {string[]} */ parts) => createHmac('sha256', Buffer.from(secret, 'base64url')).update(JSON.stringify(parts)).digest('base64url');
export const newSecret = () => randomBytes(32).toString('base64url');
/** Proof that this server gave this answer, so votes cannot be made up for answers that never were.
 * @param {User} user @param {{provider: string, model: string}} m @param {string} task @param {string} [id] */
export function receiptFor(user, m, task, id = randomBytes(9).toString('base64url')) {
  return [id, task, mac(/** @type {string} */ (user.learning.secret), [id, task, m.provider, m.model])].join('.');
}
/** @param {User} user @param {{provider: string, model: string}} m @param {unknown} receipt */
function opened(user, m, receipt) {
  const [id, task, seal, more] = typeof receipt === 'string' && receipt.length < 200 ? receipt.split('.') : [];
  if (!id || !seal || more !== undefined || !TASKS.includes(task) || !user.learning.secret) return null;
  const a = Buffer.from(seal), b = Buffer.from(mac(user.learning.secret, [id, task, m.provider, m.model]));
  return a.length === b.length && timingSafeEqual(a, b) ? {id, task} : null;
}
/** Measured accuracy of a kind of task over all its difficulties; only sufficient rows count.
 * @param {User} user @param {string} task @param {number} nowMs */
const accuracyOf = (user, task, nowMs) => {
  /** @type {Map<string, any>} */
  const worst = new Map();
  for (const r of evidenceSummary(user, nowMs).accuracy) if (r.task === task && r.sufficient) {
    const was = worst.get(modelKey(r.provider, r.model));
    // Several difficulties: the widest range that covers them all, so no single one is overstated.
    worst.set(modelKey(r.provider, r.model), {provider: r.provider, model: r.model, lower: Math.min(r.interval95.lower, was?.lower ?? 1), upper: Math.max(r.interval95.upper, was?.upper ?? 0)});
  }
  return [...worst.values()].slice(0, 50);
};
/** @param {User} user @param {string} task @param {number} nowMs @param {{id: string, provider: string, model: string}[]} [targets] */
export const profileOf = (user, task, nowMs, targets) => preferenceProfile(/** @type {any} */ ({votes: user.learning.votes, task, asOf: new Date(nowMs).toISOString(), accuracy: accuracyOf(user, task, nowMs),
  ...(targets ? {targets: targets.map(({id, provider, model}) => ({id, provider, model}))} : {})}));

/** @param {{store: import('./store.mjs').UserStore, now: () => number}} deps */
export function learning({store, now}) {
  return {
    /** @param {string} uid @param {any} body */
    async vote(uid, body) {
      const m = checkedModel(body?.provider, body?.model), v = body?.vote, was = body?.previous ?? null;
      if (![1, -1].includes(v) || ![1, -1, null].includes(was)) throw new AppError('invalid_vote');
      const user = store.get(uid), key = modelKey(m.provider, m.model);
      if (!Object.hasOwn(user.votes, key) && Object.keys(user.votes).length >= 200) throw new AppError('invalid_vote');
      const row = user.votes[key] ??= {up: 0, down: 0};
      if (was === 1 && row.up > 0) row.up--;
      if (was === -1 && row.down > 0) row.down--;
      if (v === 1) row.up++; else row.down++;
      const answer = user.learning.enabled && m.provider !== 'custom' ? opened(user, m, body?.receipt) : null;
      if (answer) {
        user.learning.votes = user.learning.votes.filter(x => x.answer !== answer.id);
        user.learning.votes.push({answer: answer.id, at: new Date(now()).toISOString(), task: answer.task, provider: m.provider, model: m.model, vote: v});
        user.learning.votes = user.learning.votes.slice(-PREFERENCE_RULES.maxVotes);
      }
      await store.save(uid);
      return {votes: user.votes, learned: answer !== null};
    },
    /** Taste, measured accuracy and speed side by side, never mixed. @param {string} uid */
    view(uid) {
      const user = store.get(uid), nowMs = now(), {performance, accuracy, minSamples} = evidenceSummary(user, nowMs);
      return {enabled: user.learning.enabled, votes: user.learning.votes.length, rules: PREFERENCE_RULES, minSamples,
        tasks: TASKS.map(task => ({task, preferences: profileOf(user, task, nowMs).models, accuracy: accuracy.filter(a => a.task === task), performance: performance.filter(p => p.task === task)}))
          .filter(x => x.preferences.length || x.accuracy.length || x.performance.length)};
    },
    /** @param {string} uid @param {any} body */
    async configure(uid, body) {
      if (typeof body?.enabled !== 'boolean' || Object.keys(body).length !== 1) throw new AppError('invalid_settings');
      store.get(uid).learning.enabled = body.enabled;
      await store.save(uid);
      return {enabled: body.enabled};
    },
    /** Forgets what was learned; the switch stays as it is. @param {string} uid */
    async reset(uid) {
      const user = store.get(uid);
      user.votes = {};
      user.learning = {enabled: user.learning.enabled, votes: [], secret: null}; // earlier answers can no longer be voted on
      await store.save(uid);
      return {reset: true};
    },
  };
}
