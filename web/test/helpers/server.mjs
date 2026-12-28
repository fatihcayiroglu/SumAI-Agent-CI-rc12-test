// Test server with a FAKE provider transport. Nothing here contacts a real AI provider,
// so a passing test says nothing about a provider's live service.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadConfig} from '../../src/config.mjs';
import {createApp} from '../../src/app.mjs';

export const KEYS = {openai: 'sk-test-openai-000111222', gemini: 'AIza-test-gemini-000111222', anthropic: 'sk-ant-test-000111222', deepseek: 'sk-test-deepseek-000111'};
/** Every test user's access token, derived from the name. */
export const token = uid => createHash('sha256').update('test ' + uid).digest('hex');
const USERS = ['ayse', 'mehmet', 'zeynep', 'a', 'x', ...Array.from({length: 40}, (_, i) => 'u' + i)];

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});
/** Provider named by the request URL, and the user's prompt inside its body. */
export function identify(url, options) {
  const {hostname} = new URL(url), body = JSON.parse(options.body);
  const provider = hostname === 'api.openai.com' ? 'openai' : hostname === 'api.anthropic.com' ? 'anthropic' : hostname === 'generativelanguage.googleapis.com' ? 'gemini'
    : hostname === 'api.deepseek.com' ? 'deepseek' : ['127.0.0.1', 'localhost'].includes(hostname) ? 'ollama' : hostname;
  return {provider, body, text: JSON.stringify(body)};
}
/** A provider-shaped success reply. */
export function reply(provider, text, {input = 100, output = 20, finish} = {}) {
  if (provider === 'gemini') return json({candidates: [{content: {role: 'model', parts: [{text}]}, finishReason: finish ?? 'STOP'}], usageMetadata: {promptTokenCount: input, candidatesTokenCount: output, totalTokenCount: input + output}});
  if (provider === 'anthropic') return json({id: 'm', type: 'message', role: 'assistant', content: [{type: 'text', text}], stop_reason: finish ?? 'end_turn', usage: {input_tokens: input, output_tokens: output}});
  if (provider === 'ollama') return json({model: 'llama3', message: {role: 'assistant', content: text}, done: true, done_reason: finish ?? 'stop', prompt_eval_count: input, eval_count: output});
  return json({choices: [{index: 0, message: {role: 'assistant', content: text}, finish_reason: finish ?? 'stop'}], usage: {prompt_tokens: input, completion_tokens: output, total_tokens: input + output}});
}
export {json};
export const defaultHandler = ({provider}) => reply(provider, `${provider} cevabı`);

/** @param {{env?: Record<string, string>, handler?: Function, now?: () => number, single?: boolean, dir?: string}} [options] */
export async function startServer({env = {}, handler = defaultHandler, now, single = false, dir, transport} = {}) {
  const dataDir = dir ?? mkdtempSync(join(tmpdir(), 'sumai-test-')), calls = [], logs = [];
  const config = loadConfig({...(single ? {} : {SUMAI_WEB_USERS: USERS.map(u => `${u}:${token(u)}`).join(',')}), SUMAI_DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: '0', SUMAI_EXECUTE_PER_MINUTE: '100000', SUMAI_USER_PER_MINUTE: '100000', SUMAI_IP_PER_MINUTE: '100000', ...env});
  const state = {handler};
  const fetcher = async (url, options) => {
    const call = {url: String(url), headers: {...options.headers}, signal: options.signal, ...identify(String(url), options)};
    calls.push(call);
    return state.handler(call);
  };
  const web = createApp({config, fetcher, transport, ...(now ? {now} : {}), log: entry => logs.push(entry)});
  const server = createServer(web.app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = uid => {
    const send = async (method, path, body, headers = {}) => {
      const response = await fetch(base + path, {method, headers: {...(uid ? {Authorization: `Bearer ${single ? web.localToken : token(uid)}`} : {}), ...(body && !(body instanceof FormData) ? {'Content-Type': 'application/json'} : {}), ...headers},
        body: body instanceof FormData ? body : body && JSON.stringify(body)});
      const text = await response.text();
      return {status: response.status, headers: response.headers, text, lines: response.headers.get('content-type')?.includes('ndjson') ? text.trim().split('\n').map(l => JSON.parse(l)) : null,
        body: text.startsWith('{') && !response.headers.get('content-type')?.includes('ndjson') ? JSON.parse(text) : null};
    };
    return {
      authorization: `Bearer ${single ? web.localToken : token(uid)}`,
      get: (path, headers) => send('GET', path, undefined, headers), post: (path, body, headers) => send('POST', path, body, headers),
      put: (path, body, headers) => send('PUT', path, body, headers), delete: path => send('DELETE', path), send,
      async keys(...providers) { for (const p of providers) await send('PUT', `/api/keys/${p}`, {key: KEYS[p]}); return this; },
      /** Plan then execute, as the page does. */
      async chat(body) {
        const plan = await send('POST', '/api/plan', body);
        if (plan.status !== 200) return {plan, status: plan.status, body: plan.body};
        return {plan, ...await send('POST', '/api/chat', {...body, planId: plan.body.planId})};
      },
    };
  };
  return {base, config, calls, logs, state, web, client, dataDir,
    async close({keep = false} = {}) { await web.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); if (!keep) rmSync(dataDir, {recursive: true, force: true}); }};
}
export const target = {openai: {provider: 'openai', model: 'gpt-6-luna'}, gemini: {provider: 'gemini', model: 'gemini-3.5-flash-lite'}, anthropic: {provider: 'anthropic', model: 'claude-haiku-5-5'}, deepseek: {provider: 'deepseek', model: 'deepseek-flash'}, ollama: {provider: 'ollama', model: 'llama3'}};
export const consent = (...providers) => ({allowCloud: true, providers});
