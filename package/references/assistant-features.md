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

## RC105 — sources and evidence

`scripts/research.mjs --plan` shows which hosts would be contacted. The run itself needs
`approveWebAccess:true` and every one of those hosts in `approvedHosts`:

```json
{"urls":["https://www.tuik.gov.tr/"],"search":{"query":"population","engines":["wikipedia","crossref"],"lang":"en"},"approveWebAccess":true,"approvedHosts":["www.tuik.gov.tr","en.wikipedia.org","api.crossref.org"]}
```

It costs nothing and uses no key. Sites receive the page address or the search text, never answers, keys
or cookies. `privacy:{"localOnly":true}` refuses it. Limits: `https` on the default port only, public IPv4
addresses that are resolved once and pinned, 3 redirects that stay on approved hosts, 2 MB after
decompression, 15 seconds, 8 pages. It connects directly and does not use `HTTPS_PROXY`; where only a proxy
reaches the internet it reports `source_unreachable`. PDF files and pages built by scripts are reported
as existing but not readable. `links` says for each address whether it exists.

`scripts/source-check.mjs` (*offline*) takes the answers and the `sources` from research, or texts you
already have. Without internet access it works the same. It adds these claim statuses:

| Status | Meaning |
|---|---|
| `sourced` | A named source says the same; the exact sentence is in `evidence` |
| `source_conflict` | The source gives another number, name or the opposite |
| `sources_disagree` | One source supports it and another contradicts it; both are quoted |

A recomputed sum outranks any page. Each source is described by publisher (`primary`, `secondary`,
`unknown`), reliability, age and relevance to the question. These are rules about the publisher and the
date, not a judgement of the page. `citations` lists invalid or placeholder links and numbered citations
without an entry.

Lines in a page that give orders to an AI model are removed and reported in `removedInstructions`, and the
source is rated `low`. This lowers the risk of prompt injection; it cannot recognise every attempt.

`--prompt` prints a prompt for one separately planned `race.mjs` call that may use only the given sources and
must cite them as `[S1]`. The web app then checks every citation against the text it names.

## RC106 — a team of agents

`scripts/agent-run.mjs --draft` (*offline*) turns a `goal` into 1, 3 or 6 steps by difficulty. Roles are
`researcher`, `implementer`, `critic` and `verifier`; a `planner` model may propose the list instead, but its
output is only checked data that a person reviews. Edit the steps freely (at most 8), then:

```json
{"goal":"Compare three cities","tasks":[{"id":"facts","role":"researcher","instruction":"Collect facts.","optional":true},{"id":"do","role":"implementer","instruction":"Write it.","after":["facts"]}],
 "models":{"facts":{"provider":"ollama","model":"alpha"},"do":{"provider":"ollama","model":"beta","fallback":{"provider":"ollama","model":"alpha"}}},
 "approveHandoff":true,"limits":{"maxCalls":3,"maxCloudCalls":0,"maxTokens":200000,"outputTokensPerTask":800,"maxParallel":2}}
```

`--plan` shows the reservation; without an option the approved graph runs. Cloud targets also need
`allowCloud:true`, `limits.estimatedBudgetUsd` and `rates` keyed `provider:model`.

- The graph is fixed before the first call. Steps whose inputs are ready run side by side up to `maxParallel`.
- Each step runs once, plus once with its approved `fallback`. All of that is reserved in advance against one
  shared limit for calls, tokens and cost. Nothing a model writes can add a step, a call or a target.
- An `optional` step that fails is reported as a gap. A required one ends only the steps that need it.
- `limits.taskTimeoutMs`, `limits.totalTimeoutMs` and Ctrl+C stop open calls and start no new ones.
- To continue later, send finished steps back as `resume:[{"id","key","text"}]`. A step is reused only while its own
  text and everything it was built on are unchanged, so it is not paid for twice.
- The report lists for every agent its text, who used it, attempts, time, tokens and cost.
- `sources` from `research.mjs` go to researchers only, after the same screening as in RC105.

Steps receive the results of earlier steps shortened to about 12 KB in total. A critic or verifier is one more
opinion, not proof.

## RC107 — personal preferences

