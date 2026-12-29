// @ts-check
// When saved workflows start by themselves (RC113): at a time, after an event, after a restart.
// A timetable approves nothing on its own. The person can give one standing permission per step, and
// only for steps that cost nothing and cannot send anything new: a fixed page address, or a model on
// this computer. Every start is written down before it happens, so none happens twice.
import {AppError} from './errors.mjs';
import {only} from './verify.mjs';
import {digest} from './plan-store.mjs';
import {checkSchedule, nextRun, fits, startRun, reopen, isLocalProvider} from './engine.mjs';

export const SCHEDULE_LIMITS = Object.freeze({schedules: 10, retries: 3, filesPerTick: 5, chain: 5});
const LATE = 3600_000, WAIT = [60_000, 300_000, 900_000], FAILS = 3;
const SPEC = ['every', 'at', 'date', 'weekday', 'day', 'timeZone', 'event', 'match', 'into', 'after', 'on'];
/** @param {any} s */
const specOf = s => Object.fromEntries(SPEC.filter(k => s[k] !== undefined).map(k => [k, s[k]]));
/** Steps for which a standing permission is possible. @param {any} w @returns {string[]} */
export const grantable = w => w.steps.filter((/** @type {any} */ s) => s.tool === 'read_page' && !w.localOnly && typeof s.input.url === 'string' && !s.input.url.includes('{{') || s.tool === 'ask_model' && isLocalProvider(s.input.provider)).map((/** @type {any} */ s) => s.id);
/** Nothing was paid for or changed, so another try is harmless. @param {any} run */
const harmless = run => { const s = run.steps.find((/** @type {any} */ x) => x.status === 'failed'), step = run.workflow.steps.find((/** @type {any} */ x) => x.id === s?.id); return step?.tool === 'read_page' || step?.tool === 'ask_model' && isLocalProvider(step.input.provider); };

/** @param {{config: import('./config.mjs').Config, now: () => number, log: (entry: Record<string, unknown>) => void, get: (uid: string) => any, save: (uid: string) => Promise<void>, files: ReturnType<typeof import('./files.mjs').workFiles>,
 *  checked: <T>(work: () => T) => T, missing: (x: any) => any, active: Map<string, any>, broken: (r: any) => boolean, create: (uid: string, w: any, inputs: any, by: string, more?: any) => any, note: (uid: string, row: any) => void, drive: (uid: string, runId: string, o: {signal: AbortSignal}) => Promise<any>}} deps */
