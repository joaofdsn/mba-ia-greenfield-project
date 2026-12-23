---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-21T22:07:17-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-21T22:06:42-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T22:05:55-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-21T19:18:46-03:00"
---

# Fase 03 — Upload e Processamento de Vídeos

## Objective

Entregar upload de vídeos de até 10GB direto para o object storage (sem travar a API), pré-cadastro automático do vídeo como rascunho ao iniciar o upload, processamento automático em segundo plano por fila e worker (extração de duração e metadados + geração de thumbnail a partir de um frame), URL única por vídeo sem conflito, reprodução via streaming sem download completo e download do vídeo pelo usuário.

---

## Step Implementations

### SI-03.1 — Infra: dependências, namespaces de configuração e serviços Docker

**Description:** Instala as bibliotecas da fase, cria os namespaces de configuração `storage`, `queue` e `videos` e sobe MinIO, Redis e FFmpeg no ambiente Docker — base para todos os SIs seguintes.

**Technical actions:**

1. Instalar no container `bullmq@^6`, `ioredis@^6`, `@nestjs/bullmq@^11`, `@aws-sdk/client-s3@^3` e `@aws-sdk/s3-request-presigner@^3` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`; `ioredis` é peer opcional do `bullmq` 6 — ver `library-refs.md`)
2. Criar `src/config/storage.config.ts` (`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`), `src/config/queue.config.ts` (`REDIS_HOST`, `REDIS_PORT`) e `src/config/videos.config.ts` (`VIDEO_MAX_UPLOAD_BYTES`, `VIDEO_UPLOAD_PART_SIZE_BYTES`, `VIDEO_UPLOAD_URL_TTL_SECONDS`, `VIDEO_PLAYBACK_URL_TTL_SECONDS`, `VIDEO_PROCESSING_ATTEMPTS`) com `registerAs`, registrados no `ConfigModule.forRoot({ load })` do `AppModule` (per `phase-03-videos/TD-12`, `phase-01-configuracao-base/TD-03`)
3. Estender `src/config/env.validation.ts` com as chaves acima — defaults de desenvolvimento e limites: `VIDEO_MAX_UPLOAD_BYTES` ≤ 10 GiB, `VIDEO_UPLOAD_PART_SIZE_BYTES` ≥ 5 MiB, attempts ≥ 1 — e documentá-las em `.env.example` com hosts de serviço do Compose (`minio`, `redis`) e `S3_PUBLIC_ENDPOINT=http://localhost:9000` (per `phase-03-videos/TD-12`, `phase-03-videos/TD-07`, `phase-01-configuracao-base/TD-02`)
4. Adicionar ao `compose.yaml` os serviços `minio` (portas 9000/9001, credenciais via env, volume nomeado, healthcheck em `/minio/health/live`) e `redis` (AOF ligado, volume nomeado, healthcheck `redis-cli ping`), com `nestjs-api` dependendo de ambos `service_healthy` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-07`)
5. Instalar `ffmpeg` (Debian) no `Dockerfile.dev`, para que testes e worker tenham `ffmpeg`/`ffprobe` no PATH (per `phase-03-videos/TD-05`, `phase-03-videos/TD-11`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` (chaves novas, defaults e limites) | Integration: schema real com env de teste | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `docker compose ps` lista `minio` e `redis` com status `healthy` e `nestjs-api` iniciado após eles
- `docker compose exec nestjs-api ffprobe -version` imprime a versão do FFmpeg
- Validar o env com `VIDEO_UPLOAD_PART_SIZE_BYTES` abaixo de 5 MiB ou `VIDEO_MAX_UPLOAD_BYTES` acima de 10 GiB falha com erro de validação
- Validar o env sem nenhuma chave nova aplica os defaults documentados em `.env.example`

---

### SI-03.2 — Módulo de storage (S3/MinIO)

**Description:** Cria o `StorageModule`, único dono do acesso ao object storage: multipart com URLs pré-assinadas, leitura/gravação de objetos e bootstrap idempotente do bucket.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` e `src/storage/storage.service.ts` com dois `S3Client` construídos a partir do namespace `storage`: um no endpoint interno (chamadas servidor→storage) e outro no endpoint público (só para assinar URLs entregues a clientes), ambos com `forcePathStyle` e `requestChecksumCalculation`/`responseChecksumValidation` = `WHEN_REQUIRED` (per `phase-03-videos/TD-07`; ver `library-refs.md` → `@aws-sdk/client-s3`)
2. Implementar operações de multipart: `createMultipartUpload(key, contentType)`, `presignUploadPart(key, uploadId, partNumber, ttl)` (cliente público), `listUploadedParts(key, uploadId)` (paginando `ListParts`) e `completeMultipartUpload(key, uploadId, parts)` (per `phase-03-videos/TD-02`)
3. Implementar operações de objeto: `presignGet(key, { ttl, contentType?, downloadFileName? })` no cliente público (download com `ResponseContentDisposition: attachment`), `presignInternalGet(key, ttl)` no cliente interno (entrada do FFmpeg), `putObject(key, body, contentType)` e `headObjectSize(key)` (per `phase-03-videos/TD-06`, `phase-03-videos/TD-09`)
4. Garantir o bucket em `onModuleInit` (`HeadBucket` → `CreateBucket` quando ausente), sem quebrar quando o bucket já existe (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: MinIO real — multipart ponta a ponta via `fetch` PUT nas URLs pré-assinadas, `ListParts`, complete, `presignGet` com `Range` → 206, host público nas URLs, bootstrap idempotente | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation test (DI + config) | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — namespace `storage`, SDK instalado e serviço `minio` no Compose

**Acceptance criteria:**

- Um objeto enviado em 2 partes pelas URLs pré-assinadas e completado fica com `ContentLength` igual à soma das partes
- `listUploadedParts` de um upload com 1 de 2 partes enviadas retorna apenas a parte 1, com seu ETag e tamanho
- Um GET na URL de `presignGet` com `Range: bytes=0-99` responde `206` com exatamente 100 bytes
- Toda URL devolvida por `presignUploadPart`/`presignGet` usa o host de `S3_PUBLIC_ENDPOINT`, nunca `minio`
- Inicializar o módulo duas vezes seguidas contra o mesmo MinIO não gera erro e mantém um único bucket `S3_BUCKET`

---

### SI-03.3 — Entidade Video e migration da tabela videos

**Description:** Cria a entidade `Video` ligada ao canal e a migration versionada da tabela `videos`, incluindo o enum de status do ciclo de upload/processamento.

**Technical actions:**

1. Criar `src/videos/enums/video-status.enum.ts` (`draft`, `processing`, `ready`, `failed`) e `src/videos/entities/video.entity.ts` com as colunas, a relação many-to-one com `Channel` e os índices de `### Data Model → Video`; `size_bytes` (bigint) e `duration_seconds` (numeric) com transformer para `number` (per `phase-03-videos/TD-10`, `phase-03-videos/TD-08`)
2. Gerar a migration `<timestamp>-CreateVideos.ts` via `npm run migration:generate` (tabela `videos`, enum `videos_status_enum`, FK `channel_id → channels.id ON DELETE CASCADE`, unique em `slug`, índice em `channel_id`) e aplicá-la com `npm run migration:run`
3. Incluir `Video` nos arrays de entidades dos testes e `DELETE FROM "videos"` (antes de `channels`) em `cleanAllTables` (`src/test/create-test-data-source.ts`)
4. Atualizar `src/database/migrations.integration-spec.ts` para importar a nova migration, gerenciar a tabela `videos` e remover também o tipo `videos_status_enum` antes de rodar as migrations

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: default `draft`, unique `slug`, FK/cascade com `channels`, transformers de `bigint`/`numeric`, `metadata` jsonb | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: banco limpo → todas as migrations aplicam e criam `videos`; revert da última remove a tabela | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir um vídeo sem `status` persiste `status = 'draft'`
- Inserir dois vídeos com o mesmo `slug` falha por violação de unicidade
- Excluir um canal exclui os vídeos dele (`ON DELETE CASCADE`)
- Ler um vídeo com `size_bytes = 10737418240` devolve o número `10737418240` (não string)
- `npm run migration:run` num banco sem a tabela cria `videos` e o tipo `videos_status_enum`; `npm run migration:revert` os remove

