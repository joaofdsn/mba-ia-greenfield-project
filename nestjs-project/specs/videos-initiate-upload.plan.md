---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.4
target_file: test/videos-initiate-upload.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

`POST /videos` inicia o upload de um vídeo de até 10GB sem que os bytes passem pela API: pré-cadastra o vídeo como `draft` no canal do usuário autenticado (slug único de 11 caracteres, título padrão = nome do arquivo sem extensão), abre um multipart upload no object storage (MinIO) e devolve uma URL pré-assinada por parte (`upload.parts[]`), assinadas com o endpoint público. Tamanho acima de `VIDEO_MAX_UPLOAD_BYTES` → `413 VIDEO_TOO_LARGE`; tipo fora da allowlist → `415 UNSUPPORTED_VIDEO_TYPE`; body inválido → `400 VALIDATION_ERROR`; sem token → `401`.

## Test Scenarios

### 1. Iniciar upload e pré-cadastrar o vídeo como rascunho

**Setup:** `beforeEach` limpa as tabelas (`cleanAllTables`) e a fila; `beforeAll` sobe a aplicação via `Test.createTestingModule({ imports: [AppModule] })` reproduzindo `ValidationPipe` + filtros globais do `main.ts`, contra `db`, `minio` e `redis` do Compose; usuário registrado, confirmado e logado para obter o `access_token`.

#### 1.1. inicia-upload-retorna-rascunho-e-urls-das-partes

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos com `Authorization: Bearer <token>` e body `{ "fileName": "aula.mp4", "fileSize": 150000000, "contentType": "video/mp4" }`
    - expect: status `201`
    - expect: body com `status: "draft"`, `title: "aula"`, `slug` com 11 caracteres `[0-9A-Za-z]` e `id` UUID
    - expect: `upload.partCount = 3`, `upload.parts` com 3 itens (`partNumber` 1..3) e `upload.expiresAt` ISO-8601
    - expect: toda `upload.parts[].url` usa o host de `S3_PUBLIC_ENDPOINT` (não `minio`)
  2. Consultar a tabela `videos` pelo `id` retornado
    - expect: linha com `status = 'draft'`, `channel_id` do canal do usuário, `upload_id` preenchido e `video_key = videos/<id>/original`

#### 1.2. titulo-explicito-substitui-o-padrao

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos com body `{ "fileName": "aula.mp4", "fileSize": 1000, "contentType": "video/mp4", "title": "Minha aula" }`
    - expect: status `201` com `title: "Minha aula"` e `upload.partCount = 1`

### 2. Rejeições na abertura do upload

**Setup:** mesmo do grupo 1.

#### 2.1. tamanho-acima-do-limite-retorna-413

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos com `fileSize` = `VIDEO_MAX_UPLOAD_BYTES + 1` e `contentType: "video/mp4"`
    - expect: status `413` com `{ "statusCode": 413, "error": "VIDEO_TOO_LARGE" }`
    - expect: nenhuma linha criada na tabela `videos`

#### 2.2. tipo-nao-suportado-retorna-415

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos com `contentType: "application/pdf"`
    - expect: status `415` com `error: "UNSUPPORTED_VIDEO_TYPE"`
    - expect: nenhuma linha criada na tabela `videos`

#### 2.3. sem-token-retorna-401

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos sem header `Authorization`, com body válido
    - expect: status `401`

#### 2.4. body-invalido-retorna-400

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos com body sem `fileName`
    - expect: status `400` com `error: "VALIDATION_ERROR"` e `message` como array
