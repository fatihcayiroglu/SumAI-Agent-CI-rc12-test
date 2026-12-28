# Agensi listing draft: subscription (NOT published, NOT submitted)

Draft text for the owner to review. Nothing here has been entered into Agensi. Prices are left
blank on purpose until the owner decides the questions in `COMMERCIAL-COMPATIBILITY.md`.

**Title:** SumAI Agent: multi-model race, fallback and blinded judge

**Short summary (one line):** Compare answers from your own local models or API keys in one
step, with fallback, a blinded independent judge, privacy routing and cost estimates. No model
credits included.

**Description:**

SumAI Agent lets your coding or chat agent ask several language models the same question and
compare the answers, using models you already run or pay for. It works with local servers
(Ollama, LM Studio, llama.cpp, vLLM) and with your own keys for OpenAI, Anthropic, Gemini,
DeepSeek, Mistral, xAI, Groq, OpenRouter or a custom OpenAI-compatible HTTPS endpoint.

- Race two to six models in parallel, or fall back through them in an order you approve.
- Ask a separate judge model for an advisory verdict on anonymised, shuffled answers.
- Check answers deterministically (exact match, JSON, numbers, JavaScript syntax, schema) without
  running any generated code.
- Keep sensitive prompts on local models only, or restrict cloud use to an allowlist.
- See an estimated cost before any cloud call. Estimates come from a dated price table and are not
  invoices; unknown prices are reported as unknown.
- Export a redacted, opt-in trace for debugging. Prompts and keys are never exported.

**What you need:** Node.js 22 or newer, plus at least one local model server or your own provider
API keys set as environment variables. The skill never asks for keys in chat. Cloud calls are
billed by your provider to your account.

**Costs beyond the subscription:** none from Agensi. Calls to cloud models use your own provider
accounts and are charged there at your provider's prices, separately from this subscription and
from your Agensi balance. Local models cost nothing per call. SumAI shows an estimate before every
cloud call; your provider's invoice is the final amount.

**What it does not do:** it does not include model access or credits, does not run model-generated
code or commands, and does not guarantee provider privacy or prices.

**Tags:** llm, model-comparison, multi-model, byok, local-models, ollama, evaluation, judge

**Requires line (as in SKILL.md):** Node.js 22+, network access to the providers the user selects,
and the buyer's own local models and/or API keys. No Agensi tools are required.

**Agensi tools: none.** Leave the listing's "Agensi tools" section empty. Agensi offers no
language-model tools (see `NATIVE-INTEGRATION-AUDIT.md`). Its upload scan may add tools because the
files name OpenAI, Gemini and OpenRouter; remove any it adds before submitting.

**Pricing (primary launch option, owner decision of 2026-12-17):** Subscription.

- Monthly: $9.99 per month (SumAI Pro Monthly).
- Yearly billing: SumAI Pro Annual is $79.99, a 33.27% discount on 12 monthly payments. Agensi sets
  yearly billing as a percentage discount and does not say whether fractions are accepted.
  Owner choice (2026-12-17): enter 33.27% if the form accepts it ($79.99 per year); if it accepts
  only whole percentages, enter 34% ($79.12 per year). The product plan itself stays $79.99.
- Payment: card only (Agensi's rule for subscriptions).
- Every subscriber gets the whole skill. The skill does not check plans, quotas or licences; access
  is through the Agensi purchase.

Not offered on Agensi at launch, kept for later: SumAI Free (needs quota enforcement Agensi does not
document) and SumAI Founder Lifetime (needs a second pricing model and a 500-buyer cap Agensi does
not document). See `agensi/commercial-profile.json`.

**Support and privacy notes:** link the SumAI support contact and privacy notice once the owner
provides them; none is invented here.
