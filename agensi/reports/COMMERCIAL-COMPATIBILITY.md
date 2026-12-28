# Commercial compatibility report: SumAI plans on Agensi

This report maps the existing plan catalog (`package/scripts/plans.mjs`, unchanged) onto what
Agensi documents. It changes no plan, opens no account and accepts no terms. It is not legal or
tax advice.

## 1. Existing plans (unchanged)

| Plan | Price | Billing | Limits |
|---|---|---|---|
| Free | $0 | free | 100 tasks and 20 advanced tasks per month |
| Pro Monthly | $9.99 | monthly | unlimited tasks |
| Pro Annual | $79.99 | annual | unlimited tasks |
| Founder Lifetime | $129.99 | one-time | unlimited tasks, limited to 500 buyers |

## 2. What Agensi offers (from its pricing and payouts pages)

- Pricing models per skill: Free; One-time from $1 (buyers under $5 pay only from Agensi
  balance); Subscription from $5/month, card only, with optional yearly billing at 0 to 50% off
  monthly (17% by default; the page does not say whether fractions are allowed). A yearly option
  must stay available for 12 months. "A subscription can't switch to another model while it has
  active subscribers."
- The pages do not describe several pricing models or tiers on one listing, lifetime licences,
  licence keys, entitlement checks, quotas, usage-based pricing or sales caps.
- Agensi is merchant of record, adds and remits VAT; the creator keeps 70% of the net price
  excluding VAT. Money-back guarantee within 30 days; refunds and chargebacks are taken back from
  earnings. A payout method is required before publishing a paid skill.

## 3. Mapping and conflicts (owner decisions)

| Plan | Fit on Agensi | Conflict to decide |
|---|---|---|
| Pro Monthly $9.99 | Subscription, $9.99/month (above the $5 minimum) | None found |
| Pro Annual $79.99 | Yearly option of the same subscription | $79.99 equals 33.27% off 12 x $9.99 = $119.88. If Agensi only accepts whole percentages, 33% gives $80.32 and 34% gives $79.12, so $79.99 may not be reachable exactly. Owner choice (2026-12-17): 33.27% if accepted, otherwise 34% ($79.12). |
| Founder Lifetime $129.99 | One-time price exists, but one listing appears to have one pricing model, and no sales cap is documented | Needs either a second listing of the same skill with one-time pricing (Agensi's rules on duplicate listings are not documented) or dropping Founder on Agensi. The 500-buyer cap cannot be enforced by Agensi as documented. |
| Free (100 / 20 per month) | A free listing is possible | Agensi has no quota mechanism; a free listing would give unlimited use. Also a free listing and a paid listing of the same skill would compete. Converting a free listing to paid later is allowed (past users must buy to keep using it). |

**Entitlement and quota enforcement.** Agensi documents no API through which a skill could check
a buyer's purchase, plan or usage. SumAI's signed licences, local usage ledger and one-unit task
accounting therefore cannot be tied to Agensi purchases, and they are not shipped in the Agensi
ZIP. On Agensi, access is controlled by Agensi's purchase flow only. Claiming that Agensi enforces
SumAI quotas or licences would be unsupported, and this report does not.

**Owner decision (2026-12-17).** Agensi answered without further technical details. The
subscription listing is the primary launch option (Pro Monthly $9.99 with the Pro Annual yearly
option). Free, Pro and Founder stay defined and working in the product code (`plans.mjs`,
licence and usage modules are unchanged) for future activation; Free and Founder are not offered on
Agensi until a documented mechanism exists. The machine-readable mapping is
`agensi/commercial-profile.json`, checked by `agensi/tests/agensi-commercial.test.mjs` against
`plans.mjs` and the published Agensi pricing rules. Nothing is published without the owner's
approval.

### Commercial features Agensi does not support (as documented)

| Feature | Status on Agensi | Effect |
|---|---|---|
| Entitlement check by the skill | Not documented | The skill cannot see a buyer's purchase or plan; access is Agensi's purchase flow only |
| Usage quotas (Free 100 / 20 per month) | Not documented | Free is not offered on Agensi |
| Sales cap (Founder 500) | Not documented | Founder Lifetime is not offered on Agensi |
| Licence keys | Not documented | SumAI's signed licences are not shipped in the Agensi ZIP |
| Several pricing models on one listing | Not documented | One subscription listing |
| Usage-based pricing | Not documented | Not used |

## 4. Single logical task accounting (beta finding)

Resolved in the source tree: `runCommercialTask` runs a race and an explicitly approved judge as
one logical task with one reservation and one commit. Concurrency, duplicate task IDs, partial
failures, interrupted runs with lease recovery, judge approval and denial, judge failure and
unknown prices are covered by 15 tests (`package/tests/rc88-commercial-task.test.mjs`). This
applies to SumAI's own commercial backend and channels; it is not active inside the Agensi ZIP for
the entitlement reason above.

## 5. Payouts for an owner resident in Türkiye

- Stripe Connect is listed only for the EEA, UK, Switzerland, Gibraltar, the US and Canada.
  Türkiye is not named.
- For "everywhere else" Agensi pays through Zoneless, in USDC on the Solana network. Each amount
  becomes payable 14 days after the sale; minimum payout $3.50; Zoneless verifies the account on its
  own page. Whether Türkiye residents are accepted by Zoneless was not confirmed.
- Before publishing a paid skill the owner must set a payout method in Creator Studio, Payouts.
- Open questions for the owner and a qualified adviser: Turkish tax treatment of marketplace income
  received in USDC, record keeping and invoicing duties, conversion to TRY, and whether the owner
  wants to hold a Solana wallet. Agensi's pages do not mention tax forms.
- No account was opened, no wallet created and no term accepted in this work.

## 6. Payment abstractions

`package/scripts/payments.mjs` and the license modules are unchanged and remain test-mode only. No
Paddle, Stripe or Lemon Squeezy checkout was built.
