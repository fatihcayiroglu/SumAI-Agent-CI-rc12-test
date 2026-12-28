# Agensi compatibility report (SumAI Agent 1.0-rc88)

Status: **engineering-ready for review, not accepted on the Agensi runtime, not submitted, not published.**

Sources: Agensi documentation pages read on 2026-12-16/17 (UTC):
`https://www.agensi.io/docs/packaging`, `/how-agents-load-skills`, `/mcp-server`, `/tools`,
`/security`, `/pricing-your-skill`, `/earnings-and-payouts`. Only what those pages state is used
below; where a page is silent, that is listed as unknown rather than assumed.

## 1. What Agensi documents, and how the ZIP meets it

| Agensi requirement or guidance | SumAI Agensi ZIP | Status |
|---|---|---|
| One ZIP; every `SKILL.md` counts (one makes a skill, two or more a pack) | Exactly one `SKILL.md`, at the ZIP root | Met (tested) |
| Frontmatter `name` required at top level, `description` required | `name: sumai-agent`, description of 300+ characters; optional `summary`, `version`, `tags`, `keywords`, `use_cases` | Met (tested) |
| Only text files are delivered; blocked binary extensions; no `node_modules`, `site-packages`, `venv` | 21 UTF-8 text files: `SKILL.md`, `BUILD-INFO.json`, 14 `scripts/*.mjs`, 5 `references/*` | Met (tested) |
| "Scripts run in isolation from temporary files and can't read other files in the package. Embed any needed data." | Each script is one ES module importing only `node:` built-ins; no `import()`, `require`, `import.meta` file access or sibling reads | Met (tested by running each script alone, under a random name, in an empty temp directory) |
| Agent writes each script unchanged to a temp file, runs it, deletes it | Scripts take input on stdin and print one JSON object; no install, no state next to the script | Met (emulated) |
| Script logic under 20 KB is a guideline; embedded data does not count | 14.8 KB to 140.8 KB per script (engine scripts about 126 to 141 KB) | **Not met; disclosed.** Each script embeds the full multi-provider engine it cannot load from shared files. Nothing was removed to fit (see section 4). |
| Website upload: ZIP up to 50 MB, up to 1000 files. Agent upload: up to 100 files and 5 MB, text only | 1,287,756 bytes, 21 files | Met (tested) |
| Buyers' agents receive every `SKILL.md` plus up to 200 other text files within 6 million characters | 20 other files, about 1.29 million characters | Met (tested) |
| A "Requires:" line lists needed tools or services | `Requires:` line names Node.js 22+, network access to chosen providers, the buyer's own local models or API keys | Met |
| Paid skills add a licence line with the buyer's purchase ID | Nothing in SumAI depends on it | No conflict |
| Security scan: structure, risky commands, embedded secrets, environment-data collection, network access, obfuscation, prompt injection; human review of new listings; scan is "best-effort" | No secrets, no obfuscation or minification, no shell commands built from model output; but the scripts **do read provider API keys from environment variables and make network calls** by design | **Review risk** (see `SECURITY-VERIFICATION.md`, section 4) |

## 2. What Agensi does not document (unknown, not assumed)

- Which interpreter runs a `.mjs` script, its version, and the temp file's name or extension.
  The scripts were run successfully as `*.mjs`, `*.js` and extensionless files on Node.js
  22.23.5 locally and in the CI matrix (Node 22.24, 24.24, 26.15). Node.js older than 22.7
  needs the `.mjs` extension for ES module syntax; SKILL.md tells the agent to use `.mjs`.
- Whether the buyer's agent session allows network access, passes environment variables, or
  limits run time. SumAI needs all three for real model calls; local-only use still needs
  loopback network access.
- Whether a buyer agent can supply stdin. SKILL.md instructs stdin JSON, never shell arguments.
- Concurrency limits for a single script run (SumAI's parallel race uses concurrent HTTP requests
  inside one Node process).

## 3. Agensi tools and models

