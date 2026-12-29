// REAL tool servers: the reference servers published by the Model Context Protocol project, run locally and free of charge.
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {dirname, join} from 'node:path';
const packages = dirname(dirname(createRequire(import.meta.url).resolve('express/package.json')));
export const officialProgram = name => join(packages, '@modelcontextprotocol', name);
const freePort = () => new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const {port} = /** @type {any} */ (s.address()); s.close(() => ok(port)); }); });
/** @param {'streamableHttp' | 'sse'} mode */
export async function officialServer(t, mode) {
  const port = await freePort(), child = spawn(process.execPath, [join(officialProgram('server-everything'), 'dist', 'index.js'), mode], {env: {...process.env, PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe']});
  t.after(() => child.kill());
  const url = `http://127.0.0.1:${port}/${mode === 'sse' ? 'sse' : 'mcp'}`;
  for (let i = 0; i < 100; i++) { if (await fetch(url, {method: 'OPTIONS'}).then(() => true, () => false)) return url; await new Promise(ok => { setTimeout(ok, 100); }); }
  throw new Error('the reference server did not start');
}
