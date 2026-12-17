# SumAI Agent — Claude takeover progress (RC84 → RC85)

Persistent progress register. Every entry records exact commands, exit codes and counts. Logs are kept outside `package/`.

## Baseline (2026-12-17, branch sumai-agent-rc84 @ a6da8ae, fresh clone)

Environment: Linux x64, Node.js v22.23.5 (cloud container).

| Command (cwd `package/`) | Exit | Result |
|---|---|---|
| `node scripts/integrity.mjs` | 0 | `integrity_ok`, 176 files, manifest SHA-256 `d2cd8c3f…7f0f` |
| `node scripts/test-all.mjs` | 0 | 1137 tests, 1137 pass, 0 fail/cancelled/skipped/todo (13.4 s) |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass` |

## Audit method

All 63 scripts were read. Areas: (1) network/transport/parsing/credentials/resilience, (2) race/judge/combined/routing/cost accounting/history, (3) atomic storage/host lifecycle/integrity/evidence/CI templates, (4) commercial core (plans, license, usage accounting, commercial gate, task orchestrator, payments, cost policy). A finding was accepted only with a runnable reproduction on unmodified RC84 code; every fix has a regression test that fails (or hangs) on RC84 and passes on RC85. Probe scripts are kept outside `package/`.

## RC85 verified fixes (commit on `sumai-agent-rc85`)

| # | Sev | File | Defect (reproduced on RC84) | Regression test |
|---|---|---|---|---|
| 1 | P1 | usage-accounting.mjs | Lock wait used a frozen clock: `lockTimeoutMs` never fired; with a live holder `reserve()` hung indefinitely (probe: still waiting after 3 s with `lockTimeoutMs:200`). Staleness never re-evaluated; empty lock from crash = permanent block | rc85-commercial-audit 1–3 |
| 2 | P1 | usage-accounting.mjs | Lock release unlinked whatever lock existed (could delete another holder's lock); stale reclaim not ownership-checked. Now token-owned; stale lock moved aside and verified before removal | rc85-commercial-audit 4 |
| 3 | P2 | usage-accounting.mjs | `months: []` accepted (typo checked `raw` instead of `raw.months`) | rc85-commercial-audit 5 |
| 4 | P1 | cost-policy.mjs | Inherited/polluted prototype values became limits (`Object.create({perTaskLimitUsd:Infinity})` → within_limits) | rc85-commercial-audit 6 |
| 5 | P1 | license.mjs | Entitlement accepted as active with the clock a year before `issuedAt` (clock rollback). Now `clock_before_issue`, tolerance `maxClockSkewMs` (default 5 min) | rc85-commercial-audit 7 |
| 6 | P1 | task-orchestrator.mjs | `advanced:false` downgraded a 2-target race (advancedUsed stayed 0) | rc85-commercial-audit 8 |
| 7 | P1 | task-orchestrator.mjs | `estimateUsd:0` bypassed a $0.01 per-task limit on a priced cloud task; 1 paid call dispatched. Explicit estimate can now only raise the planned one | rc85-commercial-audit 9 |
| 8 | P2 | task-orchestrator.mjs | Request planned/reserved could differ from request executed (caller mutation during reserve). Now snapshotted once | rc85-commercial-audit 10 |
| 9 | P2 | commercial-gate.mjs | Commit failure after execution discarded the result | rc85-commercial-audit 11 |
| 10 | P1 | combined.mjs | Reservation `calls` omitted race retries (calls:3 vs cloudCalls:7); `maxCalls` exceedable | rc85-race-accounting 1 |
| 11 | P1 | race.mjs | Retried target: earlier failed attempts counted as $0 in observed cost | rc85-race-accounting 2 |
| 12 | P2 | race.mjs | Retry dispatched after another target opened the provider circuit (e.g. 401) | rc85-race-accounting 3 |
| 13 | P2 | providers.mjs | `selectCapableTargets` invoked target getters (check/use race: tools granted to llamacpp) | rc85-transport-audit 1 |
| 14 | P2 | sse.mjs | Abort during a pending read never settled | rc85-transport-audit 2 |
| 15 | P2 | sse.mjs | Retained chunks aliased reused producer buffers | rc85-transport-audit 3 |
| 16 | P2 | credentials.mjs | Escaped credential after newline + stray backslash undetected (plan/race accepted it) | rc85-transport-audit 4 |
| 17 | P2 | atomic-storage.mjs | Failed owner-record write left a permanent `.owner` orphan | rc79-atomic-storage (new test) |
| 18 | P2 | atomic-storage.mjs | Truncated/reordered cleanup scan deleted only the owner, stranding the temp forever (17 of 40 temps left in natural ext4 order) | rc79-atomic-storage (new test) |
| 19 | P1 | tests/rc84-commercial-gate.test.mjs | Test-integrity: tamper fixture was a no-op for ~6% of keys (229/4000), so the suite failed randomly. Now flips a bit of R; 0/2000 verify | existing test |
| 20 | P1 | tests/release.test.mjs | Symlink test could pass against a link-following checker (content mismatch alone rejected it) and fails on unprivileged Windows (EPERM). Now byte-identical link targets; Windows EPERM falls back to a real NTFS junction exercised separately; mechanism reported | existing test (rewritten, still 1 test) |

Not changed on purpose: an existing assertion requires `commit` after lease expiry to fail with `reservation_missing`; that design was kept.

## RC85 verification (Linux x64, Node.js v22.23.5, 2026-12-17)

| Command (cwd `package/`) | Exit | Result |
|---|---|---|
| `node ../tools/regenerate-manifest.mjs . --check` on pristine RC84 | 0 | `manifest_matches` (tool reproduces the RC84 manifest byte-exactly) |
| `node scripts/integrity.mjs` | 0 | `integrity_ok`, 179 files |
| `node scripts/test-all.mjs` ×3 | 0,0,0 | 1157 tests, 1157 pass, 0 fail/cancelled/skipped/todo each run |
| focused rc82/rc84/rc85 suites ×25 | 0 | 0 failing runs |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass` 1.0-rc85 (saved: `verification/rc85-linux-node22-preflight.json`) |
| `node --expose-gc scripts/memory-gate.mjs` | 0 | `retention_gate_pass`, 1000 rounds, 6000 calls, peak RSS 137788 KiB (synthetic loopback; not a production leak proof) |

## Open backlog

- P1: Windows run (Node 22/24/26) of the full suite, especially the junction fallback in `release.test.mjs`. Not runnable here.
- P1: nine-environment CI matrix. Templates reviewed: action pins are full SHAs (tag correspondence not yet verified online); matrix template assumes the package at repo root and archives no evidence. No workflow is active.
- P2: `resilience.mjs` `halfOpenGate` lets a late pre-open result clear the probe/close the circuit (helper only used in tests; needs an API change).
- P2: install copy into final slot is not crash-atomic (manual recovery needed); undocumented.
- P2: `history.saveNew` publishes without directory fsync; hard-link publication fails on filesystems without hard links.
- External gates (owner approval required): live providers, real host discovery (Claude Code/Codex/Cursor), Agensi, live payments, Türkiye payment/tax, license/legal, marketplace publication, v1.0.0.

## Next action
CI workflow for the nine-environment matrix and remaining P2 items.
