# SumAI Agent — autonomous engineering takeover (RC84)

You are taking over from a reset Claude Duet session. Work from this private GitHub branch, `sumai-agent-rc84`, not old copies or the public SumAI web repository. The exact candidate source is in `package/`; read `package/CHECKPOINT.md`, `package/SKILL.md`, all references and release/test scripts first.

## Mission

Independently audit the **entire current source tree**, then implement and verify the remaining work. Do not restart the product, discard existing legitimate functionality, rewrite modules without evidence, or merely report findings. Preserve everything completed through RC84. Read the actual repository rather than trusting earlier summaries. Work in small reversible commits and maintain a persistent progress/checkpoint document with exact commands, exit codes, test counts, blockers and the next action so a session reset cannot erase context.

## Baseline and test integrity

- Source version 1.0-rc84, 63 script files, 94 test files, 1137 declared tests; original source manifest has 176 entries.
- ZIP SHA-256 f1884b85471361bbfe1dd5b9603eed1141eaa837fbf7fa36cab3f06e2d41c3c2; manifest SHA-256 d2cd8c3fefa42ac7d5afc7202b211efc342fb7b0158284b411b5c9bed1547f0f.
- Independently rerun on Linux Node 24.24.0: 1137 PASS, 0 FAIL, 0 SKIP, 0 TODO, 0 CANCELLED and offline preflight PASS. Windows Node 26.13.0 previously had 1136 PASS and a symlink test fixture EPERM. Verify it yourself.
- Resolve Windows fixture privilege portability without weakening the actual rejection guarantee, faking a symlink, skipping tests, or concealing platform limitations. Use real, appropriate fixture types with native verification and keep separate evidence for each mechanism (symlink vs junction). If genuine OS privilege is required, document and request legitimate setup; never change security settings without authorization.
- Run the full suite and offline preflight on each changed candidate, preserve original assertions, add regression tests for every substantive finding, and regenerate package integrity using the documented tooling. Keep logs external to package. No fabricated green results, unconditional success paths, suppressed failures, test deletion or false release tags.

## P0 — full security, correctness and architecture audit

Inspect every script, its input/output boundary, all 94 test files, and cross-module call sites. Prioritize:
1. Request/response/schema validation, prototype pollution, getter/accessor invocation, sparse arrays, duplicate keys, malformed JSON/UTF-8/SSE, incomplete or ambiguous provider completion.
2. Credentials and data integrity: env-only secrets, sanitized logging, prompt injection boundaries, output trust, custom/loopback network identity, SSRF and DNS rebinding, redirect/TLS controls, response size and timeout/cancellation.
3. Atomic filesystem publication, symlink/hardlink and TOCTOU boundaries, crash orphan/recovery, concurrent writes, install/upgrade/rollback/removal, cross-platform behavior, manifest verification. Do not imply authenticity from unsigned hashes.
4. Provider routing, fallbacks, retries and circuit-breaker behavior; ensure no cloud call or paid retry outside explicit approval; exact per-task call, token and budget accounting; unknown usage/pricing never silently zero. Validate stream handling, duplicate completion, errors and idempotence.
5. Commercial gate and task orchestration: verify entitlement/feature enforcement from every supported entry point, logical task accounting, reservation/commit/release, concurrent access and crash recovery, cost reconciliation, quota boundaries, cancellation and no bypass via direct CLI or alternate path. Distinguish user subscription charges from third-party provider costs.
6. Ed25519 entitlement verification, key rotation, device binding, expiry/revocation/grace, clock rollback, valid plan transitions, founder seat authority, webhook signature/replay protection, renewal/refunds/chargebacks and no fail-open states. Never include production private keys or real credentials.
7. Review documentation versus implementation; identify incomplete integrations and misleading claims. Verify performance, memory retention and error behavior using representative bounded fixtures. Do not confuse mock tests with live acceptance or benchmark model agreement as truth.

## Product direction and integration boundaries

Keep SumAI Agent's current commercial work and maintain three modes: Agensi integration (only using verified official capabilities when authorized), buyer-managed API keys (BYOK) and local models. Existing plans and limits are in `package/scripts/plans.mjs`; do not silently change the owner's business rules. Free tasks are application task allowance, not seller-funded model credits. Keep the future SumAI web app separable from the agent; do not replace the existing unrelated public web repository. Test provider catalog, cost policy, entitlement, task orchestration and payments through their actual production paths with offline fixtures first.

For any missing official provider/marketplace/payment behavior, use current official documentation when network research is available. Do not invent API endpoints, tool IDs, billing contracts, regional availability, licensing, tax conclusions or pricing. Live provider/Agensi/payment access is an explicit separate owner approval with account, credentials, budget, exact data and scope. Do not attempt unauthorized paid actions, real charges, external transfers or publication. If unavailable, complete all offline engineering and record the specific remaining external acceptance gate.

## Verification and release gates

- Fresh clone, byte-exact package integrity and full regression suite.
- Inspect and use the existing private CI templates only after reviewing action pins and platform/runtime support; ensure workflows produce real archived evidence with strict checks. Target the documented nine environments (Windows/Linux/macOS × three pinned Node versions), report actual results only, and avoid falsely claiming that unavailable runners passed.
- Validate actual Claude Code, Codex and Cursor host discovery and execution separately from offline installed-copy smoke. Real providers, local inference, Agensi and payment acceptance are separate gates; mock/loopback is not proof of live acceptance.
- Keep independent evaluation of answer quality, memory/profiling measurements, security findings, compatibility and documentation grounded in evidence.
- Keep commercial license, seller terms/privacy/support, Türkiye payment/tax questions, pricing and marketplace approval as owner/legal/external decisions where necessary.
- Do not mark v1.0.0 stable or publish until all applicable release blockers are closed with evidence and the owner authorizes publication.

## Working protocol

Start with repository status and baseline verification. Maintain a prioritized P0/P1/P2 backlog in the checkpoint. Complete real repairs in evidence-driven patches, validate each, then move to the next issue without waiting for repeated prompts. Commit and push changes on a dedicated continuation branch or the RC84 development branch, never force-push or modify unrelated branches. No reset/clean that discards user work. Keep source and Git history synchronized; report concrete diffs, exact execution results and external blockers. If required permissions or credentials are missing, continue other work rather than attempting to bypass controls. Finish with a factual handoff and an explicitly qualified release readiness assessment.
