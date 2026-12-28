# Native Agensi integration audit (decision report)

Date: 2026-12-18. Branch `sumai-agent-agensi-native-audit`, based on `sumai-agent-agensi-readiness`
at 4cef460 (34aeba3 plus the owner's yearly discount choice). Machine-readable record:
`agensi/native-integration.json`.

## Answer

**SumAI cannot offer an API-key-free experience through Agensi's existing infrastructure.** Agensi
sells media and data tools paid from the buyer's balance; it offers no general-purpose
language-model tool. Its own OpenRouter comparison page states that Agensi does not route chat
models and that the buyer's agent keeps using its own model. A native Agensi execution mode was
therefore **not implemented and is not advertised**. BYOK and local execution stay as they are;
local models remain the only key-free option.

## Method and limits

- Read on 2026-12-18 (Agensi's served copies dated 2026-11-24 to 2026-12-17): `/tools`,
  `/tools/catalog`, `/tools/all`, `/tools/openai`, `/tools/multi-provider`, `/tools/vs/openrouter`,
  `/mcp`, `/docs/tools-in-skills`, `/docs/skills-that-use-tools`, `/docs/tools-faq`, and the listing of
  the third-party skill "LLM Council" as a comparison.
- No Agensi sign-in, MCP connection or tool call was made, so nothing below is runtime-verified and
  tool schemas were not read. No model call, payment or spending took place.
- The public catalogue shows about 40 of 6,002 tools per page; categories and the provider pages were
  used to cover the rest. The two tools counted under "Anthropic" are not shown publicly.

## Capability classification

| Capability | Class | Evidence (official pages) |
|---|---|---|
| General-purpose text generation / LLM inference | Unsupported | `/tools/vs/openrouter`: Agensi does not route chat models. Catalogue categories are video, image, voice, music and data (`/tools/all`). |
| OpenAI, Anthropic, Gemini, DeepSeek and other text model calls | Unsupported | No chat or completion tool is listed. `/tools/openai` lists GPT Image tools and ChatGPT answer-retrieval tools for AI-search monitoring, e.g. `cloro.ai-search.chatgpt.scrape`, `cloro.ai-search.chatgpt.shopping`; they run a prompt through the public ChatGPT interface and return the answer and sources, with no system prompt, sampling or token controls. |
| The two Anthropic-provider tools | Unknown | Count only on `/tools/catalog`. |
| Choosing a specific model per request | Documented, not runtime-verified | For media tools only (e.g. "use Veo 3.1"), `/docs/tools-faq`. No text models to choose. |
| Multiple calls, parallel execution, independent judge | Unsupported for inference | Up to 100 uses of one tool can be priced and approved together (`/docs/skills-that-use-tools`), but no tool runs a language model, so a race or judge cannot run on Agensi. |
| Programmatic results, usage and costs | Documented, not runtime-verified | MCP tools `quote_tool`, `run_tool`, `check_job`, `quote_status`, `read_result` (`/mcp`); usage in the buyer's Dashboard > Tools; creators see averages after 5 uses. Media and data tools only; no token usage. |
| Buyer-funded execution through Agensi credits | Documented, not runtime-verified | Buyers pay tool uses from their own balance; tool charges go to Agensi, not to creator earnings; the creator's own tests are charged to the creator (`/docs/tools-in-skills`, `/docs/tools-faq`). Applies to tools only. |
| Skill instructions, host MCP tools and bundled scripts | Documented, not runtime-verified | A bundled script cannot call Agensi tools; the buyer's agent calls listed tools through its Agensi connection; up to 10 tools per skill; only listed tools run (`/docs/skills-that-use-tools`, `/docs/tools-in-skills`). |
| Tool ids and schemas by read-only discovery | Unknown | `find_tools` and `quote_tool` require a signed-in agent (`/mcp`); not done. |

Supported and verified: none. Nothing about Agensi tools has been exercised at runtime.

## Audit of RC88

| Integration point | State |
|---|---|
| Provider catalog (`package/scripts/providers.mjs`) | `agensi` exists as a boundary with no endpoint, no key and `integration:'unverified_boundary'`; excluded from `EXECUTABLE_PROVIDER_IDS`, racing and privacy allowlists. Fails closed. Unchanged; the audit confirms it must stay closed. |
| Plan catalog (`plans.mjs`) | Lists an "Agensi boundary" feature; this is the boundary above, not native execution. Unchanged. |
| Agensi ZIP and SKILL.md | Already state: buyer's own keys or local models, no model credits, no Agensi model access, Agensi tools not used. Unchanged; the ZIP keeps SHA-256 `d0899324…072c`. |
| Host-agent tool instructions | None exist and none are added: there is no suitable tool to instruct the agent to call. |

Nothing was duplicated and no Agensi API was invented.

## Optional data or research tools

Considered and **not recommended for this release**:

- `agensi:web.search` would add web grounding. It is a new feature outside SumAI's purpose (comparing
  models' answers) and would bill buyers per use.
- ChatGPT answer-retrieval tools could add the public ChatGPT answer as one more race candidate, but
  they send the prompt to a scraping service, give no model or token control and conflict with
  SumAI's privacy routing (`local_only`, allowlists).

Agensi ranks skills that use a tool 10% higher (Terms 3.1). Adding a tool only for ranking is not
recommended: it would bill buyers for something SumAI does not need.

## Submission risk found

Agensi scans uploaded files and adds tools for services the files call for; removed tools are not
re-added (`/docs/tools-in-skills`). SumAI's files name OpenAI, Gemini and OpenRouter, and Agensi
lists OpenAI image and ChatGPT-answer tools and OpenRouter video tools. A tool on the list makes the
buyer's agent prefer it over the buyer's own key. **At submission, check that the "Agensi tools"
section is empty and remove anything the scan added.** The ZIP itself names no Agensi tool id; a new
test guards this.

## Changes on this branch

- `agensi/native-integration.json`: the decision and classification with sources.
- `agensi/tests/agensi-native.test.mjs`: 4 tests: every capability has a class and an official
  source and none is claimed verified; no shipped file names an Agensi tool id or MCP call; SKILL.md
  and the listing state own keys or local models, no Agensi model access and no "API-key-free" claim;
  the engine's Agensi provider stays non-executable.
- `LISTING-DRAFT.md`: "Costs beyond the subscription" and "Agensi tools: none" sections.
- `OWNER-CHECKLIST.md`, `README.md`, `TEST-RESULTS.md`, CI workflow: the new test and checklist item.
- `package/`, `plans.mjs`, SKILL.md and the release ZIP are unchanged.

## Recommended listing configuration

- Pricing: subscription, $9.99 per month; yearly 33.27% ($79.99), or 34% ($79.12) if only whole
  percentages are accepted.
- Agensi tools: none.
- Requires: Node.js 22+, the buyer's own local model server and/or provider API keys; cloud usage is
  billed by the buyer's providers, separately from the subscription and the Agensi balance.
- Do not describe the skill as API-key-free or as using Agensi credits for models.

## What would change this decision

A documented Agensi tool that runs a chosen language model with prompt, token and usage controls,
paid from the buyer's balance. Then a native mode would be built as host-agent instructions (scripts
cannot call tools), with racing and judging limited to what that tool allows. Until then, the
boundary stays closed.
