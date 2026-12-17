# Remaining external acceptance and owner approvals

Owner decision of 2026-12-17: the existing prices and plans stay as they are. Technical work,
packaging and tests continue; only the commercial publication decision waits until Agensi
confirms the commercial model. The owner is sending Agensi the questions in item 6 himself.

Every item below needs the owner, an external account or real credentials. None was done in this
work. Order is a suggestion.

## Decisions (owner)

1. Choose the Agensi pricing model and listings (see `COMMERCIAL-COMPATIBILITY.md` section 3):
   subscription only, or also a one-time listing; whether Free and Founder Lifetime are offered on
   Agensi; the annual price if exactly $79.99 is not possible.
2. Accept that SumAI's local licences and quotas are not enforced on Agensi (Agensi documents no
   entitlement API), or ask Agensi whether one exists.
3. Decide whether to keep the repository public (GitHub reports it public; the handoff calls it
   private).

## Agensi account and payouts (owner only)

4. Creator account on Agensi and acceptance of its terms.
5. Payout method. For Türkiye this is presumably Zoneless (USDC on Solana); confirm eligibility on
   Zoneless's own page. Get tax and legal advice for income received in USDC.
6. Optional questions to Agensi: whole-percent yearly discounts, several pricing models or listings
   for one skill, sales caps, lifetime pricing, whether skill scripts may read environment variables
   and make network calls, and the exact runtime (Node version, network, environment).

## Acceptance that cannot be simulated here

7. Install the ZIP (`agensi/release/SumAI-Agent-Agensi.zip`, SHA-256 in the `.sha256` file) in a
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
| Actual Agensi runtime acceptance | Not done (needs Agensi access) |
| Marketplace approval | Not done (needs owner submission) |
| Commercial launch readiness | Not ready (pricing decisions, payout setup and live acceptance open) |
