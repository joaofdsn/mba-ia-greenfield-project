---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-21
scope_description: "Backend foundation for video upload and processing: queue technology, direct-to-storage 10GB upload, processing trigger, worker topology, FFmpeg toolchain and input strategy, storage layout, unique video URL, streaming/download delivery, status lifecycle and test strategy for the new infrastructure."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the videos module (entity, migration, upload/stream/download endpoints), the storage and queue integrations, the video worker entrypoint and the new Compose services (object storage, queue broker, worker).
- `next-frontend/` — no open decision in this document: the video UI is explicitly out of the phase's delivery scope (backend-only challenge). The Cross-layer TDs below (TD-02, TD-03, TD-08, TD-09) fix the HTTP contract the frontend will consume in a later phase, so no frontend-side choice is left open here.

Inherited constraints (not reopened): `@nestjs/config` + namespaced `registerAs` configs validated by Joi (phase-01 TD-01..TD-03); global JWT guard with `@Public()` opt-out, custom domain exception filter and `class-validator` DTOs (phase-02 TD-02, TD-06, TD-07); PostgreSQL + TypeORM migrations; object storage is S3-compatible (MinIO locally, S3 in production) per `docs/diagrams/software-arch.mermaid`.

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram reserves a "Message Queue (TBD)" container between the API and the Video Worker. The API publishes one job per uploaded video; the worker consumes it, runs FFmpeg and updates the database. The queue must survive worker crashes (job not lost), support bounded retries with delay, and expose a "retries exhausted" signal so the video can be marked as failed (see TD-10). This is the main stack decision of the phase.

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq` + `bullmq`)
- Redis-backed job queue. The API injects a `Queue` (`@InjectQueue`) and calls `add()`; the worker declares a `@Processor` class extending `WorkerHost`. Jobs carry `attempts` and `backoff` options; a `failed` event fires once retries are exhausted.
- **Pros:** Official NestJS integration (`BullModule.forRootAsync` / `registerQueue`) documented on docs.nestjs.com. Retries, exponential backoff, job-id deduplication (`jobId`) and completed/failed retention are built-in options — no hand-written retry plumbing. Matches the diagram's dedicated queue container. Redis is a small, single-binary Compose service.
- **Cons:** Adds Redis as new infrastructure (persistence must be configured, e.g. AOF, so queued jobs survive a Redis restart). Job state lives outside PostgreSQL, so "job enqueued" and "status = processing" are two separate writes (mitigated by TD-10's idempotent transitions).

### Option B: RabbitMQ (`@nestjs/microservices` RMQ transport)
- AMQP broker. The API emits an event through a `ClientProxy`; the worker is a Nest microservice consuming the queue with manual acknowledgement (`noAck: false`).
- **Pros:** Mature broker with strong delivery semantics, routing (exchanges) and dead-letter queues. Language-agnostic — a future non-Node worker could consume the same queue.
- **Cons:** The Nest RMQ transport ships no retry/backoff policy: the official NestJS RabbitMQ tutorial implements retries, delayed redelivery and dead-lettering in a custom interceptor (attempt counter in headers, re-publish, confirm). That is significant bespoke code for a single job type. Heavier broker to operate (management plugin, Erlang runtime).

### Option C: pg-boss (PostgreSQL-backed queue)
- Job queue stored in a dedicated schema of the existing PostgreSQL database. `send()` enqueues with `retryLimit` / `retryDelay` / `retryBackoff`; `work()` registers a polling handler.
- **Pros:** No new infrastructure — reuses the `db` service. Enqueue can share the same database transaction as the status update (exactly-once hand-off between "video processing" and "job queued").
- **Cons:** Collapses the diagram's separate queue container into the database, so the main OLTP database also absorbs queue polling load. Polling-based delivery (interval latency) instead of push. No first-party NestJS module — the integration (lifecycle, DI, shutdown) is hand-rolled.

**Recommendation:** **Option A (BullMQ on Redis)** — it is the only option where every requirement of this phase (persistent jobs, bounded retries with backoff, a "retries exhausted" hook for the `failed` status, dedup by video id) is configuration instead of code, and it has an official NestJS module that fits the existing DI/config patterns (`forRootAsync` + `registerAs`). pg-boss is a legitimate leaner alternative (no new container, transactional enqueue), but it departs from the target architecture and puts queue polling on the main database; RabbitMQ would require re-implementing retry/backoff by hand.

**Decision:** A (BullMQ on Redis)
**Libraries:** bullmq@^6.x, ioredis@^6.x, @nestjs/bullmq@^11.x

---

## TD-02: Large File Upload Strategy (up to 10GB)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Files up to 10GB must be uploaded without tying up the API, and `docs/project-plan.md` (Pontos de Atenção) asks that an interrupted upload can be **resumed** after a connection failure. The chosen protocol defines the handshake the frontend will implement and how many bytes, if any, cross the NestJS process. Cross-layer: the backend issues/validates the upload session; the client performs the transfer.

**Options:**

### Option A: Direct-to-storage S3 multipart upload with presigned part URLs
- The API starts an S3 multipart upload (`CreateMultipartUpload`), splits the declared size into fixed-size parts and returns one presigned `UploadPart` URL per part. The client PUTs each part straight to the object storage, collecting the returned ETags, and finally asks the API to complete. To resume, the client asks the API for the parts already stored (`ListParts`) plus fresh URLs for the missing ones.
- **Pros:** Zero video bytes pass through the API — it only signs URLs, so a 10GB upload costs the API a handful of small requests. Resumable by design (parts are independent; already-stored parts are listed, not re-sent). Parts can be uploaded in parallel. Works unchanged on MinIO and AWS S3. Uses only `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`.
- **Cons:** The client must implement chunking, ETag collection and the resume handshake. Presigned URLs must be signed against a host the client can reach (see TD-07). Abandoned uploads leave orphan parts in storage until aborted (needs an abort path and/or a bucket lifecycle rule).

### Option B: tus resumable protocol served by the API (`@tus/server` + `@tus/s3-store`)
- The API mounts a tus endpoint; the client uses a tus client (`tus-js-client`) which sends `PATCH` requests with chunks; `@tus/s3-store` forwards them to S3 as multipart parts.
- **Pros:** Open, standardized resumable protocol with ready-made clients (offset negotiation, retries). Server-side hooks (`onUploadCreate`, `onUploadFinish`) give a natural place to create the draft and enqueue processing.
- **Cons:** Every byte of the 10GB flows through the NestJS process (request body → S3), which is exactly the load the capability asks to avoid; the API must be scaled for bandwidth and long-lived connections. Needs a shared locker/metadata cache when the API runs with more than one instance.

### Option C: Single presigned PUT
- The API returns one presigned `PutObject` URL; the client uploads the whole file in a single request.
- **Pros:** Simplest possible handshake; no bytes through the API.
- **Cons:** S3 limits a single PUT to 5GB, so 10GB files are impossible. No resume: a dropped connection at 9GB restarts from zero. Excluded by the 10GB requirement; listed only as the baseline.

**Recommendation:** **Option A (presigned S3 multipart)** — it is the only option that satisfies both the 10GB limit and the "do not load the system" requirement while keeping resumability, because the API never touches the video bytes. tus offers a nicer client protocol but routes the full file through the API. Suggested parameters for the plan: maximum declared size **10 GiB** (validated at initiation and re-checked against the stored object size at completion), fixed part size **64 MiB** (≤ 160 parts for 10 GiB, far from S3's 10,000-part cap and above the 5 MiB minimum), presigned part URLs short-lived (e.g. 1 h) and re-issued on resume.

**Decision:** A (Presigned S3 multipart, direct to storage)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

**Revisions:**
- 2026-12-21 — Upload initiation payload fixed: the client sends the original filename, size and content type (plus an optional title); the draft's title defaults to the filename without extension and becomes editable in Phase 04. Rationale: resolves phase-03-videos validation AMB-3 (user choice: "Nome do arquivo vira título").

---

## TD-03: Upload Completion → Processing Trigger

**Scope:** Cross-layer

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** With a direct-to-storage upload (TD-02), the API does not see the bytes arrive, so something must detect "upload finished" and start processing. This choice defines who finalizes the multipart upload, where the size/ownership checks run, and how the frontend learns that processing started. Depends on TD-01 and TD-02.

**Options:**

### Option A: Explicit "complete" call from the client to the API
- After the last part, the client calls a completion endpoint with the part list (number + ETag). The API completes the multipart upload, verifies the stored object (size within limit), moves the video from `draft` to `processing` and enqueues the job.
- **Pros:** One place owns validation and the state transition; the client gets a synchronous answer (video is now `processing`). Fully portable between MinIO and AWS S3 — no storage-side configuration. Easy to test end-to-end with plain HTTP.
- **Cons:** If the client never calls "complete" (tab closed after the last part), the upload stays in `draft` until the client resumes — acceptable, since an incomplete multipart upload is not a playable object anyway.

### Option B: Storage bucket notifications
- Configure the bucket to emit `s3:ObjectCreated:CompleteMultipartUpload` events; the client completes the multipart upload directly against storage, and a consumer turns the event into a processing job.
- **Pros:** The trigger fires even if the client disappears right after completing. No completion endpoint in the API.
- **Cons:** Not portable: MinIO publishes to Redis/AMQP targets, while AWS S3 publishes to SQS/SNS/Lambda — the dev and prod paths would differ. Requires extra bootstrap (`mc event add`) in Compose. Validation (size, ownership) moves to an asynchronous consumer, and the client has no synchronous confirmation.

### Option C: Worker polling the storage
- The worker periodically lists in-progress drafts and checks whether their object exists.
- **Pros:** No completion endpoint and no storage configuration.
- **Cons:** Latency equal to the polling interval, constant load on DB and storage, and the multipart upload still needs someone to complete it. Clearly inferior to A and B.

**Recommendation:** **Option A (explicit completion endpoint)** — it keeps the state machine (TD-10) and all validation inside the API, behaves identically on MinIO and S3, and gives the client immediate feedback. Bucket notifications would make the local stack and production diverge for no functional gain in this phase.

**Decision:** A (Explicit completion endpoint)

---

## TD-04: Video Worker Runtime Topology

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The diagram shows a separate "Video Worker (FFmpeg)" container. FFmpeg work is CPU- and I/O-heavy and must not degrade API latency. The worker needs the same entities, config and storage client as the API. This decides where the consumer code lives and how it is started in Compose.

**Options:**

### Option A: Separate container, same NestJS codebase, standalone application context
- A second entrypoint (e.g. `worker.ts`) boots a Nest application context (`NestFactory.createApplicationContext`) with only the modules the worker needs (config, TypeORM, storage, queue consumer). Compose runs the same project with a different command, in an image that includes FFmpeg.
- **Pros:** Process isolation — FFmpeg CPU spikes never hit the API process; worker can be scaled independently. Reuses entities, repositories, config namespaces and the test infrastructure (one `package.json`, one lint/tsc/test pipeline). Matches the diagram.
- **Cons:** Module wiring must keep the HTTP-only pieces (controllers, guards) out of the worker context. One more Compose service and an image variant with FFmpeg.

### Option B: Processor inside the API process
- Register the queue consumer as a provider of the API's own module tree.
- **Pros:** Simplest — no second entrypoint or container.
- **Cons:** FFmpeg runs on the same machine/process that serves HTTP, defeating "sem impacto na performance". Contradicts the diagram's separate worker. API and worker cannot scale independently.

### Option C: Independent worker subproject
- A new folder with its own `package.json` and code base (possibly another language), sharing only the queue and database.
- **Pros:** Total decoupling; free choice of runtime.
- **Cons:** Duplicates the entity model, config validation and DB access; a second toolchain to keep green under the Definition of Done. Not justified for a single job type.

**Recommendation:** **Option A (separate container, same codebase, standalone context)** — it delivers the isolation the diagram asks for while reusing the existing NestJS/TypeORM/config stack and keeping a single test and lint pipeline, which the project's Definition of Done requires to pass in full.

**Decision:** A (Separate container, same codebase, standalone context)

---

## TD-05: Media Processing Toolchain (metadata and thumbnail)

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker must read duration and technical metadata (container format, codecs, resolution, bitrate) and extract one frame as a thumbnail. FFmpeg is fixed by the architecture; the open choice is how Node.js drives it. Depends on TD-04.

**Options:**

### Option A: `ffprobe` / `ffmpeg` binaries invoked directly via `node:child_process`
- Install FFmpeg in the worker image; run `ffprobe -v error -print_format json -show_format -show_streams <input>` and parse the JSON; run `ffmpeg -ss <t> -i <input> -frames:v 1 ...` to produce a JPEG.
- **Pros:** No wrapper dependency; arguments are explicit and match FFmpeg's official documentation one-to-one. `ffprobe`'s JSON output can be typed with a small interface. Easy to unit-test the argument building and parsing separately from the binary.
- **Cons:** Process spawning, exit-code and stderr handling are written by hand (small, but ours to maintain).

### Option B: `fluent-ffmpeg` wrapper
- Fluent JS API over the same binaries (`ffprobe()`, `screenshots()`).
- **Pros:** Familiar API, many community examples.
- **Cons:** Officially deprecated — its README states it is no longer maintained, read-only, and "no longer works properly with recent ffmpeg versions". Adopting an unmaintained dependency in a greenfield phase is a liability.

**Recommendation:** **Option A (direct CLI via `child_process`)** — the only maintained path; the wrapper adds nothing worth an archived dependency. Suggested parameters for the plan: thumbnail taken at ~10% of the duration (clamped to the first seconds for very short videos, falling back to `0` when duration is unknown), JPEG output scaled to a fixed width (e.g. 1280 px, aspect preserved); metadata persisted as a JSON column alongside a dedicated `duration` column.

**Decision:** A (ffprobe/ffmpeg via child_process)

---

## TD-06: Worker Input Strategy for Large Files

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The source object can be 10GB. Extracting metadata and one frame only needs the container header/index and a small region near the thumbnail timestamp, not the whole file. How FFmpeg reaches the object drives worker disk usage and processing time. Depends on TD-05 and TD-07.

**Options:**

### Option A: Pass a short-lived presigned GET URL as the FFmpeg input
- The worker presigns a GET for the original object (internal storage endpoint) and hands the URL to `ffprobe`/`ffmpeg`. FFmpeg's HTTP input issues byte-range requests and seeks, so it reads only the parts it needs.
- **Pros:** No local copy of the video — constant, small disk usage regardless of size. Fast: reading the index plus one seek is typically a few MB even for very large files. Same code path for MinIO and S3.
- **Cons:** Depends on the storage honoring `Range` (S3/MinIO do). Files whose index sits at the end (non-"faststart" MP4) need an extra range request, still far from a full download.

### Option B: Download the object to a temporary file, then process
- Stream `GetObject` to a temp file and run FFmpeg on the local path.
- **Pros:** Local file access is the most robust input for any container format.
- **Cons:** Worker needs free disk equal to the largest video (10GB) per concurrent job and spends the full transfer time before doing any work. Temp-file cleanup becomes a failure mode.

### Option C: Pipe the `GetObject` stream into FFmpeg's stdin
- **Pros:** No disk usage.
- **Cons:** Pipes are not seekable: FFmpeg must read sequentially up to the thumbnail timestamp, and MP4 files with the index at the end cannot be probed at all. Unreliable for the target formats.

**Recommendation:** **Option A (presigned URL input)** — it reads only what FFmpeg needs, so processing cost stays roughly constant from 10MB to 10GB and the worker needs no large scratch disk. A full download (B) is the robust fallback, but it makes the worker's cost proportional to the file size for a task that only inspects headers and one frame.

**Decision:** A (Presigned URL as FFmpeg input)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

---

## TD-07: Object Storage Layout and Presigned URL Endpoint

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage service itself is fixed (S3-compatible; MinIO in Compose). Open points are how objects are organized and protected, and which host presigned URLs are signed for. Inside Compose the API reaches MinIO at `http://minio:9000`, but a browser or `curl` on the host cannot resolve `minio`; a URL signed for that host is unusable by the client, and a signature cannot be fixed afterwards by rewriting the host. This is cross-component: config schema, `.env.example`, `compose.yaml` and the storage service must agree on the same keys.

