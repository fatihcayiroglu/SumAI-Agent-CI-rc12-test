# SumAI Agent: Agensi distribution

This folder turns the single maintained source tree in `package/` into the marketplace ZIP for
Agensi. Nothing here is a second copy of the engine: `build.mjs` reads `package/scripts/*.mjs`
and `package/references/` at build time.

| Path | What it is |
|---|---|
| `build.mjs` | Deterministic builder (no dependencies, no minification) |
| `deflate-fixed.mjs` | Bounded deterministic fixed-Huffman ZIP compression, independent of host zlib version |
| `release-audit.mjs` | Combined manifest, source-rebuild, release-checksum and submission artifact gate |
| `SKILL.md` | Agensi skill instructions template (`{{VERSION}}` is filled from `package/scripts/release-info.mjs`) |
| `tests/agensi-distribution.test.mjs` | Reproducibility, structure, isolation, equivalence, loopback and credential tests |
| `check-submission.mjs` | Pre-submission checker: reads a conservative supported ZIP subset with its own strict parser and applies the published Agensi packaging rules plus SumAI policy |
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
node agensi/build.mjs                 # writes agensi/dist/ (ignored by git)
sha256sum agensi/dist/SumAI-Agent-Agensi.zip
cat agensi/release/SumAI-Agent-Agensi.zip.sha256   # must be identical
node --test agensi/tests/agensi-distribution.test.mjs agensi/tests/agensi-submission.test.mjs agensi/tests/agensi-commercial.test.mjs agensi/tests/agensi-native.test.mjs
node agensi/check-submission.mjs agensi/release/SumAI-Agent-Agensi.zip   # exit 0 = no failed check
node agensi/release-audit.mjs         # exact committed artifact and source rebuild
```

The checker prints one JSON report. Each check names its source (`agensi_docs` or `sumai_policy`)
and gives `pass`, `warn` or `fail`. The release ZIP has one warning: many scripts are larger than Agensi's 20 KB guideline for
script logic, because each embeds the relevant engine modules it cannot load from other files.
Compression does not remove this warning. Passing the checker is not Agensi approval.

On Windows PowerShell use `Get-FileHash agensi\dist\SumAI-Agent-Agensi.zip -Algorithm SHA256`.
RC100 uses a bounded deterministic fixed-Huffman DEFLATE encoder written in JavaScript.
A file is compressed only when the compressed bytes are smaller; otherwise it is stored.
Entries are sorted, carry the fixed timestamp 1980-01-01 00:00, and source line endings are
normalized to LF before hashing and bundling. No native compressor version, clock, host name
or git state affects the bytes. The exact committed ZIP is checked against a fresh build in
each CI environment; consult the current release matrix result for actual cross-platform evidence.
The standalone files remain identical readable generated source before and after compression.

After changing any file under `package/scripts` or `package/references`, or `agensi/SKILL.md`,
rebuild and copy `agensi/dist/SumAI-Agent-Agensi.zip*` into `agensi/release/`. The test
"the committed release ZIP and checksum were built from this exact source tree" fails until you do.

## RC100 archive-security boundary

The independent reader checks bounded input and total expanded bytes before inflation,
central/local metadata, portable case-folded path prefixes, file type/attributes, entry
boundaries, optional exact data descriptors, full compressed-stream consumption, output size
and CRC. It rejects alternate path/ZIP64 and unsupported extra fields, symlinks, special files,
ambiguous encodings, multi-disk, encrypted and malformed archives. The local safety ceilings
are 50 MiB input, 8 MiB per expanded file, 24 MiB aggregate expanded bytes and 1,000 entries.
Only a bounded regular archive file is read by the CLI. These are deliberately conservative
SumAI restrictions, not a claim that Agensi applies identical parsing.

The checker verifies strict build metadata, exact inventory, byte counts, hashes and internal
module provenance headers. A repackaged valid ZIP can pass the submission rules but is not the
canonical release; the combined release audit separately compares it byte-for-byte with the
trusted local source build and checksum. Neither unsigned metadata nor CRC/hash comparison
authenticates a publisher or proves arbitrary script safety. The audit does not upload, execute
models, run the full regression or verify actual buyer runtime; those gates remain separate.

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
