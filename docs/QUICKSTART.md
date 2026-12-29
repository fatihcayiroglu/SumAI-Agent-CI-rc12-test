# Try SumAI Agent RC115 — quick start (EN / TR)

**Free release candidate.** [Release downloads](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/releases/tag/v1.0.0-rc115). No hosted model credits are included. Offline checks need no provider and make no calls. Local inference needs a model you already installed; cloud inference uses your own approved provider account and may cost money.

## Option A — Agensi

Open [SumAI Agent on Agensi](https://www.agensi.io/skills/sumai-agent-multi-model-ai-orchestrator) and use the existing skill, version **1.1** (engine RC115). Ask the host to run `doctor`, then the offline example below. Node.js 22+ must be available in the host. The host must permit execution of the delivered standalone scripts. Do not put keys into chat.

The marketplace copy is stateless; it does not contain the web app, persistent memory, autonomous tools, MCP, scheduled jobs, background service or candidate-code execution. Real buyer runtime remains to be validated.

## Option B — Local web app (Windows / macOS / Linux)

1. Install [Node.js LTS](https://nodejs.org/) version **22.13 or newer**, then check `node -v`.
2. [Download the fixed RC115 source ZIP](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/archive/refs/tags/v1.0.0-rc115.zip) and extract the entire archive. Keep `web/` and `package/` beside each other.
3. Open the extracted `web/` directory:
   - Windows: double-click **SumAI-Agent.cmd**.
   - macOS: open **SumAI-Agent.command** (if macOS asks, review the script and use right-click → Open).
   - Linux: open a terminal in `web/` and run `npm run app`.
4. The first run installs dependencies, then opens your local browser. If you prefer to start manually, run `npm ci` then `npm start` inside `web/`; open the local URL printed by the server. Never share the token in that URL.
5. To try inference without cloud API fees, configure an already installed local model (e.g. Ollama), select it, enable **Local models only**, and send a short prompt. Local hardware is required. Cloud keys are optional; provider charges are your responsibility.

The launchers and browser tests were validated by the RC115 CI on Windows, macOS and Linux; this guide does not claim a new physical-device or live-provider test. For updates, background service, data storage and troubleshooting see [web README](../web/README.md). Do not expose the default single-user server to the internet.

## Option C — offline command-line demo

[Download the exact Agensi ZIP](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/releases/download/v1.0.0-rc115/SumAI-Agent-Agensi.zip) and [SHA-256](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/releases/download/v1.0.0-rc115/SumAI-Agent-Agensi.zip.sha256). Extract into a separate folder. From that folder, run:

```sh
node scripts/doctor.mjs
node scripts/quickstart.mjs --local llama3
```

The second command only prepares a local request; it does not download a model or run inference. If you want a runnable local plan, substitute your actually installed model ID. Save its JSON to a file and pass it to `node scripts/race.mjs --plan` via stdin. Review the plan before running any model.

**No model needed:** create `example.json` using the following deliberately supplied example responses, not live AI output:

```json
{"question":"17*23?","answers":[{"id":"demo-a","text":"17*23 = 391."},{"id":"demo-b","text":"17*23 = 381."}]}
```

macOS/Linux: `node scripts/claim-check.mjs < example.json`  
PowerShell: `Get-Content example.json -Raw | node scripts/claim-check.mjs`

The offline checker recomputes arithmetic. General factual claims and model agreement are not proof.

Verify the ZIP on Linux/macOS with `sha256sum SumAI-Agent-Agensi.zip` (or `shasum -a 256 SumAI-Agent-Agensi.zip` on macOS), Windows with `Get-FileHash .\SumAI-Agent-Agensi.zip -Algorithm SHA256`. Compare against:
```
0749557cb88ec8d5a6abbf5fe3baf2f3f041bfc7f4220e87af625c504d9fb024
```

## Türkçe kısa kurulum

- [Agensi](https://www.agensi.io/skills/sumai-agent-multi-model-ai-orchestrator): mevcut ücretsiz 1.1 kaydını kullan. Node.js 22+ gerekir; gizli anahtarları sohbete yazma.
- [RC115 ZIP](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/archive/refs/tags/v1.0.0-rc115.zip): arşivin tamamını aç. Node.js 22.13+ kurulu olsun. `web` içinde Windows'ta `SumAI-Agent.cmd`, macOS'ta `SumAI-Agent.command`, Linux'ta `npm run app` çalıştır. Web sunucusunu internete açma.
- Ücretsiz çevrimdışı deneme için yukarıdaki C seçeneği model veya API anahtarı gerektirmez. Yerel model ile çıkarım yapmak istiyorsan önce kendi yerel modelini kur.
- Hata ve görüşlerin için [geri bildirim formunu](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=first-use-feedback.md) veya [hata formunu](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=bug-report.md) kullan. Özel bilgiler paylaşma.

## Help us improve

[Share first-use feedback](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=first-use-feedback.md) · [Report an installation bug](https://github.com/fatihcayiroglu/SumAI-Agent-CI-rc12-test/issues/new?template=bug-report.md) · [Agensi listing](https://www.agensi.io/skills/sumai-agent-multi-model-ai-orchestrator)

Release candidate status: actual paid cloud responses, external MCP services, real phones, actual computer reboot and real Agensi buyer execution are not verified by the synthetic tests. No claims of universal correctness or guaranteed savings.
