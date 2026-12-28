# SumAI Agent: Agensi distribution

This folder turns the single maintained source tree in `package/` into the marketplace ZIP for
Agensi. Nothing here is a second copy of the engine: `build.mjs` reads `package/scripts/*.mjs`
and `package/references/` at build time.

| Path | What it is |
|---|---|
| `build.mjs` | Deterministic builder (no dependencies, no minification) |
| `SKILL.md` | Agensi skill instructions template (`{{VERSION}}` is filled from `package/scripts/release-info.mjs`) |
| `tests/agensi-distribution.test.mjs` | Reproducibility, structure, isolation, equivalence, loopback and credential tests |
| `check-submission.mjs` | Pre-submission checker: reads any ZIP with its own strict parser and applies the published Agensi packaging rules plus SumAI policy |
| `tests/agensi-submission.test.mjs` | Checker tests on the release ZIP and on broken or rule-breaking archives |
| `commercial-profile.json` | How the unchanged plans map onto Agensi listings; unsupported commercial features |
| `tests/agensi-commercial.test.mjs` | Checks the profile against `plans.mjs` and the Agensi pricing rules |
| `native-integration.json` | Decision record: Agensi offers no language-model tools, so there is no native execution mode |
| `tests/agensi-native.test.mjs` | Checks the decision record, that no shipped file names an Agensi tool id, and that the engine's Agensi boundary stays closed |
| `release/SumAI-Agent-Agensi.zip` and `.sha256` | The delivered ZIP and its checksum, rebuilt from this commit |
| `reports/` | Compatibility, security, commercial and test reports, listing draft and owner checklist |

## Reproducible build

Requirements: Node.js 22 or newer. No install step, no network.

```sh
git checkout sumai-agent-agensi-readiness
node agensi/build.mjs                 # writes agensi/dist/ (ignored by git)
sha256sum agensi/dist/SumAI-Agent-Agensi.zip
cat agensi/release/SumAI-Agent-Agensi.zip.sha256   # must be identical
node --test agensi/tests/agensi-distribution.test.mjs agensi/tests/agensi-submission.test.mjs agensi/tests/agensi-commercial.test.mjs agensi/tests/agensi-native.test.mjs
node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip   # exit 0 = no failed check
```

The checker prints one JSON report. Each check names its source (`agensi_docs` or `sumai_policy`)
and gives `pass`, `warn` or `fail`. The release ZIP has one warning: every script is larger than
Agensi's 20 KB guideline for script logic, because each embeds the engine it cannot load from
other files. Passing the checker is not Agensi approval.

On Windows PowerShell use `Get-FileHash agensi\dist\SumAI-Agent-Agensi.zip -Algorithm SHA256`.
The ZIP is byte-for-byte identical on every platform and Node version tested: entries are sorted,
stored without compression, carry the fixed timestamp 1980-01-01 00:00, and line endings are
normalized to LF before hashing and bundling. The build embeds no time, host name or git state.

After changing any file under `package/scripts` or `package/references`, or `agensi/SKILL.md`,
rebuild and copy `agensi/dist/SumAI-Agent-Agensi.zip*` into `agensi/release/`. The test
"the committed release ZIP and checksum were built from this exact source tree" fails until you do.

## How a bundled script is made

For each command in `ENTRIES`, the builder collects the command's module and every module it
imports from `package/scripts`, in dependency order. Each module body is copied verbatim into its
own `async` function scope; its `import {a as b} from './x.mjs'` lines become
`const {a:b}=__sumai_x;` and its exports are returned as a frozen object. Node.js built-ins are
imported once at the top. Only the entry module keeps its command-line `main` block; in other
modules `isMainModule(import.meta.url)` becomes `false`. The builder refuses (rather than
approximates) anything it does not fully understand: dynamic imports, `require`, re-exports,
default exports, multi-line imports, `import.meta` used for anything except the main-module check,
import cycles, missing exports and modules that are excluded from the distribution.

Each generated script starts with the list of its source modules and their SHA-256 hashes, and
`BUILD-INFO.json` in the ZIP records the hash of every shipped file and every source module.
