# Supabase — your working guide

*Supabase · built 2026-08-02 from 31 pages of the official documentation*

> Everything here traces to a page in the official documentation, linked at the end of each line. Nothing was written from memory. It is kept up to date by the Sunday run, which edits one section at a time.

<!-- section: what-it-is -->

## What this is, in one minute

Supabase is a hosted Postgres database with services wrapped around it: authentication with hooks you write as Postgres functions that fire at sign-up or login, file storage with built-in resizing and compression, Realtime — live database-change events pushed to connected clients, off by default on new projects — and Edge Functions, small server-side functions deployed globally. You reach it three ways: client libraries inside your app, a CLI that runs the whole stack on your machine with its own dashboard at http://localhost:54323, and MCP (Model Context Protocol, a live connection between an AI agent and your real project) which lets an agent query data, run migrations and deploy Edge Functions against the project itself. Most of it can be self-hosted, but branching, managed backups, point-in-time recovery, advanced metrics beyond logs, analytics buckets, ETL and the platform management API exist only on the managed platform.

<!-- /section: what-it-is -->

<!-- section: daily-use -->

## Using it day to day

- **Use `.maybeSingle()` when a query may return zero or one row; use `.single()` only when exactly one row must exist.** Both return an object instead of a one-element array, so your agent stops writing `data[0]` everywhere. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`!inner` on a referenced table** — e.g. `orchestral_sections!inner(name)` — makes filters on a joined table actually filter the parent rows. Without it, filtering a referenced table just returns null for that relation and the parent rows come back anyway. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **The `count` option with `.range()` or `.limit()`** returns the total number of rows matching your filters, not the number in the current page, so pagination UI needs no second count query. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`.rollback()`** runs an insert or update inside a transaction, evaluates RLS (Row Level Security — per-row access rules enforced by Postgres) and triggers, returns the data that would have been saved, then discards it. Use it to validate a complicated write without leaving test rows behind. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`.throwOnError()`** makes a failed query reject the promise instead of returning an error object, so you get normal try/catch instead of an `if (error)` check on every call. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`npx supabase start`** brings up the local stack and puts a full dashboard at http://localhost:54323 for managing your local database and services. **`supabase functions serve`** runs Edge Functions locally in a runtime similar to production so you can iterate before deploying. — [Supabase - Local Development & CLI](https://supabase.com/docs/guides/local-development) · [Supabase - Edge Functions](https://supabase.com/docs/guides/functions)
- **`supabase stop --no-backup`** resets local development data and discards all Docker resources, so the next start is from a clean state with no leftovers. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`signOut()` defaults to `{ scope: 'global' }`** and signs the user out on every device they are signed in on; pass `{ scope: 'local' }` explicitly if a log-out button should only end the current session. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`remove_channel()` / `remove_all_channels()`** explicitly tear down Realtime subscriptions when you're done. Supabase attempts automatic cleanup 30 seconds after a client disconnects, but channels left open while still connected degrade performance as more clients subscribe. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt) · [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **`downloadStream()` instead of `download()`** (Dart SDK) streams bytes lazily rather than buffering a whole file into memory, which is what crashes mobile and web clients with out-of-memory errors on large files. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)

<!-- /section: daily-use -->

<!-- section: setup-and-config -->

## Setup and configuration

