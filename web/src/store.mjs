// @ts-check
// One file per user, written atomically. The file name is a hash of the user id.
import {mkdirSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {open, rename, rm} from 'node:fs/promises';
import {createHash, randomBytes} from 'node:crypto';
import {join} from 'node:path';

const VERSION = 1, LEFTOVER = /^[0-9a-f]{64}\.json\.[0-9a-f]{12}\.tmp$/;
/**
 * @typedef {{provider: string, model: string, outcome: string, latencyMs: number | null}} PerformanceRow
 * @typedef {{task: string, runId: string, observedOn: string, results: PerformanceRow[]}} PerformanceRun
 * @typedef {{provider: string, model: string, outcome: string}} LabeledRow
 * @typedef {{task: string, difficulty: string, day: string, cases: {h: string, results: LabeledRow[]}[]}} LabeledBatch
 * @typedef {{spentUsd: number, reserved: Record<string, number>, calls: number, unpricedCalls: number, uncertainCalls: number}} LedgerDay
 * @typedef {{iv: string, tag: string, data: string, savedAt: number}} SealedKey
 * @typedef {{inputUsdPerMillion: number, outputUsdPerMillion: number, setOn: string}} UserRate
 * @typedef {{perRequestUsd: number | null, dailyUsd: number | null}} BudgetSettings
 * @typedef {{
 *   schemaVersion: number,
 *   totalChats: number,
 *   votes: Record<string, {up: number, down: number}>,
 *   budget: BudgetSettings,
 *   custom: {host: string} | null,
 *   rates: Record<string, UserRate>,
 *   performance: PerformanceRun[],
 *   labeled: LabeledBatch[],
 *   ledger: Record<string, LedgerDay>,
 *   keys: Record<string, SealedKey>,
 *   learning: {enabled: boolean, votes: import('./learning.mjs').Vote[], secret: string | null},
 *   memory: import('./memory.mjs').Memory
 * }} UserRecord
 */
/** @returns {UserRecord} */
const blank = () => ({schemaVersion: VERSION, totalChats: 0, votes: {}, budget: {perRequestUsd: null, dailyUsd: null},
  custom: null, rates: {}, performance: [], labeled: [], ledger: {}, keys: {}, learning: {enabled: false, votes: [], secret: null}, memory: {enabled: false, items: [], projects: []}});

/** Windows refuses a rename for a moment while a virus scanner or indexer has the file open.
 * @param {string} from @param {string} to */
async function replace(from, to) {
  for (let tries = 0; ; tries++) {
    try { await rename(from, to); return; } catch (e) {
      if (tries >= 6 || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (e)?.code ?? '')) throw e;
      await new Promise(resolve => setTimeout(resolve, 20 * 2 ** tries));
    }
  }
}
/** @param {unknown} e */
const missing = e => /** @type {NodeJS.ErrnoException} */ (e)?.code === 'ENOENT';

export class UserStore {
  /** @type {Map<string, {record: UserRecord, dirty: boolean, writing: Promise<void> | null}>} */
  #users = new Map();
  /** @param {{dir: string, maxCached?: number, folder?: string, empty?: () => any, text?: (record: any) => string}} options */
  constructor({dir, maxCached = 500, folder = 'users', empty = blank, text = JSON.stringify}) {
    this.text = text;
    this.dir = join(dir, folder);
    this.empty = empty;
    this.maxCached = maxCached;
    mkdirSync(this.dir, {recursive: true, mode: 0o700});
    // Left behind only when the process died during a write; the record itself is intact.
    for (const name of readdirSync(this.dir)) if (LEFTOVER.test(name)) rmSync(join(this.dir, name), {force: true});
  }
  /** @param {string} uid */
  #path(uid) { return join(this.dir, createHash('sha256').update(uid).digest('hex') + '.json'); }
  /** @param {string} uid @returns {UserRecord} */
  #load(uid) {
    try {
      const raw = JSON.parse(readFileSync(this.#path(uid), 'utf8'));
      if (raw?.schemaVersion !== VERSION) throw Object.assign(new Error('unsupported_user_record'), {code: 'unsupported_user_record'});
      return {...this.empty(), ...raw};
    } catch (e) {
      // A damaged record must stop here. Starting blank would later overwrite the user's data.
      if (!missing(e)) throw Object.assign(new Error('user_record_unreadable'), {code: 'user_record_unreadable'});
    }
    return this.empty();
  }
  /** Do not keep the result across an await; call get() again. @param {string} uid */
  get(uid) {
    let entry = this.#users.get(uid);
    if (entry) this.#users.delete(uid);
    else {
      entry = {record: this.#load(uid), dirty: false, writing: null};
      if (this.#users.size >= this.maxCached) {
        for (const [key, e] of this.#users) if (!e.dirty && !e.writing) { this.#users.delete(key); break; }
      }
    }
    this.#users.set(uid, entry);
    return entry.record;
  }
  /** Resolves once the current state is on disk. Concurrent saves share one write. @param {string} uid */
  async save(uid) {
    this.get(uid);
    const entry = /** @type {NonNullable<ReturnType<typeof this.entry>>} */ (this.entry(uid));
    entry.dirty = true;
    while (entry.dirty || entry.writing) {
      if (entry.writing) { await entry.writing.catch(() => {}); continue; }
      entry.dirty = false;
      entry.writing = this.#write(this.#path(uid), this.text(entry.record)).finally(() => { entry.writing = null; });
      try { await entry.writing; } catch (e) { entry.dirty = true; throw e; }
    }
  }
  /** @param {string} uid */
  entry(uid) { return this.#users.get(uid); }
  /** @param {string} path @param {string} body */
  async #write(path, body) {
    const temp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(body); await file.sync(); } finally { await file.close(); }
      await replace(temp, path);
    } catch (e) { await rm(temp, {force: true}); throw e; }
  }
  /** Removes everything this version stored about a user. @param {string} uid */
  async erase(uid) {
    const entry = this.#users.get(uid);
    if (entry?.writing) await entry.writing.catch(() => {});
    this.#users.delete(uid);
    rmSync(this.#path(uid), {force: true});
  }
  async close() {
    for (const [uid, e] of this.#users) if (e.dirty || e.writing) await this.save(uid);
  }
}
