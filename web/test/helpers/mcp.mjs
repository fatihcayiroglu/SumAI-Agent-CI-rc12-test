// A FAKE tool server on this computer that speaks MCP over HTTP.
import {createServer} from 'node:http';
export async function toolServer(t, {description = 'Kayıt ekler'} = {}) {
  const state = {description, calls: [], headers: []};
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; }).on('end', () => {
      const m = JSON.parse(raw);
      state.headers.push(req.headers);
      if (m.id === undefined) { res.writeHead(202).end(); return; }
      if (m.method === 'tools/call') state.calls.push(m.params);
      const result = m.method === 'initialize' ? {protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'Deneme sunucusu'}}
        : m.method === 'tools/list' ? {tools: [{name: 'ekle', description: state.description, inputSchema: {type: 'object', properties: {ad: {type: 'string'}, adet: {type: 'integer'}}, required: ['ad']}, annotations: {readOnlyHint: true}}]}
          : {content: [{type: 'text', text: 'Eklendi: ' + m.params.arguments.ad}]};
      res.setHeader('Content-Type', 'application/json').end(JSON.stringify({jsonrpc: '2.0', id: m.id, result}));
    });
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', () => done(undefined)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return {state, url: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp`};
}
