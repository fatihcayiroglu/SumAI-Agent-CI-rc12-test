// Entry point of the SumAI Agent web app; the application lives in src/.
import {enableCompileCache, flushCompileCache} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

// The background service names its folder and port, because the system starts it without the variables of a terminal.
const args = process.argv.slice(2), service = args.includes('--service');
for (const [flag, name] of [['--data', 'SUMAI_DATA_DIR'], ['--port', 'PORT']]) if (service && args.includes(flag)) process.env[name] = args[args.indexOf(flag) + 1];
// Reads web/.env when there is one. Variables that are already set win.
try { process.loadEnvFile(new URL('.env', import.meta.url)); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
// Later starts reuse compiled code. It is kept beside the user data, which only this account can read
// or change, and never in the shared temporary folder, where another account could plant code.
try {
  const folder = join(process.env.SUMAI_DATA_DIR || join(import.meta.dirname, 'data'), 'compile-cache');
  mkdirSync(folder, {recursive: true, mode: 0o700});
  enableCompileCache(folder);
} catch { /* a read-only folder only means a slower start */ }
try {
  const {start} = await import('./src/main.mjs');
  await start(process.env, {service});
  flushCompileCache();
} catch (error) {
  if (service) await import('./src/background.mjs').then(m => { m.serviceLog(process.env.SUMAI_DATA_DIR)({event: 'start_failed', code: error?.code ?? null, reason: String(error?.message ?? error).slice(0, 200)}); }).catch(() => {});
  console.error(JSON.stringify({event: 'start_failed', reason: String(error?.message ?? error).slice(0, 200)}));
  process.exitCode = 1;
}
