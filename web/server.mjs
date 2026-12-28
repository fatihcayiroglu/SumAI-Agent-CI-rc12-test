// Entry point of the SumAI Agent web app; the application lives in src/.
import {enableCompileCache, flushCompileCache} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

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
  await start();
  flushCompileCache();
} catch (error) {
  console.error(JSON.stringify({event: 'start_failed', reason: String(error?.message ?? error).slice(0, 200)}));
  process.exitCode = 1;
}
