// @ts-check
// Bring-your-own-key storage. With SUMAI_VAULT_KEY set, keys are AES-256-GCM encrypted
// and bound to their owner and provider. Without it they live in memory only and are
// gone after 12 hours or a restart. A stored key is never sent back to any browser.
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {AppError} from './errors.mjs';
import {PROVIDERS} from './engine.mjs';

const MEMORY_TTL_MS = 12 * 3600_000;
const MEMORY_MAX_USERS = 5000;
const usable = (/** @type {unknown} */ k) => typeof k === 'string' && k.length >= 8 && k.length <= 8192 && !/[^\x21-\x7e]/.test(k);

/** @param {{store: import('./store.mjs').UserStore, vaultKey: Buffer | null, now?: () => number}} options */
export function keyVault({store, vaultKey, now = Date.now}) {
  /** @type {Map<string, Map<string, {key: string, savedAt: number}>>} */
  const memory = new Map();
  const aad = (/** @type {string} */ uid, /** @type {string} */ provider) => Buffer.from(JSON.stringify(['sumai-key-v1', uid, provider]));
  const byokProvider = (/** @type {unknown} */ provider) => {
    if (typeof provider !== 'string' || !Object.hasOwn(PROVIDERS, provider) || PROVIDERS[/** @type {'openai'} */ (provider)].mode !== 'byok') throw new AppError('invalid_provider');
    return provider;
  };
  const own = (/** @type {string} */ uid) => {
    const keys = memory.get(uid);
    if (keys) for (const [p, k] of keys) if (now() - k.savedAt > MEMORY_TTL_MS) keys.delete(p);
    if (keys && !keys.size) memory.delete(uid);
    return memory.get(uid);
  };
  /** @param {string} uid @param {string} name @param {string} value */
  async function seal(uid, name, value) {
    if (!vaultKey) {
      let mine = own(uid);
      if (!mine) {
        if (memory.size >= MEMORY_MAX_USERS) memory.delete(/** @type {string} */ (memory.keys().next().value));
        memory.set(uid, mine = new Map());
      }
      mine.set(name, {key: value, savedAt: now()});
      return;
    }
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', vaultKey, iv);
    cipher.setAAD(aad(uid, name));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    store.get(uid).keys[name] = {iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'), savedAt: now()};
    await store.save(uid);
  }
  /** @param {string} uid @param {string} name */
  async function drop(uid, name) {
    memory.get(uid)?.delete(name);
    const user = store.get(uid);
    if (user.keys[name]) { delete user.keys[name]; await store.save(uid); }
  }
  /** @param {string} uid @param {string} name @returns {string | null} */
  function open(uid, name) {
    const held = own(uid)?.get(name);
    if (held) return held.key;
    const sealed = store.get(uid).keys[name];
    if (!sealed || !vaultKey) return null;
    try {
      const d = createDecipheriv('aes-256-gcm', vaultKey, Buffer.from(sealed.iv, 'base64'), {authTagLength: 16});
      d.setAAD(aad(uid, name));
      d.setAuthTag(Buffer.from(sealed.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(sealed.data, 'base64')), d.final()]).toString('utf8');
    } catch { return null; } // Rotated vault key or damaged record: treat as not configured.
  }
  return {
    persistent: vaultKey !== null,
    // Credentials of tool servers are kept in the same way, under a name no provider has.
    seal, open, drop,
    /** @param {string} uid @param {unknown} rawProvider @param {unknown} key */
    async save(uid, rawProvider, key) {
      const provider = byokProvider(rawProvider);
      if (!usable(key)) throw new AppError('invalid_api_key');
      await seal(uid, provider, /** @type {string} */ (key));
    },
    /** @param {string} uid @param {unknown} rawProvider */
    remove: async (uid, rawProvider) => drop(uid, byokProvider(rawProvider)),
    /** @param {string} uid @param {string} provider @returns {string | null} */
    read: open,
    /** @param {string} uid */
    forget(uid) { memory.delete(uid); },
  };
}
/** @typedef {ReturnType<typeof keyVault>} KeyVault */