---

### SI-03.4 — Endpoint POST /videos (início do upload e pré-cadastro como rascunho)

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-initiate-upload.plan.md`
**Authorization:** Authenticated (vídeo criado no canal do próprio usuário)

**Description:** Ao iniciar o upload, pré-cadastra o vídeo como `draft` com slug único, abre o multipart no storage e devolve as URLs pré-assinadas das partes — os bytes do vídeo nunca passam pela API.

**Technical actions:**

1. Adicionar `ChannelsService.findByUserId(userId)` no módulo de canais (dono da entidade `Channel`), retornando o canal ou `null` (per `phase-02-auth/TD-10`; Single Responsibility — o módulo de vídeos não consulta `Channel` diretamente)
2. Criar `src/videos/video-slug.util.ts` — slug de 11 caracteres base62 via `crypto.randomInt` (per `phase-03-videos/TD-08`) — e as exceções `VideoTooLargeException` (`VIDEO_TOO_LARGE`, 413) e `UnsupportedVideoTypeException` (`UNSUPPORTED_VIDEO_TYPE`, 415) em `src/videos/videos.exceptions.ts`, estendendo `DomainException` (per `phase-02-auth/TD-07`, `### Error Catalog`)
3. Criar `src/videos/dto/initiate-upload.dto.ts` (`fileName`, `fileSize`, `contentType`, `title?` com as regras de `#### Validation Rules — Video upload`) e a constante da allowlist `ALLOWED_VIDEO_CONTENT_TYPES` em `src/videos/videos.constants.ts` (per `phase-03-videos/TD-13`)
4. Criar `VideosService.initiateUpload(userId, dto)`: valida tamanho (config `videos`) e tipo; gera `id` (`randomUUID`); abre o multipart em `videos/<id>/original`; persiste o `draft` (título default = nome sem extensão, truncado em 100) com retry limitado em violação de unicidade do `slug` usando SAVEPOINT; se a persistência falhar, aborta o multipart; calcula `partCount` e pré-assina as URLs (per `phase-03-videos/TD-02` + Revision 2026-12-21, `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)
5. Criar `VideosModule` (`TypeOrmModule.forFeature([Video])`, `StorageModule`, `ChannelsModule`) e `VideosController` com `POST /videos` (`@CurrentUser`, `201`, decorators Swagger) e registrá-lo no `AppModule` (per `### API Contracts → POST /videos`, `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug` | Unit: tamanho 11, alfabeto base62, valores distintos | `src/videos/video-slug.util.spec.ts` |
| `VideosService.initiateUpload` | Unit: limites de tamanho/tipo, título default, retry de slug, abort do multipart quando o insert falha (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiateUpload` | Integration: Postgres + MinIO reais — `draft` persistido com `upload_id`, `video_key` e partes pré-assinadas utilizáveis | `src/videos/videos.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: canal existente / usuário sem canal | `src/channels/channels.service.integration-spec.ts` |
| `VideosModule` | Unit: compilation test | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.2 — `StorageService`; SI-03.3 — entidade `Video`

**Acceptance criteria:**

- `POST /videos` autenticado com `{ fileName: "aula.mp4", fileSize: 150000000, contentType: "video/mp4" }` retorna `201` com `status: "draft"`, `title: "aula"`, `slug` de 11 caracteres e `upload.partCount = 3` com 3 URLs
- Após o `201`, a tabela `videos` tem a linha `draft` no canal do usuário, com `upload_id` preenchido e `video_key = videos/<id>/original`
- `POST /videos` com `fileSize` acima de `VIDEO_MAX_UPLOAD_BYTES` retorna `413` com `error: "VIDEO_TOO_LARGE"` e nenhuma linha é criada
- `POST /videos` com `contentType: "application/pdf"` retorna `415` com `error: "UNSUPPORTED_VIDEO_TYPE"`
- `POST /videos` sem token retorna `401`
- `POST /videos` com body sem `fileName` retorna `400` com `error: "VALIDATION_ERROR"`

---

### SI-03.5 — Endpoints GET /videos/:id e GET /videos/:id/upload (status e retomada)

**Route:** GET /videos/:id ; GET /videos/:id/upload
**Test Specs:** see `nestjs-project/specs/videos-owner-access.plan.md`
**Authorization:** Owner (não-dono recebe `404 VIDEO_NOT_FOUND`)

**Description:** Dá ao dono a visão do vídeo — para acompanhar o ciclo de status — e a retomada do upload interrompido, listando as partes já gravadas e reemitindo URLs só para as que faltam.

**Technical actions:**

1. Criar `VideoNotFoundException` (`VIDEO_NOT_FOUND`, 404) e `UploadNotInProgressException` (`UPLOAD_NOT_IN_PROGRESS`, 409) em `src/videos/videos.exceptions.ts` (per `### Error Catalog`)
2. Criar `VideosService.findOwnedVideo(userId, id)` (resolve o canal do usuário via `ChannelsService.findByUserId`; vídeo inexistente ou de outro canal → `VIDEO_NOT_FOUND`) e `getVideoDetails` (pré-assina `thumbnail_key` quando presente) (per `### Authorization Matrix`, `phase-03-videos/TD-10`)
3. Criar `VideosService.getUploadStatus(userId, id)`: exige `status = draft` (senão `UPLOAD_NOT_IN_PROGRESS`), consulta `listUploadedParts` e pré-assina somente as partes ausentes (per `phase-03-videos/TD-02`)
4. Criar os DTOs de resposta `VideoResponseDto` e `UploadStatusResponseDto` (camelCase conforme `### API Contracts`) e as rotas `GET /videos/:id` e `GET /videos/:id/upload` com `ParseUUIDPipe` e decorators Swagger

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.findOwnedVideo` / `getUploadStatus` | Unit: dono vs não-dono, status ≠ `draft`, cálculo das partes ausentes (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.getUploadStatus` | Integration: Postgres + MinIO — upload com parte 1 enviada via URL pré-assinada → `uploadedParts = [1]` e URLs só para as demais | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — `VideosModule`, `VideosController` e vídeos `draft`

**Acceptance criteria:**

- `GET /videos/:id` pelo dono retorna `200` com `status`, `slug`, `sizeBytes` e `thumbnailUrl: null` para um vídeo `draft`
- `GET /videos/:id` de um vídeo de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/:id/upload` após enviar só a parte 1 de 3 retorna `200` com `uploadedParts` contendo a parte 1 e `parts` contendo as URLs das partes 2 e 3
- `GET /videos/:id/upload` de um vídeo em `processing` retorna `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`
- `GET /videos/not-a-uuid` retorna `400` com `error: "VALIDATION_ERROR"`

---

### SI-03.6 — Fila de processamento (BullMQ) e producer do job process-video

**Description:** Configura a conexão BullMQ com o Redis e a fila `video-processing`, com o producer que publica o job `process-video` — o contrato de mensagens entre a API e o worker.

**Technical actions:**

1. Registrar `BullModule.forRootAsync` no `AppModule` com `inject: [queueConfig.KEY]` e `connection: { host, port }` vindos do namespace `queue` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-12`; ver `library-refs.md` → `@nestjs/bullmq`)
2. Definir em `src/videos/videos.constants.ts` as constantes `VIDEO_PROCESSING_QUEUE = 'video-processing'` e `PROCESS_VIDEO_JOB = 'process-video'` e o tipo `ProcessVideoJobData = { videoId: string }` (per `### Events/Messages → process-video`)
3. Criar `src/videos/processing/video-processing-queue.module.ts` com `BullModule.registerQueueAsync` (opções padrão: `attempts = VIDEO_PROCESSING_ATTEMPTS`, `backoff: { type: 'exponential', delay: 5000 }`, `removeOnComplete: true`, `removeOnFail: { count: 100 }`) exportando o producer (per `phase-03-videos/TD-01`, `phase-03-videos/TD-10`)
4. Criar `src/videos/processing/video-processing.producer.ts` com `enqueue(videoId)` usando `jobId = videoId` (dedup) e importar o módulo da fila no `VideosModule` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Integration: Redis real — job `process-video` gravado com `jobId = videoId`, payload `{ videoId }`, `attempts`/`backoff` aplicados; segundo `enqueue` do mesmo id não cria outro job | `src/videos/processing/video-processing.producer.integration-spec.ts` |
| `VideoProcessingQueueModule` | Unit: compilation test (BullModule + config) | `src/videos/processing/video-processing-queue.module.spec.ts` |

**Dependencies:** SI-03.1 — namespaces `queue`/`videos`, `@nestjs/bullmq` e serviço `redis`; SI-03.4 — `VideosModule`

**Acceptance criteria:**

- `enqueue(videoId)` cria na fila `video-processing` um job `process-video` com id igual ao `videoId` e payload `{ "videoId": "<uuid>" }`
- O job criado tem `attempts` igual a `VIDEO_PROCESSING_ATTEMPTS` e backoff exponencial de 5000 ms
- Chamar `enqueue` duas vezes com o mesmo `videoId` mantém um único job na fila
- A API sobe sem registrar nenhum consumidor da fila (só produz jobs)

---

### SI-03.7 — Endpoint POST /videos/:id/upload/complete (conclusão e enfileiramento)

**Route:** POST /videos/:id/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner (não-dono recebe `404 VIDEO_NOT_FOUND`)

**Description:** Fecha o upload: confere as partes gravadas, completa o multipart, move o vídeo de `draft` para `processing` e publica o job — disparando o processamento automático após o upload.

**Technical actions:**

1. Criar `UploadIncompleteException` (`UPLOAD_INCOMPLETE`, 400) em `src/videos/videos.exceptions.ts` e `src/videos/dto/complete-upload.dto.ts` (`parts[]` com `partNumber`/`etag` validados via `@ValidateNested` + `@Type`, `partNumber` únicos) (per `### Error Catalog`, `#### Validation Rules — Video upload`)
2. Criar `VideosService.completeUpload(userId, id, dto)`: dono + `status = draft`; compara as partes informadas com `listUploadedParts` e a soma dos tamanhos com `size_bytes` **antes** de completar (divergência → `UPLOAD_INCOMPLETE`, vídeo segue `draft` e retomável); completa o multipart; erro de parte inválida do storage → `UPLOAD_INCOMPLETE` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-02`)
3. Após completar, executar o `UPDATE … SET status = 'processing', upload_id = NULL WHERE id = :id AND status = 'draft'` (transição condicional) e chamar `VideoProcessingProducer.enqueue(id)` (per `phase-03-videos/TD-10`, `### Events/Messages → process-video`)
4. Expor `POST /videos/:id/upload/complete` no `VideosController` com `@HttpCode(202)`, `ParseUUIDPipe` e decorators Swagger, retornando `{ id, slug, status }` (per `### API Contracts → POST /videos/:id/upload/complete`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: dono, status ≠ `draft`, parte faltando, soma ≠ `size_bytes`, erro do storage mapeado, enqueue após a transição (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration: Postgres + MinIO + Redis — partes enviadas via URL pré-assinada → objeto completo, linha `processing` com `upload_id` nulo e job `process-video` na fila | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — exceções e `findOwnedVideo`; SI-03.6 — `VideoProcessingProducer`

**Acceptance criteria:**

- `POST /videos/:id/upload/complete` com todas as partes enviadas retorna `202` com `status: "processing"`
- Após o `202`, o objeto `videos/<id>/original` existe no bucket com o tamanho declarado e a fila `video-processing` tem o job `process-video` com id igual ao do vídeo
- Concluir com uma parte faltando retorna `400` com `error: "UPLOAD_INCOMPLETE"` e o vídeo continua `draft` (retomável por `GET /videos/:id/upload`)
- Concluir um vídeo que já está em `processing` retorna `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`
- Concluir com `parts: []` retorna `400` com `error: "VALIDATION_ERROR"`

---

### SI-03.8 — Extração de metadados e thumbnail com FFmpeg

**Description:** Encapsula `ffprobe` e `ffmpeg` (CLI via `child_process`) em serviços testáveis que leem o vídeo direto de uma URL e devolvem duração/metadados e um JPEG de um frame.

**Technical actions:**

1. Criar `src/videos/processing/ffmpeg-runner.ts` — executa um binário com `spawn` (args em array, sem shell), coleta `stdout` como `Buffer`, guarda o `stderr`, aplica timeout e rejeita com erro descritivo em exit code ≠ 0 (per `phase-03-videos/TD-05`)
2. Criar `src/videos/processing/media-probe.service.ts` — roda `ffprobe -v error -print_format json -show_format -show_streams <input>` e normaliza para `{ durationSeconds, metadata, hasVideoStream }` (container, tamanho, bitrate, codecs de vídeo/áudio, largura, altura, frame rate) com tipos explícitos para o JSON do ffprobe (per `phase-03-videos/TD-05`, `### Data Model → Video.metadata`)
3. Criar `src/videos/processing/thumbnail.service.ts` — `thumbnailTimestamp(duration)` (10% da duração, limitado ao último segundo válido; `0` quando desconhecida) e `extractFrame(input, seconds)` com `ffmpeg -ss <t> -i <input> -frames:v 1 -vf scale=1280:-2 -f image2 -c:v mjpeg pipe:1`, retornando o JPEG em memória (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`)
4. Criar o helper de teste `src/test/video-fixtures.ts`, que gera vídeos curtos com FFmpeg (`-f lavfi -i testsrc=duration=<n>:size=<w>x<h>:rate=25`, mp4/webm) e um arquivo não-vídeo, sem binários versionados (per `phase-03-videos/TD-11`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `thumbnailTimestamp` / normalização do ffprobe | Unit: 10% da duração, vídeo curto, duração ausente; JSON com e sem stream de vídeo | `src/videos/processing/thumbnail.service.spec.ts` |
| `MediaProbeService` | Integration: FFmpeg real em fixture gerada — duração ≈ esperada, codec/resolução corretos, `hasVideoStream = false` para arquivo não-vídeo | `src/videos/processing/media-probe.service.integration-spec.ts` |
| `ThumbnailService` | Integration: FFmpeg real — JPEG válido (assinatura `FF D8`) com largura 1280 | `src/videos/processing/thumbnail.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg instalado na imagem

**Acceptance criteria:**

- Sondar uma fixture mp4 de 4 s em 640x360 devolve `durationSeconds` entre 3.9 e 4.1, `width = 640`, `height = 360` e `hasVideoStream = true`
- Sondar um arquivo que não é vídeo devolve `hasVideoStream = false` (ou erro de probe) sem derrubar o processo
- Extrair o frame de uma fixture devolve um JPEG de 1280 px de largura
- Para duração de 4 s o timestamp do thumbnail é 0.4 s; para duração desconhecida é 0
- Um binário que termina com exit code ≠ 0 gera erro contendo o trecho final do `stderr`

---

### SI-03.9 — Worker de vídeo: processamento do job e container dedicado

**Description:** Implementa o consumidor do job `process-video` num processo/container separado da API, que extrai metadados, gera e grava o thumbnail e conclui o ciclo `processing → ready | failed` no banco.

**Technical actions:**

1. Criar `src/videos/processing/video-processing.service.ts` — `process(videoId)`: ignora vídeos fora de `processing`; pré-assina GET interno de `video_key` como entrada do FFmpeg; sem stream de vídeo → `UnrecoverableError`; grava o JPEG em `thumbnails/<id>.jpg`; `markReady` (duration, metadata, thumbnail_key) e `markFailed(videoId, reason)` como `UPDATE … WHERE status = 'processing'` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`, `phase-03-videos/TD-10`)
2. Criar `src/videos/processing/video-processing.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`, delegando ao serviço; `@OnWorkerEvent('failed')` chama `markFailed` só quando `attemptsMade >= attempts` ou o erro é `UnrecoverableError` (catch-and-log permitido em handlers de background, per `.claude/rules/nestjs-services.md`) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-10`)
3. Criar `src/worker/worker.module.ts` (config, TypeORM, `StorageModule`, `BullModule.forRootAsync`, fila, serviços de processamento e o processor — sem controllers/guards) e `src/worker.ts` com `NestFactory.createApplicationContext(WorkerModule)` + `enableShutdownHooks()` (per `phase-03-videos/TD-04`)
4. Adicionar os scripts `start:worker` / `start:worker:dev` (`nest start --entryFile worker`, com `--watch` no dev) ao `package.json` e o serviço `video-worker` ao `compose.yaml` (mesma imagem do `Dockerfile.dev` com FFmpeg, mesmo volume e `.env`, `depends_on` `db`/`minio`/`redis` saudáveis, comando `npm run start:worker:dev`) (per `phase-03-videos/TD-04`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: vídeo fora de `processing` é ignorado, sem stream → `UnrecoverableError`, ordem probe → thumbnail → `markReady` (mocks) | `src/videos/processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: Postgres + MinIO + FFmpeg reais — fixture enviada ao bucket → `ready` com `duration_seconds`, `metadata` e `thumbnails/<id>.jpg` no bucket; arquivo não-vídeo → erro irrecuperável | `src/videos/processing/video-processing.service.integration-spec.ts` |
| `VideoProcessingProcessor` | Unit: handler `failed` marca `failed` só na última tentativa ou em `UnrecoverableError` | `src/videos/processing/video-processing.processor.spec.ts` |
| `WorkerModule` | Unit: compilation test (sem controllers) | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.6 — fila e constantes; SI-03.7 — vídeos chegam em `processing`; SI-03.8 — `MediaProbeService` e `ThumbnailService`

**Acceptance criteria:**

- `docker compose up -d` sobe o serviço `video-worker`, que permanece em execução e conectado ao Redis
- Um job `process-video` de um vídeo mp4 válido deixa a linha com `status = 'ready'`, `duration_seconds` preenchido, `metadata` com codec/resolução e `thumbnail_key = thumbnails/<id>.jpg` existente no bucket
- Um job de um arquivo sem stream de vídeo deixa a linha com `status = 'failed'` e `failure_reason` preenchido, sem novas tentativas
- Um erro transitório na primeira tentativa não marca `failed`; o vídeo só vai para `failed` quando as `VIDEO_PROCESSING_ATTEMPTS` tentativas se esgotam
- Reentregar o job de um vídeo que já está `ready` não altera a linha

---

### SI-03.10 — Endpoints GET /videos/:slug/stream e GET /videos/:slug/download

**Route:** GET /videos/:slug/stream ; GET /videos/:slug/download
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** Public (`@Public()`), somente vídeos `ready`

**Description:** Entrega reprodução via streaming e download pela URL única: a API autoriza e redireciona (302) para uma URL pré-assinada, e o storage atende `Range` com `206`, sem os bytes passarem pela API.

**Technical actions:**

1. Criar `VideoNotReadyException` (`VIDEO_NOT_READY`, 409) em `src/videos/videos.exceptions.ts` (per `### Error Catalog`)
2. Criar `VideosService.getPlaybackUrl(slug, mode: 'stream' | 'download')`: busca por `slug` (inexistente → `VIDEO_NOT_FOUND`; `status ≠ ready` → `VIDEO_NOT_READY`) e pré-assina com o cliente público — `stream` com `response-content-type` e `download` com `ResponseContentDisposition: attachment; filename="<original_file_name>"`, TTL `VIDEO_PLAYBACK_URL_TTL_SECONDS` (per `phase-03-videos/TD-09` + Revision 2026-12-21, `phase-03-videos/TD-07`)
3. Expor `GET /videos/:slug/stream` e `GET /videos/:slug/download` como `@Public()`, respondendo `302` com `Location` (validação do slug: 11 caracteres `[0-9A-Za-z]`) e decorators Swagger (per `### API Contracts`, `### Authorization Matrix`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPlaybackUrl` | Unit: slug inexistente, status ≠ `ready`, parâmetros de stream vs download (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.getPlaybackUrl` | Integration: Postgres + MinIO — URL de stream atende `Range: bytes=0-1023` com `206`; URL de download responde com `Content-Disposition: attachment` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — `VideosController`/`VideosService`; SI-03.9 — vídeos chegam a `ready`

**Acceptance criteria:**

- `GET /videos/:slug/stream` sem autenticação, para um vídeo `ready`, retorna `302` com `Location` no host de `S3_PUBLIC_ENDPOINT`
- Seguir o `Location` do stream com `Range: bytes=0-1023` retorna `206` com 1024 bytes e `Content-Range`
- `GET /videos/:slug/download` retorna `302` e o `Location` responde com `Content-Disposition: attachment; filename="<original_file_name>"`
- `GET /videos/:slug/stream` de um vídeo `draft` ou `processing` retorna `409` com `error: "VIDEO_NOT_READY"`
- `GET /videos/zzzzzzzzzzz/stream` (slug inexistente) retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.11 — Verificação ponta a ponta: upload → processamento → streaming

**Description:** Prova o fluxo completo da fase com a infraestrutura real: upload multipart direto ao storage, conclusão, processamento pelo worker e reprodução/download pela URL única.

**Technical actions:**

1. Criar `test/videos-flow.e2e-spec.ts` que sobe a API (reproduzindo a config global do `main.ts`) e um contexto `WorkerModule` no mesmo processo, ambos contra `db`, `minio` e `redis` do Compose (per `phase-03-videos/TD-11`, `phase-03-videos/TD-04`)
2. No teste: registrar/confirmar/logar um usuário, gerar uma fixture mp4 (`src/test/video-fixtures.ts`), iniciar o upload, enviar as partes por `fetch` PUT nas URLs pré-assinadas, concluir, aguardar (polling em `GET /videos/:id` com timeout) o status `ready` e validar stream (`302` → `206` com `Range`) e download (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`, `phase-03-videos/TD-09`)
3. Cobrir no mesmo arquivo o caminho de falha: um arquivo não-vídeo declarado como `video/mp4` termina em `failed` com `failureReason` preenchido (per `phase-03-videos/TD-10`, `phase-03-videos/TD-13`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo upload → processamento → streaming/download | E2E: HTTP via supertest + worker no mesmo processo + MinIO/Redis/Postgres reais | `test/videos-flow.e2e-spec.ts` |

**Dependencies:** SI-03.5, SI-03.7, SI-03.9, SI-03.10 — todos os endpoints e o worker

**Acceptance criteria:**

- O fluxo completo leva um vídeo de `draft` a `processing` e depois a `ready`, refletido em `GET /videos/:id`
- Depois de `ready`, `GET /videos/:id` retorna `durationSeconds` > 0, `metadata` preenchido e `thumbnailUrl` que responde `200` com `Content-Type: image/jpeg`
- Os slugs de dois vídeos enviados pelo mesmo usuário são diferentes, e cada `GET /videos/:slug/stream` aponta para o objeto do próprio vídeo
- Um arquivo não-vídeo enviado como `video/mp4` termina com `status: "failed"` e `failureReason` preenchido

---

### SI-03.12 — Documentação: OpenAPI exportado e CLAUDE.md com a seção de vídeos

**Description:** Mantém a documentação coerente com o código entregue: contrato OpenAPI reexportado e os dois `CLAUDE.md` descrevendo o módulo de vídeos, os endpoints, a fila/worker e o storage.

**Technical actions:**

1. Reexportar `nestjs-project/openapi.json` com `npm run openapi:export`, incluindo os 6 endpoints de vídeo e seus códigos de erro (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `nestjs-project/CLAUDE.md`: serviços `minio`, `redis` e `video-worker` (portas, healthchecks, verificações de prontidão), comandos do worker, chaves de env dos namespaces `storage`/`queue`/`videos` e a seção do módulo de vídeos (camadas, fila `video-processing`, ciclo de status, storage com endpoint interno/público) (per `phase-03-videos/TD-04`, `phase-03-videos/TD-07`, `phase-03-videos/TD-12`)
3. Atualizar o `CLAUDE.md` da raiz: fila definida como BullMQ/Redis na seção de arquitetura e uma seção "Vídeos" com endpoints, worker e storage, citando apenas arquivos e comportamentos existentes (per `phase-03-videos/TD-01`)

**Tests:** _(empty — documentation; the existing `src/openapi-export.integration-spec.ts` keeps guarding the export command)_

**Dependencies:** SI-03.11 — comportamento final verificado antes de documentar

**Acceptance criteria:**

- `nestjs-project/openapi.json` contém os caminhos `/videos`, `/videos/{id}`, `/videos/{id}/upload`, `/videos/{id}/upload/complete`, `/videos/{slug}/stream` e `/videos/{slug}/download`
- Todo arquivo, comando, serviço do Compose e variável de ambiente citados nas seções novas dos dois `CLAUDE.md` existem no repositório
- O `CLAUDE.md` da raiz não descreve mais a fila como "TBD"

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Also the storage key segment (per `phase-03-videos/TD-07`) |
| channel_id | uuid | FK → channels.id, not null, `ON DELETE CASCADE` | Owner channel (the uploading user's 1:1 channel) |
| slug | varchar(11) | unique, not null, immutable | Public URL identifier: 11 base62 chars from `node:crypto` (per `phase-03-videos/TD-08`) |
| title | varchar(100) | not null | Defaults to the original filename without extension, truncated to 100 chars; optional `title` on initiation overrides it (per `phase-03-videos/TD-02` Revision 2026-12-21) |
| status | enum `videos_status_enum` | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'failed'` | Upload/processing lifecycle only (per `phase-03-videos/TD-10` + Revision 2026-12-21) |
| original_file_name | varchar(255) | not null | As declared by the client at initiation |
| content_type | varchar(100) | not null | One of the allowlisted MIME types (per `phase-03-videos/TD-13`) |
| size_bytes | bigint | not null | Declared size; must equal the stored object's `ContentLength` at completion (per `phase-03-videos/TD-02`). Mapped to `number` via a column transformer |
| video_key | varchar(255) | not null | `videos/<id>/original` (per `phase-03-videos/TD-07`) |
| upload_id | varchar(255) | nullable | S3 multipart `UploadId`; set at initiation, cleared (`null`) after completion |
| thumbnail_key | varchar(255) | nullable | `thumbnails/<id>.jpg`; set by the worker when `ready` |
| duration_seconds | numeric(10,3) | nullable | From `ffprobe` `format.duration`; set when `ready` (per `phase-03-videos/TD-05`). Mapped to `number` via a column transformer |
| metadata | jsonb | nullable | Normalized probe result (container, size, bitrate, video/audio stream codecs, width, height, frame rate) (per `phase-03-videos/TD-05`) |
| failure_reason | varchar(500) | nullable | Short reason when `failed` (per `phase-03-videos/TD-10`) |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** Video → Channel (many-to-one, owning side via `channel_id`). `Channel` gains no inverse property in this phase (the videos module owns the relation; channels module stays untouched).
**Indexes:** `(slug)` — unique; `(channel_id)` — FK lookup.

**Status transitions** (per `phase-03-videos/TD-10`; every transition is a conditional `UPDATE … WHERE status = '<from>'`):

| From | To | Actor | When |
|------|----|-------|------|
| — | `draft` | API (`VideosService`) | Upload initiation (row created) |
| `draft` | `processing` | API (`VideosService`) | Upload completion succeeded (multipart completed + size verified) |
| `processing` | `ready` | Worker (`VideoProcessingProcessor`) | Probe + thumbnail succeeded |
| `processing` | `failed` | Worker (`VideoProcessingProcessor`) | Last attempt failed (attempts exhausted) or the file has no decodable video stream |

**Storage objects** (per `phase-03-videos/TD-07`): single private bucket (`S3_BUCKET`); keys `videos/<id>/original` and `thumbnails/<id>.jpg`; no public ACL.

### API Contracts

All URLs returned to clients (`upload.parts[].url`, `thumbnailUrl`, `Location`) are presigned with the **public** storage endpoint (`S3_PUBLIC_ENDPOINT`), never the internal Compose host (per `phase-03-videos/TD-07`). Error bodies follow the inherited envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`).

#### POST /videos (SI-03.4)

Starts an upload: creates the `draft` video row (pre-cadastro) and the S3 multipart upload, and returns one presigned `UploadPart` URL per part (per `phase-03-videos/TD-02`).

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- fileName: string, required — 1..255 characters
- fileSize: integer, required — ≥ 1; must be ≤ `VIDEO_MAX_UPLOAD_BYTES` (default 10 GiB)
- contentType: string, required — one of `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` (per `phase-03-videos/TD-13`)
- title: string, optional — 1..100 characters; when absent, title = `fileName` without extension (per `phase-03-videos/TD-02` Revision 2026-12-21)

**Response 201:**
- id: string (uuid)
- slug: string (11 chars)
- title: string
- status: `"draft"`
- upload: object
  - partSize: integer (bytes; `VIDEO_UPLOAD_PART_SIZE_BYTES`, default 64 MiB)
  - partCount: integer (`ceil(fileSize / partSize)`)
  - parts: array of `{ partNumber: integer (1-based), url: string }` — one per part, in order
  - expiresAt: string (ISO-8601) — URLs expire after `VIDEO_UPLOAD_URL_TTL_SECONDS`

**Error responses:**
- 400 validation error: when the body fails schema validation
- 401 UNAUTHORIZED: when the access token is missing/invalid (global guard)
- 413 VIDEO_TOO_LARGE: when `fileSize` exceeds `VIDEO_MAX_UPLOAD_BYTES`
- 415 UNSUPPORTED_VIDEO_TYPE: when `contentType` is not in the allowlist

---

#### GET /videos/:id (SI-03.5)

Owner view of a video, used to follow the status lifecycle (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer {access_token}

**Request path parameters:**
- id: string (uuid) — `ParseUUIDPipe`

**Response 200:**
- id: string (uuid)
- slug: string
- title: string
- status: `"draft" | "processing" | "ready" | "failed"`
- originalFileName: string
- contentType: string
- sizeBytes: integer
- durationSeconds: number | null
- metadata: object | null
- failureReason: string | null
- thumbnailUrl: string | null — presigned GET of `thumbnail_key` (TTL `VIDEO_PLAYBACK_URL_TTL_SECONDS`) when present, else `null`
- createdAt: string (ISO-8601)
- updatedAt: string (ISO-8601)

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401 UNAUTHORIZED: missing/invalid access token
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user's channel

---

#### GET /videos/:id/upload (SI-03.5)

Resume support (per `phase-03-videos/TD-02`): lists the parts already stored (`ListParts`) and re-issues presigned URLs for the missing ones.

**Request headers:**
- Authorization: Bearer {access_token}

**Request path parameters:**
- id: string (uuid) — `ParseUUIDPipe`

**Response 200:**
- id: string (uuid)
- status: `"draft"`
- partSize: integer
- partCount: integer
- uploadedParts: array of `{ partNumber: integer, etag: string, size: integer }`
- parts: array of `{ partNumber: integer, url: string }` — only the parts not yet uploaded
- expiresAt: string (ISO-8601)

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401 UNAUTHORIZED: missing/invalid access token
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user's channel
- 409 UPLOAD_NOT_IN_PROGRESS: when the video status is not `draft`

---

#### POST /videos/:id/upload/complete (SI-03.7)

Explicit completion (per `phase-03-videos/TD-03`): completes the multipart upload, verifies the stored object size against `size_bytes`, moves `draft → processing` and enqueues `process-video` (see Events/Messages).

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request path parameters:**
- id: string (uuid) — `ParseUUIDPipe`

**Request body:**
- parts: array, required, non-empty — `{ partNumber: integer ≥ 1, etag: string (non-empty) }`, each `partNumber` unique

**Response 202:**
- id: string (uuid)
- slug: string
- status: `"processing"`

**Error responses:**
- 400 validation error: when the body fails schema validation
- 400 UPLOAD_INCOMPLETE: when the storage rejects the part list (missing/invalid part or ETag) or the stored size differs from `size_bytes`
- 401 UNAUTHORIZED: missing/invalid access token
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user's channel
- 409 UPLOAD_NOT_IN_PROGRESS: when the video status is not `draft`

---

#### GET /videos/:slug/stream (SI-03.10)

Public playback (per `phase-03-videos/TD-09` + Revision 2026-12-21): authorizes and redirects to a short-lived presigned GET of `video_key`; the storage serves `Range` requests with `206 Partial Content`.

**Request path parameters:**
- slug: string — 11 characters `[0-9A-Za-z]`

**Response 302:**
- Location: presigned GET URL (TTL `VIDEO_PLAYBACK_URL_TTL_SECONDS`, `response-content-type` = `content_type`)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when no video has this slug
- 409 VIDEO_NOT_READY: when the video exists but its status is not `ready`

---

#### GET /videos/:slug/download (SI-03.10)

Public download of the original file (per `phase-03-videos/TD-09` + Revision 2026-12-21).

**Request path parameters:**
- slug: string — 11 characters `[0-9A-Za-z]`

**Response 302:**
- Location: presigned GET URL signed with `ResponseContentDisposition: attachment; filename="<original_file_name>"` (TTL `VIDEO_PLAYBACK_URL_TTL_SECONDS`)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when no video has this slug
- 409 VIDEO_NOT_READY: when the video exists but its status is not `ready`

---

#### Validation Rules — Video upload

- `fileName`: required, string, 1..255 characters
- `fileSize`: required, integer, ≥ 1 (upper bound enforced by the service against config → `VIDEO_TOO_LARGE`)
- `contentType`: required, string (allowlist enforced by the service → `UNSUPPORTED_VIDEO_TYPE`)
- `title`: optional, string, 1..100 characters
- `parts`: required, non-empty array; each item `partNumber` integer ≥ 1 and `etag` non-empty string; `partNumber` values unique

### Authorization Matrix

| Endpoint | Public | Authenticated | Owner | Notes |
|----------|--------|---------------|-------|-------|
| POST /videos | | ✓ | | Video is created in the caller's own channel (resolved from the JWT `sub`) |
| GET /videos/:id | | | ✓ | Non-owner → 404 VIDEO_NOT_FOUND (existence not revealed) |
| GET /videos/:id/upload | | | ✓ | Non-owner → 404 VIDEO_NOT_FOUND |
| POST /videos/:id/upload/complete | | | ✓ | Non-owner → 404 VIDEO_NOT_FOUND |
| GET /videos/:slug/stream | ✓ | ✓ | ✓ | `@Public()`; only `ready` videos (per `phase-03-videos/TD-09` Revision 2026-12-21); publication/visibility rules arrive in Phase 04 |
| GET /videos/:slug/download | ✓ | ✓ | ✓ | `@Public()`; only `ready` videos |

Ownership = `video.channel_id` equals the channel whose `user_id` is the authenticated user's id.

### Error Catalog

Inherited envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`); new codes are `DomainException` subclasses mapped by the existing `DomainExceptionFilter`.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VIDEO_TOO_LARGE | 413 | Video exceeds the maximum upload size | POST /videos with `fileSize` > `VIDEO_MAX_UPLOAD_BYTES` |
| UNSUPPORTED_VIDEO_TYPE | 415 | Video type is not supported | POST /videos with `contentType` outside the allowlist (per `phase-03-videos/TD-13`) |
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown id/slug, or id owned by another user's channel |
| UPLOAD_NOT_IN_PROGRESS | 409 | Video upload is not in progress | GET /videos/:id/upload or POST /videos/:id/upload/complete when status ≠ `draft` |
| UPLOAD_INCOMPLETE | 400 | Uploaded parts are missing or invalid | POST /videos/:id/upload/complete when the storage rejects the part list or the stored size ≠ `size_bytes` |
| VIDEO_NOT_READY | 409 | Video is not ready for playback | GET /videos/:slug/stream or /download when status ≠ `ready` |

Worker-side failures are not HTTP errors: they end in `status = 'failed'` with `failure_reason` (see Events/Messages).

### Events/Messages

#### process-video (queue `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer` (wrapping the `video-processing` BullMQ queue), called by `VideosService.completeUpload` right after `draft → processing` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`)
**Consumer:** `VideoProcessingProcessor` (`@Processor('video-processing')`, `WorkerHost`) — registered only in the worker container's `WorkerModule` (per `phase-03-videos/TD-04`)
**Trigger:** successful upload completion (`POST /videos/:id/upload/complete`)
**Job options:** `jobId = videoId` (dedup), `attempts = VIDEO_PROCESSING_ATTEMPTS` (default 3), `backoff = { type: 'exponential', delay: 5000 }`, `removeOnComplete = true`, `removeOnFail = { count: 100 }` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-10`)
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-10`) — the consumer is idempotent: it acts only when the row is `processing`, and writes `ready`/`failed` with `WHERE status = 'processing'`.

**Consumer steps** (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`):
1. Load the video; skip (complete without work) when status ≠ `processing`.
2. Presign a GET of `video_key` with the **internal** endpoint and pass it as FFmpeg input (no local copy).
3. `ffprobe -v error -print_format json -show_format -show_streams <url>` → `duration_seconds` + normalized `metadata`; no video stream → unrecoverable failure (`UnrecoverableError`, no retries).
4. `ffmpeg -ss <t> -i <url> -frames:v 1 -vf scale=1280:-2 -f image2 -c:v mjpeg pipe:1` with `t` = 10% of duration (clamped to the last valid second, `0` when unknown) → upload JPEG to `thumbnails/<id>.jpg`.
5. Conditional update → `ready` with `duration_seconds`, `metadata`, `thumbnail_key`.

**Failure outcome:** on the final attempt (`attemptsMade >= attempts`) or on `UnrecoverableError`, the `failed` worker event sets `status = 'failed'` and `failure_reason` (truncated to 500 chars).

---

## Dependency Map

```
SI-03.1 (root — dependências, config, MinIO/Redis/FFmpeg)
├── SI-03.2 — depends on SI-03.1 (SDK S3 + namespace storage + serviço minio)
│   └── SI-03.4 — depends on SI-03.2 + SI-03.3 (StorageService e entidade Video)
│       ├── SI-03.5 — depends on SI-03.4 (VideosModule/Controller e vídeos draft)
│       │   └── SI-03.7 — depends on SI-03.5 + SI-03.6 (exceções/posse + producer da fila)
│       │       └── SI-03.9 — depends on SI-03.6 + SI-03.7 + SI-03.8 (vídeos em processing + FFmpeg)
│       │           └── SI-03.10 — depends on SI-03.4 + SI-03.9 (vídeos chegam a ready)
│       │               └── SI-03.11 — depends on SI-03.5 + SI-03.7 + SI-03.9 + SI-03.10 (fluxo completo)
│       │                   └── SI-03.12 — depends on SI-03.11 (documenta o comportamento verificado)
│       └── SI-03.6 — depends on SI-03.1 + SI-03.4 (namespace queue + VideosModule)
└── SI-03.8 — depends on SI-03.1 (FFmpeg na imagem)
SI-03.3 (root — entidade Video + migration)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, namespaces de configuração e serviços Docker
- [ ] SI-03.2 — Módulo de storage (S3/MinIO)
- [ ] SI-03.3 — Entidade Video e migration da tabela videos
- [ ] SI-03.4 — Endpoint POST /videos (início do upload e pré-cadastro como rascunho)
- [ ] SI-03.5 — Endpoints GET /videos/:id e GET /videos/:id/upload (status e retomada)
- [ ] SI-03.6 — Fila de processamento (BullMQ) e producer do job process-video
- [ ] SI-03.7 — Endpoint POST /videos/:id/upload/complete (conclusão e enfileiramento)
- [ ] SI-03.8 — Extração de metadados e thumbnail com FFmpeg
- [ ] SI-03.9 — Worker de vídeo: processamento do job e container dedicado
- [ ] SI-03.10 — Endpoints GET /videos/:slug/stream e GET /videos/:slug/download
- [ ] SI-03.11 — Verificação ponta a ponta: upload → processamento → streaming
- [ ] SI-03.12 — Documentação: OpenAPI exportado e CLAUDE.md com a seção de vídeos

**Full test suites:**

- [ ] Infra sobe com o backend (`cd nestjs-project && docker compose up -d && docker compose ps` — `db`, `mailpit`, `minio`, `redis` saudáveis e `video-worker` em execução)
- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
