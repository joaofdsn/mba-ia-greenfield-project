---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-21T19:18:46-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T22:05:55-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-21T22:06:42-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-21T19:18:46-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-21T19:18:46-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-21T19:18:46-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-21T19:18:46-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-21T19:18:46-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in `docs/project-plan.md` for this phase._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` — no subproject is named in the phase section; all capabilities are backend/infrastructure (storage, queue, worker, API), per the `_Subprojects in scope:_` note of `technical-decisions-phase-03-videos.md`.

**Deferred subprojects:** `next-frontend/` — no capability bullet of this phase describes a screen; the decisions doc records "no open decision" for the frontend, and its Cross-layer TDs (TD-02, TD-03, TD-08, TD-09) only fix the HTTP contract a later phase will consume.

**Sequencing notes:** Depende de: Fase 01, Fase 02.

**Neighbors (for boundary detection only):**

- **Phase 02:** Fase 02 — Cadastro, Login e Gerenciamento de Conta — "Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha."
- **Phase 04:** Fase 04 — Gerenciamento de Vídeos e Canal (Depende de: Fase 02, Fase 03) — "Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública."

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Message Queue Technology | decided | A (BullMQ on Redis) | bullmq@^6.x, ioredis@^6.x, @nestjs/bullmq@^11.x |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Cross-layer | Large File Upload Strategy (up to 10GB) | decided | A (Presigned S3 multipart, direct to storage) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Cross-layer | Upload Completion → Processing Trigger | decided | A (Explicit completion endpoint) | — |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | Video Worker Runtime Topology | decided | A (Separate container, same codebase, standalone context) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Media Processing Toolchain | decided | A (ffprobe/ffmpeg via child_process) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Worker Input Strategy for Large Files | decided | A (Presigned URL as FFmpeg input) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Object Storage Layout and Presigned URL Endpoint | decided | A (Single private bucket, UUID prefixes, internal + public endpoints) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Cross-layer | Unique Video URL Identifier | decided | B (Random base62 slug via node:crypto, UNIQUE + bounded retry) | — |
| phase-03-videos/TD-09 | technical-decisions-phase-03-videos.md | Cross-layer | Streaming and Download Delivery | decided | A (Authorize + 302 to presigned GET) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-10 | technical-decisions-phase-03-videos.md | Backend | Video Status Lifecycle and Failure Handling | decided | A (Single enum, guarded transitions, queue retries) | — |
| phase-03-videos/TD-11 | technical-decisions-phase-03-videos.md | Backend | Test Strategy for Storage, Queue and Worker | decided | A (Real Compose services + FFmpeg-generated fixtures) | — |
| phase-03-videos/TD-12 | technical-decisions-phase-03-videos.md | Backend | Configuration Keys for Storage, Queue and Video Limits | decided | B (Everything in env, three namespaces: storage, queue, videos) | — |
| phase-03-videos/TD-13 | technical-decisions-phase-03-videos.md | Cross-layer | Accepted Upload File Types | decided | A (Allowlist of declared MIME types at initiation + probe as the real gate) | — |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-07, phase-03-videos/TD-11, phase-03-videos/TD-12 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-04, phase-03-videos/TD-11, phase-03-videos/TD-12 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-10 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-06, phase-03-videos/TD-10, phase-03-videos/TD-11 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-06, phase-03-videos/TD-11 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-08 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-09 |
| Download do vídeo pelo usuário | phase-03-videos/TD-09 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** Option A (BullMQ on Redis) — it is the only option where every requirement of this phase (persistent jobs, bounded retries with backoff, a "retries exhausted" hook for the `failed` status, dedup by video id) is configuration instead of code, and it has an official NestJS module that fits the existing DI/config patterns (`forRootAsync` + `registerAs`). pg-boss is a legitimate leaner alternative (no new container, transactional enqueue), but it departs from the target architecture and puts queue polling on the main database; RabbitMQ would require re-implementing retry/backoff by hand.

**Libraries:** bullmq@^6.x, ioredis@^6.x, @nestjs/bullmq@^11.x

### phase-03-videos/TD-02

**Recommendation:** Option A (presigned S3 multipart) — it is the only option that satisfies both the 10GB limit and the "do not load the system" requirement while keeping resumability, because the API never touches the video bytes. tus offers a nicer client protocol but routes the full file through the API. Suggested parameters for the plan: maximum declared size **10 GiB** (validated at initiation and re-checked against the stored object size at completion), fixed part size **64 MiB** (≤ 160 parts for 10 GiB, far from S3's 10,000-part cap and above the 5 MiB minimum), presigned part URLs short-lived (e.g. 1 h) and re-issued on resume.

**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

**Revisions:**
- 2026-12-21 — Upload initiation payload fixed: the client sends the original filename, size and content type (plus an optional title); the draft's title defaults to the filename without extension and becomes editable in Phase 04. Rationale: resolves phase-03-videos validation AMB-3 (user choice: "Nome do arquivo vira título").

### phase-03-videos/TD-03

**Recommendation:** Option A (explicit completion endpoint) — it keeps the state machine (TD-10) and all validation inside the API, behaves identically on MinIO and S3, and gives the client immediate feedback. Bucket notifications would make the local stack and production diverge for no functional gain in this phase.

**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** Option A (separate container, same codebase, standalone context) — it delivers the isolation the diagram asks for while reusing the existing NestJS/TypeORM/config stack and keeping a single test and lint pipeline, which the project's Definition of Done requires to pass in full.

**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** Option A (direct CLI via `child_process`) — the only maintained path; the wrapper adds nothing worth an archived dependency. Suggested parameters for the plan: thumbnail taken at ~10% of the duration (clamped to the first seconds for very short videos, falling back to `0` when duration is unknown), JPEG output scaled to a fixed width (e.g. 1280 px, aspect preserved); metadata persisted as a JSON column alongside a dedicated `duration` column.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Option A (presigned URL input) — it reads only what FFmpeg needs, so processing cost stays roughly constant from 10MB to 10GB and the worker needs no large scratch disk. A full download (B) is the robust fallback, but it makes the worker's cost proportional to the file size for a task that only inspects headers and one frame.

**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

### phase-03-videos/TD-07

**Recommendation:** Option A (single private bucket, UUID-based prefixes, internal + public endpoints) — minimal infrastructure with no accidental exposure, and the dual-endpoint signing is what makes presigned upload/stream/download URLs work from outside the Compose network. Bucket creation should be part of the stack bootstrap (idempotent), so a fresh `docker compose up` is usable without manual steps.

**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

### phase-03-videos/TD-08

**Recommendation:** Option B (random base62 slug via `node:crypto`, UNIQUE + bounded retry) — short and non-guessable like the target UX, no extra dependency, and uniqueness enforced by PostgreSQL rather than by probability alone. Generated at draft creation, immutable afterwards.

**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** Option A (authorize + 302 to presigned GET) — streaming via HTTP range is provided by the object storage itself, the API stays out of the data path, and stream and download share one mechanism. Suggested policy for the plan: only `ready` videos are streamable/downloadable; URL expiry in the order of minutes to an hour; access is by the unguessable slug (TD-08) — owner/visibility rules beyond `ready` belong to Phase 04 (draft → publish, public/unlisted).

**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

**Revisions:**
- 2026-12-21 — Access policy fixed for Phase 03: stream and download are public (no authentication) for videos in `ready` status, addressed by the unguessable slug; non-`ready` videos answer as not available. Phase 04 adds the publication/visibility check on top. Rationale: resolves phase-03-videos validation AMB-1 (user choice: "Público pelo slug").

### phase-03-videos/TD-10

**Recommendation:** Option A (single enum with guarded transitions + queue-level retries) — it maps 1:1 to the lifecycle required by the phase, stays idempotent under at-least-once delivery, and reserves `failed` for real, persistent failures. Re-processing a `failed` video and cleanup of abandoned drafts are out of this phase's capabilities and should be recorded as follow-ups, not implemented.

**Libraries:** —

**Revisions:**
- 2026-12-21 — Scope of the enum clarified: `draft → processing → ready | failed` is the upload/processing lifecycle only; the editorial "rascunho → publicação" flow of Phase 04 must be modelled as a separate publication/visibility attribute, not as new values of this enum. Rationale: resolves phase-03-videos validation AMB-2 (user choice: "Manter draft, Fase 04 usa outro campo").

### phase-03-videos/TD-11

**Recommendation:** Option A (real Compose services + FFmpeg-generated fixtures) — it is the only option that tests the risky integration points for real, and it follows the pattern already used for PostgreSQL and Mailpit in Phases 01–02.

**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** Option B (everything in env, three namespaces) — it follows the convention already used for time-based limits in Phase 02 (`*_EXPIRATION_HOURS` in env with Joi defaults), keeps infrastructure (`storage`, `queue`) separate from the videos domain, and lets the test environment use the same validated keys; Joi bounds (e.g. part size ≥ 5 MiB, max size ≤ 10 GiB) close the misconfiguration risk.

**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** Option A (allowlist at initiation + probe as the real gate) — because the phase streams the original file without transcoding, accepting only containers that browsers can play progressively keeps `ready` meaning "playable"; the allowlist blocks mistakes before 10GB are transferred, and the probe remains the authoritative check against mislabelled files.

**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** Option A (`@nestjs/swagger`) — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Recommendation:** Option C (Ambos) — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Option B (Apenas em dev/staging) — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

_(informational-only; plan-validate does NOT fire issues based on unaddressed entries)_

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

From `testing-guide-nestjs-project` § 3 (Feature Implementation Checklist):

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — no unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Exception Filter | Unit + E2E |

The guide lists queue publishing and storage uploads among "service-to-external-system contracts" worth testing, and `BullModule.registerQueue()` among configured imports requiring a module compilation test. Per `phase-03-videos/TD-11`, storage, queue and worker tests run against the real Compose services (MinIO, Redis, FFmpeg), serially (`maxWorkers: 1`).