`scripts/preference-profile.mjs` (*offline*) turns votes into a preference profile for one kind of task:

```json
{"task":"writing","asOf":"2026-06-30T12:00:00Z","votes":[{"answer":"a1","at":"2026-06-29T10:00:00Z","task":"writing","provider":"openai","model":"model-a","vote":1}],
 "targets":[{"id":"t1","provider":"openai","model":"model-a"}],"accuracy":[{"provider":"openai","model":"model-a","lower":0.6,"upper":0.9}]}
```

- A vote holds no question and no answer text; unknown fields are refused. The skill stores nothing itself.
- Fixed rules: one vote per answer, at most 5 votes' weight per model and day, half weight every 30 days, nothing after
  180 days, and no interval before 5 weighted votes on 3 different days.
- With `targets`, a model moves ahead only when the 95% intervals do not overlap, and never past a model whose
  measured `accuracy` is clearly higher. Otherwise the given order stays and `reason` says why.
- The result is `personal_preference_not_accuracy`. Evidence policies do not accept it as input.

Ask before keeping a person's votes, and delete them when asked.

## RC108 — memory and long conversations

`scripts/memory.mjs` (*offline*) works on a list of notes that the caller keeps. It reads and writes no file, builds no
embeddings and calls no model. Standard input is one operation:

```json
{"op":"remember","items":[],"entry":{"text":"Reports are due on Friday","scope":"project:site","source":{"kind":"user"}}}
```

| `op` | Fields | Result |
| --- | --- | --- |
| `remember` | `items`, `entry` (`text`, `scope`, `source`, `pinned`, `localOnly`, `replaces`) | new `items`, the `item`, ids of notes that may conflict |
| `recall` | `items`, `query`, `scopes`, `cloud` | related notes with date, source and reason; a labelled `text` block |
| `compress` | `turns`, `maxChars` | whole original sentences chosen from older turns |
| `suggest` | `text` | sentences the person may want to keep; saves nothing |
| `export`, `import` | `items`, `file` | a `sumai-memory` file; imported notes pass the same checks |

- Get permission before the first save, show the person what is kept, and store the list only where they agreed.
- Scopes are `all`, `project:<id>` and `chat:<id>`. `recall` sees only the scopes it is given. Chat notes end after 30 days.
- Passwords, keys, card, IBAN and identity numbers are refused by shape, as are orders to a model. Shape checks can miss
  something, so do not rely on them alone.
- Of two notes that contradict each other the newer one is used and the older one is named. After 180 days a note is marked old.
- `localOnly` notes are withheld unless `cloud` is `false`. At most 300 notes of 600 characters; a full list refuses new notes.

## RC109 — tools and workflows

`scripts/tools.mjs` (*offline*) runs one built-in tool on text: `{"tool":"table","input":{"text":"name,amount\na,3"}}`.
`--list` names them. They open no file, no connection and no process.

| Tool | Input | Result |
| --- | --- | --- |
| `calculate` | `expression` | exact arithmetic with fractions |
| `table` | `text` (CSV), `output`, `separator` | column sums and ranges, JSON or a Markdown table |
| `json` | `text`, `path` or `schema` | the value, or the first place that breaks the schema |
| `text` | `text`, `find` | counts, kinds of sensitive data, or matching lines |
| `compare` | `before`, `after` | changed lines |
| `code_check` | `text` | syntax problems; the code is not run |

`scripts/automation.mjs` (*offline*) runs `{"workflow":{"name","inputs","steps"},"inputs":{}}`. A step is
`{"id","tool","input","onError":"stop"|"skip","retries":0-2}`; text may use `{{step_id}}` and `{{input.name}}`.
`--check` validates a workflow and shows which steps need approval. `--next` gives the next time of
`{"every":"hour"|"day"|"week","at":"09:00","weekday":1-7,"timeZone":"Europe/Istanbul"}` after a moment; it starts nothing.

- Steps are fixed before the start. No result can add a step, a tool or a target.
- `code_run`, `read_page`, `ask_model` and `mcp:<server>:<tool>` have effects. They never run without an approval of exactly
  the input shown, are never set to run unasked, and steps that cost money or act on something are never retried by themselves.