- **Use `@supabase/ssr`, not `@supabase/server`,** for cookie-based sessions in server-side-rendering frameworks like Next.js — the SSR package is built for that cookie lifecycle. — [Supabase Server SDK Reference](https://supabase.com/llms/server.txt)
- **`supabase gen types typescript --project-id <project-id> > database.types.ts`** generates TypeScript types straight from your schema (the same command also produces Go and Swift definitions, against a local or remote database). Passing the result into `createClient` gives autocomplete, catches inserts into generated columns, and types relation arrays correctly. In the generated file, the `Tables<'movies'>` shorthand replaces `Database['public']['Tables']['movies']['Row']`. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt) · [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`.overrideTypes<{ custom_field: string }>()`** merges a custom type into the generated one, or takes `{ merge: false }` as a second argument for a full replacement. It's the escape hatch for views or cross-schema functions the generator can't type perfectly — and it replaces the deprecated `.returns()` method. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **Projects return a maximum of 1,000 rows per query by default,** changeable in Project API Settings, though keeping it low is what stops an accidental or malicious request from pulling a massive payload. Anything larger needs `range()` pagination. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt) · [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **Realtime database-change listening is off by default on new projects,** and you turn it on per table by managing replication. Forget it and your listeners silently receive no events. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt) · [Supabase Reference (Kotlin)](https://supabase.com/llms/kotlin.txt)
- **`ALTER TABLE your_table REPLICA IDENTITY FULL;`** is required to get the previous row data in Realtime update and delete payloads. Without it the database only sends the new record state. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt) · [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **"Default privileges for new entities"** in Data API integration settings automatically grants access to new tables and functions in the `public` schema. That expands access, so enable it only after verifying the intended roles, RLS and policies instead of treating it as a convenience default. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **In Deno Edge Functions, import the client as `import { createClient } from 'npm:@supabase/supabase-js@2'`** so the correct isomorphic package loads in that runtime. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **Design Edge Functions as short-lived, idempotent operations** — cold starts (a delay while a dormant function boots) are possible, and heavy long-running jobs belong in background workers or they time out. — [Supabase - Edge Functions](https://supabase.com/docs/guides/functions)
- **Deploys include database migrations in your `supabase/` directory plus Edge Functions and storage buckets declared in `supabase/config.toml`,** and ignore other local configuration files by default — which is why local API or Auth settings don't show up in the deployed project. — [Supabase - Deployment & Branching](https://supabase.com/docs/guides/deployment)
- **Email links and one-time passwords expire after 24 hours by default,** so a user clicking an older sign-in link fails to authenticate. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **To send a one-time code instead of a magic link,** edit the magic link email template to use `{{.Token }}` in place of `{{.ConfirmationURL }}`. The two share the same implementation; the template decides which the user gets. — [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)
- **Refresh token rotation is on by default** to prevent replay attacks; `REFRESH_TOKEN_REUSE_INTERVAL` sets a short window in which the same token can be reused, which keeps users from being locked out when offline or concurrent requests refresh twice. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **`purgeCache()` and `purgeBucketCache()`** require the secret `service_role` key — calls with the anon key or a user JWT are rejected. On self-hosted storage, also enable the `purgeCache` feature; keep that key server-side so users do not keep seeing stale files after a replacement. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt) · [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **GraphQL introspection is disabled by default from pg_graphql 1.6.0** and must be enabled per schema with `comment on schema public is e'@graphql({"introspection": true})';` — GraphiQL and other schema explorers won't work until you do. — [Supabase - GraphQL](https://supabase.com/docs/guides/graphql)
- **`supabase start -x gotrue,imgproxy`** excludes services you don't need. Starting everything needs at least 7GB of RAM, so the flag is what keeps the local stack usable on a constrained machine. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`{ tracePropagation: true }`** in the client options carries active OpenTelemetry trace context (a standard for tracking a request across services) into outgoing database requests, linking your app's spans to the database operations. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **Specifying a region when invoking an Edge Function** sets both the `x-region` header and the `forceFunctionRegion` query parameter to route the call. — [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)

<!-- /section: setup-and-config -->

<!-- section: extending -->

## Extending it

- **The Supabase MCP server** gives an agent a live connection to your actual project — querying data, running migrations, deploying Edge Functions — rather than only writing code for you to run. — [Supabase - AI Tools](https://supabase.com/docs/guides/ai-tools)
- **A Supabase Plugin** is one install that bundles the MCP server and the Agent Skills together for a specific agent, so the connection and the instructions arrive in a single step. — [Supabase - AI Tools](https://supabase.com/docs/guides/ai-tools)
- **Agent Skills** are portable, on-demand instructions an agent loads when it needs Supabase- or Postgres-specific procedural knowledge. They need no live connection and work across different agents. — [Supabase - AI Tools](https://supabase.com/docs/guides/ai-tools)
- **Auth Hooks** customise authentication with Postgres functions at key lifecycle points, letting you run your own logic or validation exactly when a user signs up or logs in. — [Supabase - Auth](https://supabase.com/docs/guides/auth)

<!-- /section: extending -->

<!-- section: automation -->

## Running it without you

- **`SUPABASE_ACCESS_TOKEN`** as an environment variable skips the interactive `supabase login`, which is what otherwise blocks an unattended agent or CI runner from authenticating against the Management API. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`SUPABASE_DB_PASSWORD`** stops `supabase link`, `db dump`, `db push` and `db pull` from hanging forever on a password prompt in an unattended run. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`supabase db lint --fail-on error`** (or `--fail-on warning`) makes the schema check return a non-zero exit code when it finds problems, so a bad migration fails the pipeline instead of deploying. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`channel.httpSend(event, payload)`** sends a Realtime broadcast over REST without establishing or waiting for a WebSocket connection — more reliable in ephemeral serverless environments where a socket may not survive. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **On non-browser platforms (React Native, Electron)** you manage session auto-refresh yourself with `supabase.auth.startAutoRefresh()` and `stopAutoRefresh()` tied to app visibility, which avoids background network requests while the app is minimised. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)

<!-- /section: automation -->

<!-- section: safety -->

## Permissions, safety and what it can touch

- **Never trust `getSession()` on the server.** It reads straight from storage such as cookies, which can be spoofed. `getUser()` makes a network request to the Auth server to validate the JWT (the signed token proving who the user is), and that's the one to base authorization on. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt) · [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **`get_claims()`** verifies JWT claims against the cached `/.well-known/jwks.json` endpoint and responds significantly faster than `get_user()` because it doesn't call the Auth server for each token. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **`createAdminClient()`** builds a stateless, per-request client that authenticates with a secret key and bypasses all Row Level Security — full access to all data, for administrative server-side work only. — [Supabase Server SDK Reference](https://supabase.com/llms/server.txt)
- **With RLS on, `delete()` only removes rows visible through your `SELECT` policies,** and the default is that no rows are visible. Without at least one `SELECT` or `ALL` policy, filtered deletes silently do nothing. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt) · [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)
- **RLS is not applied to delete statements in Realtime.** With RLS and full replica identity enabled, only the primary key is sent — so primary keys of deleted private records can reach clients if you're not expecting it. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **`.maxAffected(5)`** (PostgREST 13+; PATCH and DELETE only) caps how many rows an update or delete may change; if the query would exceed the limit it fails and nothing is modified. This is the guard against a missing filter wiping a table. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **`deleteUser()` defaults `shouldSoftDelete` to false, which permanently removes the user.** Permanent deletion breaks foreign key constraints when that user owns existing records; pass `shouldSoftDelete: true` to mark them deleted while keeping the record and associated data. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **`.explain()` is disabled by default** and should only be enabled in testing environments — an execution plan reveals sensitive information about your database structure to an attacker. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt) · [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)
- **Calling `sign_up()` for an existing confirmed user, with both "Confirm email" and "Confirm phone" enabled, returns an obfuscated fake user object** so the response doesn't reveal who is already registered. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **Passing multiple modes to `verifyCredentials` (e.g. `auth: ['user', 'publishable']`) only falls through to the next mode when a credential is entirely missing.** A JWT that is present but invalid throws `InvalidCredentialsError` immediately. — [Supabase Server SDK Reference](https://supabase.com/llms/server.txt)

<!-- /section: safety -->

<!-- section: cost -->

## Cost, limits and models

- **Free-tier projects pause automatically after 1 week of inactivity, and you may have at most 2 active free projects.** A project your agent deploys to that gets no traffic stops responding after seven days. — [Supabase Pricing](https://supabase.com/pricing)
- **On Pro, compute is billed per project.** The plan covers the platform and includes $10/month of compute credits — enough for one Micro instance — and every additional project in the organization adds its own compute cost on top of the $25/month. — [Supabase Pricing](https://supabase.com/pricing)
- **Pro defaults to a hard spend cap.** Overages are blocked unless you explicitly toggle the cap off, so an app that exceeds its monthly quotas abruptly stops working rather than scaling your bill. — [Supabase Pricing](https://supabase.com/pricing)
- **Cron jobs: no more than 8 running concurrently, and no single job longer than 10 minutes** is the recommendation for performance; past that, jobs fail or the database degrades. — [Supabase - Cron](https://supabase.com/docs/guides/cron)

<!-- /section: cost -->

<!-- section: troubleshooting -->

## When it goes wrong

- **Never name a column `apikey`.** It's a reserved keyword on the hosted platform — the API gateway plucks it out for authentication, breaking queries that rely on it. — [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt) · [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **Edge Function responses are parsed as text unless the function sends a matching `Content-Type` header** such as `application/json`. A missing header is why you get a raw string where you expected an object. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **Storage `.list()` returns folder entries with null `id`, `updated_at`, `created_at`, `last_accessed_at` and `metadata`** — only files populate those, so UI code that assumes them crashes on folders. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt) · [Supabase Reference (Kotlin)](https://supabase.com/llms/kotlin.txt)
- **`supabase db diff` is known to fail** when the schema contains publication changes, storage bucket changes, or views with `security_invoker` — worth recognising before you go debugging the shadow-database tooling. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`supabase migration squash` drops all data manipulation statements** — inserts, updates, deletes, cron jobs, storage buckets and encrypted vault secrets must be re-added by hand, or the database silently loses that seed data and configuration. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`supabase migration repair <version> --status reverted` (or `--status applied`)** inserts or deletes records in the remote migration history table, fixing the case where your local `supabase/migrations` directory has drifted from what the remote thinks is applied. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`supabase functions serve --inspect-mode brk`** starts Edge Functions locally with a breakpoint on the first line, so you can step through the code in Chrome DevTools via the v8 inspector. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`supabase inspect db locks`** finds exclusive locks; inspect the owner, then try `SELECT pg_cancel_backend(PID);` before using `SELECT pg_terminate_backend(PID);` only with explicit approval. Long-running queries holding exclusive locks are what makes other operations and DDL hang, but termination can also kill someone else's work. — [Supabase CLI Reference](https://supabase.com/llms/cli.txt)
- **`explain(analyze=True, verbose=True)`** on any query, including writes, returns the Postgres execution plan for diagnosing a slow one — once enabled on the project. — [Supabase Reference (Python)](https://supabase.com/llms/python.txt)
- **`supabase.auth.dispose()`** in a cleanup hook, when a client is being replaced before its JS realm is destroyed (React Strict Mode, hot module reload), stops the auto-refresh interval and removes cross-tab listeners. Skip it and abandoned clients keep refreshing in the background. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **A Storage bucket with objects in it cannot be deleted** — call `empty()` on it first, or the delete fails. — [Supabase Reference (Kotlin)](https://supabase.com/llms/kotlin.txt)
- **`insert()` makes a select to return the full record by default** (Kotlin SDK); if RLS causes permission errors on insert, set the `returning` param to `Returning.MINIMAL`. — [Supabase Reference (Kotlin)](https://supabase.com/llms/kotlin.txt)
- **In v2 of the Dart SDK, `Supabase.initialize()` returns immediately from local storage without guaranteeing a valid session** — check the `isExpired` getter yourself, or you hit network failures right after startup when the token expired while the app was closed. — [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **The JWKS cache used for JWT claims verification is global across clients with a 10-minute TTL** (Swift SDK), which explains transient validation failures around key rotation. — [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)
- **In Slack, `/feed subscribe https://status.supabase.com/history.atom`** delivers platform outage updates through Slack's built-in RSS support. — [Supabase - Supabase Platform](https://supabase.com/docs/guides/platform)

<!-- /section: troubleshooting -->

<!-- section: worth-adopting -->

## Worth adopting (you're not using this yet)

- **`.stripNulls()`** omits null-valued properties from returned JSON entirely (requires PostgREST 11.2.0 or later) — meaningfully smaller payloads when a table has many empty columns, which is common in budget/transaction schemas. — [Supabase JavaScript reference bundle](https://supabase.com/llms/js.txt)
- **Built-in image transformation in Storage** resizes, compresses and transforms media on the fly, replacing a separate image service or frontend resizing logic. — [Supabase - Storage](https://supabase.com/docs/guides/storage)
- **Analytics buckets** store data in Apache Iceberg tables (a table format for large analytical datasets) and are queryable directly from Postgres through foreign tables with partitioning, or managed with an Iceberg REST Catalog client via `analyticsCatalog()`. They keep historical or log-shaped data out of your transactional database. — [Supabase - Storage](https://supabase.com/docs/guides/storage) · [Supabase Reference (Dart)](https://supabase.com/llms/dart.txt)
- **Passkey (WebAuthn) sign-in is experimental**: it requires opting in with `@_spi(Experimental) import Supabase` in the Swift SDK and must be enabled in the Dashboard under Authentication → Passkeys, and the API may change in future releases. It gets you passwordless login, with that instability attached. — [Supabase Reference (Swift)](https://supabase.com/llms/swift.txt)

<!-- /section: worth-adopting -->

<!-- section: recently-noted -->

## Recently noted (not yet filed)

*Nothing yet. The Sunday run files anything here that does not fit a section above.*

<!-- /section: recently-noted -->

<!-- section: what-changed -->

## What changed

- **2026-08-02** — first build, from 31 pages of official documentation.
- **2026-08-03** — reviewer-checked query cardinality, privilege, cache, write-limit and lock-safety wording.

<!-- /section: what-changed -->
