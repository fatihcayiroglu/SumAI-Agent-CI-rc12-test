# RC87 controlled beta simulation — 2026-12-17

## Scope and provenance

- Frozen release: `sumai-agent-rc87`, commit `1fa4eac5a22c5fcd7becd6e9959bff4b7264fc67`.
- Package manifest SHA-256: `29101b1aee357c5d1e88d456e7a6aac51a20bedea7c921d3eeba2ebdc98e49e4`; verified 200 manifest entries.
- Linux x64, Node.js 24.24.0. Previously recorded CI run 50017983134: 9 environments × 1240 tests. This branch adds acceptance evidence outside the frozen package, not a new release or a separate nine-environment run.
- Owner requested simulated user journeys rather than recruiting volunteers now. No API credits, real payments, real end-user data, marketplace publication or v1.0.0 tagging. No live provider calls. The one HTTP smoke uses an operator fixture bound exclusively to 127.0.0.1; no inference.
- Re-run the additional suite in a disposable trusted checkout with port 11434 free: `node --test verification/rc87-beta-journeys.test.mjs`. No dependencies or external credentials. If the port is unavailable the journey fails; it never connects to an existing service. The cloud-price journey uses injected responses and fictional rates only.

## Recorded results

| Check | Result | Evidence boundary |
| --- | --- | --- |
| Clean checkout integrity / offline preflight | PASS | 200 entries; unsigned manifest, no publisher authenticity claim |
| Full release regression | 1240/1240 PASS, 0 skipped | Linux Node 24; original release package unchanged |
| Additional synthetic acceptance journeys | 12/12 PASS, 0 skipped | See test source and raw result |
| Installed CLI smoke (Codex, Claude Code, Cursor layouts) | 3/3 PASS | Installation, exact layout, quickstart and offline race/acceptance plans |
| Actual Codex skill discovery | PASS | Installed Codex CLI 0.172.0-alpha.2, local app-server skills/list found one enabled matching repo skill; no model turn or host invocation |
| Real local-model inference | NOT RUN | No local inference service available in this environment |
| Live cloud model calls and invoice reconciliation | NOT RUN | No actual API credentials or billable request authorization |
| Actual Claude Code/Cursor invocation | NOT RUN | Host binaries absent in the test environment |
| Real-user beta | DEFERRED | Simulations do not represent observed usability or customer feedback |
| Actual payments / production backend | NOT RUN | Mock webhook and entitlement mapping only; no real checkout or transaction |
| Marketplace acceptance / stable release | NOT RUN | No live publication, approval or stable tag |

## Synthetic journeys

1. Newcomer: fixed smoke via real loopback HTTP to an operator's deterministic fixture.
2. Free learner: 20 advanced + 80 standard tasks; both quota boundaries enforced; 120 fixture calls.
3. Busy user: 99 prior tasks, eight concurrent final requests, one permitted; replay no extra dispatch.
4. Month-end: independent user accounts, forward rollover, rollback preservation.
5. Power user: Pro 105 tasks (25 advanced), no Free quota, gated Pro feature unavailable on Free.
6. Subscriber: test checkout, signed webhook, deduplicated purchase, renewed signed entitlement, refund revocation.
7. Founder: competing claims for final slot in an authoritative backend fixture (not a production backend).
8. Outage: failed task releases allowance; explicit retry succeeds; replay does not dispatch.
9. Privacy: refused unapproved cloud target, session-preferred local fallback after failure, opt-in digest-only support trace, no overwrite.
10. Comparison: separately approved race and combined review; exact candidate identities, judge transfer denied without consent, no race replay, two distinct commercial tasks.
11. Safety: unauthorized candidate-code execution rejected; corrupt quota file fails closed.
12. BYOK: test-only priced fixture; missing pricing and zero-spend refusal before dispatch; cached/reasoning accounting; unknown cached price is null, never zero.

The first draft of the extra suite was 9/11: two assertions assumed behaviour not promised by RC87. The independent second account had never crossed a UTC month boundary before the test moved the clock back; its previous usage should remain. The combined review API expects *previously obtained* candidates and calls the judge only; it does not execute the race. The corrected journeys exercise documented semantics directly. No original RC87 assertion or production code was modified.

## Product decision remaining

A separate commercial race followed by a separate commercial combined review consumes two advanced quota units. The combined review API reserves the declared original race plan plus one judge, but issues only the review. If the product UX treats that whole sequence as a **single** user task, an authoritative orchestration/accounting contract and corresponding acceptance test are needed; do not silently claim one unit or change existing pricing plans.

For public beta, keep execution of model-generated candidate code disabled unless a separately verified OS-level sandbox is available. Existing Node permission controls are not an OS sandbox. Privacy attestations remain operator claims, not vendor audits.

## Agensi: documentation compatibility audit (not live integration)

Official documentation checked 2026-12-17:

- https://www.agensi.io/docs/packaging — website submission supports more files than agent submission; buyer delivery max 200 non-SKILL text files and 6 million characters. The current package contains 201 files total including SKILL.md, and thus sits exactly at that file boundary. Agent upload's 100-file limit is insufficient.
- https://www.agensi.io/docs/how-agents-load-skills — the marketplace instructs the agent to run individual unchanged temporary scripts without persisting the skill. The local product's multi-module relative imports and installed package requirements do not fit the documented single-script runtime directly. `scripts/race.mjs` alone has numerous sibling imports; a separate marketplace-specific approved distribution strategy and actual host acceptance remain necessary.
- https://www.agensi.io/docs/mcp-server and https://www.agensi.io/docs/agensi-tools — OAuth MCP is documented; advertised tool categories are image, video, voice, music and data. No verified general-purpose text-LLM race transport for SumAI was established; preserve the fail-closed Agensi provider boundary. No account connection, tool call, or marketplace submission performed.
- https://www.agensi.io/docs/earnings-and-payouts — payout eligibility and Turkish tax/legal treatment still require account-specific and professional confirmation before commercial launch. No account setup or transfer performed.

## Next gates

Use the existing owner-approved live acceptance procedure only when an actual local model or explicitly approved zero-priced provider access is available. Verify zero cost rather than assuming a free tier. No paid calls on the owner's zero-cost budget. Actual agent-host invocations, provider invoice evidence, marketplace-compatible packaging, and payments are separate external gates. This report is controlled synthetic acceptance, not release authorization.
