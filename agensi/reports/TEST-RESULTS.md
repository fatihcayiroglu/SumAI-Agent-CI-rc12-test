# Test results: SumAI Agent 1.0-rc88 and the Agensi distribution

All runs below used fixtures, loopback servers or no network. No real provider key, paid call,
Agensi tool or payment was used. Fixture results are not live inference evidence.

## Local (Linux x64, Node.js v22.23.5, branch `sumai-agent-agensi-readiness`)

| Command | Exit | Result |
|---|---|---|
| `cd package && node scripts/integrity.mjs` | 0 | `integrity_ok`, 203 files, manifest SHA-256 `b7a0760b…6cd1` |
| `cd package && node scripts/test-all.mjs` | 0 | 1264 tests, 1264 pass, 0 fail, 0 skipped |
| same with `TMPDIR` behind a symlink | 0 | 1264/1264, 0 skipped |
| `cd package && node scripts/preflight.mjs` | 0 | `offline_preflight_pass`, version `1.0-rc88`, testCount 1264 |
| `cd package && node --expose-gc scripts/memory-gate.mjs` | 0 | `retention_gate_pass` (synthetic loopback, not a production leak proof) |
| `node --test package/tests/rc88-commercial-task.test.mjs` ×3 | 0 | 15/15 each run |
| `node --test agensi/tests/*.test.mjs` | 0 | 55/55, 0 skipped (43 distribution, 7 submission checker, 5 commercial profile) |
| `node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip` | 0 | `submission_checks_pass`, 18 checks, one warning (`script_size_guideline`) |
| `node --test verification/rc87-beta-journeys.test.mjs` | 0 | 12/12 synthetic beta scenarios |
| `node agensi/build.mjs --out <new dir>` twice, compared | 0 | byte-identical ZIP |

The RC87 regression (1240 tests) is contained unchanged in the 1264; 24 tests were added
(15 commercial task, 3 trace CLI, 6 evidence budget). No test was removed, skipped or weakened.

## Additional checks after the owner's hold on publication (2026-12-17)

| Check | Result |
|---|---|
| `unzip -tq` (Info-ZIP) on the committed ZIP | No errors |
| Python `zipfile.testzip()` and header inspection | No bad entries; 21 files, all stored, UTF-8 names, fixed 1980-01-01 time, sorted, no duplicate or unsafe paths |
| Each script extracted by Python, copied alone to an empty directory, `node --check` | 14/14 pass |
| Each extracted script run alone with an empty environment and empty stdin | 14/14 start; 12 return a structured JSON input error, `doctor` reports, `resource-check` gives `fixture_passed`; no module-resolution error |
| `agensi-distribution` ×5 | 43/43 each run |
| `rc88-commercial-task` + `rc88-trace-cli` ×5 | 18/18 each run |
| Plan, payment, licence, commercial-gate and usage-accounting sources vs `sumai-agent-rc87` (1fa4eac) | Identical; plan prices and limits stay pinned by `rc82-plans` |

## Submission readiness round (2026-12-17, after Agensi's reply)

The owner chose the subscription listing as the primary launch option and asked for a
submission-ready ZIP and the remaining zero-cost checks. Changes: an independent pre-submission
checker (`agensi/check-submission.mjs`), the commercial profile (`agensi/commercial-profile.json`),
a SKILL.md hash in `BUILD-INFO.json`, and a buyer-facing SKILL.md limits line that no longer speaks
about internal acceptance status (the reports keep it). `package/` is unchanged.

| Check | Result |
|---|---|
| Release ZIP | 1,287,858 bytes, 21 files, SHA-256 `d0899324f49add204d441d637464843392ffebc9aff549dc8bef88f4b981072c` |
| Fresh build compared with the committed ZIP | byte-identical |
| `check-submission.mjs` on the release ZIP | `submission_checks_pass`; 17 checks pass, `script_size_guideline` warns (each script embeds its modules and is above the 20 KB guideline) |
| `agensi-submission` tests | 7/7: release ZIP passes; independent reader agrees with the build; flipped byte, truncation, trailing data and plain text are refused; 13 rule-breaking archives each fail their named check; agent, buyer and 6M-character limits; CLI exit codes |
| `agensi-commercial` tests | 5/5: all plans covered, prices equal `plans.mjs`, the yearly discount (33.27 %) and whole-percent prices ($80.32, $79.12) are computed, unsupported features listed, no enforcement claimed |
| `agensi-submission` + `agensi-commercial` ×3 | 12/12 each run |
| `unzip -tq` and Python `zipfile` on the new ZIP | no errors; 21 entries, stored, fixed 1980-01-01 time |
| Package suite, preflight inputs, integrity | 1264/1264, `integrity_ok`, manifest unchanged `b7a0760b…6cd1` |

Passing the checker means the ZIP meets the packaging rules Agensi publishes. It is not Agensi
approval, and it is not acceptance on the Agensi runtime.

## CI finding fixed: Windows preflight time budget

