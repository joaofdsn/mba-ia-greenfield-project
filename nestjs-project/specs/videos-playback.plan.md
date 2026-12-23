---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: test/videos-playback.e2e-spec.ts
---

# GET /videos/:slug/stream e GET /videos/:slug/download — Test Plan

## Application Overview

Rotas públicas (`@Public()`) da URL única do vídeo. Para vídeos `ready`, a API responde `302` com `Location` apontando para uma URL pré-assinada de curta duração no endpoint público do storage; o storage atende `Range` com `206 Partial Content` (streaming sem download completo). O download usa a mesma mecânica com `Content-Disposition: attachment; filename="<original_file_name>"`. Slug inexistente → `404 VIDEO_NOT_FOUND`; vídeo existente fora de `ready` → `409 VIDEO_NOT_READY`.

## Test Scenarios

### 1. Reproduzir e baixar um vídeo pronto

**Setup:** `beforeEach` limpa as tabelas; `beforeAll` sobe a aplicação via `Test.createTestingModule({ imports: [AppModule] })` com `ValidationPipe` + filtros globais, contra `db`, `minio` e `redis` do Compose; um vídeo `ready` é preparado gravando no bucket o objeto `videos/<id>/original` (fixture mp4 gerada por FFmpeg) e inserindo a linha `ready` com `original_file_name = "aula.mp4"`.

#### 1.1. stream-redireciona-para-url-publica-e-atende-range

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/:slug/stream sem `Authorization`
    - expect: status `302` com header `Location` no host de `S3_PUBLIC_ENDPOINT`
  2. GET na URL do `Location` (resolvida para o MinIO acessível pelo teste) com `Range: bytes=0-1023`
    - expect: status `206` com 1024 bytes e header `Content-Range: bytes 0-1023/<tamanho>`

#### 1.2. download-redireciona-com-content-disposition-attachment

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/:slug/download sem `Authorization`
    - expect: status `302` com header `Location`
  2. GET na URL do `Location`
    - expect: status `200` com `Content-Disposition: attachment; filename="aula.mp4"`

### 2. Vídeo indisponível

**Setup:** mesmo do grupo 1.

#### 2.1. video-nao-pronto-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. Criar um vídeo `draft` (via `POST /videos` autenticado) e outro em `processing`
  2. GET /videos/:slug/stream de cada um
    - expect: status `409` com `error: "VIDEO_NOT_READY"`
  3. GET /videos/:slug/download do vídeo `draft`
    - expect: status `409` com `error: "VIDEO_NOT_READY"`

#### 2.2. slug-inexistente-retorna-404

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. GET /videos/zzzzzzzzzzz/stream
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
