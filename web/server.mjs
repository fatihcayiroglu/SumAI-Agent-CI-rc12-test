// Entry point of the SumAI Agent web app; the application lives in src/.
import {start} from './src/main.mjs';

// Reads web/.env when there is one. Variables that are already set win.
try { process.loadEnvFile(new URL('.env', import.meta.url)); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
start().catch(error => {
  console.error(JSON.stringify({event: 'start_failed', reason: String(error?.message ?? error).slice(0, 200)}));
  process.exitCode = 1;
});
