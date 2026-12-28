// Native Agensi mode decision: the distribution must not advertise or call model inference through
// Agensi, must not name any Agensi tool id (Agensi adds named tools to the listing at upload), and
// the engine's Agensi boundary must stay non-executable.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PROVIDERS,EXECUTABLE_PROVIDER_IDS} from '../../package/scripts/providers.mjs';
import {readZip} from '../check-submission.mjs';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..','..');
const decision=JSON.parse(readFileSync(join(ROOT,'agensi','native-integration.json'),'utf8'));
const zip=readZip(readFileSync(join(ROOT,'agensi','release','SumAI-Agent-Agensi.zip')));
const skill=zip.files.get('SKILL.md').toString('utf8');
const listing=readFileSync(join(ROOT,'agensi','reports','LISTING-DRAFT.md'),'utf8');
// Agensi tool ids look like `agensi:google.serp.maps`, `elevenlabs:text-to-speech` or
// `openrouter.video-gen.seedance-2-5`; MCP tool calls are named run_tool, quote_tool and so on.
const TOOL_ID=/\bagensi:[a-z0-9-]+\.[a-z0-9.-]+|\b(?:run_tool|quote_tool|find_tools|check_job|read_result|upload_file|skill_tools)\b|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:image-gen|video-gen|music-gen|voice-gen|ai-search|tts)\.[a-z0-9.-]+/;

test('the decision record classifies every capability with official evidence',()=>{
  assert.equal(decision.decision.nativeAgensiMode,'not_implemented');
  assert.equal(decision.decision.apiKeyFreeThroughAgensi,false);
  assert.deepEqual(decision.decision.agensiToolsForTheListing,[]);
  assert.ok(decision.capabilities.length>=7);
  for(const c of decision.capabilities){
    assert.ok(decision.classes.includes(c.class),c.id);
    assert.ok(c.evidence.length>40,c.id);
    assert.ok(c.sources.length>0&&c.sources.every(u=>u.startsWith('https://www.agensi.io/')),c.id);
  }
  // Nothing is claimed as runtime-verified: no Agensi sign-in, MCP call or tool use was made.
  assert.equal(decision.capabilities.filter(c=>c.class==='supported_and_verified').length,0);
  assert.equal(decision.capabilities.find(c=>c.id==='general_text_generation').class,'unsupported');
});

test('no shipped file names an Agensi tool id or MCP tool call',()=>{
  assert.equal(zip.files.size,34);
  assert.ok(zip.files.has("scripts/performance-monitor.mjs"));
  assert.ok(zip.files.has("scripts/recovery-advice.mjs"));
  assert.ok(zip.files.has("scripts/workflow-session.mjs"));
  assert.ok(zip.files.has("scripts/workflow-plan.mjs"));
  assert.ok(zip.files.has("scripts/quality-audit.mjs"));
  assert.ok(zip.files.has("scripts/debate.mjs"));
  for(const [name,data] of zip.files){const m=data.toString('utf8').match(TOOL_ID);assert.equal(m,null,`${name}: ${m&&m[0]}`);}
  // The pattern itself recognises the documented ids it guards against.
  for(const id of ['agensi:google.serp.maps','agensi:web.search','openrouter.video-gen.seedance-2-5','cloro.ai-search.chatgpt.scrape','google-ai.image-gen.gemini-3-pro-image','run_tool'])assert.match(` ${id} `,TOOL_ID,id);
  for(const ok of ['agensi:Object.freeze({','OPENROUTER_API_KEY','https://openrouter.ai/api/v1'])assert.doesNotMatch(ok,TOOL_ID,ok);
});

test('SKILL.md and the listing state own keys or local models and no Agensi model access',()=>{
  assert.match(skill,/buyer's own models: a local server .* and\/or their own provider API keys/);
  assert.match(skill,/No model credits, hosted SumAI service or Agensi model access is included\. Agensi tools are not used\./);
  assert.match(skill,/Agensi does not provide model inference for it/);
  assert.match(listing,/Cloud calls are\s+billed by your provider to your account/);
  assert.match(listing,/Agensi tools: none/);
  for(const claim of [/no api keys? (needed|required)/i,/api[- ]key[- ]free/i,/pay(s|ing)? (for models )?(with|from) (your )?agensi (balance|credits)/i])assert.doesNotMatch(skill+listing,claim);
});

test('the engine keeps Agensi as a non-executable boundary',()=>{
  assert.equal(PROVIDERS.agensi.integration,'unverified_boundary');
  assert.equal(PROVIDERS.agensi.endpoint,null);
  assert.equal(PROVIDERS.agensi.keyEnv,null);
  assert.ok(!EXECUTABLE_PROVIDER_IDS.includes('agensi'));
});
