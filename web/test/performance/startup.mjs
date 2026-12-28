// How long the server takes to answer after its process starts, and what it holds in memory then.
//   node test/performance/startup.mjs [runs] [other web folder to compare, measured in turns]
import {spawn} from 'node:child_process';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const runs = Number(process.argv[2] ?? 7), folders = [resolve(import.meta.dirname, '../..'), ...process.argv.slice(3).map(x => resolve(x))], results = new Map(folders.map(f => [f, []]));
// The data folder stays between starts, as it does for a user.
const homes = new Map(folders.map(f => [f, mkdtempSync(join(tmpdir(), 'sumai-start-'))]));
async function once(folder) {
  const data = homes.get(folder), began = performance.now();
  const child = spawn(process.execPath, ['server.mjs'], {cwd: folder, env: {PATH: process.env.PATH, HOST: '127.0.0.1', PORT: '0', SUMAI_DATA_DIR: data}, stdio: ['ignore', 'pipe', 'inherit']});
  try {
    const url = await new Promise((yes, no) => { let text = ''; child.stdout.on('data', d => { text += d; const m = /"url":"([^"]+)"/.exec(text); if (m) yes(m[1]); }); child.once('exit', () => no(new Error('the server ended: ' + text))); });
    const response = await fetch(url + '/');
    await response.text();
    const ms = performance.now() - began, status = process.platform === 'linux' ? readFileSync(`/proc/${child.pid}/status`, 'utf8') : '';
    return {ms, rssMiB: Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? NaN) / 1024};
  } finally { const gone = new Promise(r => { child.once('exit', r); }); child.kill('SIGTERM'); await gone; }
}
for (let i = 0; i <= runs; i++) for (const f of folders) { const r = await once(f); if (i) results.get(f).push(r); } // the first round is the first start
for (const h of homes.values()) rmSync(h, {recursive: true, force: true});
const median = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
for (const [folder, all] of results) console.log(JSON.stringify({engine: JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version, runs: all.length, readyMs: Math.round(median(all.map(x => x.ms))), slowestMs: Math.round(Math.max(...all.map(x => x.ms))), rssMiB: Math.round(median(all.map(x => x.rssMiB)))}));
