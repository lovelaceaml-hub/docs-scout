# Local & free AI — your working guide

*Local & free AI · built 2026-08-02 from 67 pages of the official documentation*

> Most entries trace to official documentation, linked at the end of each line. Community recommendations are explicitly marked and need a separate primary-doc, maintenance, permissions and privacy check before installation. Nothing was written from memory. It is kept up to date by the Sunday run, which edits one section at a time.

<!-- section: what-it-is -->

## What this is, in one minute

Local AI means running model inference on your own computer instead of calling a paid API. LM Studio is a desktop app for running models like Llama, Phi and DeepSeek locally. Local inference prompts stay on-device, but model downloads, cloud models, web search, MCP/tools and network-exposed services can still use the network. Underneath that sits `llama.cpp`, a plain C/C++ implementation with no dependencies and Apple Silicon optimisations — the engine that makes local inference fast across a wide range of hardware. Ollama is the piece that matters most for how you work: it runs models locally and connects Claude Code through an Anthropic-compatible API and Codex CLI through an OpenAI-compatible Responses API, so your usual coding agent can drive a local model instead of a paid cloud one.

<!-- /section: what-it-is -->

<!-- section: daily-use -->

## Using it day to day

- **Wrap long input in `"""`** in the interactive CLI prompt to type or paste multiple lines. Without it the prompt submits as soon as you hit return, which cuts a long instruction or a pasted file in half. — [CLI Reference](https://docs.ollama.com/cli)
- **`ollama stop <model>`** unloads a model from memory immediately, e.g. `ollama stop llama3.2`. Models stay in memory for 5 minutes by default, which will block you from loading a different one when VRAM — the memory on your graphics card — is tight. — [FAQ](https://docs.ollama.com/faq)
- **`lms get <keyword>` or `lms get <hugging-face-url>`** downloads a model into LM Studio from the terminal, so you can grab a model an agent just recommended without switching to the app. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **`/set think` and `/set nothink`** toggle reasoning traces — the model's visible step-by-step working — mid-session, without restarting. For a one-off run, `ollama run --hidethinking` keeps the trace on but hides it from your terminal. — [Thinking](https://docs.ollama.com/capabilities/thinking)
- **GPT-OSS ignores boolean thinking flags.** On that model you must set `--think` to `low`, `medium` or `high`, and the trace cannot be fully disabled. — [Thinking](https://docs.ollama.com/capabilities/thinking)
- **Pass an image path inside the prompt** to a multimodal model, e.g. `ollama run gemma4 "What's in this image? /path/to/image.png"` — no UI needed. — [CLI Reference](https://docs.ollama.com/cli)
- **`llama serve -hf <repo>`** downloads a Hugging Face model and starts an OpenAI-compatible API server in one command, if you want a local model API without installing a desktop app. — [llama.cpp official README](https://raw.githubusercontent.com/ggml-org/llama.cpp/master/README.md)

<!-- /section: daily-use -->

<!-- section: setup-and-config -->

## Setup and configuration

- **`ollama launch claude`** configures and launches Claude Code against Ollama automatically. To wire it up by hand instead, set `ANTHROPIC_AUTH_TOKEN=ollama`, `ANTHROPIC_BASE_URL=http://localhost:11434` and `ANTHROPIC_API_KEY=""`. — [Anthropic compatibility](https://docs.ollama.com/api/anthropic-compatibility) · [Claude Code](https://docs.ollama.com/integrations/claude-code)
- **Raise the context length before using Claude Code on a real repo** — 64k or higher for larger repositories, otherwise it cannot hold enough of your project to understand it. Start the server as `OLLAMA_CONTEXT_LENGTH=64000 ollama serve`. — [Context length](https://docs.ollama.com/context-length) · [Claude Code](https://docs.ollama.com/integrations/claude-code)
- **`OLLAMA_CONTEXT_LENGTH` set before the server starts** is how you change the default context window generally, e.g. `OLLAMA_CONTEXT_LENGTH=8192 ollama serve`; inside a session, `/set parameter num_ctx 4096` does it per run. The 4096-token default is often too small for a coding agent to take in whole files. — [FAQ](https://docs.ollama.com/faq)
- **`ollama cp qwen3-coder claude-3-5-sonnet`** copies a model to a default Anthropic name, which stops tooling that hardcodes specific Anthropic model names from erroring out. — [Anthropic compatibility](https://docs.ollama.com/api/anthropic-compatibility)
- **`ollama launch codex`** refreshes the model catalogue and runs Codex CLI under a dedicated Codex profile for that session, keeping it apart from your other Codex configurations. — [Codex CLI](https://docs.ollama.com/integrations/codex)
- **Switch LM Studio to Developer mode** (bottom of the app) to reveal the local LLM API Server tab. User mode, the default, hides the API server settings your agents and scripts need to connect. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Set per-model load defaults** via the gear icon in LM Studio's My Models tab — GPU offload, context size — so you and your agents don't re-tune hardware settings on every load. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **The OpenAI-compatible API cannot set context size directly.** Build a Modelfile with `FROM <some model>` and `PARAMETER num_ctx <context size>`, then `ollama create`, to get a large context window with OpenAI-compatible clients. — [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)
- **Speculative decoding** — a smaller draft model proposing tokens for the main model to verify — substantially increases generation speed of large models without reducing quality. It needs Power User mode or higher and LM Studio 0.3.10 or newer. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Idle TTL**: include a `ttl` field in seconds in your API request payload and LM Studio unloads the model when the timer expires, returning RAM after agents go idle. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Turn off Ollama's background autostart on macOS** in Settings → search "Login Items" → find Ollama under "Allow in the Background" → click the slider off, so it isn't consuming resources when you're not using it. — [FAQ](https://docs.ollama.com/faq)

<!-- /section: setup-and-config -->

<!-- section: extending -->

## Extending it

- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `AGENTS.md` is a simple open format for guiding coding agents — durable project rules in one file that agents read, instead of rediscovering your expectations every session. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `context7` feeds an agent up-to-date library documentation via MCP (a standard way of plugging outside tools and data into an agent), which cuts mistakes from agents working off stale API knowledge. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `playwright-mcp` puts a real browser in front of an agent for web testing and automation — worth it when reviewing your Next.js work, since browser testing catches things a code-only review misses. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `github-mcp-server` is GitHub's official MCP server, giving an agent access to the GitHub side of a project rather than only local files. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** Agent Skills are a simple open format for packaging a capability an agent should perform consistently, turning a workflow that worked once into one available to future tasks. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)

<!-- /section: extending -->

<!-- section: automation -->

## Running it without you

- **`--yes` skips Ollama launch selectors and requires `--model`; it does not suppress Claude Code's own prompts.** Agent arguments go after `--`, as in `ollama launch claude --model gemma4:cloud --yes -- -p "how does this repository work?"`. — [Claude Code](https://docs.ollama.com/integrations/claude-code)
- **`/loop <interval> <prompt>`** inside Claude Code runs a recurring task, e.g. `/loop 30m Check my open PRs and summarize their status` — polling and recurring reviews without you sitting there. — [Claude Code](https://docs.ollama.com/integrations/claude-code)
- **JIT (just-in-time) loading** means a call to an inference endpoint loads the requested model into memory if it isn't already there, so a scripted agent doesn't need you to open the app and load a model first. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Run LM Studio's server headlessly at login** with the app-settings checkbox: it minimises to the system tray and keeps local models reachable by your CLI tools without starting the GUI. — [LM Studio official guide](https://lmstudio.ai/llms.txt)

<!-- /section: automation -->

<!-- section: safety -->

## Permissions, safety and what it can touch

- **A local model keeps inference prompts on-device, not every surrounding action.** Model downloads, cloud models, web search, MCP/tools and a service exposed on your network can still send data or accept connections; check each integration before using private material. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **`ollama launch codex` overwrites nothing permanently, but `ollama launch codex-app` can change your Codex App profile.** Launching the CLI uses an isolated per-session profile; for the desktop app, `ollama launch codex-app --restore` switches it back to the profile you were on before, in case Ollama overwrote it. — [Codex CLI](https://docs.ollama.com/integrations/codex) · [Codex App](https://docs.ollama.com/integrations/codex-app)

<!-- /section: safety -->

<!-- section: cost -->

## Cost, limits and models

- **Local inference is free to run** — you experiment without paying usage fees, which is the whole point next to your Claude, ChatGPT and Gemini subscriptions. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **The default context limit is 4k on systems with under 24 GiB of VRAM.** Paste a large file at that setting and the model silently loses context unless you raise the limit yourself. — [Context length](https://docs.ollama.com/context-length)
- **The July 31, 2026 cloud-model retirement deadline has passed.** If a script still names `minimax-m2.5` or `kimi-k2.5`, verify the current availability and replacement models before running it. — [Cloud](https://docs.ollama.com/cloud)

<!-- /section: cost -->

<!-- section: troubleshooting -->

## When it goes wrong

- **`ollama ps` shows what is loaded and how.** The `PROCESSOR` column tells you whether a model went 100% GPU, 100% CPU or a mix, and the `CONTEXT` column shows the context actually in use — this is how you diagnose slow responses caused by CPU offloading, or answers that look like the model forgot half the file. — [FAQ](https://docs.ollama.com/faq) · [Context length](https://docs.ollama.com/context-length)
- **Cloud models do not currently support structured outputs.** Any agent workflow that enforces a JSON schema will fail if you point it at a cloud model. — [Structured Outputs](https://docs.ollama.com/capabilities/structured-outputs)
- **Logs live in `~/.ollama/logs/` on macOS**: `app.log` for the GUI application, `server.log` for the server. Start there for silent failures, configuration errors and hardware discovery problems. — [macOS](https://docs.ollama.com/macos)
- **`ollama launch codex-app --restore`** puts Codex App back on the profile you used before launching it through Ollama. — [Codex App](https://docs.ollama.com/integrations/codex-app)

<!-- /section: troubleshooting -->

<!-- section: worth-adopting -->

## Worth adopting (you're not using this yet)

- **Cloud models through Ollama**: run `ollama signin`, then run any model whose name ends in `-cloud` and it offloads to Ollama's servers — top-tier models without a powerful GPU, through the same commands and the same Claude Code wiring as your local ones. — [Cloud](https://docs.ollama.com/cloud)
- **Point your existing scripts at LM Studio's OpenAI-compatible server** by changing only the base URL to localhost. Anything you've built against an OpenAI client runs on a free local model with a one-line change — useful for the throwaway and batch work in your budget app pipeline. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Force valid JSON out of a local model** by putting a JSON schema in the `response_format` field of the chat completions API. This is what makes a local model usable in a script or edge function that needs strict data rather than conversational text. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Local tool use / function calling**: the `/v1/chat/completions` API takes a `tools` parameter, so a local model can request external function execution — the basis for building your own agent against your file system or APIs without API costs. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Chat with your own documents offline**: drag `.docx`, `.pdf` or `.txt` files into an LM Studio chat for local RAG (retrieval-augmented generation — answering from your files rather than the model's memory). Summarise or query church or family documents without uploading them anywhere. — [LM Studio official guide](https://lmstudio.ai/llms.txt)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `llmfit` finds what runs on your hardware with one command, across hundreds of models and providers. Run it before a download rather than after discovering a model won't fit. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `claude-context` makes an entire codebase the context for a coding agent, for the cases where the handful of files you'd point at manually leaves out something that matters. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Codex App's built-in browser** (macOS or Windows desktop, launched with `ollama launch codex-app`) lets you annotate directly on local servers and sites to request changes — a visual feedback loop for your Next.js front end that a terminal agent can't give you. — [Codex App](https://docs.ollama.com/integrations/codex-app)
- **OpenClaw** (`ollama launch openclaw`) installs and starts a gateway bridging WhatsApp, Telegram, Slack, Discord and iMessage to AI coding agents, so you direct an agent from the messaging app you're already in. — [OpenClaw](https://docs.ollama.com/integrations/openclaw)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `n8n-mcp` lets Claude Desktop, Claude Code, Windsurf or Cursor build n8n workflows through MCP — a visual automation route alongside the code in your apps. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** `gpt-researcher` is an autonomous agent that does deep local and web research and produces a long report with citations, self-hosted rather than through a hosted research product. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** Langfuse is an open-source platform for LLM observability, metrics, evaluations, prompt management, a playground and datasets — what you'd add when an AI feature you shipped starts giving inconsistent answers and you need to see why. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** NVIDIA NeMo Guardrails adds programmable behavioural constraints to an LLM-based conversational system, for when an AI feature needs explicit limits on what it will do or discuss. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Community recommendation — verify primary docs, maintenance, permissions and privacy before installing:** Open WebUI is a friendly chat interface supporting both Ollama and the OpenAI API, giving you one interface across more than one model source. Jan is an open-source ChatGPT alternative that runs 100% offline, for conversations that should stay on the machine. — [awesome-local-llm community list](https://raw.githubusercontent.com/rafska/awesome-local-llm/main/README.md)
- **Pi's autoresearch package** (`pi install https://github.com/davebcn87/pi-autoresearch`, then e.g. `/autoresearch optimize unit test runtime`) creates commits for successful experiments and reverts failed ones. Use a disposable branch or worktree, then review every change before merging; it is not a hands-off production tool. — [Pi](https://docs.ollama.com/integrations/pi)

<!-- /section: worth-adopting -->

<!-- section: recently-noted -->

## Recently noted (not yet filed)

*Nothing yet. The Sunday run files anything here that does not fit a section above.*

<!-- /section: recently-noted -->

<!-- section: what-changed -->

## What changed

- **2026-08-02** — first build, from 67 pages of official documentation.
- **2026-08-03** — reviewer-checked local-data boundaries, launcher behavior and community-tool cautions.

<!-- /section: what-changed -->