Run 50031059418 at 7af91d0 (a documentation-only commit) failed on Windows Node 22.24.0: the
package suite (1258/1258), the Agensi tests (43/43) and the beta journeys (12/12) all passed, but
`evidence-run.mjs` printed only `evidence_run_failed` after 121 s. Step timings show the full suite
takes 90 to 120 s on the Windows runners, and `preflight.mjs` gave its own run of the suite exactly
120 s, so a slower runner timed out. The earlier runs passed with little margin. Fix: suite budget
240 s, preflight budget 270 s, memory gate 240 s (together within the 12 minute job of
`ci-final-template.yml`); failures now report the stage, whether a child timed out and a fixed
preflight code. 6 tests in `rc88-evidence-budget`. No test was changed or skipped.

## Native Agensi integration audit (2026-12-18, branch `sumai-agent-agensi-native-audit`)

Decision: no native Agensi execution mode, because Agensi offers no language-model tools (see
`NATIVE-INTEGRATION-AUDIT.md`). Documentation, the decision record and 4 tests were added;
`package/` and the release ZIP are unchanged.

| Check | Result |
|---|---|
| `cd package && node scripts/test-all.mjs` | 1264/1264, 0 skipped |
| `cd package && node scripts/integrity.mjs` | `integrity_ok` |
| `node --test agensi/tests/*.test.mjs` | 59/59 (43 distribution, 7 submission, 5 commercial, 4 native) |
| `node --test verification/rc87-beta-journeys.test.mjs` | 12/12 |
| `check-submission.mjs` on the release ZIP | `submission_checks_pass`, one size-guideline warning |
| Fresh build vs committed ZIP | byte-identical, SHA-256 `d0899324…072c` |
| `agensi-native` ×3 | 4/4 each run |
| Nine-environment CI, run 50246370350 at 5122a40 (manual dispatch) | 9/9 pass: 1264 + 59 + 12 in every environment, `check-submission` pass everywhere, acceptance job passed |

## Nine-environment CI after the submission round (GitHub Actions run 50051943458 at 748dae5)

| Platform | Node 22.24.0 | Node 24.24.0 | Node 26.15.0 |
|---|---|---|---|
| Linux x64 | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass |
| Windows x64 | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass |
| macOS arm64 | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass | 1264 + 55 + 12 pass |

Package suite + Agensi tests (distribution, submission checker, commercial profile) + beta journeys;
0 failed and 0 skipped everywhere. Every environment also ran `check-submission.mjs` on the
committed release ZIP: `submission_checks_pass`. Acceptance job: `offline_matrix_consistency_pass`,
version `1.0-rc88`, 11376 package tests, manifest SHA-256 `b7a0760b…6cd1`; `liveProviders: not_run`,
`agentHosts: not_run`, `marketplace: not_verified`. Summary in `verification/rc88-ci-matrix-summary.json`.

## Nine-environment CI (GitHub Actions run 50033882574 at 616e925)

Each environment ran the package suite, the Agensi distribution tests and the beta journeys,
then produced its evidence pair.

| Platform | Node 22.24.0 | Node 24.24.0 | Node 26.15.0 |
|---|---|---|---|
| Linux x64 | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass |
| Windows x64 | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass |
| macOS arm64 | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass | 1264 + 43 + 12 pass |

0 failed and 0 skipped everywhere. The evidence step took 54 to 91 s on Linux and macOS and 135 to
161 s on Windows, within the new budgets. Acceptance job: `offline_matrix_consistency_pass`,
version `1.0-rc88`, 11376 package tests in total, manifest SHA-256 `b7a0760b…6cd1`, identical to the
local one. Summary saved in `verification/rc88-ci-matrix-summary.json`. The report itself states
`liveProviders: not_run`, `agentHosts: not_run`, `marketplace: not_verified`.

Earlier runs: 50026378852 (50446f3) and 50028206442 (26bbc02) passed 9/9 with 1258 tests; 50031059418
(7af91d0) failed on Windows Node 22 for the time budget described above.

## What the Agensi tests cover

- Reproducibility: two builds, a separate-process build and the committed release ZIP are identical.
- Agensi packaging rules: one root SKILL.md with name and description, text files only, no blocked
  extensions, under the file-count and size limits, LF line endings.
- Self-containment: every script imports only `node:` modules, runs from an empty temp directory
  with no other skill files, and also runs saved as `.js` or with no extension.
- Traceability: each script's embedded source hashes and BUILD-INFO.json match the current source.
- Equivalence: 27 command cases give the same output from source and bundle.
- Loopback HTTP (real sockets, fixture models): race output equal to source, judge sees only
  blinded answers, an echoed configured key is never printed, `local_only` opens zero connections.
- Security scans: no credential-like strings or local build paths shipped; excluded modules refused.

## Not tested (needs external access)

Agensi buyer runtime, live providers with real keys, real invoices, agent host discovery,
marketplace review and payments.
