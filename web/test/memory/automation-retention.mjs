// Endurance of what came with RC111 to RC115: models that choose tools, source checks and timetables, by
// eight people at once over real HTTP. Provider, clock and web pages are fakes; no money is spent.
//   node --expose-gc test/memory/automation-retention.mjs [rounds]
import assert from 'node:assert/strict';
import {readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {startServer, reply, json, target, consent} from '../helpers/server.mjs';
import {fakeWeb, page} from '../helpers/pages.mjs';

if (typeof globalThis.gc !== 'function') throw new Error('run with --expose-gc');
const ROUNDS = Number(process.argv[2] ?? 1000), USERS = 8, MIB = 1024 * 1024, LIMIT = {heapUsed: 8 * MIB, arrayBuffers: 8 * MIB, external: 16 * MIB};
assert.ok(Number.isSafeInteger(ROUNDS) && ROUNDS >= 500, 'at least 500 rounds');
let calls = 0, clock = Date.now(), turns = 0;
const text = Array.from({length: 60}, (_, i) => `Köprü ${1200 + i} metre uzunluğunda olacak ve ${i + 1} Ekim 1923 tarihinde açılacak.`).join(' '), web = fakeWeb({'www.site.com.tr': page(text)});
web.requests.push = () => 0;
const tool = (name, args) => ({id: 'c' + name, type: 'function', function: {name, arguments: JSON.stringify(args)}});
// Hours pass quickly here; keys held only in memory would be forgotten on the way.
const s = await startServer({env: {SUMAI_VAULT_KEY: Buffer.alloc(32, 7).toString('base64')}, now: () => clock, transport: web.transport, handler(x) {
  calls++;
  if (x.provider === 'ollama') return reply('ollama', 'özet '.repeat(100));
  // Every task: one turn with two tools, one with the answer.
  return x.body.messages.some(m => m.role === 'tool') ? reply(x.provider, 'cevap '.repeat(200)) : json({choices: [{index: 0, message: {role: 'assistant', content: null, tool_calls: [tool('calculate', {expression: `${++turns}*2`}), tool('read_page', {url: 'https://www.site.com.tr/' + turns})]}, finish_reason: 'tool_calls'}], usage: {prompt_tokens: 50, completion_tokens: 20}});
}});
s.calls.push = () => 0;
s.logs.push = () => 0;
const ok = r => { assert.equal(r.status, 200, r.text.slice(0, 300)); return r.lines ? r.lines.at(-1).done : r.body; };
const people = [];
for (let u = 0; u < USERS; u++) {
  const c = await s.client('u' + u).keys('openai'), flow = ok(await c.post('/api/workflows', {name: 'Zamanlı', steps: [{id: 'a', tool: 'read_page', input: {url: 'https://www.site.com.tr/s'}}, {id: 'b', tool: 'ask_model', input: {...target.ollama, prompt: '{{a}}'}}]}));
  ok(await c.put(`/api/workflows/${flow.id}/schedule`, {schedule: {every: 'hour', at: '00:10', timeZone: 'UTC'}, allow: ['a', 'b']}));
  people.push(c);
}
let starts = 0;
async function round(i) {
  const c = people[i % USERS], task = {question: `Görev ${i}`, lang: 'tr', mode: 'auto', model: target.openai, tools: ['calculate', 'read_page'], hosts: ['www.site.com.tr'], limits: {}, consent: consent('openai')};
  const plan = ok(await c.post('/api/tasks/plan', task)), run = ok(await c.post('/api/tasks', {...task, planId: plan.planId}));
  assert.deepEqual([run.status, run.calls.map(x => x.status)], ['completed', ['done', 'done']]);
  const checked = ok(await c.post('/api/sources/check', {question: 'Köprü?', answers: [{...target.openai, text: `Köprü ${1200 + i % 90} metre uzunluğunda olacak. "Köprü 1201 metre uzunluğunda olacak".`}], sources: [{url: 'https://a.org/', text}, {url: 'https://b.org/', text}]}));
  assert.equal(checked.origins.links.length, 1);
}
async function run(from, count, hourEvery = 40) {
  for (let i = from; i < from + count; i += USERS) {
    await Promise.all(Array.from({length: Math.min(USERS, from + count - i)}, (_, k) => round(i + k)));
    // One hour passes and every person's timetable is due once.
    if (i % hourEvery === 0) { clock += 3600_000; starts += await s.web.tick(); }
  }
}
async function settled() { for (let i = 0; i < 4; i++) { globalThis.gc(); await new Promise(r => setTimeout(r, 50)); } return process.memoryUsage(); }
const disk = () => ['users', 'tools', 'tasks'].reduce((n, d) => n + readdirSync(join(s.dataDir, d)).reduce((m, f) => m + statSync(join(s.dataDir, d, f)).size, 0), 0);
// Warm-up fills the bounded lists (20 tasks, 30 runs and 100 history rows for each person).
await run(0, 320, 8);
const first = await settled(), size = disk(), began = performance.now(), cpu = process.cpuUsage();
calls = 0; starts = 0;
await run(320, ROUNDS);
const seconds = (performance.now() - began) / 1000, used = process.cpuUsage(cpu), last = await settled(), growth = Object.fromEntries(Object.keys(LIMIT).map(k => [k, last[k] - first[k]]));
console.log(JSON.stringify({rounds: ROUNDS, providerCalls: calls, scheduledRuns: starts, seconds: Math.round(seconds), cpuMsPerRound: +((used.user + used.system) / 1000 / ROUNDS).toFixed(2), diskKiB: [size, disk()].map(n => Math.round(n / 1024)), growthMiB: Object.fromEntries(Object.entries(growth).map(([k, v]) => [k, +(v / MIB).toFixed(2)])), rssMiB: Math.round(last.rss / MIB), openPlans: s.web.internals.plans.size()}));
assert.equal(calls, ROUNDS * 2 + starts, 'two calls for a task, one for a scheduled run, none twice');
assert.ok(starts >= Math.floor(ROUNDS / 40) * USERS, String(starts));
assert.ok(disk() < size * 1.2, 'files stay bounded');
assert.equal(s.web.internals.plans.size(), 0);
for (const [k, max] of Object.entries(LIMIT)) assert.ok(growth[k] <= max, `${k} grew by ${growth[k]} bytes`);
await s.close();
console.log('automation retention gate passed');
