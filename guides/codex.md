# Codex — your working guide

*Codex · built 2026-07-31 from 116 pages of the official documentation and 12 academy course pages*

> Everything here traces to a page in the official documentation, linked at the end of each line. Nothing was written from memory. It is kept up to date by the Sunday run, which edits one section at a time.

<!-- section: what-it-is -->

## What this is, in one minute

Codex is OpenAI's coding agent: you describe what you want in plain language and it plans, edits files, runs commands and hands back a diff (a list of the exact lines it changed) for you to review. You reach it three ways — a CLI in your terminal (the command-line tool), the ChatGPT desktop app, and isolated cloud environments where several tasks run in parallel. It runs on three model tiers: GPT-5.6 Sol for complex open-ended work, Terra as the everyday workhorse, Luna for clear repeatable tasks. Standing instructions live in `AGENTS.md` files, so your working agreements carry from session to session instead of being retyped.

<!-- /section: what-it-is -->

<!-- section: daily-use -->

## Using it day to day

- **`/plan`** — type it with an optional inline prompt to have Codex propose a step-by-step execution plan before it implements anything, so you agree on the approach before it writes code you don't want. — [Command line options](https://developers.openai.com/codex/cli/reference)
- **`/goal <objective>`** — sets a persistent target (up to 4,000 characters) that the agent tracks through a long multi-step run, starting Goal mode; it's available in the Codex app, the IDE extension and the CLI, for objectives that can take hours or days. Keep related work in the same chat so it can use the accumulated context to steer. — [Command line options](https://developers.openai.com/codex/cli/reference) · [Long-running work](https://developers.openai.com/codex/long-running-work)
- **Send a follow-up message in the same session** to add context, tighten constraints, or ask for a status recap while a goal is running — you correct course without interrupting the main chat. — [Long-running work](https://developers.openai.com/codex/long-running-work)
- **`Tab`** — press it while Codex is still working to queue your next prompt, slash command or shell command for the following turn instead of interrupting the current one; in the desktop app the equivalent default is under Settings > General > Follow-up behavior. — [Command line options](https://developers.openai.com/codex/cli/reference) · [Prompting](https://developers.openai.com/codex/prompting)
- **`@` in the terminal composer** searches your workspace and inserts a file path into your prompt, saving you from typing long paths by hand. — [Command line options](https://developers.openai.com/codex/cli/reference)
- **`!` at the start of a line** runs a local shell command from the composer using your current approval and sandbox settings, so you don't switch to another terminal tab. — [Command line options](https://developers.openai.com/codex/cli/reference)
- **`/model`** switches models mid-session or adjusts reasoning effort (how much thinking the model does before answering) — dial it up for deeper analysis, down for faster and cheaper work. — [Models](https://developers.openai.com/codex/models)
- **Correct a wrong assumption, then ask it to update `AGENTS.md`** — the project instruction file it reads at the start of every session. That turns a one-off correction into a fix that persists, so future sessions stop repeating the mistake. — [Customization](https://developers.openai.com/codex/customization/overview)
- **Inline comments in the review pane** (ChatGPT desktop app) — hover a line in the diff and click `+` to attach feedback to that exact line, which points Codex at the right fix far faster than a general instruction. — [Code review](https://developers.openai.com/codex/code-review)
- **Annotations on previews** — in the desktop app, select an area of a generated file preview (a chart, a navbar) and ask for a revision of just that part; in the built-in browser, turn on Annotation mode and click or drag an area to give precise styling feedback. Both stop the agent rewriting parts you already like. — [Work with files](https://developers.openai.com/codex/artifacts-viewer) · [Browser](https://developers.openai.com/codex/browser)
- **Worktrees for parallel work** — a worktree is a separate Git checkout of your repo in its own folder. Select 'Worktree' when starting a chat, or use 'Hand off' to move a local chat into one under `$CODEX_HOME/worktrees`, so background work doesn't disturb your current checkout, and give each concurrent coding chat its own so two agents don't edit the same files. — [Worktrees](https://developers.openai.com/codex/environments/git-worktrees) · [Long-running work](https://developers.openai.com/codex/long-running-work)
- **Delegate noisy work to subagents** — ask Codex to hand independent tasks (exploration, running tests, log analysis) to parallel subagents that return only summaries, keeping intermediate output out of the main chat. — [Subagents](https://developers.openai.com/codex/agent-configuration/subagents)
- **`/memories`** — during a session, controls whether that chat uses existing memories or contributes to future ones, so a messy or experimental chat doesn't pollute your durable context. — [Memories](https://developers.openai.com/codex/customization/memories)
- **Appshots (macOS, ChatGPT desktop app)** — press both Command keys to send a screenshot plus the available text of the frontmost window, giving Codex context from a design tool or dashboard without describing it. With Screen context turned on under Settings > Voice, saying "Take a look at this" in Voice mode sends the same appshot. — [Appshots](https://developers.openai.com/codex/appshots) · [What's new](https://developers.openai.com/codex/whats-new)
- **Let it read the integrated terminal** — Codex can inspect the integrated terminal for the current chat directly instead of asking you to paste output from a dev server or build. — [What's new](https://developers.openai.com/codex/whats-new)
- **`Cmd/Ctrl + G` to search past chats** (desktop app) matches chat content and Git branch names, so you can reopen the context you were in. In the CLI composer, `Ctrl`+`G` does something different: it opens the editor set by `VISUAL` or `EDITOR` to draft a long multi-line prompt. — [ChatGPT desktop app commands](https://developers.openai.com/codex/app/commands) · [CLI customization](https://developers.openai.com/codex/cli-customization)
- **New chat vs. Quick chat** — use "New chat" in the desktop app (or ChatGPT Home on the web) when work is self-contained and needs no shared project files or folder access; point at "New chat" and select the Quick chat icon on its right, or press Cmd+Option+N on macOS, for an ordinary ChatGPT question you don't want cluttering a project. — [Projects and chats](https://developers.openai.com/codex/projects)
- **`Ctrl+M` held down in the desktop app** transcribes speech into the composer, so you can talk a prompt out and edit it before sending. — [Prompting](https://developers.openai.com/codex/prompting)
- **`/pets`** puts a status indicator in the CLI showing Running, Needs input, Ready or Blocked — useful when the agent works in the background. It needs iTerm2 3.6 or later, or a terminal with Kitty graphics or Sixel support, and does not work inside tmux or Zellij. — [Pets](https://developers.openai.com/codex/pets)

<!-- /section: daily-use -->

<!-- section: setup-and-config -->

## Setup and configuration

- **`~/.codex/AGENTS.md`** — global instructions applied to every repository you open: working agreements, defaults, and personal preferences you want followed across chats, so you stop repeating them per project. — [Custom instructions with AGENTS.md](https://developers.openai.com/codex/agent-configuration/agents-md) · [Personalize ChatGPT](https://developers.openai.com/codex/personalize)
- **`~/.codex/config.toml`, overridden per repo by `.codex/config.toml`** — the project file is loaded only if you trust the project, and lets you pin models, sandbox settings or approval policy for one repository. — [Config basics](https://developers.openai.com/codex/config-file/config-basic)
- **`model = "gpt-5.6"` in `config.toml`** sets your default model so you don't pass a CLI flag on every launch. — [Models](https://developers.openai.com/codex/models)
- **`project_doc_fallback_filenames = ["TEAM_GUIDE.md"]` in `~/.codex/config.toml`** makes Codex read existing docs as instructions, so you don't duplicate them into an `AGENTS.md`. — [Custom instructions with AGENTS.md](https://developers.openai.com/codex/agent-configuration/agents-md)
- **Web search is cached by default** — the default local mode serves results from an OpenAI-maintained index; set `web_search = "live"` in `config.toml` or pass `--search` to fetch live pages when currency matters. The cached mode reduces your exposure to prompt injection (instructions hidden in a web page that the agent then obeys). — [Web search](https://developers.openai.com/codex/web-search) · [Config basics](https://developers.openai.com/codex/config-file/config-basic)
- *(desktop app)* **Worktree setup scripts** — configure scripts like `npm install` in the desktop app settings to run automatically whenever Codex creates a worktree, since a worktree is a different directory and won't have dependencies that aren't checked into the repo. — [Local environments](https://developers.openai.com/codex/environments/local-environment)
- *(desktop app)* **`.worktreeinclude` in your repo root** lists ignored paths such as `.env` that Codex should copy into managed worktrees, so the worktree has the local config and secrets it needs to actually run. — [Worktrees](https://developers.openai.com/codex/environments/git-worktrees)
- **Projects and folders** — create separate projects for unrelated work, or when each chat should only reach one part of a repo; use several folders in one project when related work is spread out. In a multi-folder project, Edit project lets you pick the primary folder used for new chats, Git operations, and discovery of `AGENTS.md`, skills and `config.toml`, while secondary folders stay available for search, reading and editing. — [Projects and chats](https://developers.openai.com/codex/projects) · [What's new](https://developers.openai.com/codex/whats-new)
- **`hide_agent_reasoning = true` in `config.toml`** suppresses the agent's reasoning output entirely — worth it in CI logs or when you only want the final answer. — [Advanced Configuration](https://developers.openai.com/codex/config-file/config-advanced)
- *(desktop app)* **Desktop app settings worth flipping once**: "Prevent sleep while running" under General keeps long local runs alive when you step away, and setting your default personality to "None" under Personalization drops the built-in conversational style so it stays on task. — [ChatGPT desktop app settings](https://developers.openai.com/codex/app/settings)
- *(desktop app)* **Custom terminal actions** define common commands (starting a dev server, for example) that appear in the desktop app top bar and run in the integrated terminal. — [Local environments](https://developers.openai.com/codex/environments/local-environment)
- **Pinned runtimes for cloud environments** — in environment settings, "Set package versions" pins Python, Node.js and other runtime versions for the default universal image. — [Cloud environments](https://developers.openai.com/codex/environments/cloud-environment)

<!-- /section: setup-and-config -->

<!-- section: extending -->

## Extending it

- **Skills** — a skill is a folder with a `SKILL.md` file describing a reusable workflow. Put your personal ones in `$HOME/.agents/skills` so they're available in every repository, and project-specific ones in `.agents/skills` inside the repo so project agents only see relevant tools. — [Build skills](https://developers.openai.com/codex/build-skills) · [Customization](https://developers.openai.com/codex/customization/overview)
- **`$skill-creator`** — start a Codex prompt with it (`@skill-creator` in ChatGPT) and describe the goal, steps and expected output format, and it packages the workflow into a skill so the agent follows the same process every time. — [Skills & Plugins](https://developers.openai.com/codex/skills-and-plugins)
- **Subagent definitions** — standalone TOML files in `~/.codex/agents/` (global) or `.codex/agents/` (project) with `name`, `description` and `developer_instructions`, giving you narrow specialised workers that don't drift into adjacent work. — [Subagents](https://developers.openai.com/codex/agent-configuration/subagents)
- **MCP servers** — MCP is a standard way to plug external tools into the agent. Configure them globally in `~/.codex/config.toml` or per-repo in a trusted project's `.codex/config.toml`. Codex also reads the server's `instructions` field from initialization and treats it as server-wide guidance alongside the tools, useful for cross-tool constraints and rate limits. — [Model Context Protocol](https://developers.openai.com/codex/extend/mcp)
- **`codex mcp add linear --url https://mcp.linear.app/mcp`** connects your Linear account to the local CLI or IDE extension after a sign-in prompt, so the agent can read and act on issues. — [Use Codex in Linear](https://developers.openai.com/codex/third-party/linear)
- **Skills that name MCP tools** — define the repeatable workflow in a skill, name the MCP tools it should use, and declare the dependency in `agents/openai.yaml`, which wires external tools like issue trackers into a repeatable process. — [Customization](https://developers.openai.com/codex/customization/overview)
- **`PreToolUse` hooks** — a hook is a script Codex runs at a defined point. A `PreToolUse` hook denies a tool call by exiting with code `2` and writing the reason to `stderr`, or by returning JSON with `permissionDecision: "deny"` — the mechanism for blocking destructive commands or accidental secret leaks. — [Hooks](https://developers.openai.com/codex/hooks)
- **`$plugin-creator`** generates the manifest and folder structure for a plugin (`.codex-plugin/plugin.json` plus nested skill folders) instead of hand-writing the boilerplate; it's `@plugin-creator` in ChatGPT Work. — [Build plugins](https://developers.openai.com/codex/build-plugins)
- **`$imagegen`** invokes image generation directly inside a prompt, for UI assets or placeholders during a chat. — [Image generation](https://developers.openai.com/codex/image-generation)
- **Custom prompts in `~/.codex/prompts` are deprecated** — use skills for reusable instructions instead; building on custom prompts is a dead end. — [Custom Prompts](https://developers.openai.com/codex/custom-prompts)

<!-- /section: extending -->

<!-- section: automation -->

## Running it without you

- **`codex exec "instruction"`** runs non-interactively. Pipe command output into it and the piped content becomes additional context, or use `codex exec -` to treat stdin as the entire prompt — the fast route for analysing logs, failing test output or a live API response. — [Non-interactive mode](https://developers.openai.com/codex/non-interactive-mode)
- **`codex exec --ephemeral "task"`** runs without the interactive terminal interface and without writing session rollout files to disk, which suits pipeline checks where you only want the final output. — [Non-interactive mode](https://developers.openai.com/codex/non-interactive-mode)
- **`--output-schema ./schema.json`** with `codex exec` forces the final response to conform to a JSON Schema (a machine-readable description of the shape you expect), making the output safe to parse in a script. — [Non-interactive mode](https://developers.openai.com/codex/non-interactive-mode)
- **`CODEX_ACCESS_TOKEN` piped to `codex login --with-access-token`** authenticates scripts and background jobs with a ChatGPT or Codex token, no interactive browser login. — [Environment variables](https://developers.openai.com/codex/config-file/environment-variables)
- **`@codex review` in a GitHub pull request comment** makes Codex review the diff and post a review focused on P0 and P1 issues; **`@codex fix the P1 issue`** starts a cloud chat that pushes the fix back to the branch, so you never pull it locally. — [Codex code review in GitHub](https://developers.openai.com/codex/third-party/github)
- **A `## Code Review Rules` section in `AGENTS.md`** (root or nested directories) defines compatibility constraints and safe paths for those PR reviews, cutting noise. — [Codex code review in GitHub](https://developers.openai.com/codex/third-party/github)
- *(desktop app)* **Scheduled tasks** — create one inside an existing chat and ChatGPT returns to that chat on a schedule with its context intact, good for polling a source or checking a long operation. Trigger a skill from the schedule prompt with `$skill-name` syntax in the desktop app. — [Scheduled tasks](https://developers.openai.com/codex/automations)
- *(desktop app)* **Archive scheduled runs you no longer need** — in Git repos, frequent schedules in worktree mode pile up worktrees and eat disk. — [Scheduled tasks](https://developers.openai.com/codex/automations)
- **`codex exec --sandbox workspace-write 'Use $codex-security:fix-finding to fix finding <finding-id> from <report-path>...'`** has Codex validate the issue, make a safe change, add a regression test and verify the fix. — [Fix and verify security findings](https://developers.openai.com/codex/security/plugin/fix-findings)
- **`--dangerously-bypass-hook-trust`** runs enabled hooks for one invocation without persisted hook trust — for one-off automation where you already vetted the hook source. — [Hooks](https://developers.openai.com/codex/hooks)

<!-- /section: automation -->

<!-- section: safety -->

## Permissions, safety and what it can touch

- **`--sandbox workspace-write --ask-for-approval on-request`** is the low-friction local setup: the agent reads files, edits inside the workspace and runs routine commands without pausing on safe actions. The same thing in `config.toml` is `sandbox_mode = "workspace-write"` with `approval_policy = "on-request"`. — [Command line options](https://developers.openai.com/codex/cli/reference) · [Sandbox](https://developers.openai.com/codex/sandboxing)
- **`default_permissions` in `config.toml`** — `:workspace` allows writes in active workspace roots and temp directories, `:read-only` limits local execution to reading, applying least privilege to commands run on your behalf. — [Permissions](https://developers.openai.com/codex/permissions)
- **`--ask-for-approval never` (or `-a never`)** disables all interactive approval prompts; anything needing approval fails closed rather than proceeding, which is what you want for uninterrupted runs that must stay inside the sandbox. — [Agent approvals & security](https://developers.openai.com/codex/agent-approvals-security)
- **`approval_policy = { granular = {... } }`** allows or automatically rejects specific prompt categories individually (such as `mcp_elicitations` or `skill_approval`) while leaving normal interactive approval for everything else. — [Advanced Configuration](https://developers.openai.com/codex/config-file/config-advanced)
- **`codex sandbox macos [--permissions-profile <name>] [--log-denials] [COMMAND]...`** shows you exactly what the sandbox does to a command before you hit it in a real chat. — [Agent approvals & security](https://developers.openai.com/codex/agent-approvals-security)
- **`codex execpolicy check --pretty --rules ~/.codex/rules/default.rules -- [COMMAND]`** tests how your rule files will treat a command, catching a bad rule before it blocks your work. — [Rules](https://developers.openai.com/codex/agent-configuration/rules)
- **Keep command prefix rules narrow** — when a workflow needs an exception, allow something specific like `["pnpm", "run", "lint"]` rather than a broad `["curl"]`. Broad rules erase the boundary that approvals and auto-review exist to guard, and produce noisier escalations. — [Auto-review](https://developers.openai.com/codex/sandboxing/auto-review)
- **Your login is cached in `~/.codex/auth.json` or your OS credential store** — if it's the file, treat it like a password, because it holds access tokens. Setting `cli_auth_credentials_store = "keyring"` moves credentials into the OS credential store instead of that plaintext file. — [Authentication](https://developers.openai.com/codex/auth)
- **Security scan of what you're about to commit** — prompt "Use $codex-security:security-diff-scan to review my current uncommitted changes for security regressions." to catch regressions before the commit. — [Review code changes for security](https://developers.openai.com/codex/security/plugin/code-changes)
- **`SECURITY.md` in the repo root** describing your threat model, security invariants, what counts as reportable and severity context is treated as policy by Codex Security, shaping what it flags and how it ranks findings. The same starting point is editable from Codex Security scans → open the repository → "Edit" on the project overview, calling out entry points, trust boundaries and focus areas. — [Run a Codex Security scan](https://developers.openai.com/codex/security/plugin/scans) · [Improving the threat model](https://developers.openai.com/codex/security/threat-model)

<!-- /section: safety -->

<!-- section: cost -->

## Cost, limits and models

- **`/status` in an active CLI session** shows your remaining usage limits, so you can drop to a smaller model before you run out. — [Pricing](https://developers.openai.com/codex/pricing)
- **`/compact`** replaces earlier turns with a concise summary after a long exchange, freeing context window (the amount of conversation the model can hold at once) while keeping the critical details. — [Command line options](https://developers.openai.com/codex/cli/reference)
- **The Power setting defaults to GPT-5.6 Sol at medium reasoning** — the flagship model for complex coding, computer use and research. — [What's new](https://developers.openai.com/codex/whats-new)
- **Fast mode costs credits for speed** — `/fast on` in the CLI, or `[features].fast_mode = true` with `service_tier = "fast"` in `config.toml`, generates 1.5x faster and consumes more credits. — [Speed](https://developers.openai.com/codex/agent-configuration/speed)
- **GPT-5.3-Codex-Spark**, available with ChatGPT Pro, is tuned for near-instant real-time coding iteration; it is faster and less capable, so use it for quick tasks rather than hard ones. — [Speed](https://developers.openai.com/codex/agent-configuration/speed)
- **`--max-cost USD` on a security scan** (for example `npx @openai/codex-security scan --max-cost 5`) stops the scan once estimated model cost passes the limit. — [Codex Security CLI quickstart](https://developers.openai.com/codex/security/cli)
- *(desktop app)* **August 31, 2026: `gpt-5.4` and `gpt-5.4-mini` retire.** If a scheduled task uses either with ChatGPT sign-in, update it before that date or the task breaks. — [Scheduled tasks](https://developers.openai.com/codex/automations)

<!-- /section: cost -->

<!-- section: troubleshooting -->

## When it goes wrong

- **Sudden drops in answer quality can be a silent model downgrade** — automated classifiers watching for signals of suspicious cyber activity can route your requests to the less capable GPT-5.2 as a fallback. If Codex abruptly fails at complex tasks, a false positive on that check is a candidate cause. — [Cyber Safety](https://developers.openai.com/codex/cyber-safety)
- **`RUST_LOG=debug codex -c log_dir=./.codex-log`** writes a plaintext log; read `codex-tui.log` in that directory when something silently doesn't work in the interactive interface. — [Environment variables](https://developers.openai.com/codex/config-file/environment-variables)
- **Diff pane showing changes Codex didn't make** — that's your existing Git state; switch the diff pane to the "Last turn" view to see only what the agent just changed. — [Troubleshooting](https://developers.openai.com/codex/reference/troubleshooting)
- **Lost prompt** — if you cancelled worktree creation by mistake, started a chat against the wrong target, or otherwise lost what you typed, press the up arrow in the composer to get it back. — [Troubleshooting](https://developers.openai.com/codex/reference/troubleshooting)
- **`/approve`** in the current open-source terminal interface opens the Auto-review Denials picker, where you select one recent denied action and approve it for a single retry — the override path when the reviewer agent blocks something you know is safe. — [Auto-review](https://developers.openai.com/codex/sandboxing/auto-review)
- **Stale cloud container** — container state is cached for up to 12 hours, so after a repo change that makes the cached state incompatible you have to select 'Reset cache' on the environment page yourself. — [Cloud environments](https://developers.openai.com/codex/environments/cloud-environment)
- *(desktop app)* **Appshots of Google Docs, Gmail and Google Sheets** may deliver only the visible screenshot without the full document text unless a matching plugin is installed — which is why the model appears not to see the rest of the document. — [Appshots](https://developers.openai.com/codex/appshots)
- **The cloud browser keeps its own cookies** — clearing your local browser history does not reset its sessions; open Cloud browser in ChatGPT settings → Browser data → Clear all. — [Browser](https://developers.openai.com/codex/browser)

<!-- /section: troubleshooting -->

<!-- section: worth-adopting -->

## Worth adopting (you're not using this yet)

- **`codex mcp-server`** exposes Codex itself as an MCP server with `codex` and `codex-reply` tools, so another MCP client — Claude Code, for instance — can drive it as part of a deterministic, reviewable workflow. This is the clean way to run Codex as a second agent under something else rather than beside it. — [Use Codex with the Agents SDK](https://developers.openai.com/codex/mcp-server)
- **Codex cloud at chatgpt.com/codex** runs tasks in isolated cloud environments, several in parallel in the background, so long jobs don't tie up your machine and you review them when you choose. From a local chat, the cloud icon beneath the composer creates a cloud chat that carries over the existing context, including your plan and local source changes — plan the approach locally, hand the long implementation to the cloud. — [Codex cloud](https://developers.openai.com/codex/cloud) · [Prompting](https://developers.openai.com/codex/prompting)
- **`approvals_reviewer = "auto_review"` in `config.toml`** routes escalation requests to a separate reviewer subagent instead of stopping for you; paired with `approval_policy = "on-request"` it evaluates and approves low and medium risk requests automatically while the sandbox stays active. It buys you fewer interruptions on long unattended runs. — [Auto-review](https://developers.openai.com/codex/sandboxing/auto-review) · [Agent approvals & security](https://developers.openai.com/codex/agent-approvals-security)
- **Computer Use plugin** (ChatGPT desktop app on macOS or Windows; on Mac it needs Screen Recording and Accessibility permissions) lets the agent see and operate graphical interfaces — testing your budget app's UI, reproducing a visual bug, or working with a data source that has no plugin. — [Computer Use](https://developers.openai.com/codex/computer-use)
- **Record & Replay (macOS)** — 'Record a skill' from the plugins menu lets you demonstrate a workflow on screen and turns the demonstration into a reusable skill. It excludes the EEA, UK and Switzerland, and requires Computer Use. Useful for the repetitive things that are easier to show than describe. — [Record & Replay](https://developers.openai.com/codex/extend/record-and-replay) · [What's new](https://developers.openai.com/codex/whats-new)
- **`@Chrome` with the Chrome plugin and extension installed** operates your actual signed-in Chrome, so the agent reaches sites you're already authenticated to without a separate login. It works across tabs in the background without taking over the browser, limited to sites you allow, which makes combined research-and-verification tasks practical. — [Chrome extension](https://developers.openai.com/codex/chrome-extension) · [What's new](https://developers.openai.com/codex/whats-new)
- **"Enable full CDP access" under Settings > Browser (Developer mode)** gives Codex the Chrome DevTools Protocol — the interface browsers expose for debugging. With it, `@Browser` can capture performance traces, inspect the DOM, and read network traffic, console output and runtime errors; without it, it cannot. — [Browser](https://developers.openai.com/codex/browser) · [What's new](https://developers.openai.com/codex/whats-new)
- **Sites** — include "website" in your prompt or mention `@Sites` and ChatGPT creates, hosts, refines and shares a production-ready website or web app on OpenAI-hosted infrastructure, with its own entry point on web and desktop, so there's no separate deployment stack to assemble. — [Sites](https://developers.openai.com/codex/sites) · [What's new](https://developers.openai.com/codex/whats-new)
- **Persistent storage and sign-in for Sites** — ask for "D1" for a relational database of saved records, or "R2" for object storage of uploaded files, so data survives between visits. Prompting "Add Sign in with ChatGPT to this public Site" adds an identity-aware sign-in that forwards the user's email in the `oai-authenticated-user-email` header, giving you personalised views without writing auth yourself — relevant if a church app needs per-person state. — [Sites](https://developers.openai.com/codex/sites)
- **Chronicle** is an opt-in research preview on macOS for ChatGPT Pro that periodically captures screen context so Codex identifies the right source from what's visible, cutting how much you restate. Two costs to know: it runs sandboxed background agents to turn captured screen images into memories, which consumes rate limits fast — the likely culprit if you unexpectedly run out of quota — and you should use the ChatGPT menu bar icon to "Pause Chronicle" before meetings or sensitive content, since captures are stored unencrypted in local memory files. — [Chronicle](https://developers.openai.com/codex/customization/chronicle)
- **`@Visualize`** (type `@` and select Visualize) generates interactive charts, diagrams and simulators inside the chat, for when a relationship or a set of changing inputs is easier to explore than to read. — [Visualizations](https://developers.openai.com/codex/visualizations)
- **Findings workspace tracking** — from a completed Codex Security scan, select up to 25 findings and push them into GitHub issues (or Linear or Jira), moving validated issues into your actual backlog instead of leaving them in a report. — [Codex Security plugin changelog](https://developers.openai.com/codex/security/plugin/changelog)

<!-- /section: worth-adopting -->

<!-- section: courses -->

## Courses worth doing

- **Codex bootcamp 101: Agentic coding** — a recording of the July 28 Codex Bootcamp session on agentic coding, meaning directing agents to do the work rather than writing code yourself. Closest to how you actually build; one sitting. — [Codex bootcamp 101: Agentic coding](https://academy.openai.com/en/public/videos/codex-bootcamp-101-agentic-coding-2026-07-31)
- **Codex for Beginners** — a webinar replay covering the ground floor of Codex; one sitting. — [Codex for Beginners](https://academy.openai.com/en/public/videos/codex-for-beginners-2026-04-22)
- **Codex for Everyday Use** — a session on using Codex for everyday projects and tasks: organising information, planning, building simple tools. No coding experience needed; download Codex beforehand to follow along. — [Codex for Everyday Use](https://academy.openai.com/en/public/events/codex-for-everyday-use-ha8ne9kz6s)
- **Codex for Creative Building** — a session on using Codex for games, interactive experiences and creative tools, aimed at anyone building things regardless of technical background; download Codex beforehand. — [Codex for Creative Building](https://academy.openai.com/en/public/events/codex-for-creative-building-gpye2yf0ny)
- **Building Websites with ChatGPT Sites** — a walkthrough of building and publishing a site for a personal project, small business, community group or portfolio, open to everyone with no coding or web design experience. Pairs directly with the Sites capability above; download the ChatGPT desktop app beforehand to follow along. — [Building Websites with ChatGPT Sites](https://academy.openai.com/en/public/events/building-websites-with-chatgpt-sites-lxyhwwl5ya)
- **Builder Bootcamp: Production & Optimization (July 23)** — a recording on taking things from working to production; one sitting. — [Builder Bootcamp: Production & Optimization (…](https://academy.openai.com/en/public/videos/builder-bootcamp-production-and-optimization-july-23-2026-07-23)
- **Introduction to Codex** and **Intro to Codex (April 09, 2026)** — two more introductory replays, overlapping with Codex for Beginners; skip unless the beginner one leaves gaps. — [Introduction to Codex](https://academy.openai.com/en/public/videos/introduction-to-codex-2026-03-02) · [Intro to Codex (April 09, 2026)](https://academy.openai.com/en/public/videos/intro-to-codex-april-09-2026)
- **Introduction to Prompt Engineering** and **Mastering Prompts: The Key to Getting What You Need from ChatGPT** — two sessions on getting what you need out of a model through how you ask. Since asking well is the entirety of your interface to these tools, one of the two is worth the time. — [Introduction to Prompt Engineering](https://academy.openai.com/en/public/videos/introduction-to-prompt-engineering-2025-02-13) · [Mastering Prompts: The Key to Getting What Yo…](https://academy.openai.com/en/public/videos/mastering-prompts-the-key-to-getting-what-you-need-from-chatgptmastering-prompts-the-key-to-getting-what-you-need-from-chatgpt-2025-03-20)

<!-- /section: courses -->

<!-- section: recently-noted -->

## Recently noted (not yet filed)

*Nothing yet. The Sunday run files anything here that does not fit a section above.*

<!-- /section: recently-noted -->

<!-- section: what-changed -->

## What changed

- **2026-07-31** — first build, from 116 pages of official documentation and 12 academy course pages.

<!-- /section: what-changed -->