- From the command line a workflow ends at the first such step with `waiting_approval` and shows its input. The person's
  agent may do that step with its own tools after asking. The web app runs them itself after a click.
- Tool servers (MCP), saved workflows, the timetable and the history exist only in the web app.

## RC111 — tasks in which a model chooses its tools

Web app only (`scripts/autonomy.mjs`, `scripts/tool-protocol.mjs` are the engine). The person picks the model, the tools,
the sites, the limits and one of three modes: off, ask every time, automatic. The plan shows the highest estimated cost.

- Function calling is sent in the form of OpenAI and compatible services, Anthropic, Gemini and Ollama. A model without it
  uses a strict written JSON form; text around that JSON is an answer, never a call.
- Every call is checked: known tool, complete arguments, schema, not repeated, inside the limits. Wrong calls are explained to
  the model and run nothing. The last allowed round forbids tools, so that it ends with an answer.
- Automatic mode covers only tools without an effect and pages on sites named beforehand. Changing files, running code, paid
  calls, outside servers and other sites wait for a yes to exactly the shown call. Nothing a model or a page says changes this.
- Limits for a whole task, helpers included: 12 model calls, 40 tool calls, time, output tokens and cost. An unknown price
  counts as too high. Helpers (up to 3 at once) cannot use tools that need an approval.
- After a crash an unfinished effect is reported as unknown and asked about again; it is never repeated by itself.
- File tools see one folder per user with plain file names. They exist only where local tools are switched on.

A tool's result is exact only as far as the tool is; the model's reading of it is not verified.

## RC113 — background service and automation

Web app only. The schedule rules (`checkSchedule`, `nextRun`, `fits`) are in `scripts/automation.mjs`.

- Starts: once, every hour, day, week or month; when SumAI starts; when a file arrives in the work folder; when another workflow ends.
  Times keep their time zone. An hour that a clock change removes moves forward; one that it repeats counts once.
- A start is written to disk before its first step, so it is known after a crash and is not made twice. A time missed by more than
  an hour is skipped and listed, or carried out once after the start; the person chooses.
- A run that was cut off goes on after the restart when the person chose that. Finished steps are kept. A step with an effect asks again.
- New tries after an error wait 1, 5 and 15 minutes and exist only for steps that are free and without effect. Paid steps are never repeated by themselves.
- A timetable still approves nothing. The person can allow two kinds of steps in advance: reading a page whose address is fixed,
  and a model on the same computer. Changing the steps removes the permission. Every paid or sending step waits for the person.
- Background service, single-user mode only: a systemd user unit (Linux), a LaunchAgent (macOS) or a task of the Task Scheduler (Windows),
  for the current user, without administrator rights. It waits while the app window is open and takes over when it is closed.
- One process holds a data folder at a time.
- Nothing runs while the computer is off or asleep. Before the first sign-in, Linux needs `loginctl enable-linger`; macOS and Windows start at sign-in.
- A Windows service in the strict sense (before sign-in, for all users) is not made; it would need administrator rights.

## RC112 — tool servers (MCP)

Web app only (`scripts/mcp-client.mjs`, `scripts/mcp-stdio.mjs` are the engine).

- Connections: Streamable HTTP with sessions, resumed event streams and a proper end; the older HTTP form with a separate
  event stream, found by itself; and programs on this computer (stdio) in single-user mode.
- Tools, resources and prompts. Resources and prompts are read by the person and may be put into the message box. All text of a
  server is data: hidden characters and sentences that address a model are cut and counted.
- A lost stream is taken up with its last event number. Without one, the call ends with `mcp_connection_lost`; it is never sent twice.
- A server cannot use a model, list files or ask the person anything. Those requests are refused.
- Programs start only in an isolation: bubblewrap on Linux, the built-in sandbox on macOS (`os`), or the permission model of
  Node.js 25+ for JavaScript programs (`node`, also on Windows). Otherwise they are refused with `isolation_unavailable`.
  No network, no other files than their own, a private work folder and named folders; limits for memory, processor time, file size and output.
  Node.js states that its permission model is no protection against hostile code; the page says so before a start.
