# SumAI Agent — Claude takeover progress (RC84 → RC85 → RC86)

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

| 21 | P1 | main-module.mjs (new) + 29 CLI scripts | Entry check compared `import.meta.url` with the URL of `process.argv[1]`; Node loads the main module by real path, so any CLI started through a symlinked directory skipped `main()` and exited 0 with no output. Found by the macOS CI runners (9 host tests failed on all 3; `/var` → `/private/var`); reproduced on Linux with a symlinked `TMPDIR` | rc85-main-module (2 tests) |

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

## Nine-environment CI (GitHub Actions, workflow `.github/workflows/sumai-rc85-matrix.yml`)

Derived from `package/references/ci-final-template.yml` (same pins, same evidence-run/evidence-collect), plus a push trigger; the private-repo gate is dropped because this repository is public. Action pins verified with `git ls-remote` against their tags (checkout v6.0.3, setup-node v7.0.0, upload-artifact v7.0.0, download-artifact v8.0.1).

| Run | Commit | Result |
|---|---|---|
| 50002917782 | e374f0f (1157 tests) | Linux 3/3 and Windows 3/3 full pass (Windows symlink test: file-symlink + junction); macOS 3/3 failed 9 tests each → fix #21 |
| 50003596785 | 9215e65 (1159 tests) | **9/9 environments 1159/1159**, evidence pairs produced; acceptance job `offline_matrix_consistency_pass`, manifest `a1395a06…00c9d` (saved: `verification/rc85-ci-matrix-summary.json`). macOS runners were arm64, Linux/Windows x64 |

Local after fix #21: `test-all` 1159/1159 with normal and with symlinked `TMPDIR`; integrity_ok 181 files; preflight pass.

## RC86 — owner-authorized fixes for the four P2 findings (branch `sumai-agent-rc86`, base `sumai-agent-rc85` @ 636142d)

The owner authorized architectural changes for the four P2 items (2026-12-17). Each change has new tests that fail on RC85 code (new test files fail at import on RC85; the template-layout test fails on the RC85 template; the gate interaction test fails on RC85 `commercial-gate.mjs`).

| # | Area | Change | Tests |
|---|---|---|---|
| 22 | `resilience.mjs` `halfOpenGate` | Per-provider generation and single-use tickets. `allow()` returns a ticket; `record()` rejects a missing, foreign or replayed ticket (`invalid_half_open_ticket`). Every state change (open, probe admitted, probe settled) bumps the generation; a result from an older generation returns `stale:true` and cannot close the circuit or settle the probe. Only the probe's ticket settles half-open. The rc79 test that used untokened calls was updated to pass tickets (authorized design correction, commented). | `rc86-circuit-generation` (6, incl. randomized interleavings) |
| 23 | `atomic-storage.mjs`, `history.mjs`, `usage-accounting.mjs` | `syncDirectoryDurability` classifies a directory flush as `synced`, `unsupported` (win32: EPERM/EISDIR/EINVAL/EACCES/ENOTSUP/EOPNOTSUPP; POSIX: EINVAL/ENOTSUP/EOPNOTSUPP) or `failed`; EINTR/EAGAIN retried once. Reports carry `directory` and `guarantee` (`crash_durable`/`content_only`) next to the old fields. History now flushes its directory. Usage accounting flushes after every state rename; `failed` throws `usage_durability_failed`, `unsupported` reports `content_only`; results carry `durability`. Where hard links are unsupported (FAT/exFAT), publication falls back to a rename after checking the destination is absent and reports `publication:'checked_rename'`, `exclusive:false`. | `rc86-durability` (7) |
| 24 | `host-install.mjs`, `host-upgrade.mjs` | Installs stage into a journaled `.sumai-install-XXXXXX` workspace in the project root, fsync each file, verify the staged copy against the source manifest and publish with one rename into a vacant slot (an occupied slot is never replaced; EPERM/EACCES/EBUSY retried while vacant). A failure after publication moves the copy back out of sight. `recoverHostInstall` (CLI `--recover`) rolls a complete verified workspace forward, discards partial ones and leaves foreign content and other hosts' workspaces alone. Upgrades flush their directories and report durability; `recoverHostUpgrade` completes or rolls back an upgrade interrupted between its two renames, using renames only. | `rc86-install-recovery` (11: real child-process crashes at three points, copy faults, rename retries, a competing writer, 4 concurrent installs, upgrade recovery, CLI) |
| 25 | CI templates | `ci-matrix-template.yml` watched `scripts/**`/`tests/**` and ran `scripts/test-all.mjs` from the checkout root; it now uses the same `package/` layout as the final template and docs. The active workflow is now `sumai-release-matrix.yml` for `sumai-agent-rc*` branches. | `rc52-ci-pins` +1 |
| 26 | `commercial-gate.mjs` (found in the interaction audit) | After a task ran but failed its success predicate, the gate released the reservation unguarded: a release failure (now also `usage_durability_failed`) hid that the provider had been called. `runCommercialRace` takes this path for a failed race. The error now carries `executed`, `taskId` and `result`, as the commit path already did. | `rc86-interactions` (6) |

