// @ts-check
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {TOKEN} from './auth.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (/** @type {string} */ path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/** @param {string | undefined} raw @param {number} fallback @param {number} min @param {number} max @param {string} name */
function integer(raw, fallback, min, max, name) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`invalid configuration: ${name}`);
  return n;
}
const list = (/** @type {string | undefined} */ raw) => (raw ?? '').split(',').map(s => s.trim()).filter(Boolean);

/** `name:token` pairs, one per person. @param {string | undefined} raw */
function accessUsers(raw) {
  const pairs = list(raw).map(entry => entry.split(':'));
  if (!pairs.length) return null;
  const users = new Map(pairs.map(([name, token]) => [name, token]));
  if (users.size !== pairs.length || new Set(users.values()).size !== pairs.length || pairs.some(p => p.length !== 2 || !/^[A-Za-z0-9._-]{1,64}$/.test(p[0]) || !TOKEN.test(p[1]))) {
    throw new Error('invalid configuration: SUMAI_WEB_USERS needs unique name:token pairs with tokens of at least 32 letters or digits');
  }
  return Object.fromEntries(users);
}

/** @param {Record<string, string | undefined>} env */
export function loadConfig(env = process.env) {
  const users = accessUsers(env.SUMAI_WEB_USERS), host = env.HOST || '127.0.0.1';
  // The single-user token is printed at start, so that mode never leaves the machine.
  if (!users && !LOOPBACK.has(host)) throw new Error('a HOST outside this machine requires SUMAI_WEB_USERS');
  let vaultKey = null;
  if (env.SUMAI_VAULT_KEY) {
    vaultKey = Buffer.from(env.SUMAI_VAULT_KEY, 'base64');
    if (vaultKey.length !== 32) throw new Error('SUMAI_VAULT_KEY must be 32 random bytes in base64');
  }
  const customHosts = list(env.SUMAI_CUSTOM_HOSTS);
  return {
    users,
    host,
    port: integer(env.PORT, 3000, 0, 65535, 'PORT'),
    trustProxy: integer(env.TRUST_PROXY, 0, 0, 5, 'TRUST_PROXY'),
    production: env.NODE_ENV === 'production',
    allowedOrigins: list(env.SUMAI_ALLOWED_ORIGINS),
    dataDir: env.SUMAI_DATA_DIR || join(root, 'data'),
    publicDir: join(root, 'public'),
    distDir: join(root, 'dist'),
    vaultKey,
    customHosts,
    localModels: env.SUMAI_LOCAL_MODELS !== 'off',
    ollamaModel: env.OLLAMA_MODEL || null,
    // Runs code from answers in a restricted child process. Off by default where people share the server.
    codeRun: env.SUMAI_CODE_RUN ? env.SUMAI_CODE_RUN === 'on' : !users,
    // Reading public web pages for a user who asked for it and approved every site.
    research: env.SUMAI_RESEARCH !== 'off',
    // Tool servers on this computer; only where the computer belongs to the one user.
    localTools: env.SUMAI_LOCAL_TOOLS ? env.SUMAI_LOCAL_TOOLS === 'on' : !users,
    // Tool servers that are programs on this computer, always inside an isolation; never where people share the server.
    localPrograms: !users && env.SUMAI_LOCAL_TOOLS !== 'off' && env.SUMAI_LOCAL_PROGRAMS !== 'off',
    operatorKeyUsers: env.SUMAI_OPERATOR_KEYS || 'all',
    /** @type {Record<string, string>} */
    operatorKeys: Object.fromEntries(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY',
      'GROQ_API_KEY', 'MISTRAL_API_KEY', 'XAI_API_KEY', 'OPENROUTER_API_KEY']
      .flatMap(k => env[k] ? [[k, /** @type {string} */ (env[k])]] : [])),
    priceMaxAgeDays: integer(env.SUMAI_PRICE_MAX_AGE_DAYS, 90, 1, 365, 'SUMAI_PRICE_MAX_AGE_DAYS'),
    evidenceMaxAgeDays: 30,
    planTtlMs: 120_000,
    cacheTtlMs: 600_000,
    totalDeadlineMs: integer(env.SUMAI_TOTAL_DEADLINE_MS, 300_000, 1000, 900_000, 'SUMAI_TOTAL_DEADLINE_MS'),
    limits: {
      ipPerMinute: integer(env.SUMAI_IP_PER_MINUTE, 600, 1, 1_000_000, 'SUMAI_IP_PER_MINUTE'),
      userPerMinute: integer(env.SUMAI_USER_PER_MINUTE, 120, 1, 1_000_000, 'SUMAI_USER_PER_MINUTE'),
      executePerMinute: integer(env.SUMAI_EXECUTE_PER_MINUTE, 30, 1, 1_000_000, 'SUMAI_EXECUTE_PER_MINUTE'),
      uploadsPerMinute: integer(env.SUMAI_UPLOADS_PER_MINUTE, 12, 1, 1_000_000, 'SUMAI_UPLOADS_PER_MINUTE'),
      concurrentPerUser: integer(env.SUMAI_CONCURRENT_PER_USER, 3, 1, 100, 'SUMAI_CONCURRENT_PER_USER'),
      concurrentGlobal: integer(env.SUMAI_CONCURRENT_GLOBAL, 32, 1, 1000, 'SUMAI_CONCURRENT_GLOBAL'),
    },
    models: json('../config/models.json').models,
    pricing: json('../config/pricing.json'),
  };
}
/** @typedef {ReturnType<typeof loadConfig>} Config */
