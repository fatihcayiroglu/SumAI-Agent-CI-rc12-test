// @ts-check
import {createServer} from 'node:http';
import {loadConfig} from './config.mjs';
import {createApp} from './app.mjs';
import {release} from './engine.mjs';
import {holdData} from './lock.mjs';
import {serviceLog} from './background.mjs';

const print = (/** @type {Record<string, unknown>} */ entry) => console.log(JSON.stringify({at: new Date().toISOString(), ...entry}));

/** @param {Record<string, string | undefined>} [env] @param {{service?: boolean}} [options] service: started by the system, without a window */
export async function start(env = process.env, {service = false} = {}) {
  const config = loadConfig(env), log = service ? serviceLog(config.dataDir) : print;
  let hold = await holdData(config.dataDir);
  // The service takes over when the window that is open now is closed.
  if (!hold && service) { log({event: 'waiting', code: 'data_in_use'}); while (!hold) { await new Promise(ok => { setTimeout(ok, 5000); }); hold = await holdData(config.dataDir); } }
  if (!hold) throw new Error('data_in_use: another copy of SumAI Agent is running with this data folder');
  const letGo = hold, web = createApp({config, log, service: {self: service, stop: () => stop()}});
  const server = createServer(web.app);
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, config.host, () => resolve(undefined)); }).catch(async e => { await letGo(); throw e; });
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  log({event: 'started', url: `http://${config.host}:${address.port}`, engine: release.version, users: config.users ? Object.keys(config.users).length : 1, operatorKeys: Object.keys(config.operatorKeys).length, keyStorage: config.vaultKey ? 'encrypted' : 'memory'});
  // The part after # stays in the browser: it is never sent in a request line or a Referer.
  if (web.localToken && !service) console.log(`Open http://${config.host}:${address.port}/#token=${web.localToken}`);
  if (config.production && !config.vaultKey) log({event: 'warning', code: 'vault_key_missing', detail: 'User API keys are kept in memory only; set SUMAI_VAULT_KEY to store them encrypted'});
  if (web.staleBuild) log({event: 'warning', code: 'stale_build', detail: 'dist/ belongs to another version and is not used; run npm run build'});
  // Scheduled workflows run only while this server does. The first look comes at once: it finds what was missed.
  const look = () => { web.tick().catch(e => log({event: 'schedule_failed', code: typeof e?.code === 'string' && /^[a-z_]{1,64}$/.test(e.code) ? e.code : 'unknown'})); };
  const clock = setInterval(look, 30_000);
  clock.unref();
  setTimeout(look, 1000).unref();
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    clearInterval(clock);
    server.close();
    await web.close();
    server.closeIdleConnections();
    await letGo();
    log({event: 'stopped'});
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return {server, web, config, stop};
}