Interaction audit (item 5):
- Usage accounting and gate: a reservation whose durability cannot be confirmed fails before `execute`, so no provider call happens; the reservation stays on disk until its lease ends, so a retry with the same task id returns `already_reserved` instead of running twice. A commit durability failure keeps the result and counts the usage. Platforms without directory flush (Windows) complete normally with `guarantee:'content_only'`.
- Provider execution: `race.mjs` uses the run-scoped `breaker` in `policy.mjs`, and `recovery.mjs` takes caller-built entries; neither uses `halfOpenGate`, so no stale-completion path exists there. The new gate is exercised against late concurrent completions in `rc86-interactions`.
- Host lifecycle: `restoreHost` and the lifecycle script reinstall through the new `installHost` (source inside an upgrade workspace is allowed; only a source that contains the project is refused). Install recovery matches only `.sumai-install-*` and leaves `.sumai-upgrade-*` workspaces and their retained releases untouched (tested).
- Residual, documented: the vacancy check before the publishing rename leaves a narrow race in which another writer's empty directory could be replaced; a cross-device stage (EXDEV) fails closed.

Verification (Linux x64, Node.js v22.23.5, cwd `package/`):

| Command | Exit | Result |
|---|---|---|
| `node scripts/integrity.mjs` | 0 | `integrity_ok`, 185 files, manifest `813e61e9…6789` |
| `node scripts/test-all.mjs` | 0 | 1190 tests, 1190 pass, 0 fail |
| `TMPDIR=<symlinked dir> node scripts/test-all.mjs` | 0 | 1190/1190 |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass`, version `1.0-rc86` |
| `node --expose-gc scripts/memory-gate.mjs` | 0 | `retention_gate_pass` |
| `node --test tests/rc86-*.test.mjs` ×5 | 0 | 30/30 each run |

CI: run 50008729107 at a539d86 (`SumAI release matrix`, one run): **9/9 environments 1190/1190** (macOS arm64, Linux/Windows x64); acceptance `offline_matrix_consistency_pass`, version `1.0-rc86`, manifest `813e61e9…6789`, matching the local manifest (saved: `verification/rc86-ci-matrix-summary.json`).

## Open backlog

- Owner: the handoff calls this repository private, but GitHub reports it public. The final acceptance template is gated to private repositories.
- Resolved in RC86: the four RC85 P2 items (CI template layout, half-open stale completions, install crash atomicity, history directory sync and hard-link-only publication); see #22–#25.
- Known limits (documented, not defects): Node.js cannot flush a directory on Windows, so durability there is reported `content_only`; the residual vacancy race and EXDEV behaviour of install publication noted above.
- External gates (owner approval required): live providers, real host discovery (Claude Code/Codex/Cursor), Agensi, live payments, Türkiye payment/tax, license/legal, marketplace publication, v1.0.0.

## Next action
RC86 is verified locally and on the nine-environment matrix. No open engineering findings remain within the takeover limits. What is left needs the owner: the private final acceptance run, live providers, host discovery, Agensi, payments, legal, publication and a stable v1.0.0.
