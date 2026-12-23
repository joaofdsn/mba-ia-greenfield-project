---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.5
target_file: test/videos-owner-access.e2e-spec.ts
---

# GET /videos/:id e GET /videos/:id/upload — Test Plan

## Application Overview

Rotas do dono do vídeo. `GET /videos/:id` devolve o vídeo com seu `status` (ciclo `draft → processing → ready | failed`) para acompanhamento; `GET /videos/:id/upload` dá suporte à retomada de um upload interrompido, listando as partes já gravadas no storage (`uploadedParts`) e reemitindo URLs pré-assinadas apenas para as partes que faltam. Não-dono recebe `404 VIDEO_NOT_FOUND` (a existência não é revelada); upload fora de `draft` → `409 UPLOAD_NOT_IN_PROGRESS`; `id` não-UUID → `400 VALIDATION_ERROR`.

## Test Scenarios

### 1. Consultar o próprio vídeo

**Setup:** `beforeEach` limpa as tabelas; `beforeAll` sobe a aplicação via `Test.createTestingModule({ imports: [AppModule] })` com `ValidationPipe` + filtros globais, contra `db`, `minio` e `redis` do Compose; dois usuários (dono e outro) registrados, confirmados e logados; o dono cria um vídeo com `POST /videos`.

#### 1.1. dono-consulta-video-em-rascunho

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/:id com o token do dono, para o vídeo recém-criado
    - expect: status `200`
    - expect: body com `status: "draft"`, `slug`, `sizeBytes` igual ao `fileSize` declarado e `thumbnailUrl: null`

#### 1.2. outro-usuario-recebe-404

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/:id com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/:id/upload com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 1.3. id-invalido-retorna-400

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/not-a-uuid com o token do dono
    - expect: status `400` com `error: "VALIDATION_ERROR"`

### 2. Retomar um upload interrompido

**Setup:** mesmo do grupo 1; o vídeo é criado com `fileSize` de 3 partes (`3 × VIDEO_UPLOAD_PART_SIZE_BYTES - 1`) e apenas a parte 1 é enviada por `fetch` PUT na URL pré-assinada.

#### 2.1. lista-partes-enviadas-e-reemite-as-faltantes

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/:id/upload com o token do dono
    - expect: status `200` com `status: "draft"` e `partCount = 3`
    - expect: `uploadedParts` contém apenas `partNumber: 1`, com `etag` e `size`
    - expect: `parts` contém URLs apenas para as partes 2 e 3, no host de `S3_PUBLIC_ENDPOINT`

#### 2.2. upload-fora-de-rascunho-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. Colocar o vídeo em `processing` (atualização direta da linha no banco de teste)
  2. GET /videos/:id/upload com o token do dono
    - expect: status `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`
