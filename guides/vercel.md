# Vercel — your working guide

*Vercel · built 2026-08-03 from 815 pages of the official documentation and 21 academy course pages*

> Everything here traces to a page in the official documentation, linked at the end of each line. Nothing was written from memory. It is kept up to date by the Sunday run, which edits one section at a time.

<!-- section: what-it-is -->

## What this is, in one minute

Vercel hosts your app and runs the code behind it: a Next.js frontend and a Python backend (FastAPI, Flask, Django) can live in one project and deploy together under one domain, with no separate deployment target, duplicated environment variables or cross-origin work, and a `services` key in `vercel.json` lets several frameworks share a single deployment, routing table and set of environment variables. In front of all of it is the CDN — the edge network that answers requests before your code runs — which evaluates redirects, then rewrites, then headers, all before it checks any cache. On top of the hosting there is now an AI layer aimed at people working the way you do: a hosted MCP server (a standard connector that lets an agent call a service's tools) your coding agents attach to, an agent you summon inside GitHub pull requests, and a gateway that sits between your tools and model providers.

<!-- /section: what-it-is -->

<!-- section: daily-use -->

## Using it day to day

- **Instant Rollback** reverts production to a previous deployment — click it on the production deployment tile. `vercel promote [deployment-id or url]` is a separate, production-changing action that promotes a deployment and can undo a rollback, so keep both actions manual and deliberate. After a rollback, Vercel turns off auto-assignment of production domains, so new deployments stop taking production automatically until you turn it back on. — [Instant Rollback](https://vercel.com/docs/instant-rollback)
- **`vercel env run -- npm run dev`** runs your local dev server with your Vercel environment variables injected, without writing them to a file — no hand-maintained `.env.local` drifting out of sync. — [Deploy from CLI](https://vercel.com/docs/projects/deploy-from-cli)
- **`vercel deploy --force --prod`** forces a fresh build that ignores the build cache. Reach for it when the deployed output looks wrong even though the latest code is committed, i.e. stale build artifacts are running in production. — [Debug Cache Issues](https://vercel.com/docs/caching/cdn-cache/debug-cache-issues)
- **`@vercel` in a pull request comment** — "@vercel fix the type errors", "@vercel why is this failing?" — makes the Vercel agent implement a commit or investigate on demand, inside the GitHub interface. — [Code Review](https://vercel.com/docs/agent/pr-review)
- **`get_runtime_errors`** is an MCP tool you ask your agent to use: it returns grouped clusters of runtime errors over a window of up to 7 days with sample messages, so the agent starts from the shape of the problem instead of raw logs. — [Tools](https://vercel.com/docs/agent-resources/vercel-mcp/tools)
- **`get_access_to_vercel_url`** is the MCP tool that mints a temporary shareable link to a deployment protected by Vercel Authentication, so your agent can actually fetch and read the page it just deployed. — [Tools](https://vercel.com/docs/agent-resources/vercel-mcp/tools)
- **Append `.md` to any Vercel docs URL** (for example `https://vercel.com/docs/functions.md`), or use the "Copy as Markdown" button, to get a machine-readable version of that page to paste into an agent's context. — [Markdown Access](https://vercel.com/docs/agent-resources/markdown-access)
- **Invalidate the cache, don't delete it** — `vercel cache invalidate --tag <tag>` keeps serving the stale copy instantly while it revalidates in the background, whereas `dangerously-delete` makes the next request wait for a fresh origin fetch and risks a stampede. For ISR and Image Optimization, Vercel also collapses simultaneous requests for one uncached path: it holds them, invokes the origin function once, and serves that result to all of them. — [Purge CDN Cache](https://vercel.com/docs/caching/cdn-cache/purge) · [Request Collapsing](https://vercel.com/docs/incremental-static-regeneration/request-collapsing)
- **`vercel redirects restore <previous-version-id>`** reverts live redirects to a known-good version immediately — the recovery path when a batch of redirects loops or points at the wrong destination. — [Manage Redirects at Scale](https://vercel.com/docs/routing/redirects/manage-redirects-at-scale)

<!-- /section: daily-use -->

<!-- section: setup-and-config -->

## Setup and configuration

- **`vercel agent init --yes`** appends a section of Vercel best practices to your `AGENTS.md` or `CLAUDE.md` — the instruction files your coding agents read — non-destructively, so your existing content stays. — [vercel agent](https://vercel.com/docs/cli/agent)
- **`vercel mcp`** interactively sets up local MCP clients including Claude Code, Cursor and VS Code with Copilot against Vercel's hosted MCP endpoint; `npx add-mcp https://mcp.vercel.com -y` does it non-interactively for every detected AI client, with OAuth authentication, giving them docs search and project management. — [vercel mcp](https://vercel.com/docs/cli/mcp) · [Vercel MCP server](https://vercel.com/docs/agent-resources/vercel-mcp)
- **Route Claude Code through AI Gateway** by setting `ANTHROPIC_BASE_URL="https://ai-gateway.vercel.sh"`, `ANTHROPIC_AUTH_TOKEN` to your API key, and `ANTHROPIC_API_KEY=""` (an empty string) — this gives you traffic monitoring, detailed traces and multiple providers inside Claude Code. `vercel ai-gateway coding-agents setup --yes` does the same configuration automatically for detected local agents such as Claude Code and Codex, storing keys in the macOS Keychain and routing traffic through Vercel for cost tracking. — [Anthropic Messages API](https://vercel.com/docs/ai-gateway/sdks-and-apis/anthropic-messages-api) · [vercel ai-gateway](https://vercel.com/docs/cli/ai-gateway)
- **Function region defaults to `iad1`** (Washington, D.C.) unless you configure otherwise. If your Supabase database sits in Europe and your functions stay in `iad1`, every request pays a transatlantic round trip. — [Global Network & Regions](https://vercel.com/docs/regions)
- **In a Next.js app, prefer redirects in `next.config.js`** via the async `redirects()` function. Vercel also supports redirects in `vercel.json`, but keeping framework routing in its native configuration avoids a split source of truth. — [Configuration Redirects](https://vercel.com/docs/routing/redirects/configuration-redirects)
- **The CDN's order is fixed**: redirects, then rewrites, then headers, before any cache lookup. A matching redirect answers immediately and bypasses your rewrites and headers entirely. — [How Vercel CDN works](https://vercel.com/docs/how-vercel-cdn-works)
- **4xx alerts are separate from the default** — error-anomaly alerts track 5xx status codes by default; pick 4xx in the HTTP group selector to create a second built-in rule that watches client errors while the 5xx rule stays in place. — [Configure Alerts](https://vercel.com/docs/alerts/configure-alerts)
- **Web Analytics identifies visitors by a hash generated from the incoming request**, not cookies, and that hash resets after 24 hours — traffic numbers without cross-site tracking. — [Web Analytics](https://vercel.com/docs/analytics)

<!-- /section: setup-and-config -->

<!-- section: extending -->

## Extending it

- **`npx plugins add vercel/vercel-plugin`** installs Vercel-specific context into your AI coding tools: 28 skills, 3 specialist agents and 5 slash commands, injected into both empty directories and detected projects. — [Vercel Plugin](https://vercel.com/docs/agent-resources/vercel-plugin)
- **`vercel skills`** scans your `package.json` dependencies and recommends matching agent skills from the catalog for your actual stack; `npx skills find <query>` searches the skills.sh community directory for pre-built agent workflows and domain logic. — [vercel skills](https://vercel.com/docs/cli/skills) · [Skills](https://vercel.com/docs/agent-resources/skills)
- **The PR Code Review agent reads your repo's guideline files**, prioritising `AGENTS.md` and `CLAUDE.md`, up to a combined 50 KB — past that limit your conventions stop reaching it. — [Code Review](https://vercel.com/docs/agent/pr-review)
- **`CLAUDE_CODE_EXTRA_BODY`** takes a JSON string (such as `{"providerOptions":...}`) that gets merged into the top level of every request body — how you pass gateway options like provider filtering into Claude Agent SDK requests. — [Anthropic Messages API](https://vercel.com/docs/ai-gateway/sdks-and-apis/anthropic-messages-api)
- **Built-in web search for Claude via the gateway**: add `{ "type": "web_search_20250305", "name": "web_search" }` to the `tools` array so the model can pull current information from outside its training data. — [Advanced](https://vercel.com/docs/ai-gateway/sdks-and-apis/anthropic-messages-api/advanced)
- **Send local images as a base64 data URI** in the `image_url` field rather than a URL when the image is not publicly reachable — the gateway forwards it straight to the provider, so authentication on a local or private host never comes into it. — [Images](https://vercel.com/docs/ai-gateway/sdks-and-apis/responses/images)

<!-- /section: extending -->

<!-- section: automation -->

## Running it without you

- **`crons` in `vercel.json`** — an array of objects each with a `path` starting with `/` and a `schedule` cron expression — runs functions on a schedule without an external trigger service. — [vercel.json](https://vercel.com/docs/project-configuration/vercel-json)
- **`vercel deploy` always writes the deployment URL to `stdout`** and errors to `stderr`, so a script can capture the URL and check the exit code to decide what happens next. — [vercel deploy](https://vercel.com/docs/cli/deploy)
- **`vercel build` then `vercel deploy --prebuilt`** builds artifacts locally into `.vercel/output` and deploys those, so the deployment happens without uploading your source code to Vercel. — [vercel build](https://vercel.com/docs/cli/build)
- **`vercel integration add <integration-name> --name <resource-name> --plan <plan-name> -e production -e preview`** installs an integration and provisions a resource such as a database non-interactively — usable by an agent or a pipeline with no dashboard step. — [Add a Native Integration](https://vercel.com/docs/integrations/install-an-integration/product-integration)
- **`vercel redirects upload my-redirects.csv`** uploads many redirects at once and needs CLI version 50.1.0 or higher — the scriptable path for a large URL migration. — [Getting Started](https://vercel.com/docs/routing/redirects/bulk-redirects/getting-started)
- **Feature flags without the dashboard**: flags found in your code by the Flags Discovery Endpoint but not yet created in the dashboard show up as drafts, letting you ship code on default values before deciding targeting, and `vercel flags rollout <flag> --environment production --by <entity> --stage <percent>,<duration>` runs a progressive rollout on a schedule from the CLI. — [Drafts](https://vercel.com/docs/flags/vercel-flags/dashboard/drafts) · [Roll Out a Feature](https://vercel.com/docs/flags/vercel-flags/cli/roll-out-feature)
- **Monorepo builds** (one repo holding several projects): Vercel skips builds for projects a commit didn't affect, without using a concurrent build slot, as long as dependencies are stated explicitly in `package.json`. `npx turbo link` at the repo root enables Vercel Remote Cache so build artifacts are reused instead of recompiled, and every environment variable that affects build output must be listed in `turbo.json` under `env` or `globalEnv` or you risk shipping a staging cache to production. — [Monorepos](https://vercel.com/docs/monorepos) · [Remote Caching](https://vercel.com/docs/monorepos/remote-caching)

<!-- /section: automation -->

<!-- section: safety -->

## Permissions, safety and what it can touch

- **The Vercel Agent auto-approves reads of non-sensitive resources only.** Any plan that reads sensitive resources such as tokens, or performs a write, needs your explicit approval — it cannot change environment variables or trigger deployments on its own. — [Chat](https://vercel.com/docs/agent/chat)
- **Read-Only Mode in Agent Tools** is a toggle at the bottom of the interface; leaving it enabled blocks the agent from creating, updating or deleting resources while it explores data and logs. — [Agent Tools](https://vercel.com/docs/integrations/install-an-integration/agent-tools)
- **Sandboxes default to `allow-all` egress** — outbound network traffic is unrestricted unless you say otherwise. Pass `networkPolicy: 'deny-all'` or an exact domain allowlist in the SDK, or `--network-policy deny-all` with `--allowed-domain` on the command line, to stop agent-generated code reaching the network and taking data with it. — [JS SDK Reference](https://vercel.com/docs/sandbox/sdk-reference) · [Run Commands in Vercel Sandbox](https://vercel.com/docs/sandbox/run-commands-in-sandbox)
- **Agents can't pass a browser login challenge**, so to reach a protected deployment they send `VERCEL_AUTOMATION_BYPASS_SECRET` in the `x-vercel-protection-bypass` HTTP header. Store it only in secure secret storage, never commit or hard-code it. — [Automated & Agent Access](https://vercel.com/docs/deployment-protection/automated-agent-access)
- **`/_src` and `/_logs` on a deployment are restricted to authenticated team members by default** — source code and build logs stay private unless you deploy with the `--public` CLI flag or turn the protection off in settings. — [Security settings](https://vercel.com/docs/project-configuration/security-settings)
- **Validate `x-vercel-signature` on webhooks.** The header holds a sha1 of the request body using your secret key; your endpoint is public, so without that check anyone can post a payload and trigger whatever it does. — [Webhooks API Reference](https://vercel.com/docs/webhooks/webhooks-api)
- **Mark a resource 'Production only'** in Allowed Environments to drop its non-production connections and hold its credentials as Sensitive environment variables, which cannot be read back from the dashboard or the CLI. — [Secure Your Resource](https://vercel.com/docs/integrations/install-an-integration/secure-your-resource)
- **Turn off IP Address Visibility** under Settings → Security & Privacy so visitor IPs stop appearing in analytics and query results. — [Query](https://vercel.com/docs/query)
- **Queues deliver at least once**, so a consumer function must produce the same result whether it runs on a message once or several times — a timeout or an infrastructure event can redeliver, and a non-idempotent consumer will double a payment or an email. — [Concepts](https://vercel.com/docs/queues/concepts)
- **Nothing is emitted to third-party logging services**, and the Activity Log is visible to the account owner and team members; CSV export or external audit storage is Enterprise-only. — [Activity Log](https://vercel.com/docs/activity-log)

<!-- /section: safety -->

<!-- section: cost -->

## Cost, limits and models

- **A Vercel Agent code review or investigation costs a fixed $0.30 USD** plus pass-through token cost at the underlying provider's rate with no markup — the number to size your auto-reload threshold and monthly limit against. — [Pricing](https://vercel.com/docs/agent/pricing)
- **Budget an API key**: `vercel ai-gateway api-keys create --budget 10`, or the dashboard, sets a dollar limit and a refresh period (daily, weekly, monthly, or none), capping what one key can spend if a script or agent runs away. — [Budgets](https://vercel.com/docs/ai-gateway/observability-and-spend/budgets)
- **Spend Management can pause production automatically** at an amount you set; paused deployments return a 503 `DEPLOYMENT_PAUSED` error. — [Managing projects](https://vercel.com/docs/projects/managing-projects)
- **Runtime logs are kept for 1 hour on Hobby and 1 day on Pro** unless you pay for Observability Plus. Miss that window after an incident and the data is gone for good. Separately, AI Gateway request details — fallback path, usage breakdown — are kept 30 days, so token-usage forensics has to happen inside a month. — [Runtime](https://vercel.com/docs/logs/runtime) · [Logs](https://vercel.com/docs/ai-gateway/observability-and-spend/logs)
- **Control reasoning across providers** by setting a `reasoning` object with either `effort` (such as `'medium'`) or `max_tokens`, never both; the gateway maps it to whatever the target provider calls it. — [Reasoning](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/reasoning)
- **Mark reusable prompt content with `cache_control: { "type": "ephemeral" }`** to cut cost and latency when you send the same large prompt or document repeatedly. — [Advanced](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/advanced)
- **Sandbox sessions time out after 5 minutes by default**; `sandbox.extendTimeout(ms)` raises that to at most 45 minutes on Hobby or 24 hours on paid plans, and a long task is killed abruptly if nothing extends it. Hobby sandboxes also cap at 45 minutes runtime, 4 vCPUs and 8 GB memory. — [JS SDK Reference](https://vercel.com/docs/sandbox/sdk-reference) · [Pricing and Limits](https://vercel.com/docs/sandbox/pricing)
- **Cut Speed Insights cost** with the `sampleRate` option in `@vercel/speed-insights`, which sends only a percentage of page-view events, and with a `beforeSend` function on the `SpeedInsights` component that returns `null` when `data.url` includes a path like `/admin`, keeping internal pages out of both the metrics and the quota. — [Managing Usage & Costs](https://vercel.com/docs/speed-insights/managing-usage)
- **Non-deterministic ISR output costs money.** ISR is Incremental Static Regeneration — pages rebuilt in the background on a schedule. If `new Date()`, `Math.random()` or similar makes the content differ between revalidations, Vercel bills ISR write units for pages whose real data never changed. — [Usage & Pricing](https://vercel.com/docs/incremental-static-regeneration/limits-and-pricing)
- **WebSocket mode for agent loops**: connect to `wss://ai-gateway.vercel.sh/v1/responses` and send each turn as a frame over one held-open connection instead of a new HTTP request per turn, removing a handshake from every turn. Currently for GPT-5.4 and later. — [WebSocket Mode](https://vercel.com/docs/ai-gateway/sdks-and-apis/responses/websockets)

<!-- /section: cost -->

<!-- section: troubleshooting -->

## When it goes wrong

- **`vercel httpstat /path-with-stale-content`**, run two or three times in a row, shows the response headers and tells you whether stale content is coming from the CDN cache rather than a data or build cache. Needs CLI v48.9.0 or newer and the `httpstat` tool installed. — [Debug Cache Issues](https://vercel.com/docs/caching/cdn-cache/debug-cache-issues)
- **A `BYPASS` value in the `x-vercel-cache` header or the runtime logs** names what opted a request out of caching — Draft Mode, Prerender Bypass, a recognised crawler bot — which is how you find out why expected cache hits are hitting your function instead. — [Cache Status](https://vercel.com/docs/caching/cache-status)
- **Failed ISR revalidation keeps serving the stale page** and sets a 30-second TTL to retry, triggered by a network timeout, a server error, or any status other than 200/301/302/307/308/404/410. Users see no error, and the backend failure underneath stays hidden unless you watch the logs. — [Incremental Static Regeneration](https://vercel.com/docs/incremental-static-regeneration)
- **The top-level `reasoning` option is silently ignored on AI SDK 6** — no error is thrown, `reasoningText` comes back empty, and the model never does the extended thinking you asked for. It is fully supported on AI SDK 7. — [AI SDK](https://vercel.com/docs/ai-gateway/sdks-and-apis/ai-sdk)
- **Custom OpenTelemetry spans from Edge runtime functions never appear** in Session Tracing or Trace Drains — your instrumentation silently emits nothing there. — [Tracing](https://vercel.com/docs/tracing)
- **WebSocket connections must be opened as `wss://`.** The WSS protocol does not follow the HTTP `308` redirects Vercel applies automatically, so a connection started over `ws://` fails silently. — [Encryption & TLS](https://vercel.com/docs/cdn-security/encryption)
- **URLs are strictly case-sensitive** and are not normalised to lowercase — `/About` 404s when the path is `/about`. It bites most when migrating from a case-insensitive server or when a URL was typed by hand. — [Redirects](https://vercel.com/docs/routing/redirects)
- **Runtime logs cap at 256 lines per request, 256 KB per line, and 1 MB per request** in total. Past that you only get the most recent lines back. — [Runtime](https://vercel.com/docs/logs/runtime)
- **Clients that omit the `Accept-Encoding` request header get uncompressed responses.** Older HTTP libraries, scripts and agent tooling often don't send it, which costs bandwidth and adds latency. — [Compression](https://vercel.com/docs/how-vercel-cdn-works/compression)
- **With Next.js Cache Components enabled, reading uncached data such as `cookies()` outside a `<Suspense>` boundary fails the build** with an error about uncached data, rather than quietly making the whole route dynamic — the boundary is what lets Next.js prerender the static shell and stream the rest. — [Getting Started](https://vercel.com/docs/partial-prerendering/quickstart)

<!-- /section: troubleshooting -->

<!-- section: worth-adopting -->

## Worth adopting (you're not using this yet)

- **`deploy_to_vercel`** is an MCP tool that deploys a raw file tree straight to a preview or production target — your agent ships and tests something it just generated without a commit or the CLI. — [Tools](https://vercel.com/docs/agent-resources/vercel-mcp/tools)
- **Point your agents at `https://vercel.com/docs/llms-full.txt`**, a machine-readable dump of the whole Vercel documentation, so they have platform context before writing code instead of guessing. — [Agent Resources](https://vercel.com/docs/agent-resources)
- **Vercel Workflows** let you write durable multi-step logic with the `'use workflow'` and `'use step'` directives — state and retries survive over time instead of being orchestrated by hand; Queues is the lower-level message publishing and routing primitive underneath. Its hooks pause a workflow until an external event or webhook arrives, so nothing polls while it waits, and `defineHook` with `hook.resume()` turns that into a checkpoint where an agent stops and waits for your approval before continuing. — [Workflows](https://vercel.com/docs/workflows) · [Workflow Foundations | Vercel Academy](https://vercel.com/academy/workflow-foundations)
- **Partial Prerendering (PPR)** serves a cached static shell from the CDN and streams the personalised parts from a function into the same response — static-speed loads that still show per-user content like auth state. — [Partial Prerendering](https://vercel.com/docs/partial-prerendering)
- **`after()` from `next/server`**, on Next.js 15.1 or above, schedules work to run after the response is sent, replacing `waitUntil()` for side effects like logging so they never block rendering. — [Node.js](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package)
- **Next.js middleware on the Node.js runtime** — code that runs before a request reaches your page — via `experimental: { nodeMiddleware: true }` in `next.config.ts` plus `runtime: 'nodejs'` in the middleware file, which gives you full Node APIs and native modules there. — [Node.js](https://vercel.com/docs/functions/runtimes/node-js)
- **Agent Investigation from an alert**: open an alert in the dashboard and click 'Enable Auto Run' or 'Rerun' to have AI analyse the anomaly and show highlights instead of you reading logs. — [Alerts](https://vercel.com/docs/alerts)
- **The filesystem agent pattern** — lay hierarchical domain data out as files and give the agent bash tools like `grep` — gives precise retrieval with far less context stuffing than vector search or pasting everything into the prompt. — [Building Filesystem Agents | Vercel Academy](https://vercel.com/academy/filesystem-agents)
- **Vercel Drop** deploys a folder or `.zip` dragged onto `vercel.com/drop` with no Git and no CLI. Every drop creates a brand-new project and it cannot redeploy to an existing one, which makes it right for a one-off prototype and wrong for anything you'll iterate on. — [Deployments](https://vercel.com/docs/deployments) · [Vercel Drop](https://vercel.com/docs/drop)
- **Eve** is a beta, filesystem-first framework that compiles a directory of instructions and tools into a durable backend AI agent on Vercel Functions, streaming output and resuming state after cold starts or long pauses. — [eve](https://vercel.com/docs/eve)

<!-- /section: worth-adopting -->

<!-- section: courses -->

## Courses worth doing

- **Build Your Own AI Coding Agent Harness** — builds a coding-agent harness from scratch with the AI SDK, Vercel Sandbox and just-bash: the tool loop, tool design, system prompts, the sandbox abstraction, context pruning, subagent delegation, lifecycle management and extensibility. The closest thing here to explaining why the agents you direct behave as they do. — [Build Your Own AI Coding Agent Harness | Verc…](https://vercel.com/academy/build-ai-agent-harness)
- **Agent-Friendly APIs** — build a feedback API with the Next.js App Router, then build a Claude Code skill that documents it: what makes docs agent-friendly rather than developer-friendly, serving API docs as a markdown endpoint, and how skills work (`SKILL.md`, frontmatter, progressive disclosure). Assumes basic TypeScript, App Router familiarity, a Vercel account and Claude Code installed. — [Agent-Friendly APIs | Vercel Academy](https://vercel.com/academy/agent-friendly-apis)
- **Building Filesystem Agents** — an agent that uses bash tools and Vercel Sandbox to explore call transcripts and answer questions; the practical version of the filesystem pattern above. — [Building Filesystem Agents | Vercel Academy](https://vercel.com/academy/filesystem-agents)
- **Launch a Subscription Store with Vercel and Stripe** — Next.js 16, React 19, Supabase Auth and Stripe: authentication, payments and access control. The only course here that runs on your Supabase stack end to end. — [Launch a Subscription Store with Vercel and S…](https://vercel.com/academy/subscription-store)
- **Builders Guide to the AI SDK** — AI features with the AI SDK and Next.js: LLMs, prompting, extraction and streaming. — [Builders Guide to the AI SDK | Vercel Academy](https://vercel.com/academy/ai-sdk)
- **Building Agents with eve** — a bike-shop dispatcher agent from its first typed tool through to a deployed app behind Slack, a web dashboard, real auth and human approval. — [Building Agents with eve | Vercel Academy](https://vercel.com/academy/building-agents-with-eve)
- **Workflow Foundations** — the durable workflow model, including hooks that pause a workflow until an external event pings it. — [Workflow Foundations | Vercel Academy](https://vercel.com/academy/workflow-foundations)
- **Python on Vercel** — running FastAPI, Flask or Django alongside your frontend in one project and one domain. — [Python on Vercel | Vercel Academy](https://vercel.com/academy/python-on-vercel)
- **Creating an AI Summary App with Next.js** — text summarisation, structured output, caching and production patterns with the App Router and the AI SDK; a smaller build than the AI SDK guide. — [Creating an AI Summary App with Next.js | Ver…](https://vercel.com/academy/ai-summary-app-with-nextjs)
- **Next.js Foundations** — four sections, two production-ready apps (a site and a blog); the ground-up option if you want to understand the framework your budget app is built on. — [Next.js Foundations | Vercel Academy](https://vercel.com/academy/nextjs-foundations)
- **Build Visual Workflow Plugins on Vercel** — deploy a visual workflow builder and extend it with plugins for the APIs you use, learning Vercel Workflow fundamentals on the way. — [Build Visual Workflow Plugins on Vercel | Ver…](https://vercel.com/academy/visual-workflow-builder-on-vercel)
- **Microfrontends on Vercel** — independent frontend apps on Vercel's microfrontends platform; relevant only if you ever split a frontend into separately deployed pieces. — [Microfrontends on Vercel | Vercel Academy](https://vercel.com/academy/microfrontends-on-vercel)

<!-- /section: courses -->

<!-- section: recently-noted -->

## Recently noted (not yet filed)

*Nothing yet. The Sunday run files anything here that does not fit a section above.*

<!-- /section: recently-noted -->

<!-- section: what-changed -->

## What changed

- **2026-08-03** — first build, from 815 pages of official documentation and 21 academy course pages.
- **2026-08-03** — reviewer-checked rollback, caching, routing and automation-secret safety wording.

<!-- /section: what-changed -->
