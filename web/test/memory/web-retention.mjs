// RC103's 6000-call retention gate, repeated through the web server: 1000 rounds of plan and
// execute over real HTTP (2000 for 12000 calls), six parallel targets each, several users. The provider transport is a
// fake. The limits are the ones package/scripts uses for its own gate.
import assert from 'node:assert/strict';
import {request, Agent} from 'node:http';
import {readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {startServer, reply, token} from '../helpers/server.mjs';

if (typeof globalThis.gc !== 'function') throw new Error('run with --expose-gc');
// `node --expose-gc test/memory/web-retention.mjs 12000` runs twice as long under the same limits.
const CALLS = Number(process.argv[2] ?? 6000);
assert.ok(Number.isSafeInteger(CALLS) && CALLS >= 6000 && CALLS % 6 === 0, 'calls must be a multiple of 6 from 6000');
const ROUNDS = CALLS / 6, WARMUP = 150, USERS = 8, MIB = 1024 * 1024, LIMIT = {heapUsed: 8 * MIB, arrayBuffers: 8 * MIB, external: 16 * MIB};
const targets = [['openai', 'gpt-6-luna'], ['openai', 'gpt-6.2-sol'], ['gemini', 'gemini-3.5-flash-lite'], ['gemini', 'gemini-3.8-flash'], ['deepseek', 'deepseek-flash'], ['ollama', 'llama3']].map(([provider, model]) => ({provider, model}));
const consent = {allowCloud: true, providers: ['openai', 'gemini', 'deepseek']};
let calls = 0;
const s = await startServer({handler: x => { calls++; return reply(x.provider, 'cevap '.repeat(300)); }});
// The helper records every call for assertions; here that record would itself be the leak.
s.calls.push = () => 0;
for (let u = 0; u < USERS; u++) await s.client('u' + u).keys('openai', 'gemini', 'deepseek');
const agent = new Agent({keepAlive: true, maxSockets: USERS}), tokens = Array.from({length: USERS}, (_, u) => token('u' + u));
const post = (path, uid, body) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body), r = request(s.base + path, {method: 'POST', agent, headers: {Authorization: 'Bearer ' + tokens[uid], 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data)}}, res => {
    const parts = [];
    res.on('data', d => parts.push(d)).on('end', () => resolve({status: res.statusCode, body: JSON.parse(Buffer.concat(parts))})).on('error', reject);
  });
  r.on('error', reject).end(data);
});
async function round(i) {
  const uid = i % USERS, body = {question: `Soru ${i} ` + 'metin '.repeat(200), targets, consent, history: [{role: 'user', content: 'önce '.repeat(200)}, {role: 'assistant', content: 'sonra '.repeat(200)}]};
  const plan = await post('/api/plan', uid, body);
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const done = await post('/api/chat', uid, {...body, planId: plan.body.planId});
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.results.length, 6);
}
async function run(from, count) { for (let i = from; i < from + count; i += USERS) await Promise.all(Array.from({length: Math.min(USERS, from + count - i)}, (_, k) => round(i + k))); }
async function settled() {
  for (let i = 0; i < 4; i++) { globalThis.gc(); await new Promise(r => setTimeout(r, 50)); }
  return process.memoryUsage();
}
// Warm-up fills the bounded parts (caches, per-user evidence windows) so growth means a leak.
await run(0, WARMUP);
s.web.internals.cache.forgetAll?.();
const first = await settled(), started = performance.now(), cpu = process.cpuUsage(), files = () => readdirSync(join(s.dataDir, 'users')).reduce((n, f) => n + statSync(join(s.dataDir, 'users', f)).size, 0), disk = files();
calls = 0;
await run(WARMUP, ROUNDS);
const seconds = (performance.now() - started) / 1000, used = process.cpuUsage(cpu), last = await settled(), growth = Object.fromEntries(Object.keys(LIMIT).map(k => [k, last[k] - first[k]]));
console.log(JSON.stringify({rounds: ROUNDS, providerCalls: calls, seconds: Math.round(seconds), callsPerSecond: Math.round(calls / seconds), cpuMsPerCall: +((used.user + used.system) / 1000 / calls).toFixed(2), userFilesKiB: [disk, files()].map(n => Math.round(n / 1024)), growthMiB: Object.fromEntries(Object.entries(growth).map(([k, v]) => [k, +(v / MIB).toFixed(2)])), rssMiB: Math.round(last.rss / MIB), openPlans: s.web.internals.plans.size()}));
assert.equal(calls, ROUNDS * 6);
assert.equal(s.web.internals.plans.size(), 0);
for (const [k, max] of Object.entries(LIMIT)) assert.ok(growth[k] <= max, `${k} grew by ${growth[k]} bytes`);
agent.destroy();
await s.close();
console.log('web retention gate passed');