**Options:**

### Option A: Single private bucket, key prefixes per kind, two endpoints (internal + public)
- One bucket (e.g. `streamtube`) with keys derived from the video's UUID: `videos/<videoId>/original` and `thumbnails/<videoId>.jpg`. No public ACL; every read/write goes through presigned URLs. Server-to-storage calls use the internal endpoint (`S3_ENDPOINT=http://minio:9000`); URLs handed to clients are signed with a second client configured with the public endpoint (`S3_PUBLIC_ENDPOINT`, e.g. `http://localhost:9000`).
- **Pros:** One bucket to provision and one policy; prefixes still allow per-kind lifecycle rules (e.g. abort incomplete multipart uploads under `videos/`). Keys never contain user-supplied names (no path injection, renames don't move objects). Clients can actually use the URLs both in Docker dev and in production (where both endpoints can point to the same S3 host).
- **Cons:** Thumbnails also need a presigned URL to be shown (fine for this phase; a CDN/public prefix can be introduced when public listings arrive).

### Option B: Two buckets — private videos, public-read thumbnails
- `videos` bucket private (presigned access), `thumbnails` bucket with anonymous read.
- **Pros:** Thumbnails served by plain stable URLs (cache-friendly).
- **Cons:** Two buckets and two policies to bootstrap. Thumbnails of draft or failed videos become publicly fetchable by key. No phase-03 capability needs public thumbnail listings yet.

### Option C: Single public-read bucket
- **Pros:** No signing for reads.
- **Cons:** Anyone who learns a key can download any video, including drafts; incompatible with the draft/visibility rules planned for Phase 04. Excluded.

**Recommendation:** **Option A (single private bucket, UUID-based prefixes, internal + public endpoints)** — minimal infrastructure with no accidental exposure, and the dual-endpoint signing is what makes presigned upload/stream/download URLs work from outside the Compose network. Bucket creation should be part of the stack bootstrap (idempotent), so a fresh `docker compose up` is usable without manual steps.

**Decision:** A (Single private bucket, UUID prefixes, internal + public endpoints)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

---

## TD-08: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a short, unique public identifier for its URL (`docs/project-plan.md`: "URL curta e única que nunca conflite"). It also has to be non-guessable, because Phase 04 introduces "unlisted" visibility (reachable only via link). The identifier becomes part of the frontend routes, hence Cross-layer.

**Options:**

### Option A: Expose the UUID primary key
- **Pros:** Already unique; nothing to generate.
- **Cons:** 36 characters — not a short URL. Couples the public URL to the internal key.

### Option B: Random short slug from `node:crypto` + UNIQUE constraint + retry on collision
- Generate N characters from a URL-safe alphabet (e.g. 11 chars of base62 ≈ 65 bits) with `crypto.randomInt`/`randomBytes`; store in a `UNIQUE` column; on a unique-violation insert, regenerate and retry a bounded number of times.
- **Pros:** Short, opaque and non-enumerable. No new dependency — same primitive (`node:crypto`) the project already uses in `channels/nickname.util.ts`. The database constraint is the real uniqueness guarantee; the retry handles the astronomically rare collision.
- **Cons:** Needs the retry-on-unique-violation pattern (already established in `ChannelsService`; inside a transaction it must use a SAVEPOINT per `.claude/rules/typeorm-queries.md`).

### Option C: `nanoid` library
- **Pros:** Well-known generator with a collision calculator and custom alphabets.
- **Cons:** Current major (5.x) is ESM-only; in this CommonJS/ts-jest setup it relies on `require(esm)` (Node ≥ 22.12) or pinning the older 3.x line. Adds a dependency for what is a ten-line function over `node:crypto`. Still needs the same DB unique constraint.

### Option D: Encoded sequential id (Sqids/Hashids)
- **Pros:** Short and collision-free by construction.
- **Cons:** Reversible encoding of a counter — sequential ids are enumerable, which breaks "unlisted" privacy in Phase 04 and leaks volume.

**Recommendation:** **Option B (random base62 slug via `node:crypto`, UNIQUE + bounded retry)** — short and non-guessable like the target UX, no extra dependency, and uniqueness enforced by PostgreSQL rather than by probability alone. Generated at draft creation, immutable afterwards.

**Decision:** B (Random base62 slug via node:crypto, UNIQUE + bounded retry)

---

## TD-09: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Playback must start without downloading the whole file, which for progressive MP4 means the server must honor HTTP `Range` requests (`206 Partial Content`) so the player can fetch the beginning and seek. Download must deliver the original file with an attachment filename. The choice decides whether video bytes flow through the API. Depends on TD-07.

**Options:**

### Option A: API authorizes, then redirects (`302`) to a short-lived presigned GET
- `GET /videos/:slug/stream` and `GET /videos/:slug/download` look up the video, check status/permissions and respond `302 Found` to a presigned URL (public endpoint, TD-07). The storage answers `Range` requests with `206` natively. The download URL is signed with `response-content-disposition: attachment; filename=...` (a signed response-header override supported by S3/MinIO).
- **Pros:** No video bytes through the API, consistent with TD-02. Range/seek support comes for free from the storage. Stable API URLs for the frontend while the signed URL stays short-lived. Same mechanism for stream and download.
- **Cons:** The signed URL is a bearer token for its lifetime (mitigated by short expiry). The player follows a redirect to another origin (CORS on the bucket is only needed for scripted fetches, not for `<video src>`).

### Option B: API proxies the bytes with its own `Range` handling
- The API forwards the client `Range` header to `GetObject` and pipes the partial body back with `206`.
- **Pros:** Storage never exposed to clients; fine-grained per-request access checks and logging.
- **Cons:** Every byte watched flows through the API — bandwidth and open connections scale with viewers, the opposite of the upload strategy. Range parsing/edge cases are ours to maintain.

### Option C: HLS adaptive streaming (transcode to segments + playlist)
- The worker transcodes to multiple renditions and segment files; the player uses an `.m3u8` playlist.
- **Pros:** Adaptive bitrate; industry standard for large platforms.
- **Cons:** Multiplies worker CPU time and storage per video, adds a transcoding pipeline far beyond this phase's capabilities ("extração de duração e metadados" + thumbnail), and the original file still needs a separate download path.

**Recommendation:** **Option A (authorize + 302 to presigned GET)** — streaming via HTTP range is provided by the object storage itself, the API stays out of the data path, and stream and download share one mechanism. Suggested policy for the plan: only `ready` videos are streamable/downloadable; URL expiry in the order of minutes to an hour; access is by the unguessable slug (TD-08) — owner/visibility rules beyond `ready` belong to Phase 04 (draft → publish, public/unlisted).

**Decision:** A (Authorize + 302 to presigned GET)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

**Revisions:**
- 2026-12-21 — Access policy fixed for Phase 03: stream and download are public (no authentication) for videos in `ready` status, addressed by the unguessable slug; non-`ready` videos answer as not available. Phase 04 adds the publication/visibility check on top. Rationale: resolves phase-03-videos validation AMB-1 (user choice: "Público pelo slug").

---

## TD-10: Video Status Lifecycle and Failure Handling

**Scope:** Backend

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** A video row is created as a draft when the upload starts, becomes processing when the upload is completed, and ends as ready or failed. The lifecycle must tolerate duplicate deliveries and worker crashes (at-least-once queues) and decide when a failure is final. Depends on TD-01 and TD-03.

**Options:**

### Option A: Single status column (`draft → processing → ready | failed`) with queue retries and guarded transitions
- One enum column. The API performs `draft → processing` at completion and enqueues with `jobId = videoId` (dedup). The worker only acts on `processing` rows and writes `ready` with a conditional update (`WHERE status = 'processing'`). Transient errors are retried by the queue (e.g. 3 attempts, exponential backoff); only when attempts are exhausted does the worker set `failed` and store a short failure reason.
- **Pros:** Smallest model that expresses every state the phase needs. Conditional updates make redelivered jobs harmless (idempotent). Transient storage/network hiccups don't mark videos as failed.
- **Cons:** No per-attempt history in the database (attempt details live in the queue's failed-job retention and logs).

### Option B: Separate `upload_status` and `processing_status` columns
- **Pros:** Each concern evolves independently (e.g. upload `pending/completed/aborted`, processing `queued/running/done/error`).
- **Cons:** Combinations that make no sense become representable (upload pending + processing done) and every query must interpret two fields. More states than any capability asks for.

### Option C: Single status + `video_processing_attempts` history table
- **Pros:** Full audit of every attempt and error in SQL.
- **Cons:** Extra table, writes and migrations for an observability need not stated in the phase. Can be added later without changing A's status contract.

**Recommendation:** **Option A (single enum with guarded transitions + queue-level retries)** — it maps 1:1 to the lifecycle required by the phase, stays idempotent under at-least-once delivery, and reserves `failed` for real, persistent failures. Re-processing a `failed` video and cleanup of abandoned drafts are out of this phase's capabilities and should be recorded as follow-ups, not implemented.

**Decision:** A (Single enum, guarded transitions, queue retries)

**Revisions:**
- 2026-12-21 — Scope of the enum clarified: `draft → processing → ready | failed` is the upload/processing lifecycle only; the editorial "rascunho → publicação" flow of Phase 04 must be modelled as a separate publication/visibility attribute, not as new values of this enum. Rationale: resolves phase-03-videos validation AMB-2 (user choice: "Manter draft, Fase 04 usa outro campo").

---

## TD-11: Test Strategy for Storage, Queue and Worker

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The project's testing rules require integration and e2e suites to hit real services and forbid mocking what the Compose stack can run. This phase adds three new services (object storage, queue broker, worker with FFmpeg) and needs real video files for processing tests. The decision affects the dev image (FFmpeg must be present where tests run), Compose and the test helpers.

**Options:**

### Option A: Real MinIO + Redis from Compose; sample videos generated by FFmpeg at test time
- Integration/e2e tests use the same `minio` and `redis` services as development (like the existing shared `db`). Test fixtures are produced on the fly with FFmpeg's synthetic sources (e.g. `-f lavfi -i testsrc`), so no binary video is committed. Unit tests mock collaborators as today.
- **Pros:** Exercises the real S3 multipart, presigned URLs, queue delivery and FFmpeg parsing — the parts most likely to break. Consistent with the existing shared-DB approach and `maxWorkers: 1` serial execution. Small, deterministic fixtures with known duration/resolution.
- **Cons:** FFmpeg must also be installed in the dev/test image, not only in the worker image. Tests must clean their buckets/queues to stay isolated.

### Option B: Mocked S3 and queue clients (`aws-sdk-client-mock`, in-memory queue)
- **Pros:** Fast, no infrastructure.
- **Cons:** Would not catch signing/host problems (TD-07), multipart completion rules or real FFmpeg output. Conflicts with the project rule "não mocke o que dá para testar de verdade com a infra do Compose".

### Option C: Testcontainers per test suite
- **Pros:** Full isolation per suite.
- **Cons:** Requires Docker-in-Docker or socket mounting from inside the API container; diverges from the established shared-service pattern; slower.

**Recommendation:** **Option A (real Compose services + FFmpeg-generated fixtures)** — it is the only option that tests the risky integration points for real, and it follows the pattern already used for PostgreSQL and Mailpit in Phases 01–02.

**Decision:** A (Real Compose services + FFmpeg-generated fixtures)

---

## TD-12: Configuration Keys for Storage, Queue and Video Limits

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Serviço de processamento em segundo plano (filas); Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Raised by `phase-03-videos` validation (MD-1). The phase introduces new runtime settings — object storage connection (internal and public endpoints, credentials, bucket, region, path-style), queue broker connection, and video limits (max upload size, part size, presigned URL lifetimes, processing attempts). They must stay identical across the Joi schema (`src/config/env.validation.ts`), `.env.example`, `compose.yaml` and both containers (API and worker, TD-04). Inherited convention: one `registerAs` namespace per domain in `src/config/`, validated by Joi (phase-01 TD-01..TD-03).

**Options:**

### Option A: Connection settings in env (two namespaces), business limits as code constants
- `storage` namespace (`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`) and `queue` namespace (`REDIS_HOST`, `REDIS_PORT`), both shared by API and worker. Limits that are product rules (10 GiB max, 64 MiB part, URL lifetimes, 3 attempts) live in `videos.constants.ts` (`as const`).
- **Pros:** Env holds only what differs per environment (hosts, credentials); product rules are versioned with the code and reviewed like code. Mirrors the existing `TOKEN_REUSE_GRACE_PERIOD_MS` constant pattern. Smallest Joi surface.
- **Cons:** Changing a limit (e.g. URL lifetime) needs a deploy, not just an env change. Tests cannot shrink limits via env (they must use inputs that fit the real limits).

### Option B: Everything in env (three namespaces: `storage`, `queue`, `videos`)
- Same connection keys as A, plus `VIDEO_MAX_UPLOAD_BYTES`, `VIDEO_UPLOAD_PART_SIZE_BYTES`, `VIDEO_UPLOAD_URL_TTL_SECONDS`, `VIDEO_PLAYBACK_URL_TTL_SECONDS`, `VIDEO_PROCESSING_ATTEMPTS`, all with Joi defaults.
- **Pros:** Ops can tune limits per environment without a release. Mirrors the existing `CONFIRMATION_TOKEN_EXPIRATION_HOURS` env pattern. Tests can override limits.
- **Cons:** Larger schema/compose/`.env.example` surface to keep in sync; a misconfigured env (e.g. part size below S3's 5 MiB minimum) becomes possible and needs Joi bounds.

### Option C: Single `videos` namespace holding connections and limits
- **Pros:** One file to look at.
- **Cons:** Mixes storage/queue infrastructure with the videos domain; the storage and queue clients are generic infrastructure that the worker and future phases (custom thumbnails in Phase 04) reuse. Breaks the one-namespace-per-domain convention.

**Recommendation:** **Option B (everything in env, three namespaces)** — it follows the convention already used for time-based limits in Phase 02 (`*_EXPIRATION_HOURS` in env with Joi defaults), keeps infrastructure (`storage`, `queue`) separate from the videos domain, and lets the test environment use the same validated keys; Joi bounds (e.g. part size ≥ 5 MiB, max size ≤ 10 GiB) close the misconfiguration risk.

**Decision:** B (Everything in env, three namespaces: storage, queue, videos)

---

## TD-13: Accepted Upload File Types

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Raised by `phase-03-videos` validation (MD-2). TD-02 fixes size limits but not what counts as a video. The client declares the file's name, size and content type when initiating the upload; the bytes never pass through the API (TD-02), so the API cannot sniff the content — only the worker sees the real file (TD-05/TD-06). The frontend must know the accepted types (file picker filter), hence Cross-layer.

**Options:**

### Option A: Allowlist of declared MIME types at initiation + probe as the real gate
- Initiation rejects declared types outside an allowlist (`video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`) with a validation error. The worker's `ffprobe` is the authoritative check: a file without a decodable video stream ends as `failed` (TD-10).
- **Pros:** Fast, cheap rejection of obvious mistakes (PDF, image) before any bytes are uploaded. Explicit contract the frontend can mirror in its picker. The probe still catches lying clients.
- **Cons:** The allowlist must be maintained; a valid but unlisted container (e.g. `video/x-msvideo`) is rejected until added.

### Option B: Accept any declared `video/*` type; probe decides
- **Pros:** No list to maintain; any container FFmpeg understands works.
- **Cons:** Containers that browsers cannot play progressively (AVI, FLV) would reach `ready` but fail to stream in a `<video>` tag, since this phase does not transcode (TD-09 rejected HLS/transcoding).

### Option C: No check at initiation; probe only
- **Pros:** Simplest API.
- **Cons:** A 10GB non-video file is fully uploaded to storage before anything rejects it.

**Recommendation:** **Option A (allowlist at initiation + probe as the real gate)** — because the phase streams the original file without transcoding, accepting only containers that browsers can play progressively keeps `ready` meaning "playable"; the allowlist blocks mistakes before 10GB are transferred, and the probe remains the authoritative check against mislabelled files.

**Decision:** A (Allowlist of declared MIME types at initiation + probe as the real gate)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | A (BullMQ on Redis) | A |
| TD-02 | Cross-layer | Large File Upload Strategy (up to 10GB) | A (presigned S3 multipart, direct to storage) | A |
| TD-03 | Cross-layer | Upload Completion → Processing Trigger | A (explicit completion endpoint) | A |
| TD-04 | Backend | Video Worker Runtime Topology | A (separate container, same codebase, standalone context) | A |
| TD-05 | Backend | Media Processing Toolchain | A (`ffprobe`/`ffmpeg` via `child_process`) | A |
| TD-06 | Backend | Worker Input Strategy for Large Files | A (presigned URL as FFmpeg input) | A |
| TD-07 | Backend | Object Storage Layout and Presigned URL Endpoint | A (single private bucket, UUID prefixes, internal + public endpoints) | A |
| TD-08 | Cross-layer | Unique Video URL Identifier | B (random base62 slug, UNIQUE + retry) | B |
| TD-09 | Cross-layer | Streaming and Download Delivery | A (authorize + 302 to presigned GET) | A |
| TD-10 | Backend | Video Status Lifecycle and Failure Handling | A (single enum, guarded transitions, queue retries) | A |
| TD-11 | Backend | Test Strategy for Storage, Queue and Worker | A (real Compose services + FFmpeg fixtures) | A |
| TD-12 | Backend | Configuration Keys for Storage, Queue and Video Limits | B (everything in env, three namespaces) | B |
| TD-13 | Cross-layer | Accepted Upload File Types | A (allowlist at initiation + probe) | A |
