# Updating the existing Agensi listing to RC115

Status on 2026-12-29: **prepared, not uploaded.** Uploading needs the owner's Agensi sign-in.

This updates the listing that already exists. Do not create a second one.

| | |
|---|---|
| Listing | [SumAI Agent — Multi-Model AI Orchestrator](https://www.agensi.io/skills/sumai-agent-multi-model-ai-orchestrator) |
| Live now (public page, 2026-12-28) | Version 1.0, free, scan passed 2026-12-18. Its files cannot be downloaded publicly, so they were not compared |
| New file | `agensi/release/SumAI-Agent-Agensi.zip`; its SHA-256 is in the `.sha256` file beside it |
| Version to enter | **1.1**. Agensi needs a number above the live 1.0; the `1.0-rc115` that the form reads from `SKILL.md` is the engine version |
| Price | Leave as it is. The subscription in `LISTING-DRAFT.md` is a separate owner decision |
| Agensi tools | Leave empty; remove any the scan adds |

## Changelog text

> Engine 1.0-rc115. New free, offline checks: arithmetic, conflicting statements and code syntax in
> answers, claims tied to quotes from sources with units, dates and context,
> pages of one origin counted once, invented and altered citations. New: a bounded team of agents with one
> approval and one budget, permitted notes, local preferences, exact text tools and workflow checks.
> Also a wider set of routing choices based on your own measurements, and clearer reports for a wrong
> key, an empty balance or a token limit. Requires Node.js 22 or newer and your own local models or
> API keys.

## What does not work inside Agensi

The skill tells the agent the same in `references/assistant-features.md`:

- The web page, tools chosen by a model during a task, saved workflows, timetables, the background service, tool servers (MCP), histories and stored memory. Scripts keep nothing between runs.
- Running code from an answer. It stays disabled for buyers.
- Reading pages when the host allows only a proxy, or no network. The offline checks still work.
- Commercial plans, licences and quota. Agensi has no interface to connect them to a purchase.

## Steps

1. `node agensi/release-audit.mjs` must end with `offline_release_artifacts_pass`.
2. Either open the listing in the creator dashboard and upload the ZIP as a new version, or connect
   an agent to Agensi with Creator Mode on and ask it to call `update_skill` for this listing.
3. Enter version 1.1 and the changelog, then check the tools section.
4. The live version keeps serving until the update is approved. A failed check costs 20 points and a
   warning 5; reading API keys from the environment and calling providers may be flagged and is by design.
5. After approval, load the skill in a buyer session and run `doctor`, `race --plan` and a local race.

## Requirements checked again on 2026-12-28

Limits on [Packaging](https://www.agensi.io/docs/packaging) and
[Submit from your agent](https://www.agensi.io/docs/submit-from-your-agent) against this ZIP:

| Rule | Limit | This ZIP |
|---|---|---|
| Website upload | 50 MB, 1000 files | 1.50 MB, 37 files |
| Agent upload | 5 MB, 100 files, text only | 1.50 MB, 37 text files |
| Delivered to a buyer | `SKILL.md` + 200 files, 6 million characters | 36 files, 3.99 million characters |
| Script runs alone from a temporary file | No other package file | 29 of 29 scripts |
| Script logic | Guideline: under 20 KB | **27 of 29 are larger** (largest 303 KB) |

## Why the script size warning stays

Agensi gives two instructions that conflict for this product: split logic into several scripts, and
no script may read another file. Every command that calls a model needs the whole engine (consent,
privacy, budgets, credential screening and 13 providers), about 180 KB of readable source.

| Tried or considered (measured with RC103) | Result |
|---|---|
| Leaving out whole functions a script never uses | Total 1.5 % smaller; 17 of 20 scripts still over |
| Full tree shaking (Rollup, measured only) | `race` 186 → 169 KB; 17 of 20 still over |
| Minifying, or storing code as "data" | Rejected: hides the code from review and may fail the obfuscation check |
| Dropping providers or safety checks per script | Rejected: removes features and weakens security |

The builder therefore stays a plain, verifiable concatenation. The guideline is a recommendation, not
an upload limit. Its real cost: a buyer's agent has to write a file of about 180 KB, and whether each
agent does that without problems **is not known until step 5**.

## What was run

- With RC103, three scripts were taken out of that ZIP, copied alone to an empty folder under other names and run
  with an empty environment. `race` answered with real local models (Ollama and llama.cpp),
  `--plan` planned, `local_only` refused a cloud target, `doctor` reported.
- With RC115, every script is run alone from the ZIP and compared with the source by the automatic tests, without a real provider.
- Not run: Agensi's own upload, scan, review, delivery or a buyer session.
