// @ts-check
import {createServer} from 'node:http';
import {loadConfig} from './config.mjs';
import {createApp} from './app.mjs';
import {release} from './engine.mjs';

const log = (/** @type {Record<string, unknown>} */ entry) => console.log(JSON.stringify({at: new Date().toISOString(), ...entry}));

export async function start(env = process.env) {
  const config = loadConfig(env), web = createApp({config, log});
  const server = createServer(web.app);
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, config.host, () => resolve(undefined)); });
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  log({event: 'started', url: `http://${config.host}:${address.port}`, engine: release.version, users: config.users ? Object.keys(config.users).length : 1, operatorKeys: Object.keys(config.operatorKeys).length, keyStorage: config.vaultKey ? 'encrypted' : 'memory'});
  // The part after # stays in the browser: it is never sent in a request line or a Referer.
  if (web.localToken) console.log(`Open http://${config.host}:${address.port}/#token=${web.localToken}`);
  if (config.production && !config.vaultKey) log({event: 'warning', code: 'vault_key_missing', detail: 'User API keys are kept in memory only; set SUMAI_VAULT_KEY to store them encrypted'});
  if (web.staleBuild) log({event: 'warning', code: 'stale_build', detail: 'dist/ belongs to another version and is not used; run npm run build'});
  // Scheduled workflows run only while this server does.
  const clock = setInterval(() => { web.tick().catch(e => log({event: 'schedule_failed', code: typeof e?.code === 'string' && /^[a-z_]{1,64}$/.test(e.code) ? e.code : 'unknown'})); }, 30_000);
  clock.unref();
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    clearInterval(clock);
    server.close();
    await web.close();
    server.closeIdleConnections();
    log({event: 'stopped'});
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return {server, web, config, stop};
}