- Agensi's documented tools (`find_tools`, `quote_tool`, `run_tool`) cover image, video, voice,
  music and data tools charged to the user's Agensi balance. **No general-purpose LLM inference
  tool and no concurrent model execution through Agensi is documented.** As Agensi confirmed,
  SumAI's model functionality therefore operates independently, on the buyer's own local models
  and BYOK API keys.
- The `agensi` provider entry in `providers.mjs` stays an `unverified_boundary`: it is not
  executable and cannot be selected by privacy policies. No Agensi API, tool ID, model or billing
  contract was invented. The skill does not call the Agensi MCP server (`mcp.agensi.io`) or any
  Agensi tool. Enabling an Agensi-native tool later needs an officially documented capability and
  owner approval.

## 4. Feature availability under Agensi

| Feature | Source tree | Agensi ZIP | Verified by |
|---|---|---|---|
| Parallel racing, ordered fallback, controlled retries, circuit breaker, routing policies | Yes | Yes (`race.mjs`) | Package suite; bundle-vs-source equivalence; loopback HTTP race |
| BYOK cloud providers and local models (Ollama, LM Studio, llama.cpp, vLLM, custom HTTPS) | Yes | Yes | Package suite (mocked transports); loopback HTTP for Ollama and LM Studio protocols |
| Independent judge, blinded comparison | Yes | Yes (`judge.mjs`, `combined.mjs`) | Loopback judge run: judge request contains no model identities |
| Deterministic verification (number, JSON, JS syntax checks) | Yes | Yes | Package suite; equivalence |
| Privacy-aware routing, allowlists, local-only mode | Yes | Yes | Loopback test: local-only refuses a cloud target before any connection |
| Cost estimation and pricing metadata | Yes | Yes | Equivalence of priced plans; unknown prices refused |
| Credential protection (prompt/model/response screening for configured keys) | Yes | Yes | Equivalence and loopback echo test |
| Redacted trace export | Yes | Yes (`trace-export.mjs`, new CLI) | `rc88-trace-cli` tests; equivalence |
| Offline evaluation, benchmark, accuracy profile, judge calibration, history | Yes | Yes | Equivalence with successful inputs |
| One-unit commercial task (race + approved judge) | Yes (`runCommercialTask`) | **No** | Package tests; not shipped, see below |
| Plans, signed licenses, local quota ledger, payment abstraction | Yes | **No** | Package tests; Agensi offers no entitlement or quota API to bind them to a purchase |
| Agent-host install/upgrade/restore tools | Yes | **No** | Agensi delivers skills through `get_skill` itself |
| Package integrity check of an extracted tree, preflight, evidence and CI tools | Yes | **No** | They read package files, which Agensi scripts cannot do |
| Isolated execution of candidate code (`isolated-test.mjs`) | Yes | **No** | Candidate-code execution stays disabled for buyers |

Nothing was deleted from the source tree. Features marked "No" remain in `package/`, keep their
tests, and are listed with a reason in `BUILD-INFO.json` (`excludedScripts`).

## 5. Acceptance levels

| Level | Status |
|---|---|
| Verified functionality (automated tests on this source) | Done: package suite, Agensi distribution, submission-checker and commercial-profile tests, 12 synthetic beta journeys; numbers and nine-environment CI in `TEST-RESULTS.md` |
| Simulated acceptance (temp-file isolation, loopback HTTP, deterministic fixtures) | Done (fixtures only; no real model inference) |
| Actual Agensi runtime acceptance (`get_skill` delivery and execution in a buyer agent) | **Not done.** Needs an Agensi account, an agent connection and owner approval |
| Marketplace approval (security scan, human review) | **Not done.** Not submitted |
| Submission readiness of the ZIP | Done against the published packaging rules (`check-submission.mjs`: no failed check, one size-guideline warning). Not submitted |
| Commercial launch readiness | **Not ready.** Subscription chosen as the primary option; the yearly setting, Agensi account, payout setup and live acceptance in `OWNER-CHECKLIST.md` are open |
