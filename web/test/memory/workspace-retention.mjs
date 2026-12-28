// Endurance of everything around the chat: tools, workflows, tool approvals, notes, answer checks, team
// plans and votes, by eight people at once over real HTTP. The provider is a fake; no money is spent.
//   node --expose-gc test/memory/workspace-retention.mjs [rounds, 7 requests each]
import assert from 'node:assert/strict';
import {readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {startServer, reply, target} from '../helpers/server.mjs';

if (typeof globalThis.gc !== 'function') throw new Error('run with --expose-gc');
const ROUNDS = Number(process.argv[2] ?? 1000), USERS = 8, MIB = 1024 * 1024, LIMIT = {heapUsed: 8 * MIB, arrayBuffers: 8 * MIB, external: 16 * MIB};
assert.ok(Number.isSafeInteger(ROUNDS) && ROUNDS >= 500, 'at least 500 rounds');
let calls = 0;
const s = await startServer({handler: x => { calls++; return reply(x.provider, 'cevap '.repeat(200)); }});
s.calls.push = () => 0;
const people = [];
for (let u = 0; u < USERS; u++) {
  const c = await s.client('u' + u).keys('openai');
  await c.put('/api/memory', {enabled: true});
  const saved = await c.post('/api/workflows', {name: 'Akış', inputs: ['x'], steps: [{id: 'a', tool: 'table', input: {text: '{{input.x}}'}}, {id: 'b', tool: 'ask_model', input: {...target.openai, prompt: '{{a}}'}}]});
  assert.equal(saved.status, 200);
  people.push({c, flow: saved.body.id});
}
const ok = r => { assert.equal(r.status, 200, r.text.slice(0, 300)); return r.lines ? r.lines.at(-1).done : r.body; };
async function round(i) {
  const {c, flow} = people[i % USERS];
  const run = ok(await c.post(`/api/workflows/${flow}/runs`, {inputs: {x: 'ad,adet\n' + `elma,${i}\n`.repeat(200)}}));
  const {planId} = ok(await c.post(`/api/runs/${run.id}/approval`));
  assert.equal(ok(await c.post(`/api/runs/${run.id}/approve`, {planId})).status, 'completed');
  ok(await c.post('/api/tools/run', {tool: 'compare', input: {before: 'a\nb\n'.repeat(100), after: 'a\nc\n'.repeat(100)}}));
  const note = ok(await c.post('/api/memory', {text: `Not ${i}: toplantı ${i} numaralı odada`}));
  ok(await c.delete('/api/memory/notes/' + (note.item?.id ?? note.items.at(-1).id)));
  ok(await c.post('/api/agents/draft', {goal: `Üç şehri nüfus, iklim ve ulaşım açısından karşılaştır ${i}`, lang: 'tr', models: [target.openai], difficulty: 'complex'}));
}
async function run(from, count) { for (let i = from; i < from + count; i += USERS) await Promise.all(Array.from({length: Math.min(USERS, from + count - i)}, (_, k) => round(i + k))); }
async function settled() { for (let i = 0; i < 4; i++) { globalThis.gc(); await new Promise(r => setTimeout(r, 50)); } return process.memoryUsage(); }
const disk = () => ['users', 'tools'].reduce((n, d) => n + readdirSync(join(s.dataDir, d)).reduce((m, f) => m + statSync(join(s.dataDir, d, f)).size, 0), 0);
// Warm-up fills the bounded lists (30 runs and 100 history rows for each person).
await run(0, 400);
const first = await settled(), size = disk(), began = performance.now(), cpu = process.cpuUsage();
calls = 0;
await run(400, ROUNDS);
const seconds = (performance.now() - began) / 1000, used = process.cpuUsage(cpu), last = await settled(), growth = Object.fromEntries(Object.keys(LIMIT).map(k => [k, last[k] - first[k]]));
console.log(JSON.stringify({rounds: ROUNDS, requests: ROUNDS * 7, providerCalls: calls, seconds: Math.round(seconds), cpuMsPerRequest: +((used.user + used.system) / 1000 / ROUNDS / 7).toFixed(2), diskKiB: [size, disk()].map(n => Math.round(n / 1024)), growthMiB: Object.fromEntries(Object.entries(growth).map(([k, v]) => [k, +(v / MIB).toFixed(2)])), rssMiB: Math.round(last.rss / MIB), openPlans: s.web.internals.plans.size()}));
assert.equal(calls, ROUNDS, 'one approval, one call');
assert.ok(disk() < size * 1.2, 'files stay bounded');
for (const [k, max] of Object.entries(LIMIT)) assert.ok(growth[k] <= max, `${k} grew by ${growth[k]} bytes`);
await s.close();
console.log('workspace retention gate passed');
