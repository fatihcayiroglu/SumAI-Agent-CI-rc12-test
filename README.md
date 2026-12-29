# SumAI Agent — 1.0-rc115 release candidate

**Compare AI answers, check claims and control model costs.** Run your own local models or bring your own provider keys. No hosted credits are included.

[Try on Agensi (free, v1.1)](https://www.agensi.io/skills/sumai-agent-multi-model-ai-orchestrator) · [RC115 release & downloads](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/releases/tag/v1.0.0-rc115) · [Download RC115 source ZIP](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/archive/refs/tags/v1.0.0-rc115.zip) · [Quick start (EN / TR)](docs/QUICKSTART.md) · [Give feedback](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=first-use-feedback.md)

## Start here

| Where | How to start |
| --- | --- |
| Agensi | Open the marketplace skill (Node.js 22+ in the host; no bundled inference). |
| Windows | Install Node.js 22.13+, extract the **entire** [RC115 ZIP](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/archive/refs/tags/v1.0.0-rc115.zip), open `web/SumAI-Agent.cmd`. |
| macOS | Same ZIP and Node.js, then open `web/SumAI-Agent.command`. |
| Linux | Same ZIP and Node.js; inside `web/`, run `npm run app`. |
| No model or API key? | Try the offline arithmetic example in [Quick start](docs/QUICKSTART.md#option-c--offline-command-line-demo). |

First start of the web app installs dependencies and opens the local browser. Offline checks cost no API fees; local inference needs your own installed model. Cloud requests may cost money and require explicit approval. The marketplace skill is more limited than the standalone web app (see [scope](agensi/reports/RC115-UPDATE.md#what-does-not-work-inside-agensi)).

**We are collecting early-user feedback.** Please [tell us how setup went](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=first-use-feedback.md) or [report a bug](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=bug-report.md). Honest criticism is welcome. Do not share API keys, private messages, or tokens. RC115 is a release candidate; synthetic/CI tests do not verify paid provider responses or every real host/device.

## Architecture

SumAI Agent is a Node.js multi-model orchestration skill. The maintained engine is in
`package/`; `agensi/` builds readable, isolated buyer-facing scripts from that same source.
[`web/`](web/README.md) is an optional local web app that runs directly on `package/`.
Use your own explicitly configured local models or provider keys. The project does not
provide native Agensi model inference, hosted model credits, automatic provider spending or
a published commercial service.

## Verify this candidate locally

Node.js 22 or newer; no dependency installation or provider credentials are required for
the offline checks.

```sh
cd package
node scripts/integrity.mjs
node scripts/preflight.mjs
node --expose-gc scripts/memory-gate.mjs
# Optional longer native loopback diagnostic (12,000 requests)
node --expose-gc scripts/memory-gate.mjs --extended-native-diagnostic
cd ..
node agensi/build.mjs
node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip
node agensi/release-audit.mjs
node --test agensi/tests/*.test.mjs verification/rc87-beta-journeys.test.mjs
```

The exact committed marketplace candidate and checksum are
[`agensi/release/SumAI-Agent-Agensi.zip`](agensi/release/SumAI-Agent-Agensi.zip) and
[`SumAI-Agent-Agensi.zip.sha256`](agensi/release/SumAI-Agent-Agensi.zip.sha256).
The archive uses deterministic fixed-code DEFLATE where smaller; standalone scripts remain
readable source, not obfuscated or packed executable payloads.

## Release boundaries

- RC101's nine-environment GitHub matrix passed. RC103, RC110 and RC115 are separate release candidates;
  consult their own GitHub checks before treating cross-platform validation as complete.
- The artifact audit checks the package manifest, exact committed ZIP versus source rebuild,
  checksum, independent bounded ZIP parser, and submission rules. It does not substitute
  for the full regression, cross-platform matrix or live-provider/marketplace acceptance.
- The decompressed scripts may still exceed Agensi's 20 KB per-script guideline. Archive
  compression reduces transfer size, not the amount of JavaScript a buyer's host must load.
- RC102 optimizes bounded response diagnostics and strict JSON string scanning without changing candidate semantics. The extended diagnostic reports RSS windows separately; it is not proof of a memory plateau or a replacement for the required evidence gate.
- RC103 adds opt-in qualified-cost routing: fresh accuracy and operational evidence, known estimates, and explicit call and p95 bounds must all qualify a target before dispatch. Evidence remains caller supplied, not a guarantee.
- RC104–RC109 add answer checks, source checks, agent teams, local preferences, permitted memory, tools and workflows; RC110 is
  their joint audit. See [assistant features](package/references/assistant-features.md), including what the marketplace copy cannot do.
- RC111–RC114 add tools chosen by a model, tool servers (MCP) with isolated local programs, timetables with an optional background
  service, and source checks by units, dates, context and origin; RC115 is their joint audit. Most of this belongs to the web app.
- Marketplace publication, real buyer runtime, live-provider calls, publisher signatures,
  live payments and commercial approval are distinct owner-controlled gates.

See [Agensi distribution documentation](agensi/README.md),
[setup and supported request contracts](package/references/setup.md), and
[the continuous engineering record](TAKEOVER_PROGRESS.md).
The imported RC84 checkpoint remains documented in
[CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md) and [package/CHECKPOINT.md](package/CHECKPOINT.md).
Package bytes are covered by the deliberate manifest; retain test artifacts outside
`package/`.
