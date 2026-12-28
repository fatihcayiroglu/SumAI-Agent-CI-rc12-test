# Security verification report (SumAI Agent 1.0-rc88, Agensi distribution)

Scope: the Agensi ZIP built by `agensi/build.mjs` and the source modules it is built from.
All checks below are automated and ran without real credentials, paid calls or non-loopback
network access. This report does not claim protection that Node.js or the operating system
cannot provide.

## 1. Credentials

| Check | Result | Test |
|---|---|---|
| No credential-like strings (OpenAI/Anthropic/AWS/GitHub/Slack/Google key shapes, PEM private keys) in any shipped file | Pass | `no credential-like material or private build state is shipped` |
| No local paths or build-host state in shipped files | Pass | same |
| API keys are read only from environment variables; never from stdin JSON, arguments or files | Pass (unchanged engine rule; inline keys and endpoint overrides are rejected) | package suite, e.g. `rc19-credential-transfer`, `rc27-credential-fragments` |
| A configured key inside the prompt is refused before any request (`credential_in_input`), identically in source and bundle | Pass | equivalence case `race --plan` with a key in the prompt |
| A configured key echoed back by a model is never printed and the response cannot win | Pass (real loopback HTTP) | `loopback: a configured credential echoed by a model is never printed by the bundle` |
| Trace export withholds response text containing a configured key, prompts are never exported | Pass | `rc88-trace-cli`, `rc87-trace-export` |
| Child processes in tests receive an explicit minimal environment, so no developer key can leak into a fixture run | Pass | test harness `childEnv()` |

Limit: credential screening covers the configured provider keys, exactly and in known encodings.
It cannot recognise arbitrary secrets or transformed copies. The SKILL.md tells the agent never to
put secrets in prompts or chat.

## 2. Code integrity and transparency

- No minification or obfuscation: every shipped script is the verbatim source text of its modules
  inside function scopes; a test rejects lines over 2000 characters.
- Every shipped script lists its source modules and their SHA-256; `BUILD-INFO.json` records the
  hash of every shipped file. The tests recompute both against the current source tree.
- The ZIP is reproducible byte for byte; a separate-process rebuild must match the committed
  `agensi/release/SumAI-Agent-Agensi.zip`.
- Scripts import only `node:` built-ins. No dynamic `import()`, `require`, `eval` of model text,
  install step or download at run time.

## 3. Untrusted model output and candidate code

- Model text is treated as data. No shipped script executes model-generated commands or code.
- `isolated-test.mjs` (the sandboxed candidate-code runner) is excluded from the ZIP; the builder
  refuses to bundle it or any script depending on it.
- The JavaScript syntax check compiles without executing; JSON and number checks are parsers.
- The judge prompt marks candidates as untrusted data and contains only shuffled labels and texts;
  the loopback test confirms no model identity reaches the judge.

## 4. Points the Agensi security review may flag (by design)

Agensi's scan looks for environment-data collection and network access. SumAI necessarily:

1. reads provider API keys and model IDs from named environment variables (it never reads or
   prints other variables, and `doctor.mjs` reports only whether a variable is set), and
2. makes HTTPS requests to the fixed endpoints of the providers the user approves, or to loopback
   ports of local model servers (127.0.0.1 only; the custom provider requires a buyer-configured
   HTTPS host).

These are disclosed in SKILL.md (`Requires:` line and rules section). Whether Agensi's reviewers
accept this pattern is unknown until submission; it is listed in `OWNER-CHECKLIST.md`.

## 5. Privacy routing

- `privacy:{mode:"local_only"}` refuses every cloud target before any connection (real loopback
  test: zero connections recorded).
- Allowlists and attestation requirements are validated before dispatch; unverified provider
  privacy claims are refused, never assumed.
- The one-unit commercial task binds the judge to the race's privacy policy (tested).

## 6. Not verified here

- Behaviour inside an actual Agensi buyer session (interpreter, sandbox, network, environment).
- Provider-side data handling and retention, real TLS endpoints and real billing.
- Windows and macOS file-system behaviour beyond what the nine-environment CI matrix covers.
