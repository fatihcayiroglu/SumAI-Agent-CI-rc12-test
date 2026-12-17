# Labeled model and selection evaluation (RC7)

The evaluator accepts saved race reports, never contacts a provider, and recomputes correctness against explicitly supplied references. It does not change runtime selection or use the judge's opinion as ground truth.

## Offline example

From the package root, on Linux/macOS:

```sh
node scripts/evaluate.mjs < references/evaluation-fixture.json
```

PowerShell:

```powershell
Get-Content -Raw references/evaluation-fixture.json | node scripts/evaluate.mjs
```

All fixture responses are deliberately synthetic, not responses from the named providers. Eight hand-authored reference tasks exercise correct, incorrect, truncated, failed and missing results. Do not use the resulting scores as a provider benchmark.

## Input

A UTF-8 JSON object with exactly `cases`, `targets` and `runs`:

- `cases`: 1–200 unique case IDs, each with `id`, `prompt` and `reference`. `reference` is either `{"kind":"exact-text","accepted":["queue","Queue"]}` (case sensitive after trimming outer whitespace), or `{"kind":"number","expected":4,"absoluteTolerance":0}`. Tolerance is optional and defaults to zero. Unsafe integer references are rejected; JSON decimal parsing has finite precision. Numeric answers must consist only of a bounded numeric literal. JSON and code syntax alone are not correctness references.
- `targets`: 1–6 unique `{id,provider,model}` entries; fix these before collecting results. One identity per configured provider/model. A custom model identity is not proof of its actual endpoint or backend.
- `runs`: zero or one `{caseId,report}` per declared case; use the actual JSON report from `race.mjs`. Result identity must match the declared target. Missing runs and missing target rows are recorded rather than dropped. Invalid IDs, duplicated entries, invalid selections and mismatched models are rejected. Maximum input is 16 MB. The supplied prompt/case association is not authenticated by the report; record collection provenance yourself.

Output contains per-case outcomes, correct/incorrect/incomplete/error/notCalled/missing counts, accuracy across all cases, accuracy among complete responses (null if none), and provisional selection accuracy across all cases. No prompt or candidate text is emitted. The utility recognizes completion by provider protocol and ignores prior candidate check-pass fields. Neither the evaluator nor the fixture proves general correctness, semantic equivalence, functional code correctness or actual model quality.

## Live acceptance protocol (not executed)

1. Freeze a separately reviewed labeled test set and target identities before testing. Use held-out tasks covering the intended product workload; the eight-case fixture is not sufficient. Fix model IDs, settings, prompt text and sample collection policy. For repeat trials, give each planned trial a distinct case ID.
2. For every planned race, obtain explicit buyer approval for provider/model IDs, exact prompt, token/request limits and estimated charges. Use `--plan` first; no silent fallback or retries. Do not provide the reference labels to the models. Save reports locally only with approval. For accuracy comparisons, use parallel mode without passing the reference as a runtime check; fallback may deliberately leave targets uncalled.
3. Combine reports with the previously frozen reference set using case IDs. Run the offline evaluator. Include all cases, including timeouts and missing reports. Report sample size, dates, model IDs, all-case and complete-only rates, and selection accuracy separately. Compare only identical task sets and comparable settings. No accuracy-improvement claim without sufficient independent evidence.
4. Independently review any ambiguous labels, provider/API behavior, privacy, charges and platform invocation; retain evidence without credentials or private prompts. Open-ended questions, code execution, judge quality and statistical significance require additional evaluation methods. Do not publish until the release gates are reviewed.