export function timetable({config, now, log, get, save, files, checked, missing, active, broken, create, note, drive}) {
  const stop = new AbortController(), ended = (/** @type {any} */ x) => ['completed', 'failed'].includes(x.run?.status) && x.endedAt;
  const began = now();
  let first = true, busy = false;
  /** @param {any[]} list @param {any} spec @param {string} self */
  function checkChain(list, spec, self) {
    for (let id = spec.after, n = 0; id; id = list.find(w => w.id === id)?.schedule?.after, n++) if (id === self || n >= SCHEDULE_LIMITS.chain) throw new AppError('schedule_cycle');
  }
  /** Name and state of every fitting file. @param {string} uid @param {string} match @returns {Promise<Record<string, string>>} */
  const filesNow = async (uid, match) => Object.fromEntries((await files.list(uid)).filter(f => fits(match, f.name)).map(f => [f.name, f.changedAt + '#' + f.bytes]));
  return {
    /** @param {string} uid @param {string} workflowId @param {any} b */
    async set(uid, workflowId, b) {
      const w = missing(get(uid).workflows.find((/** @type {any} */ x) => x.id === workflowId)), others = get(uid).workflows.filter((/** @type {any} */ x) => x !== w && x.schedule);
      if (only(b, ['paused']) && typeof b.paused === 'boolean') {
        const s = missing(w.schedule);
        // Times that passed while it was paused were not wanted.
        Object.assign(s, {paused: b.paused, failures: 0, nextAt: s.event ? null : nextRun(specOf(s), now())});
        if (!b.paused && s.every === 'once' && s.nextAt === null) throw new AppError('schedule_in_past');
        if (!b.paused && s.event) Object.assign(s, {since: now(), ...(s.event === 'file' ? {seen: await filesNow(uid, s.match)} : {})});
      } else {
        if (!only(b, ['schedule', 'inputs', 'missed', 'retries', 'allow'])) throw new AppError('invalid_schedule');
        if (b.schedule === null) w.schedule = null; else {
          /** @type {any} */
          const spec = checked(() => checkSchedule(b.schedule)), inputs = b.inputs ?? {}, allow = b.allow ?? [], retries = b.retries ?? 0, open = grantable(w);
          if (others.length >= SCHEDULE_LIMITS.schedules) throw new AppError('too_many_schedules');
          if (!['skip', 'run', undefined].includes(b.missed) || !Number.isInteger(retries) || retries < 0 || retries > SCHEDULE_LIMITS.retries || !Array.isArray(allow) || allow.some(x => !open.includes(x))) throw new AppError('invalid_schedule');
          if (spec.into && !w.inputs.includes(spec.into)) throw new AppError('invalid_workflow_input');
          if (spec.event === 'file' && !config.localTools) throw new AppError('files_disabled', 403);
          if (spec.event === 'flow') { missing(get(uid).workflows.find((/** @type {any} */ x) => x.id === spec.after)); checkChain(get(uid).workflows, spec, w.id); }
          checked(() => startRun({name: w.name, inputs: w.inputs, steps: w.steps}, {...inputs, ...(spec.into ? {[spec.into]: ''} : {})}));
          const nextAt = nextRun(spec, now());
          if (spec.every && nextAt === null) throw new AppError('schedule_in_past');
          const seen = spec.event === 'file' ? {seen: await filesNow(uid, spec.match)} : {};
          w.schedule = {...spec, inputs, missed: b.missed ?? 'skip', retries, allow: [...allow], nextAt, since: now(), failures: 0, paused: false, ...seen};
        }
      }
      await save(uid);
    },
    /** Kept permissions belong to the exact steps they were given for. @param {any} old @param {any} w */
    carry(old, w) {
      if (!old?.schedule) return;
      if (JSON.stringify(old.inputs) !== JSON.stringify(w.inputs)) w.schedule = null;
      else if (digest(/** @type {any} */ ([old.steps, old.localOnly])) !== digest(/** @type {any} */ ([w.steps, w.localOnly]))) w.schedule = {...w.schedule, allow: []};
    },
    /** @param {any} entry @param {any} step */
    trusted: (entry, step) => entry.allow?.includes(step.id) === true && grantable({steps: [step], localOnly: entry.localOnly}).length === 1,
    /** Starts what is due, one after the other. Called every half minute while the server runs. */
    async tick() {
      if (busy) return 0;
      busy = true;
      const recover = first;
      let count = 0;
      first = false;
      try {
        for (const uid of Object.keys(config.users ?? {local: 1})) for (const work of await due(uid, recover)) {
          if (stop.signal.aborted) return count;
          // One person's damaged record or full disk must not stop the others.
          try { if (await work()) count++; } catch (e) { log({event: 'schedule_failed', code: /^[a-z_]{1,64}$/.test(/** @type {any} */ (e)?.code ?? '') ? /** @type {any} */ (e).code : 'unknown'}); }
        }
      } finally { busy = false; }
      return count;
    },
    close() { stop.abort(); },
  };
  /** @param {string} uid @param {boolean} recover @returns {Promise<(() => Promise<boolean>)[]>} */
  async function due(uid, recover) {
    /** @type {(() => Promise<boolean>)[]} */
    const work = [];
    if (!get(uid).workflows.length) return work;
    if (get(uid).automationPaused) return work;
    const find = (/** @type {string} */ id) => get(uid).workflows.find((/** @type {any} */ x) => x.id === id), entryOf = (/** @type {string} */ id) => get(uid).runs.find((/** @type {any} */ x) => x.id === id);
    for (const r of get(uid).runs) {
      // The computer went off during a run. Finished steps are kept, and a step with an effect asks again.
      if (recover && r.by === 'schedule' && broken(r) && r.missed === 'run' && (r.resumed ?? 0) < 2) work.push(async () => { const e = entryOf(r.id); if (!e || !broken(e)) return false; e.resumed = (e.resumed ?? 0) + 1; return launch(uid, e); });
      if (r.retryAt && r.retryAt <= now()) work.push(async () => { const e = entryOf(r.id); if (!e?.retryAt || active.has(e.id)) return false; e.retryAt = null; if (e.run.status !== 'failed') return false; e.tries = (e.tries ?? 0) + 1; e.endedAt = null; reopen(e.run); return launch(uid, e); });
    }
    for (const {id, schedule: s} of [...get(uid).workflows]) {
      if (!s || s.paused) continue;
      const fire = (/** @type {any} */ extra, /** @type {any} */ more) => begin(uid, find(id), extra, more);
      if (s.event === 'start') {
        // Chosen while the program was already open: it counts from the next start.
        if (recover && s.since < began) work.push(() => fire({}, {}));
      } else if (s.event === 'file') {
        // A file that is still being written is left for the next round.
        const present = await filesNow(uid, s.match), list = Object.entries(present).filter(([name, state]) => s.seen[name] !== state && Math.abs(now() - Date.parse(state.split('#')[0])) >= 5000);
        for (const name of Object.keys(s.seen)) if (!present[name]) delete s.seen[name];
        for (const [name, state] of list.slice(0, SCHEDULE_LIMITS.filesPerTick)) work.push(async () => { const w = find(id); if (!w?.schedule?.seen) return false; w.schedule.seen[name] = state; return fire(s.into ? {[s.into]: name} : {}, {cause: name}); });
      } else if (s.event === 'flow') {
        for (const r of get(uid).runs) if (r.workflowId === s.after && ended(r) && !r.retryAt && r.run.status === s.on && Date.parse(r.endedAt) >= s.since && !r.followed?.includes(id)) work.push(async () => {
          const e = entryOf(r.id);
          if (!e) return false;
          e.followed = [...(e.followed ?? []), id];
          if ((e.depth ?? 0) >= SCHEDULE_LIMITS.chain) { await save(uid); return false; }
          return fire(s.into ? {[s.into]: (e.run.steps.findLast((/** @type {any} */ x) => x.text)?.text ?? '').slice(0, 60_000)} : {}, {depth: (e.depth ?? 0) + 1, cause: e.name});
        });
      } else if (s.nextAt !== null && s.nextAt <= now()) work.push(() => fire({}, {at: s.nextAt}));
    }
    return work;
  }
  /** @param {string} uid @param {any} w @param {any} extra @param {{at?: number, depth?: number, cause?: string}} more */
  async function begin(uid, w, extra, {at, ...more}) {
    const s = w?.schedule;
    if (!s || s.paused || at !== undefined && s.nextAt !== at) return false;
    if (at !== undefined) s.nextAt = nextRun(specOf(s), now());
    const late = at !== undefined && now() - at > LATE, open = get(uid).runs.some((/** @type {any} */ x) => x.workflowId === w.id && (active.has(x.id) || x.run?.status === 'waiting_approval'));
    const reason = late && s.missed !== 'run' ? 'server_was_off' : open ? 'previous_not_finished' : null;
    if (reason) { note(uid, {workflowId: w.id, name: w.name, by: 'schedule', startedAt: new Date(at ?? now()).toISOString(), endedAt: new Date(at ?? now()).toISOString(), run: null, reason, ...more}); await save(uid); return false; }
    const entry = create(uid, w, {...s.inputs, ...extra}, 'schedule', {allow: s.allow ?? [], missed: s.missed, retries: s.retries ?? 0, ...(late ? {late: true} : {}), ...more});
    return launch(uid, entry);
  }
  /** On disk before the first step: after a crash this start is known and is not made again. While it is
   * written the run counts as at work, so nobody sees it as stopped or starts it a second time.
   * @param {string} uid @param {any} entry */
  async function launch(uid, entry) {
    const hold = new AbortController();
    active.set(entry.id, {uid, stop: hold});
    try { await save(uid); } finally { active.delete(entry.id); }
    return go(uid, entry, hold.signal.aborted ? hold.signal : stop.signal);
  }
  /** @param {string} uid @param {any} entry @param {AbortSignal} signal */
  async function go(uid, entry, signal) {
    const out = await drive(uid, entry.id, {signal}).catch(() => ({status: 'failed', reason: 'unknown'})), failed = out.status === 'failed', e = get(uid).runs.find((/** @type {any} */ x) => x.id === entry.id);
    log({event: 'job_finished', status: out.status, code: out.reason ?? undefined});
    if (failed && e?.run && harmless(e.run) && (e.tries ?? 0) < (e.retries ?? 0)) e.retryAt = now() + WAIT[e.tries ?? 0];
    else {
      const s = get(uid).workflows.find((/** @type {any} */ x) => x.id === entry.workflowId)?.schedule;
      // Three failures in a row pause the timetable instead of failing for ever.
      if (s && ['completed', 'failed'].includes(out.status)) { s.failures = failed ? s.failures + 1 : 0; if (s.failures >= FAILS) s.paused = true; }
    }
    await save(uid);
    return true;
  }
}
