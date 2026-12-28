# SumAI Agent — Claude takeover progress (RC84 → RC85 → RC86 → RC87 → RC88)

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

## RC87 — exclusive publication and product improvements (branch `sumai-agent-rc87`, base `sumai-agent-rc86` @ 704f113)

Owner instructions of 2026-12-17: close the check-then-rename races first, then the eight RC87 product items, as one mission. No live provider calls, payments, publication or stable release.

### Phase 1: publication races
| # | Finding | Fix | Guarantee reported |
|---|---|---|---|
| 26 | `atomic-storage.mjs` FAT/exFAT fallback checked vacancy then renamed; a concurrent writer could be overwritten | `requireExclusive:true` fails closed (`exclusive_publication_unsupported`) without hard links; history `saveNew` uses it | file: `hard_link` → `guaranteed`; otherwise `none` |
| 27 | `host-install.mjs` and `host-upgrade.mjs` checked an empty slot then renamed | new `exclusive-publish.mjs`: Windows no-replace rename; POSIX `mkdir` claim then rename onto our own empty claim; journal phases; recovery removes only our empty claim | directory: win32 `guaranteed`, POSIX `claimed` |
| 28 | usage lock could be lost between acquire and state write | lock token re-read right before rename (`usage_lock_lost`) | residual window between check and rename documented |

Reproduction: 13 tests in `rc87-exclusive-publication`, 7 of which fail on RC86 code. One RC86 assertion changed (`rc86-install-recovery`, crash after verified staging: the empty claim is visible on POSIX, absent on Windows), commented as an owner-authorized design correction. Node.js has no `RENAME_NOREPLACE`, so on POSIX a same-user process that deletes our claim and creates an empty directory in the last window cannot be excluded; no data can be replaced.

### Phase 2: product items (audited against the repository first)
1. Privacy: `privacy-policy.mjs` (`local_only`, `allowlist`, dated operator attestations, requirements). Admission runs before routing, so fallback, retry and judge calls are covered; combined flows require the same policy. Attestations are operator-supplied and not verified by SumAI.
2. Routing: optional session stickiness (`routing.session.previousTargetId`) with cache-continuity reporting.
3. Pricing: `pricing.mjs` versioned catalog with source, retrieval date, freshness (`refuse`/`unpriced`) and cached/cache-write/output categories. Unknown categories make the cost unknown, never zero. Estimates are not invoices.
4. Verification: `schema-check.mjs` bounded JSON Schema subset; `isolated-test.mjs` runs operator test cases against candidate code only with explicit authorization, in a Node permission-model child (no writes, no child processes, reads limited to its directory, cleared environment, time/memory/output limits). Network is denied only where Node has `--allow-net`; otherwise reported `not_restricted` and refused unless acknowledged. On Windows libuv always passes a fixed set of system variables; reported as `cleared_except_windows_system_variables`. Not an OS sandbox. Model-generated commands are never run.
5. Judge: structured rubric (≤ 8 criteria) with consistency reporting; `judge-calibration.mjs` aggregates verdicts (unanimous/majority/plurality/split) and measures judge accuracy on labelled cases.
6. Trace export: `trace-export.mjs`, opt-in only, allowlist-built; prompt never exported; response text as SHA-256 + length unless separately opted in; configured keys withheld; exclusive file write.
7. Web boundaries: `references/web-integration-boundaries.md` and `rc87-web-boundaries` test pin a 17-module portable core. No code moved.
8. Acceptance: `references/live-acceptance.md` gains the owner-approved controlled beta procedure (privacy/pricing inputs, multi-provider race and judge, invoice reconciliation, agent hosts, stop conditions). Not executed.

Also: `integrity.mjs` inventory bound raised from 200 to 300 files (400 to 600 entries) because RC87 brought the package to 201 files on disk; boundary test added.

