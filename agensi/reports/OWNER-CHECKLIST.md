# Remaining external acceptance and owner approvals

> The next step is updating the listing that is already live, with RC110: see [RC110-UPDATE.md](RC110-UPDATE.md).

Owner decisions of 2026-12-17: the existing prices and plans stay as they are. Agensi answered
without further technical details, so engineering, packaging and acceptance testing follow the
official Agensi documentation. The subscription listing is the primary launch option. Nothing is
published or submitted without the owner's approval.

Every item below needs the owner, an external account or real credentials. None was done in this
work. Order is a suggestion.

## Decisions (owner)

1. Decided 2026-12-17: the subscription listing is the primary launch option; Free and Founder
   Lifetime stay in the product and are not offered on Agensi for now.
2. Decided (2026-12-17): yearly option. Enter a 33.27% discount if the form accepts it ($79.99);
   if it accepts only whole percentages, enter 34% ($79.12). The product plan stays $79.99.
3. Decide whether to keep the repository public (GitHub reports it public; the handoff calls it
   private).

## Agensi account and payouts (owner only)

4. Creator account on Agensi and acceptance of its terms. Owner reports this done (2026-12-17).
5. Payout method. Owner reports Zoneless payout setup done (2026-12-17). Get tax and legal advice
   for income received in USDC.
6. Agensi answered on 2026-12-17 without further technical details. Open points stay open:
   fractional yearly discounts, several listings for one skill, sales caps, whether reading
   environment variables and making network calls passes review, and the exact buyer runtime.

## Acceptance that cannot be simulated here

7. Before uploading, run `node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip`.
   At upload, leave the "Agensi tools" section empty and remove any tool Agensi's scan adds (the
   files name OpenAI, Gemini and OpenRouter; see `NATIVE-INTEGRATION-AUDIT.md`).
   Then install the ZIP (SHA-256 in the `.sha256` file) in a
   real Agensi buyer session, privately or via Agensi's preview if offered, and run the commands in
   SKILL.md with a local model: `doctor`, `race --plan`, a local race, a local judge.
8. Live BYOK acceptance with the owner's own keys and a small approved budget, using the controlled
   beta procedure in `package/references/live-acceptance.md`, including invoice reconciliation.
9. Agensi's security review outcome (see `SECURITY-VERIFICATION.md` section 4).

## Publication and release (owner approval required)

10. Submit the listing for review and publish it.
11. Create the stable v1.0.0 release.
12. Any live payment.

## Readiness levels at the time of this report

| Level | Status |
|---|---|
| Verified functionality (source and bundle, local, loopback, 9-env CI) | Done |
| Simulated acceptance (isolated temp-file runs, loopback model servers, 12 beta journeys) | Done |
| Native Agensi model execution | Not available: Agensi offers no language-model tools (`NATIVE-INTEGRATION-AUDIT.md`) |
| Actual Agensi runtime acceptance | Not done (needs Agensi access) |
| Marketplace approval | Not done (needs owner submission) |
| Commercial launch readiness | Not ready (pricing decisions, payout setup and live acceptance open) |
