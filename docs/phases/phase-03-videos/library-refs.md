---
libs:
  "bullmq":
    version: "^6.x"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-21T22:06:17-03:00"
  "ioredis":
    version: "^6.x"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-21T22:06:17-03:00"
  "@nestjs/bullmq":
    version: "^11.x"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-21T22:06:17-03:00"
  "@aws-sdk/client-s3":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-21T22:06:17-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-21T22:06:17-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T22:05:55-03:00"
---

# phase-03-videos — Library References

Distilled from Context7 for the surfaces this phase uses. Versions confirmed against the npm registry on 2026-12-21 (`bullmq` 6.9.0, `ioredis` 6.2.0, `@nestjs/bullmq` 11.0.5 / 12.0.2, `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` 3.1195.0). The backend runs NestJS 11, so `@nestjs/bullmq` is pinned to the 11.x line like the other `@nestjs/*` packages (its peer range also accepts `bullmq` ^6).

Non-npm tooling: FFmpeg/ffprobe come from the Debian package of the container image (TD-05); FFmpeg CLI references used: `-ss` before `-i` = input seek to the closest seek point, `-frames:v 1` = single frame output, `ffprobe -print_format json -show_format -show_streams`.

### bullmq

_Context7: `/taskforcesh/bullmq` (TD-01, TD-10)._

- **v6 dependency model:** `ioredis`, `redis`, `pg` and `bullmq-otel` are **optional peer dependencies** — none is installed with `bullmq`. Install `ioredis` explicitly to use Redis.
- **Connection:** `new Queue(name, { connection: { host, port } })` / `new Worker(name, processor, { connection })`. Without options it connects to `127.0.0.1:6379` (never valid inside Compose — always pass the `redis` service host).
- **Workers need `maxRetriesPerRequest: null`** on their (blocking) connection; BullMQ sets it by default for the connections it creates and warns when a passed ioredis instance overrides it.
- **Job options:** `attempts` (total tries, default 1), `backoff: { type: 'exponential', delay }` (without it, retries are immediate), `removeOnComplete` / `removeOnFail` (`boolean | number | { age, count }`; eviction is best-effort on job completion), `jobId` (custom id; adding a job whose id already exists is a no-op → dedup by video id).
- **Failure semantics:** after the processor throws, the job goes to *delayed* (backoff) or *waiting* (immediate retry) while attempts remain, otherwise to *failed*; `attemptsMade` is incremented after `moveToFailed`, so inside `process()` it does not yet include the running attempt, while a `failed` listener sees the incremented value. Final failure check: `job.attemptsMade >= (job.opts.attempts ?? 1)`.
- `UnrecoverableError` thrown from the processor skips remaining attempts and moves the job straight to *failed*.

### ioredis

_Context7: covered through `/taskforcesh/bullmq` connection docs (TD-01)._

- Used only as the Redis driver for BullMQ; the application never calls it directly. Connection options flow from the `queue` config namespace (`REDIS_HOST`, `REDIS_PORT`, TD-12).

### @nestjs/bullmq

_Context7: `/nestjs/bull` and docs.nestjs.com "Queues" (TD-01, TD-04)._

- **Root:** `BullModule.forRootAsync({ inject: [...], useFactory: (...) => ({ connection: { host, port } }) })` — shared connection for every queue; fits the `registerAs` + `ConfigType` pattern (`inject: [queueConfig.KEY]`).
- **Queue:** `BullModule.registerQueue({ name, defaultJobOptions })` (or `registerQueueAsync`) in the producing/consuming module; producer injects `@InjectQueue(name) queue: Queue` and calls `queue.add(jobName, data, opts)`.
- **Consumer:** `@Processor(name)` class extending `WorkerHost` with `async process(job: Job<Data>): Promise<Result>`; worker events via `@OnWorkerEvent('failed' | 'completed' | ...)` on methods of the same class.
- A process that only produces jobs simply does not register the `@Processor` provider (pattern shown in the NestJS background-jobs tutorial: the processor is included conditionally) — this is how the API (producer) and the worker container (consumer, TD-04) share the module code.

### @aws-sdk/client-s3

_Context7: `/aws/aws-sdk-js-v3` (TD-02, TD-06, TD-07, TD-09)._

- **MinIO client:** `new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true })` (v2's `s3ForcePathStyle` is v3's `forcePathStyle`). Two instances per TD-07: internal endpoint for server-side calls, public endpoint for signing client-facing URLs.
- **Checksums (v3.729+):** `requestChecksumCalculation` / `responseChecksumValidation` default to `WHEN_SUPPORTED`; both accept `WHEN_REQUIRED`. Some S3-compatible services do not support the new default checksums — configure `WHEN_REQUIRED` so presigned `UploadPart` URLs do not demand checksum headers a browser/`curl` client will not send.
- **Multipart:** `CreateMultipartUploadCommand({ Bucket, Key, ContentType })` → `UploadId`; `UploadPartCommand({ Bucket, Key, UploadId, PartNumber })` (presigned); `ListPartsCommand({ Bucket, Key, UploadId, MaxParts?, PartNumberMarker? })` returns already-stored parts (number, ETag, size) — used for resume; `CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: [{ PartNumber, ETag }] } })`; `AbortMultipartUploadCommand` frees uploaded parts.
- **Limits:** min part size 5 MiB (except the last part), max 10,000 parts per upload; single PUT max 5 GB.
- **Verification / objects:** `HeadObjectCommand` (`ContentLength`, `ContentType`), `GetObjectCommand` (supports `Range` → partial content), `PutObjectCommand` (thumbnail upload), `HeadBucketCommand` / `CreateBucketCommand` (idempotent bucket bootstrap).

### @aws-sdk/s3-request-presigner

_Context7: `/aws/aws-sdk-js-v3` (TD-02, TD-06, TD-09)._

- `getSignedUrl(client, command, { expiresIn })` — `expiresIn` in seconds, default **900**; works for any S3 command (`UploadPartCommand`, `GetObjectCommand`, ...). The URL's host is the signing client's endpoint, so client-facing URLs must be signed by the public-endpoint client (TD-07).
- **Download filename:** `GetObjectCommand({ ..., ResponseContentDisposition: 'attachment; filename="..."' })` — response-header overrides (`response-content-disposition`, `response-content-type`, …) are only honored on signed requests (presigned URL or Authorization header).