- Each server has a rule: ask (default), off, or run unasked. The last is possible only for `os` isolation without a writable folder.
- Tokens and environment values are encrypted when `SUMAI_VAULT_KEY` is set, otherwise kept in memory for at most 12 hours.
- `npx` and `uvx` lines are not started, because they download code. Install the package first, then name its folder.

## RC115 — joint audit

- Found and closed: in automatic mode a task that had read a private file could have put its content into the address of an approved site.
  Network calls now ask again once a task has read private files or a tool server, and always when an address or search holds sensitive data.
- Every web route is tested against strangers and against another signed-in person's records.
- Long runs (fake providers): 6,000, 12,000, 50,004 and 100,002 model calls, tool workflows, and tasks with source checks and timetables.

## RC110 — what this copy can and cannot do

| Ability | Source tree and web app | Marketplace scripts |
| --- | --- | --- |
| Answer checks, preferences, notes, text tools, workflow checks | yes | yes, offline |
| Second opinion, teams of agents | yes | yes, with the person's own keys or local models |
| Source checks with units, dates, context, quotations and origins | yes | yes, offline |
| A model that chooses its own tools; background service | yes, in the web app | no; a script cannot ask the person during a run |
| Reading approved pages | yes | yes, if the host allows direct HTTPS; pages behind a proxy or sign-in are not read |
| Running code from an answer | yes, in a restricted child process | no, candidate code stays disabled |
| Tool servers (MCP over HTTP, and isolated local programs) | yes, in the web app | no; use the host agent's own connections |
| Saved workflows, timetables, history, memory storage | yes, in the web app | no; the scripts keep nothing between runs |
| Web page and settings | yes | no |

Checks compare text. They do not know the truth: "in the source" means that the text is there, and a second model's view is
an opinion. None of this was confirmed with paid cloud models.

## RC114 — what a source really says
`evidence-check.mjs` compares meaning by rules; `source-check.mjs` uses it for every claim.
- Amounts are converted before they are compared (length, mass, time, temperature, percent, scale words), as exactly as they were written. Different currencies and different things counted are not compared. Dates are read in Turkish, English and numeric forms; an unclear order (03/04) stays open.
- The sentence around the words counts: a denial, or a next sentence that takes it back, makes the passage a conflict (`kind: "context"`). A passage that only reports, asks, limits or doubts gives `source_unsure`, never `sourced`.
- Each source has a `role` (primary, secondary, opinion, unknown) with reasons taken from the page itself, plus author, publisher, dates of publication and change. These are the page's own statements.
- `origins`: pages with the same canonical address, shared text, one agency, one site, or a link from one to the other count as **one** origin. Each claim has a `basis` (`none`, `weak`, `opposed`, `disputed`, `single_origin`, `several_origins`) with notes. No level means "true", and claims that rest on opinion alone are not among the supported ones.
- `citations[].checked` puts every cited address in one class: `invented` (cannot exist, no such site or DOI), `missing` (404: removed or never there), `unreachable`, `unreadable`, `unsupported`, `contradicted`, `unsure`, `supported`, `nothing_cited`, `unchecked`. `citations[].quotes` finds quotations word for word: `exact`, `out_of_context`, `altered`, `not_found`.
- `meaningPrompt` / `readMeaning`: one separately approved model call that compares meaning. A reading without words that really stand in the source is dropped, and differing numbers are marked. The rest is labelled as one model's reading.
- Tools for tasks: `check_claim` (pure) and `find_sources` (Wikipedia or Crossref; asks unless that site was approved for the task). A page address chosen by a model is asked about unless its site was approved. Local-only refuses both network tools.
- `injection-guard.mjs` also looks for instructions in further languages, look-alike and full-width letters, spaced-out words, base64 and percent codes, fake tool calls and links that would carry data away.

Limits: free paraphrases are mostly `not_found` for the rules; implicit statements, irony and pictures are not understood; role and origin are estimates from what the page shows; a copied text that was thoroughly rewritten counts as separate; the list of injection signs cannot be complete, which is why outside text stays labelled data and every effect stays behind an approval.
