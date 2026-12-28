# Assistant features (RC104 and later)

Every command reads one JSON object from standard input and prints one JSON object. Errors carry a
code only. Everything marked *offline* contacts nobody.

## RC104 — checking answers

`scripts/claim-check.mjs` (*offline*, free) takes 1 to 6 answers:

```json
{"question":"17*23?","answers":[{"id":"openai:model-a","text":"17*23 = 391."},{"id":"local:model-b","text":"17*23 = 381."}]}
```

It splits answers into sentences and gives each claim a status:

| Status | Meaning |
|---|---|
| `verified` | The sentence is a calculation and exact rational arithmetic gives the same result |
| `refuted` | A calculation in the sentence is wrong; `computed` holds the right value |
| `contradicted` | Another sentence differs in a number, a name or its polarity |
| `agreed_unverified` | Other answers say the same. This is **not** evidence that it is true |
| `unverified` | Nothing here can check it. It may well be right |

Numbers are read in every plausible way (`1.250` can be 1250 or 1.25) and are called wrong only when no
reading works. Variables, units and whole division are left alone. A question that is itself one
calculation gets a computed `reference`. JSON and JavaScript code blocks are parsed, never executed.
Conflicts come from wording: some are missed, and some are differences in scope.

`--assemble` builds a final answer without a model call: verified lines, both sides of every conflict,
open lines and what was left out, each with the answers it came from.

`scripts/claim-review.mjs --plan`, then the same JSON without `--plan`, asks **one** model from a provider
that wrote none of the answers about at most 12 open claims (`c1`…`c12`). It needs
`approveClaimTransfer:true` and, for cloud, `allowCloud:true`, `estimatedBudgetUsd` and `rate`. When `review` in
the free report is `not_needed`, do not call it. The verdict is an opinion and never makes a claim verified.

Running candidate code is a separate command, `scripts/isolated-test.mjs`, which needs its own approval for
each run and is not part of the Agensi distribution.
