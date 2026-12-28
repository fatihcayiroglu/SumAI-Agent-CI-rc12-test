import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {startServer, reply, json, target, consent} from '../helpers/server.mjs';
import {zip, pdf, PNG} from '../helpers/files.mjs';

const open = async (t, options) => { const s = await startServer(options); t.after(() => s.close()); return s; };
const upload = (c, data, name, field = 'file') => { const f = new FormData(); f.append(field, new Blob([data]), name); return c.post('/api/upload', f); };

test('text is read from TXT, DOCX, PPTX and PDF', async t => {
  const c = (await open(t)).client('ayse');
  const txt = await upload(c, 'Şeker & çay', 'günlük.txt');
  assert.deepEqual([txt.body.text, txt.body.filename], ['Şeker & çay', 'günlük.txt']);
  const docx = await upload(c, zip({'word/document.xml': '<w:document><w:p><w:r><w:t>Birinci &amp; paragraf</w:t></w:r></w:p><w:p><w:r><w:t>&lt;script&gt;</w:t></w:r></w:p></w:document>'}), 'a.docx');
  assert.equal(docx.body.text, 'Birinci & paragraf\n<script>');
  const pptx = await upload(c, zip({'ppt/slides/slide10.xml': '<a:p><a:t>On</a:t></a:p>', 'ppt/slides/slide2.xml': '<a:p><a:t>Iki</a:t></a:p>'}), 'a.pptx');
  assert.ok(pptx.body.text.indexOf('Iki') < pptx.body.text.indexOf('On'));
  const doc = await upload(c, pdf('Merhaba PDF'), 'a.pdf');
  assert.equal(doc.body?.text, 'Merhaba PDF', doc.text);
});
test('hostile and broken files are refused without harming the server', async t => {
  const s = await open(t), c = s.client('ayse'), code = async (...a) => (await upload(c, ...a)).body.error;
  assert.equal(await code('%PDF-1.4 bozuk', 'a.pdf'), 'document_unreadable');
  assert.equal(await code('MZ', 'a.exe'), 'unsupported_file');
  assert.equal(await code('düz metin', 'a.docx'), 'unsupported_file');
  assert.equal(await code(zip({'word/document.xml': 'x'}), 'a.txt'), 'unsupported_file');
  assert.equal(await code(zip({'başka.xml': 'x'}), 'a.docx'), 'document_unreadable');
  assert.equal(await code('   ', 'a.txt'), 'document_has_no_text');
  assert.equal(await code(Buffer.alloc(11 * 1024 * 1024, 65), 'a.txt'), 'file_too_large');
  // A small archive that unpacks to 80 MB, honest or lying about its size.
  const bomb = 'A'.repeat(80_000_000);
  assert.equal(await code(zip({'word/document.xml': bomb}), 'a.docx'), 'document_too_large');
  assert.equal(await code(zip({'word/document.xml': bomb}, {claimedSize: 10}), 'a.docx'), 'document_unreadable');
  assert.equal((await upload(c, 'x', 'a.txt', 'yanlis')).body.error, 'invalid_upload');
  assert.equal((await upload(c, 'hâlâ çalışıyor', 'a.txt')).status, 200);
  assert.deepEqual(s.logs, []);
});
test('image analysis is planned, consented, bound to the exact file and refused under a budget', async t => {
  const s = await open(t, {handler: x => reply(x.provider, 'Bir piksel.')}), c = await s.client('ayse').keys('gemini');
  const request = {question: 'Ne görüyorsun?', model: target.gemini.model, mode: 'genel', lang: 'tr', consent: consent('gemini')};
  const image = {sha256: createHash('sha256').update(PNG).digest('hex'), mimeType: 'image/png', bytes: PNG.length};
  const send = (data, planId) => { const f = new FormData(); f.append('request', JSON.stringify({...request, planId})); f.append('image', new Blob([data]), 'x.png'); return c.post('/api/image', f); };
  assert.equal((await c.post('/api/image/plan', {image, request: {...request, consent: undefined}})).body.error, 'cloud_consent_required');
  const plan = async () => (await c.post('/api/image/plan', {image, request})).body.planId;
  assert.equal((await send(Buffer.concat([PNG, Buffer.from('x')]), await plan())).body.error, 'plan_changed');
  assert.equal((await send(Buffer.from('<svg onload=alert(1)>'), await plan())).body.error, 'unsupported_file');
  assert.equal(s.calls.length, 0);
  const r = await send(PNG, await plan());
  assert.equal(r.body.answer.text, 'Bir piksel.');
  assert.ok(r.body.cost.observedUsd > 0);
  assert.equal(s.calls.length, 1);
  await c.put('/api/settings', {budget: {perRequestUsd: 1, dailyUsd: null}});
  assert.equal((await c.post('/api/image/plan', {image, request})).body.error, 'image_cost_unknown');
});
test('image failures say what to do: wrong key, empty balance, limit used up by thinking', async t => {
  const s = await open(t), c = await s.client('ayse').keys('gemini');
  const request = {question: 'Ne görüyorsun?', model: target.gemini.model, mode: 'genel', lang: 'tr', consent: consent('gemini')};
  const image = {sha256: createHash('sha256').update(PNG).digest('hex'), mimeType: 'image/png', bytes: PNG.length};
  // Google's documented error body for a wrong key: status 400, not 401.
  const wrongKey = {error: {code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{'@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com'}]}};
  for (const [response, error, category] of [[() => json(wrongKey, 400), 'api_key_rejected', 'authentication_or_permission'], [() => json({error: {}}, 400), 'http_400', 'request_rejected'],
    [() => json({}, 402), 'http_402', 'insufficient_balance'], [() => reply('gemini', '', {finish: 'MAX_TOKENS'}), 'output_limit_before_text', 'output_limit_reached']]) {
    s.state.handler = response;
    const {planId} = (await c.post('/api/image/plan', {image, request})).body, f = new FormData();
    f.append('request', JSON.stringify({...request, planId}));
    f.append('image', new Blob([PNG]), 'x.png');
    const {body} = await c.post('/api/image', f);
    assert.deepEqual([body.error, body.errorCategory], [error, category]);
    await c.keys('gemini'); // a new key ends the hold a rejected one causes
  }
});
