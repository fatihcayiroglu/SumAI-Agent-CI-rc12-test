# SumAI Agent 1.0-rc84 — private engineering checkpoint

Latest source imported from the owner's `SumAI-Agent-v1.0-rc84.zip`, preserving the exact extracted byte contents of all 177 files in `package/`. The package is a release candidate, not a published or commercially approved product.

- ZIP SHA-256: `f1884b85471361bbfe1dd5b9603eed1141eaa837fbf7fa36cab3f06e2d41c3c2` (353,927 bytes).
- Manifest SHA-256: `d2cd8c3fefa42ac7d5afc7202b211efc342fb7b0158284b411b5c9bed1547f0f`.
- All 177 Git blob hashes were independently compared with the extracted source; no mismatch.
- Local Linux x64 / Node.js 24.24.0: **1137/1137 passed, 0 failed/skipped/cancelled/todo**, and offline preflight passed.
- The original Windows Node.js 26.13.0 report in `package/CHECKPOINT.md`: 1136/1137; one symlink fixture creation EPERM. It still needs Windows verification.

Start in `package/`:

```sh
node scripts/integrity.mjs
node scripts/test-all.mjs
node scripts/preflight.mjs
```

Read [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md) for the full autonomous takeover mission and [package/CHECKPOINT.md](package/CHECKPOINT.md) for the previous engineering record. The independently executed offline preflight result is in `verification/rc84-linux-node24-preflight.json`.

The nine-environment matrix, live providers, real host invocation, live payments, marketplace/Agensi integration and owner commercial decisions are still open. No automatic workflow activation, billable model tests, credential transfers or marketplace publication are part of this snapshot. Package files use byte-preserving Git attributes; regenerate their manifest only after deliberate package changes. Keep logs and test artifacts outside `package/`.