### RC87 verification (Linux x64, Node.js v22.23.5)
| Command | Exit | Result |
|---|---|---|
| `node scripts/integrity.mjs` | 0 | `integrity_ok`, 200 files, manifest `29101b1a…49e4` |
| `node scripts/test-all.mjs` (normal and symlinked TMPDIR) | 0 | 1240/1240, 0 skipped |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass`, version `1.0-rc87` |
| `node --expose-gc scripts/memory-gate.mjs` | 0 | `retention_gate_pass` |
| `node --test tests/rc87-*.test.mjs tests/rc86-*.test.mjs` ×5 | 0 | 79/79 each run |

CI: the first three runs exposed three platform issues, all fixed: macOS adds `__CF_USER_TEXT_ENCODING` to every process (test now checks no parent variable leaks); Windows held the temp directory after a timeout kill (now waits for exit, retries, reports cleanup); Windows libuv copies system variables (now reported) and two POSIX-only tests were skipped, which the evidence gate rejects (they now run on every platform). Run 50017983134 at 69aeef7: **9/9 environments 1240/1240**, acceptance `offline_matrix_consistency_pass`, version `1.0-rc87`, manifest matching the local one (saved: `verification/rc87-ci-matrix-summary.json`).

## RC88 — Agensi production readiness (branch `sumai-agent-agensi-readiness`, base `sumai-agent-beta-validation` @ 4ab6f24)

Owner instructions of 2026-12-17: prepare SumAI Agent for Agensi.io as the primary marketplace, keep the Node.js engine, $0 budget, no publication, submission, payments or v1.0.0. The RC87 branch is not modified.

1. Agensi documentation audited (packaging, how-agents-load-skills, mcp-server, tools, security, pricing-your-skill, earnings-and-payouts). Agensi offers no LLM tool, no license/quota/entitlement API and runs each script alone from a temporary file. Details: `agensi/reports/AGENSI-COMPATIBILITY.md`.
2. Beta finding fixed: `runCommercialTask` in `task-orchestrator.mjs` runs a race and an explicitly approved judge as one logical task, one reservation, one commit (`taskUnits:1`). The judge cost is reserved on a worst-case candidate length so the spend limit holds before the race. 15 tests in `rc88-commercial-task` (old flow 2 units vs new 1; duplicate and concurrent IDs; last advanced slot; partial/total failure and retry; judge failure; interruption and lease recovery; unknown prices; privacy binding).
3. `trace-export.mjs` gained a CLI (stdin, opt-in, `--save-new` exclusive write); 3 tests.
4. `agensi/build.mjs` builds `SumAI-Agent-Agensi.zip` deterministically from the single `package/` source tree: 14 self-contained scripts (each inlines its modules verbatim, imports only `node:` built-ins), 5 references, `SKILL.md`, `BUILD-INFO.json` with source hashes. No minification. Features that cannot work under Agensi's one-file execution are excluded with reasons (isolated candidate-code tests, license/usage ledger/commercial gate, host install, evidence and CI tooling). Nothing was removed from the source.
5. `agensi/tests/agensi-distribution.test.mjs`, 43 tests: reproducibility (incl. a separate process and the committed ZIP), structure and Agensi limits, self-containment, traceability, credential/local-path scan, 27 source-vs-bundle equivalence cases run from isolated temp directories (as .mjs, .js and extensionless), and real loopback HTTP servers on the Ollama and LM Studio ports (race equality, blinded judge, echoed key never printed, local_only makes zero connections).
6. CI workflow runs on the new branch and adds the Agensi tests and the 12 synthetic beta journeys.

Release: `agensi/release/SumAI-Agent-Agensi.zip`, 1,287,858 bytes, 21 files, SHA-256 `d0899324f49add204d441d637464843392ffebc9aff549dc8bef88f4b981072c` (first build `aac62993…`, 1,287,756 bytes, before the submission round).

### RC88 verification (Linux x64, Node.js v22.23.5)
| Command | Exit | Result |
|---|---|---|
| `node scripts/integrity.mjs` (cwd `package/`) | 0 | `integrity_ok`, 203 files |
| `node scripts/test-all.mjs` (normal and symlinked TMPDIR) | 0 | 1264/1264, 0 skipped |
| `node scripts/preflight.mjs` | 0 | `offline_preflight_pass`, `1.0-rc88` |
| `node --expose-gc scripts/memory-gate.mjs` | 0 | `retention_gate_pass` |
| `node --test agensi/tests/*.test.mjs` | 0 | 55/55 (43 distribution, 7 submission, 5 commercial) |
| `node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip` | 0 | `submission_checks_pass`, one size-guideline warning |
| `node --test verification/rc87-beta-journeys.test.mjs` | 0 | 12/12 |

Owner decision (2026-12-17): prices and plans stay unchanged; technical work continues; only the commercial publication decision waits for Agensi's answers, which the owner requests himself. Independent ZIP readers (Info-ZIP, Python) and 5x repeats of the new suites were added to the evidence. CI finding #29: on Windows the suite inside `preflight.mjs` ran past its 120 s budget with every test passing (run 50031059418); budgets raised to 240/270 s within the CI job limit, failures now name their stage; 6 tests in `rc88-evidence-budget`. CI run 50033882574 at 616e925: 9/9 environments 1264/1264 plus 43 Agensi and 12 beta tests, acceptance `offline_matrix_consistency_pass`. Full numbers: `agensi/reports/TEST-RESULTS.md`. Owner decisions (annual price vs whole-percent discount, Founder Lifetime and its 500 cap, Free quotas, no entitlement API, Türkiye payouts via Zoneless USDC): `agensi/reports/COMMERCIAL-COMPATIBILITY.md` and `OWNER-CHECKLIST.md`.


Submission round (2026-12-17, after Agensi replied without further technical details). Owner decision: subscription listing is the primary launch option; Free, Pro and Founder stay in the engine; unsupported commercial features documented; nothing published without his approval.
7. `agensi/check-submission.mjs`: independent pre-submission checker with its own strict ZIP reader (central directory and local headers must agree; ZIP64, encryption, trailing data, overlaps, duplicates and CRC errors refused). 18 checks, each tagged `agensi_docs` or `sumai_policy`. 7 tests in `agensi-submission`.
8. `agensi/commercial-profile.json`: Pro Monthly $9.99 and Pro Annual $79.99 as one subscription listing (33.27 % yearly discount; $80.32 or $79.12 if Agensi accepts whole percentages only); Free and Founder Lifetime kept for future activation; entitlement checks, quota enforcement, sales cap, licence keys, several pricing models per listing and usage pricing listed as not supported on Agensi. `plans.mjs` unchanged. 5 tests in `agensi-commercial`.
9. `BUILD-INFO.json` also records the SKILL.md hash; the buyer-facing SKILL.md no longer talks about internal acceptance status.
10. CI run 50051943458 at 748dae5: 9/9 environments 1264 + 55 + 12, `check-submission` pass everywhere, acceptance `offline_matrix_consistency_pass`.

Readiness: verified functionality and simulated acceptance done; ZIP meets the published packaging rules. Not done: acceptance on the Agensi runtime, marketplace approval, commercial launch. Nothing submitted or published.


Native Agensi integration audit (2026-12-18, branch `sumai-agent-agensi-native-audit` from 4cef460, not merged). Official Agensi pages show no language-model tool; Agensi states it does not route chat models. No native mode was built or advertised; the engine's `agensi` provider stays a closed boundary. Added `agensi/native-integration.json`, `NATIVE-INTEGRATION-AUDIT.md`, 4 tests (`agensi-native`), listing sections on costs and "Agensi tools: none", and a checklist item: remove any tool Agensi's upload scan adds. `package/` and the ZIP unchanged. Local: 1264/1264, 59/59 Agensi, 12/12 beta.

## Open backlog

- Owner: the handoff calls this repository private, but GitHub reports it public. The final acceptance template is gated to private repositories.
- Resolved in RC86: the four RC85 P2 items (CI template layout, half-open stale completions, install crash atomicity, history directory sync and hard-link-only publication); see #22–#25.
- Resolved in RC87: #26–#28 (publication races).
- Resolved in RC88: commercial race plus judge counted as two task units.
- Known limits (documented, not defects): Node.js cannot flush a directory on Windows, so durability there is reported `content_only`; POSIX directory publication is `claimed`, not `guaranteed`; usage-lock residual window; isolated tests are not an OS sandbox and cannot block network on runtimes without `--allow-net`.
- External gates (owner approval required): live providers, real host discovery (Claude Code/Codex/Cursor), Agensi, live payments, Türkiye payment/tax, license/legal, marketplace publication, v1.0.0.

## Next action
RC88 is verified locally and on the CI matrix (see TEST-RESULTS.md). The Agensi ZIP is built and reproducible but not installed on Agensi, not submitted and not published. What is left needs the owner: pricing decisions for Agensi, the Agensi account and payout method, real Agensi runtime acceptance, live BYOK acceptance with a budget, submission, and v1.0.0. See `agensi/reports/OWNER-CHECKLIST.md`.

## RC89 — accuracy/cost scheduling (continuation from Agensi readiness @ bd313de)

Owner request 2026-12-27: strengthen SumAI Agent following its first public listing. The existing Node.js engine, BYOK/local contract, Agensi limitations, privacy and billing gates are preserved. No marketplace change or external provider call was authorized.

- Added explicit opt-in `accuracy-cost` routing: prefer the lowest known estimated cloud cost among sufficiently sampled models meeting a caller-selected observed correctness threshold, then accuracy; below-threshold models follow in measured accuracy order and insufficient evidence comes last. Missing/failed cases remain in the shared denominator. Unknown costs are not free. No automatic profiling or new calls. Threshold is a preference, not an admission rule. Capability filtering, consent, privacy, reservation, retry/recovery and provisional winner semantics remain unchanged. Session stickiness is refused with this policy so it cannot silently override the chosen priority.
- Plan and race output include a bounded decision record (no prompt or key); shared profile validation reused, including eligible profiles for capability-filtered targets.
- Added 12 package regression tests and one standalone bundle equivalence test. Documented the new policy in both distributions. Regenerated the unsigned manifest and deterministic Agensi ZIP; this is a candidate, not a marketplace upload.

Verification, Linux x64 / Node.js 24.24.0: targeted 58/58; full suite 1276/1276 with 0 fail/skip/cancelled/todo; Agensi and synthetic beta tests 72/72; ZIP submission check passed (local rules only). Manifest `2813d16d92b21785b9f17d6af1daf58316fa7c8a331a6e3e5b1f317ce642a12a`; ZIP SHA-256 `ae8cda66ab59d359e4e23c081ddb00dc2b3bcb07c64b4487c77883812e62f039`, 1,312,052 bytes, 21 files. Live models, real buyer execution and marketplace update not run. CI cross-platform status pending.

## RC90 — bounded multi-model advisory debate (continuation from RC89 @ 618d3d5)

- Added opt-in two- or three-reviewer debate: distinct configured providers, identical blinded input, preflight of the aggregate call/token/cloud-cost reservation, explicit candidate transfer approval, privacy policy checks, no retry. Valid verdict coverage, dissent, abstentions and unknown observed cost are preserved. Provider identities do not prove independence or factual truth.
- Separate synthesis plan and execution use only explicitly chosen review texts, with new transfer approval and a different judge provider. No automatic synthesis, recursive calls or execution of model-generated code.
- Commercial orchestration accounts for each explicitly approved phase as one advanced task through the existing signed entitlement, spend and idempotency gate. The Agensi standalone bundle includes the debate CLI, not the commercial ledger. No business model or pricing changes.
- 21 new package regressions and two source/bundle equivalence cases. Local Linux x64 / Node.js 24.24.0: regression 1297/1297, 0 fail/cancelled/skipped/todo; Agensi plus synthetic beta 74/74; 1000-round retention gate passed (heap growth 151728 bytes, array-buffer and external growth zero). ZIP submission checks pass with existing script size guideline warnings. Manifest d80a401be82c3cd17c01b172c3e70b8f76a370fb05c2f7582143020115df4b33 (206 files); deterministic ZIP 36c2ae9caa414b99c4fc154248012a098163e855ff6fddb4b3a6098e7c04c1cd (1477241 bytes, 22 files). Live providers, real Agensi host, marketplace update and cross-platform acceptance not yet verified by this local run.

RC90 cross-platform evidence confirmed 2026-12-27: push run 52123553730 at remote commit 9a0c3f7c6f5eac998448b6410447de4d1c407984, identical tree ca29c025b14b32fc3b99d40279ea74cf98534b57; nine environment jobs (Linux/macOS/Windows on Node 22/24/26) and the final acceptance job all completed successfully. Draft PR #2 remains unmerged.

## RC91 — reference-grounded model quality and false agreement

- Added offline `quality-audit.mjs` using the existing reference evaluator and RC89-compatible task-specific profile. Reports wrong exact-text shared answers, wrong majorities and unanimity among complete responses separately from full target coverage, all-incorrect cases even without agreement, all-case accuracy, complete-only accuracy, coverage, sample eligibility, descriptive Wilson intervals and selection accuracy. No data is inferred from agreement, no raw references/prompts/answers or hashes are exported, and no automatic routing or model call occurs.
- Shared exact-text reference validation applies to runtime races and offline evaluation. Runtime checks reject malformed, duplicate or credential-bearing references pre-dispatch; accepted reference values stay local. A wrong majority cannot override the existing complete-and-passed selection gate. Numeric and exact-text runtime checks expose reference-agreement mismatch groups and coverage without additional calls. Benchmark/history recognize exact-text flags but do not retain references or answers.
- 32 new package regressions, 3 new standalone-source equivalence cases, 16 standalone commands. Linux x64 / Node 24.24.0: full regression 1329/1329 and Agensi plus beta 77/77, zero fail/cancelled/skipped/todo; 1000-round retention gate passed (heap growth 185656 bytes, array-buffer and external growth zero). Manifest 1eb6b50b7ba2e44a5c92546b28435806e0b297deeacaf6110c7c80e76e0eeb32 (208 files); deterministic ZIP a49917d3aab1c574a6e8a23d06558adc03e7bd57bb22a6d23aa3d60b7646f1b5 (1545518 bytes, 23 files). Submission checks pass with script-size guideline warnings.
- Limitations: supplied exact-text/numeric references only, no semantic agreement or general factual/hallucination detector. Reports, labels and sampling are not authenticated. Live provider quality, actual Agensi runtime and marketplace acceptance have not been tested. No pricing or publication changes. RC91 cross-platform CI remains a separate gate.

RC91 cross-platform verification confirmed 2026-12-27: GitHub push run 52127203831 at 1bdef35ffc98adb79f91e99bb73126f15b6b625a completed successfully. Draft PR #3 remains unmerged.

## RC92 — difficulty-stratified, uncertainty-aware scheduling

- Added opt-in `difficulty-adaptive` routing. The caller selects a difficulty (simple, standard, complex) and a minimum accuracy threshold. It uses only the selected independently labeled profile, validates every supplied bucket (including unused buckets), and refuses a missing selected bucket. No automatic classification, extrapolation, profile authentication or inferred quality.
- Uses a shared descriptive Wilson 95% lower bound from the selected stratum rather than raw point accuracy to qualify a sampled target. Qualified targets rank by known estimated cloud cost, then bound; below-threshold by bound, then cost, with insufficient evidence last. Missing/failed cases remain in the denominator. A threshold is a preference, not an admission or truth claim. Existing cloud consent, capability, privacy, reference-check, parallel/fallback and full worst-case budget policies are unchanged.
- Added `accuracy-profile.mjs --difficulty` for offline construction of separate profiles from ordinary labeled evaluations. Normalized duplicate prompts within/across buckets are refused. Neither prompts nor references/results are returned or sent to a provider. Semantic duplication and representativeness cannot be established.
- 18 package tests plus 2 source/bundle equivalence cases. Updated both skills, setup/evaluation docs, manifest and committed deterministic Agensi ZIP. The existing 16 standalone commands remain.
- Local Linux x64 / Node 24.24.0: regression 1347/1347, Agensi and synthetic beta 79/79, zero fail/skip/cancel/todo; offline preflight pass and 1000-round retention gate pass (heap growth 160520 bytes, array-buffer and external growth zero). Manifest f8804dacb4ef308908293d879a17d1950aa65c6ca5b2afccaa1e9414038ec60e (209 files); ZIP SHA-256 4c16973d0971bfbceda0bf8f191198402d8364c3153b2ca609675a845ca5f40d (1591592 bytes, 23 files). Local submission checks pass with the existing 20 KB script-size guideline warnings.
- Live providers, actual Agensi buyer runtime, marketplace changes, payments and cross-platform RC92 acceptance are not verified by this local run. No pricing changes or automatic calls.

RC92 cross-platform verification confirmed: GitHub push run 52161904635 at ba8da42e58f9843b765932cfb957dea858322abc completed successfully. Draft PR #4 is the verified base for RC93; no previous branches were modified.

## RC93 — opt-in bounded adaptive cascade

- Added local deterministic difficulty classification (shape heuristic v1) for the new policy, using fixed technical-task/length/line/fence signals, one narrow short arithmetic shape, and a conservative standard default. Explicit caller tier overrides supported. No calibrated confidence, semantic classifier, model call, or prompt excerpt in decision metadata. No cross-tier fallback.
- `adaptive-cascade` requires fallback mode, explicit acceptance policy and maxTargets 1–6. Reference mode requires numeric/exact-text reference; lower known cloud cost sampled probe, then strongest remaining measured bound (unsampled last). Reference matches must be complete. Qualified mode restricts execution to sampled models meeting the RC92 lower-bound threshold; refuses if none qualify. Without a reference even a successful result is provisional. Structural checks alone cannot enable reference mode.
- Planned permitted IDs cap actual provider requests; retry is refused specifically for this opt-in policy, cancellation, circuit and recovery gates remain active. Full approved-pool cloud/output/spend reservation, privacy, capability and credential rules are unchanged. Reference and profile data remain local. No claims about live cost savings or factual accuracy.
- 24 new package tests, 2 standalone/source and loopback integration tests. Linux x64 / Node 24.24.0: 1371/1371 package and 81/81 Agensi/beta, no fail/skip/cancel/todo; offline preflight and 1000-round memory gate pass (heap growth 209040 bytes, external and array-buffer growth zero). Manifest 0003a1ed2b31b5900933d362318c3ffb2bfa2a9a9849f84d361acc6af34dba66 (210 files); deterministic ZIP bbe9a700d666fffb33f89680b61a0653bd96fc13b15a30fd94ba44b09896a442 (1636229 bytes, 23 files, 16 scripts). Submission check pass; existing per-script size guideline warnings. Live inference, actual buyer runtime, marketplace update, pricing changes and cross-platform RC93 acceptance not performed by this local run.

RC93 cross-platform verification confirmed: push run 52165352180 at c2a4d11c2f96e2ee66db2fc578d4e6d0607bae36 completed successfully. Draft PR #5 is the verified base for RC94.

## RC94 — dated evidence refresh and adaptive model qualification

- Added offline `accuracy-profile.mjs --timeline`: build deterministic dated difficulty profiles from 1–24 independently labeled evaluation batches. Strict real UTC calendar dates, one batch/day/difficulty, normalized duplicate prompts refused across the archive. Output only aggregated counts; no texts or hashes. Rebuild after new external labeled evidence, no persistent raw archive, automatic self-training or hidden benchmarking.
- RC92/RC93 routing accepts the timeline instead of static difficultyProfiles plus explicit maxEvidenceAgeDays (1–365). All supplied batches validated even if old/unused; future dates refused. Selected difficulty only, inclusive UTC day window and newest contiguous whole batches within 200 cases. Missing model in an included batch contributes missing cases; failed/incomplete cases still count against all-case accuracy. No fresh tier fails before calls; no silent use of older/easier data. Recent scores affect the existing sample/Wilson eligibility and ranking.
- Decision reports selected dates, age/limit exclusions and descriptive latest-vs-previous point changes for individually sampled targets. Trend is informational, no significance or calibration claim. One host clock snapshot for pricing/privacy/evidence; optional evidenceAsOf approval-day pin refuses if UTC day changed (does not freeze the clock). All existing privacy, credential, reference, call and full approved-pool reservations remain. Operator labels, dates, aggregate overlap, task populations and clock are not authenticated. Model identity/version changes require new matching evidence.
- 25 new package regressions and 2 standalone/source cases. Linux x64 / Node 24.24.0: 1396/1396 package and 83/83 Agensi/beta, 0 failure/skip/cancel/todo; offline preflight pass, 1000-round memory gate pass (heap growth 147664 bytes, array-buffer and external growth zero). Manifest 961656e14473551c022ab251d5c19bc0974cb782d91c3f9a30cd88104e1b5a7c (211 files); deterministic ZIP 0ee6b2cb6cfbd24c5a7fe70fe4c6d15635ddc67bd7d0f36ed9e3c4feec5ee607 (1711668 bytes, 23 files, 16 scripts). Submission checks pass with pre-existing per-script size guideline warnings. No live providers, actual buyer runtime, marketplace update, pricing change, or cross-platform RC94 verification by this local run.

RC94 cross-platform verification confirmed: GitHub push run 52167690989 at 08f50509de4a5e30ec19f247220336adb44db913 completed successfully. Draft PR #6 remains unmerged.

## RC95 — explicit context budgets and bounded multi-stage planning

- Added caller-approved, deterministic context packing for race plans and runtime: per-target declared context windows, explicit input budget, full approved-target audiences, required block/dependency closure, whole optional blocks in stable priority order. Actual JSON-framed input is estimated using UTF-8 bytes + 128, reserving requested output against the smallest declared window. Raw context is not stored in plan metadata; response text may echo supplied data. Missing required capacity/audience, malformed or cyclic dependencies, and known credential-bearing input (even omitted blocks) refuse. Normal consent/privacy/cost/capability gates remain; no semantic compression, tokenizer/window authentication or injection-proofing claim.
- Automatic combined/commercial review of context-augmented races refuses rather than silently using an unaugmented question. Users must separately review/approve context-aware transfers.
- Added offline standalone workflow-plan command for 1–6 caller-defined stages with stable dependency order, one clock snapshot, full approved-pool call/cloud/output/cost reservation and aggregate caps. No provider calls, automatic decomposition, execution, intermediate transfer or persistent cross-invocation enforcement. Changed requests and outputs require new approval and planning against remaining limits.
- 26 new package tests, 2 new source/bundle equivalence cases; updated distribution invariant to 24 files and 17 scripts. Local Linux x64 / Node 24.24.0: 1422/1422 package, 85/85 Agensi/synthetic beta; zero failures, skips, cancellation or todo. Offline preflight and 1000-round/6000-call synthetic loopback retention gate pass (heap growth 127944 bytes, external and array-buffer growth zero). Manifest f1e8e17199c81b955f9807d14321a9c5236e4c10ea13e7d26b7851eb73e776c5 (214 files); deterministic ZIP ed925763390f62899530e047736e0a9761a7b8f468903a8eac3ccafd3258dab2 (1936230 bytes). Submission checks pass with per-script 20 KB guideline warnings (including new bundled workflow planner); package-size limit remains satisfied.
- No live models, actual Agensi buyer runtime, marketplace or pricing changes. RC95 cross-platform CI to be verified separately.

RC95 cross-platform verification confirmed: GitHub push run 52168697748 at 223262bde9d61400b2cd0b0698c6e63b305ed653 completed successfully. Draft PR #7 remains unmerged.

## RC96 — human-controlled workflow session and protected dependency handoffs

- Added standalone workflow-session offline plan, local host API and bounded persistent-stdin local protocol. Explicit targets and direct handoff edges only, with full approved destination audience and max character count. Stable topological execution prepares the exact outgoing prompt, complete approved provider/model audience, handoff metadata and aggregate cost reservations. Single-use in-process approval ID requires explicit human execution and handoff consent before provider dispatch; revalidation of current plan, cost, privacy and dated evidence can force new approval. No implicit model-driven execution or approval. Approval IDs are not authentication.
- A stage transfers only its selected complete provisional candidate passing any requested limited check; it becomes a required RC95 context block. Missing, oversize, incomplete, credential-bearing or non-fitting data is refused, never silently truncated. Transitive upstream cloud consent and privacy policies remain binding for later receiving stages, while an ordering-only dependency conveys no data. Exact preview/results are returned only to the trusted caller and must be kept out of logs; ledger metadata excludes raw text. Session abort/stop invalidates pending approval and clears retained handoff data. CLI stop is between dispatches, host API may abort active transport.
- Tracks full approved-pool call/cloud/output/exact-decimal estimated costs before dispatch, no refunds even on failure; future base reservations remain included and new handoff costs are rechecked. All later stages block on failure; no persistent cross-session quota, resume, commercial accounting, automatic decomposition or provider-enforced invoice cap. Programmatic options are trusted host inputs. Actual marketplace interactive stdin support is unverified; one-shot hosts use offline plan and separately approved existing commands instead.
- 28 new package regressions, 2 new standalone-source equivalence cases and 1 isolated real loopback workflow session. Local Linux x64 / Node 24.24.0: 1450/1450 package and 88/88 distribution/beta, zero fail/skip/cancel/todo; offline preflight and existing 1000-round/6000-call synthetic loopback retention gate pass (heap growth 158952 bytes, external and array-buffer growth zero). Manifest 60546a3f01efe3d0f68013f726b182c9fe5e92a4bd86725306421e4f499b5505 (216 files); deterministic ZIP 7da1589505286189d23c4589b0d4e6b9b4a8f21faf77beeffaa4b0ec0d57778d (2121987 bytes, 25 files, 18 scripts). Submission checks pass with existing per-script guideline warnings, including the new standalone session.
- No live provider calls, actual Agensi buyer runtime, marketplace, payments or pricing changes. Draft RC96 cross-platform CI pending.

RC96 cross-platform verification confirmed: GitHub push run 52169779191 at 940daca57cbf0bbef2722ab79ea7db15ed0780ce completed successfully. Draft PR #8 remains unmerged. This local environment exposed the older RC91 checkout; recovered all changed sources from the verified RC96 GitHub commit, rebuilt the deterministic archive, and confirmed the entire Git tree d398874c41d974e8feb6d98ff43eda5f7b6c3243 before starting RC97.

## RC97 — authenticated local checkpoint journal and crash-safe reservation boundary

- Added opt-in trusted-host workflow-journal API with explicit create/resume, dedicated local directory and separately retained random 256-bit key. Canonical workflow/configuration binding and HMAC-SHA-256 authenticated, fixed-stage reservation/outcome records. No raw prompts, context, answers, approval IDs, provider or journal keys on disk. Strict data/blob shape, bounded reads, regular-file checks, missing/gap/conflict/tamper refusal. Requires trusted stable directory/key; no adversarial deletion/rollback protection or global quota.
- Exclusive no-overwrite publication and content/directory sync of full approved-pool call, cloud, output and exact decimal estimate terms before dispatch. Revalidate after durable storage I/O; changed plan, failed/cancelled stage or publication failure never refunds or silently dispatches. Outcome checkpoint before returning successful response. A reservation without an authenticated outcome is uncertain and is not replayed. Two competing resumers cannot reserve the same stage twice.
- Restore authenticated completed prefix, original budget and outcomes; explicit separately retained exact text checked by keyed fingerprint when needed for a future handoff, fresh stage preview/approval and inherited privacy checks. No raw output storage or auto-retry. Local-only explicit process-crash-only mode accepts unsupported directory flush (not power-loss protection); strict mode required for cloud and fails closed if sync unavailable. No provider-level exactly-once or invoice claim. Durable API excluded from isolated Agensi ZIP; RC96 functionality unchanged for one-shot hosts.
- 23 new package tests, including actual child-process termination after the reservation boundary, simultaneous resumers, authenticated record modification/transplantation, denied replay, output recovery, exact estimated budget and dated plan change after reservation. Local Linux x64 / Node 24.24.0: 1473/1473 package, 88/88 distribution/beta, zero failure/skip/cancel/todo. Existing 1000-round/6000-call synthetic loopback retention gate pass (heap growth 120304 bytes, array-buffer and external growth zero). Offline preflight and manifest/submission checks pass, with pre-existing per-script size guideline warnings. Manifest 9bdcf95848e3ee0664e3cfa3d1b193b1e92962330524c971f2bbcd04881b654b (218 files); deterministic ZIP 8d9312b8a9e62502eaf5992e85e2e6bed6c68cd878cfc2bc52b81d4cc9189d52 (2129784 bytes, 25 files, 18 commands). No live providers, actual Agensi runtime, pricing or marketplace changes. RC97 cross-platform CI pending.

RC97 cross-platform verification confirmed: GitHub push run 52236923749 at a7c4f96a9f4524b77ee187e4ca0a32286d9e1d19 completed successfully. Draft PR #9 remains unmerged.

## RC98 — offline incident classification and evidence-ranked recovery advice

- New standalone recovery-advice plan command reconstructs the exact prior explicit-target race under the caller-retained planning time, compares bounded report identities and reservation metadata, rechecks completion/reference checks, and classifies incidents without printing raw responses or prompts. Unknown dispatch, cancellation, security and blocked/refusal/tool-request responses cannot prompt automatic recovery; completed eligible response needs no recovery. Caller report, historical time, costs and aggregate completion evidence are unauthenticated, not a replacement for the authenticated RC97 journal.
- Evaluate up to six mutually exclusive independently valid replacement requests. Preserve exact prompt, packed context, privacy, cloud consent, context audience, capability and declared qualification/freshness thresholds, and circuit protection. Exclude all held providers (including when skipped/filtered), attempted provider/model identities, earlier retry failure uncertainty, new recovery holds, custom endpoints and automatic retries. All original approved-pool calls/output/estimated costs are retained even if failed, skipped or retried. Each possible replacement fits independently under aggregate caps using exact decimal cost terms; missing prices block. No execution, authorization, automatic retry, journal mutation, invoice or global quota guarantee.
- Rank only eligible alternatives by caller-supplied model completion history (minimum 95% Wilson lower completion bound across eligible targets, worst p95 latency, with unknown rather than invented evidence), exact estimated cost and stable order. Completion is not factual accuracy; evidence and declared model identities are not authenticated. Fresh independent replan and explicit human approval for at most one alternative.
- 35 new package regressions (including real synthetic race responses, timeout, prior retries, qualification/circuit/privacy preservation, missing dispatch, exact aggregate cap and CLI only) and 3 isolated source/bundle equivalence cases. Linux x64 / Node 24.24.0 final: 1508/1508 package and 91/91 distribution/beta; zero failures, cancellations, skips or todo. Offline preflight passes; existing 1000-round/6000-call loopback retention gate passes (heap growth 104336 bytes, external and array-buffer growth zero). Manifest e0539e3163e7515961438d50a112b35dd6426a9cf3b7fa8795205168c1bfd7cb (220 files); deterministic ZIP f7199e949698571b914b204e6bb17e8760305a88a90f4f25173c9580dd02d7c0 (2309802 bytes, 26 files, 19 scripts). Submission checks pass with per-script size guideline warnings. No live providers, actual marketplace runtime, payment or pricing updates. Cross-platform RC98 CI pending.

RC98 cross-platform verification confirmed: GitHub push run 52239385608 at 2c792500a27ed271cc8f21e394b627108a371b7e completed successfully. Draft PR #10 remains unmerged.

## RC99 — task-scoped dated operational performance and adaptive ordering

- New offline performance-monitor --record projects explicitly submitted race reports into bounded per-target run/day metadata (completion, incomplete, error, skipped, uncertain, terminal latency). Reads only metric fields, discards raw prompts/answers and verification claims, refuses secret-bearing identifiers, unknown/custom identities, invalid dates, duplicate model rows. One attempted target/run is one sample even with multiple retries. No automatic telemetry, provider dispatch, persistent data or authenticated observations.
- --analyze validates up to 1000 unique caller-labeled dated runs against explicit task/model pool and host-current mandatory UTC day pin. Disjoint recent/baseline windows, old evidence excluded, future/malformed/duplicate IDs fail closed; reports missing/skipped/uncertain/attempted coverage, descriptive completion Wilson intervals and all-terminal nearest-rank p95 only with sufficient and fully known latency. Drop flags combine sample minima, non-overlapping descriptive intervals and explicit point-drop; latency flags require both absolute/relative increases. Missing baseline doesn't certify stability. No statistical-significance, factual-accuracy, independent-sample or model-identity authenticity claim; differently labeled duplicates and selection bias remain possible.
- Optional recent-performance race policy shares the exact monitor, prioritizes recent conservative completion preference and deterioration status, then completion lower bound, p95 and stable order. No new targets or policy-based removal, no sticky/accuracy/cascade mixing or custom endpoints. Full approved-pool cost/output/cloud reservations, capability filters, consent/privacy, circuit/retry/recovery and limited checks remain binding; fallback order changes, parallel selection does not. Day rollover refuses stale plan. Explicit recentHistory format exports only adequately sampled rows with complete observed latency for optional RC98 recovery ranking, not authorization. Existing race CLI byte ceiling retained.
- 37 new package regressions and 5 source/bundle equivalence cases; local Linux x64 / Node 24.24.0: 1545/1545 package tests, 96/96 Agensi/beta, zero failures/skips/cancel/todo. Offline preflight, manifest/submission checks and existing 1000-round/6000-call loopback retention gate pass (heap growth 92368 bytes; external and array-buffer growth zero). Manifest 36c949d0c1ea352acf052535874ef8d2dfaeba3ed5753addeebdd0fad3854561 (222 files); deterministic ZIP 7bc24d68e8665d982e15b263b66f95052ccc40103fb3db1a8d235b90416ed7f2 (2561647 bytes, 27 files, 20 scripts). Existing per-script size guideline warnings remain. No live providers, on-marketplace execution, payment or pricing changes. Cross-platform RC99 CI pending.

RC99 cross-platform verification confirmed: GitHub push run 52271205604 at f4f86c89bfdad84870160be0b625f78bc6dd41d6 completed successfully. Draft PR #11 remains unmerged.

## RC100 — deterministic compressed release and hardened independent artifact audit

- Dependency-free fixed-Huffman DEFLATE with bounded greedy matching produces deterministic ZIP bytes independent of native compressor versions. Entries use compression only when smaller; source scripts remain readable, unminified and byte-identical to the source build.
- Independent submission verifier bounds archive, per-entry and aggregate expansion before decompression and checks central/local metadata, descriptors, exact stream boundaries, CRCs, path aliases, special files, duplicate metadata keys, source provenance, inventory, and credential-like content. Conservative ZIP and frontmatter subset; archive consistency is not publisher authentication.
- New offline release audit verifies package manifest, detached checksum, independent ZIP inspection, exact source rebuild and compression metrics. Existing submission regression suite exercises the audit, with an explicit release-matrix audit step.
- 29 new distribution regressions. Linux x64 / Node 24.24.0: 1545/1545 package and 125/125 Agensi/beta tests, zero failures, cancellations, skips or todo. Offline preflight and 1000-round/6000-call synthetic retention gate pass (heap growth 153976 bytes, external and array-buffer growth zero). Manifest c224cfb4d52759226c4ab7618d53e968c658a36938387a254c23d1f1264c67e3 (222 files). Archive c46b1130339b4b1966f493392712ea5b4852d2de777fca6e8c0ec8865efc83df: 872660 bytes, 27 entries, 20 scripts; equivalent stored ZIP 2561706 bytes, savings 65.94%. Existing per-script guideline warnings remain; compression does not reduce expanded script sizes.
- No live provider calls, actual marketplace acceptance, payments, pricing change, publication, or publisher authenticity claim. RC100 cross-platform CI pending.

RC100 cross-platform verification confirmed: GitHub push run 52283246186 at 04f0395e67266b3cfc811519c4a534219067d20b completed successfully. Draft PR #12 remains unmerged.

## RC101 — provider failure handling and bounded retry admission

- Distinguishes absent, valid and unusable HTTP Retry-After values without retaining raw headers. A malformed, duplicate, overlong, too-distant or inaccessible value blocks explicit retries instead of collapsing into absent/zero-delay behavior. Native TLS/custom/local HTTP clients preserve duplicate response headers for rejection. A transport exception cannot establish an HTTP error status; contradictory response envelopes fail and release the body. Redacted traces export only a closed status enum and bounded numeric hint.
- One monotonic elapsed-time budget covers a target's entire approved retry sequence; the clock is independent of calendar/validation time, and a late response cannot win before a delayed timer callback. Response byte buffering yields after each 256 chunks and refuses more than 1024 consecutive zero-byte chunks, with reader cleanup. These measures are not a same-process JavaScript sandbox or a guarantee of remote cancellation.
- Configured provider circuits observe every completed attempt before backoff, including failures preceding successful retries. The circuit takes precedence over all retries and queued same-provider calls; already dispatched requests are not cancelled. Default requests remain single-attempt, and full approved-pool token/call/cost reservations remain unchanged. Failed/uncertain billed attempts remain unknown rather than zero cost.
- 30 new package regressions (including real native loopback duplicate-header, retry and truncated HTTP responses) and 2 new source/isolated-bundle real loopback cases. Five deliberately weakened implementations were detected by the new tests. Linux x64 / Node 24.24.0: full offline preflight 1575/1575 package and 127/127 Agensi/beta, zero failures/cancellations/skips/todo. Manifest f82b2285ba467e27b808fb1b0a534986c4a1e6aa5e871fe753b2346f2fb6b60c (223 files). Exact ZIP source rebuild, independent submission and checksum gates pass; archive c1f7839d312c2ac89220a4c2e31dbca1d5c3f04c174c6a5e2e630e0e7b2b8ebe (880641 bytes, 27 entries, 20 scripts). Existing per-script size guideline warning remains.
- No live providers, actual Agensi buyer runtime, publication, payments, pricing changes or security certification. Cross-platform RC101 CI pending.
- Existing 1000-round/6000-call synthetic retention gate passed: heap growth 153744 bytes, array-buffer and external growth zero. Process RSS early/late medians 147558400/240054272 bytes, peak 240185344 bytes (RC100 peak 242368512). RSS is informational; this one forced-GC run does not establish absence of leaks, sustained memory plateau or improved production throughput.

RC101 cross-platform verification confirmed: GitHub push run 52285107560 at 6b47a2132ce3c1afeeb76bbd5b333f9ff0340d6c completed successfully. Draft PR #13 remains unmerged.

## RC102 — bounded response-processing efficiency and extended retention diagnostics

- Profiled the native 200-round/1200-call synthetic workload; major self-time samples were strict JSON scanning, pairwise comparison, code-point counting and tokenization. Native JSON.parse still validates syntax and strict scan retains decoded duplicate-key and exact-number checks; it now jumps between quotation marks and handles preceding backslash parity rather than visiting every character of long answer strings.
- Local comparison caches exact 24,000-code-unit prefixes only within one invocation, preserves NFKC/lowercase and 4,000-occurrence cutoff, uses bounded native bulk matching for ordinary normalized text and occurrence-bounded matching for large normalization expansions. Incomplete answers do not participate in actual race similarity pairs, but original candidate label indexes remain. Exact agreement groups use full trimmed strings, not a prefix or approximate hash. Review grouping preserves randomized/first-seen labels; code-point counting preserves lone surrogates. No global answer cache, production GC, weakened security or changed provider selection/budgets.
- Added explicit native and fetch 2,000-round/12,000-call diagnostics, with separate status, early/middle/late RSS median differences and final-window span. Existing mandatory 1,000-round fetch matrix gate, sample schedule and heap/external/ArrayBuffer thresholds remain unchanged. RSS is informational, not a demonstrated plateau or leak proof.
- 36 package regressions and 2 real source/isolated-bundle loopback cases; 6 deliberate code mutations detected (quote parity, token cutoff, prefix cache, surrogate count, exact grouping, diagnostic schedule). One new bundle test initially incorrectly assumed trimmed-equivalent answers must share lexical prefix similarity; corrected the expectation against the independent untrimmed prefix contract, no production behavior change. Linux x64 / Node 24.24.0: 1611/1611 package and 129/129 Agensi/beta, zero failures/cancellations/skips/todo after correction.
- Exact ZIP source rebuild, independent submission and checksum audit pass. Manifest 8eb651903f4aaa81488810320779c28801b69f19336f98832f573fe70aa6a595 (224 files). ZIP 3cdff0527a35afa30d48c9ca7ea4ff3a622dad18d6c7def8ac3833a7d79f0952 (897260 bytes, 27 entries, 20 scripts); existing per-script size guideline warning remains. No live providers, actual Agensi buyer runtime, pricing, payments, publication, or security certification. Cross-platform RC102 CI pending.
- Paired sequential fresh-process standard fetch test (same host, identical 6,000-call fixture): RC101 p50/p95 19.54/32.70 ms, peak RSS 184168 KiB; RC102 15.16/29.62 ms, peak RSS 180216 KiB (approximately 22.4% lower median, 9.4% lower p95, 2.1% lower peak). RC102 heap growth 157848 bytes, external/ArrayBuffer zero; RC101 heap growth 128432 bytes. Extended 12,000-call native and fetch diagnostics both passed: native heap growth 143448 bytes, external/ArrayBuffer zero, early/middle/late RSS medians 133320704/150478848/159264768 bytes; fetch heap growth 99944 bytes, external/ArrayBuffer zero, medians 142831616/151244800/162529280 bytes. Last RSS window spans 6402048 and 479232 bytes respectively. Late RSS remains higher than early, so no plateau/leak-absence claim. Local microbench after hybrid tokenization: ~81.8% less identical-prefix comparison time, ~83.4% less plain JSON scan+parse time, ~44.8% less escaped Unicode JSON time; diverse comparison difference ~1.8% within likely measurement variation. Raw unsigned measurements and methods in verification/rc102-performance-evidence.json; no general model throughput or production capacity claim.

RC102 cross-platform verification confirmed: GitHub push run 52287555346 at 84ea38e960d6371ce8de2b77840eda758b44472b completed successfully. Draft PR #14 remains unmerged.

## RC103 — strict qualified-cost routing

- Added opt-in fallback-only routing that combines fresh, explicit difficulty-specific labeled accuracy with same-task recent/baseline operational evidence. Both descriptive Wilson lower bounds must pass, both windows must have sufficient samples and known p95, the recent p95 must meet a caller-declared maximum, neither deterioration alarm may be detected, and a planned price estimate must be known. Current UTC pins for both sources are required. All supplied model evidence, including capability-excluded targets, is validated. Exact cost orders qualified targets only; ties use accuracy, completion, p95 and stable caller order. The shared cascade allowlist blocks capped/unqualified targets even after errors and reference failures. No qualifying model means no dispatch. Full original call/output/budget reservations, privacy, consent, circuit and recovery protections remain unchanged. Recovery advice cannot substitute a weaker policy or widen the qualification criteria. No retry, session stickiness, auto difficulty, custom endpoints, new provider or automatic live calls.
- Added 28 package and 2 isolated source/bundle regressions. Seven intentional mutations detected (unknown price, missing baseline, both deterioration flags, accuracy bound, target cap, recovery latency weakening). Initial capability filter fixture incorrectly assumed Ollama lacked tools; corrected to use the declared reasoning capability. Targeted 149/149; Linux x64 Node 24.24.0 full offline preflight 1639/1639 and distribution/beta 131/131, zero failure/cancel/skip/todo.
- Exact source rebuild, independent submission and checksum audit passed. Manifest 2b940614b97ce7a56f3e54f9f0f6aa25db3ff4d9b175eea51342d86f886c19db (225 files). ZIP 905be671cb0a312198088d67fe9f90bdfb87a3a15035c3f7a20596de08cd5dbd (911435 bytes, 27 entries, 20 scripts). Existing Agensi per-script guideline warning remains.
- Required 1000-round/6000-call synthetic fetch retention gate passed: heap growth 152608 bytes, ArrayBuffer/external growth zero; RSS early/late median 138690560/140955648 bytes, peak sampled 148295680 bytes. One forced-GC fixture does not prove leak absence or production capacity.
- Caller labels, observations, dates and rates are unauthenticated; bounds and alarms are descriptive, not a claim of future accuracy, operational stability, actual invoice or live-provider benchmark. No live inference, Agensi buyer-runtime verification, publication, real payment, or security certification. RC103 cross-platform CI pending at local checkpoint.

## RC103 — provider contracts, web release package and interface (2026-12-28)

- Engine: provider reply contracts re-checked against current official documentation (finish-reason aliases, chunked Mistral content, reasoning and cache counters, missing usage stays unknown, rejected keys, empty balance, output limit reached before any text). 27 new regressions; 1666/1666 package tests. Routing, qualification, consent, budget, plan, licence, price and quota rules are unchanged. Manifest 2113ea384815bbf1749d6ce575bcba936799a838e2c90c1d6ab534062ab21e3e (226 files).
- Agensi: ZIP rebuilt, exact source rebuild and independent submission audit pass; 0cabccd4fc259a9b3e06fe856a4b57efd3f9dbe56f147116046b3d277f8e51b4 (935903 bytes, 27 entries). The per-script size guideline warning remains. Not uploaded; steps in agensi/reports/RC103-UPDATE.md. 131/131 distribution and beta tests.
- Web runtime: double-click start detects a running copy, a busy port and an interrupted installation; `npm run update`; crash leftovers removed; expired tokens, other tabs, lost connections and unanswered questions handled.
- Web interface: 320 to 7680 pixels, both directions, 200 % zoom and high-density screens; full-screen settings on small windows with all tabs in view, number checks and a warning for unsaved text; own row for the message box on phones and room for the on-screen keyboard; folding comparison cards that open in full; evidence tables that become cards in narrow windows; drawn icons instead of emoji; reading position kept when an answer arrives; dismissible update notice below the message box, covering nothing; tables, nested lists, links, code with copy buttons and LaTeX. KaTeX 0.19.4 (MIT) is the one new runtime dependency: it is served by this server, loaded only when an answer has a formula, builds MathML nodes and runs with `trust: false`. No HTML string is parsed.
- Unknown cost, tokens and latency are written as unknown, never as zero; time and tokens of a cached answer are marked as those of the first call.
- Tests: 55 unit/HTTP/security and 39 browser tests, the latter against source and production build. The browser tests run axe-core in both themes at 13 window sizes and fail on console errors or any request outside the server. Chromium was run locally; Firefox and WebKit run in CI only.
- Measured in Chromium with 15 saved chats of 100 long messages: 0.2 s to open one, 16.4 ms average and 19.8 ms longest frame while scrolling 120000 pixels, JavaScript heap 7.9 MB after the first and 8.1 MB after 31 openings. Web layer 6000 and 12000 calls: heap growth 0.8 and 2.2 MiB (limit 8).
- Verified against real servers without cost: rejection of an invalid key by the 8 cloud providers; answers, limits, timeouts, failure and recovery with Ollama, llama.cpp and vLLM (vLLM's CPU package needed a local patch). Not verified: paid cloud answers, LM Studio, custom endpoints, the Agensi buyer runtime, real iOS and Android devices.
