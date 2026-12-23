# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG` (the service also has a Compose healthcheck → `healthy`)
- **MinIO:** `curl -s -o /dev/null -w '%{http_code}' http://localhost:9000/minio/health/live` — expect `200`. The `cgr.dev/chainguard/minio` image is distroless (no shell), so it has no Compose healthcheck and shows `Up`, not `healthy`; `StorageService` retries the bucket bootstrap while MinIO starts.
- **Video worker:** `docker compose logs video-worker` — expect `Video worker started`. The `video-worker` service is infrastructure for the upload flow: it starts with `docker compose up -d` (unlike the API dev server). It has `restart: unless-stopped`: on a fresh clone it keeps restarting until `npm install` has populated `node_modules`, then stays up.

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — SMTP sink, ports `1025` (SMTP) / `8025` (web UI)
- `minio` — S3-compatible object storage, ports `9000` (S3 API) / `9001` (console), credentials `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, single private bucket `S3_BUCKET` (created automatically)
- `redis` — Redis 7 (AOF on), port `6379`, broker of the BullMQ `video-processing` queue
- `video-worker` — same image and code as the API (FFmpeg included) running `npm run start:worker:dev`; consumes the `video-processing` queue

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Video worker (builds into dist-worker/)
npm run start:worker:dev                 # Video worker in watch mode (what the video-worker service runs)
npm run migration:run                    # Apply pending migrations
npm run openapi:export                   # Regenerate openapi.json

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (serial via maxWorkers: 1)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database, so test files **must** run one at a time. Both Jest configs (`package.json` → `jest` and `test/jest-e2e.json`) set `"maxWorkers": 1`, so the plain commands are already serial (`--runInBand` is still fine to pass):

```bash
docker compose exec nestjs-api npm test
docker compose exec nestjs-api npm run test:e2e
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `setupFiles` also runs `src/test/jest-setup-env.ts`, which sets `QUEUE_PREFIX=streamtube-test`: test jobs live under their own Redis prefix, so the running `video-worker` container never consumes them.
- `testTimeout: 30000` in both configs — integration/e2e suites boot Nest and talk to Postgres, MinIO, Redis and FFmpeg.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module
- Shared infrastructure modules: `DatabaseModule` (`src/database/database.module.ts`, TypeORM connection) and `QueueRootModule` (`src/queue/queue-root.module.ts`, BullMQ/Redis connection) are imported by both `AppModule` and `WorkerModule`

### Videos (upload and processing)

Two processes share the same code base:

- **API** (`src/main.ts` → `AppModule`): `VideosModule` (`src/videos/`) — controller, `VideosService`, and the queue **producer** (`VideoProcessingQueueModule`). It never registers a queue consumer.
- **Worker** (`src/worker.ts` → `WorkerModule`, `src/worker/worker.module.ts`): a Nest application context without HTTP layer that imports `VideoProcessingModule` (`src/videos/processing/`) — `FfmpegRunner`, `MediaProbeService` (ffprobe), `ThumbnailService` (ffmpeg), `VideoProcessingService` and the BullMQ `VideoProcessingProcessor`. It builds with `tsconfig.worker.json` into `dist-worker/` so it never deletes the API's `dist/`.

Endpoints (`VideosController`):

| Method | Route | Auth | Purpose |
|---|---|---|---|
| POST | `/videos` | JWT | Creates the `draft` row (slug, default title = file name without extension) and a multipart upload; returns one presigned `UploadPart` URL per part. Bytes go straight to the storage. |
| GET | `/videos/:id` | Owner | Video details and status (`thumbnailUrl` presigned when ready) |
| GET | `/videos/:id/upload` | Owner | Resume: parts already stored + presigned URLs for the missing ones |
| POST | `/videos/:id/upload/complete` | Owner | Checks parts/size against the storage, completes the multipart upload, `draft → processing`, enqueues `process-video` → `202` |
| GET | `/videos/:slug/stream` | `@Public()` | `302` to a presigned GET (Range → `206`); only `ready` videos |
| GET | `/videos/:slug/download` | `@Public()` | `302` to a presigned GET with `Content-Disposition: attachment` |

Non-owners get `404 VIDEO_NOT_FOUND`. Error codes (`src/videos/videos.exceptions.ts`): `VIDEO_TOO_LARGE` 413, `UNSUPPORTED_VIDEO_TYPE` 415, `VIDEO_NOT_FOUND` 404, `UPLOAD_NOT_IN_PROGRESS` 409, `UPLOAD_INCOMPLETE` 400, `VIDEO_NOT_READY` 409.

Status lifecycle (`src/videos/enums/video-status.enum.ts`): `draft → processing → ready | failed`. Every transition is a conditional `UPDATE … WHERE status = '<from>'`, so redelivered jobs are no-ops.

Queue: BullMQ queue `video-processing`, job `process-video` with payload `{ videoId }` and `jobId = videoId` (dedup); `attempts = VIDEO_PROCESSING_ATTEMPTS`, exponential backoff of 5 s. The worker probes the file, stores `thumbnails/<id>.jpg` (frame at 10% of the duration, 1280 px wide) and marks the video `ready`. A file without a decodable video stream fails at once (`UnrecoverableError`); other errors are retried and only the last attempt marks the video `failed` with `failure_reason`.

Storage (`StorageModule`, `src/storage/`): the only module talking to S3/MinIO. One private bucket (`S3_BUCKET`), keys `videos/<id>/original` and `thumbnails/<id>.jpg`. Two S3 clients: the **internal** one (`S3_ENDPOINT=http://minio:9000`) for server-side calls and for the FFmpeg input URL, and the **public** one (`S3_PUBLIC_ENDPOINT=http://localhost:9000`) used only to sign URLs handed to clients. Tests reach public URLs from inside the container with `src/test/presigned-request.ts` (connects to `S3_ENDPOINT`, keeps the signed `Host` header).

Environment keys (validated in `src/config/env.validation.ts`, documented in `.env.example`):

- `storage` namespace: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`
- `queue` namespace: `REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`
- `videos` namespace: `VIDEO_MAX_UPLOAD_BYTES` (≤ 10 GiB), `VIDEO_UPLOAD_PART_SIZE_BYTES` (≥ 5 MiB), `VIDEO_UPLOAD_URL_TTL_SECONDS`, `VIDEO_PLAYBACK_URL_TTL_SECONDS`, `VIDEO_PROCESSING_ATTEMPTS`

Test helpers: `src/test/video-fixtures.ts` generates short mp4/webm/audio-only/non-media files with FFmpeg (no binary fixtures in the repo); `test/utils/e2e-app.ts` boots the app with the `main.ts` globals and a 5 MiB part size. `test/videos-flow.e2e-spec.ts` runs the API and a `WorkerModule` context in the same process.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings. Test files (`*.spec.ts`, `*.integration-spec.ts`, `*.e2e-spec.ts`) turn off `no-unsafe-*` and `unbound-method` (Jest/supertest APIs are typed `any`); production code keeps them

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
