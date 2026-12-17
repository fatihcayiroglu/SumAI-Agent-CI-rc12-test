# SumAI Agent — Claude takeover progress (RC84 → RC85)

Persistent progress register. Every entry records exact commands, exit codes and counts. Logs are kept outside `package/`.

## Baseline (2026-12-17, branch sumai-agent-rc84 @ a6da8ae, fresh clone)

Environment: Linux x64, Node.js v22.23.5 (cloud container).

| Command (cwd `package/`) | Exit | Result |
|---|---|---|
| `node scripts/integrity.mjs` | 0 | `integrity_ok`, 176 files, manifest SHA-256 `d2cd8c3f…7f0f` |
| `node scripts/test-all.mjs` | 0 | 1137 tests, 1137 pass, 0 fail/cancelled/skipped/todo (13.4 s) |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass` |

## Backlog
(filled during audit)

## Next action
Full-source audit of `package/scripts/*.mjs`.
