---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/:id/upload/complete — Test Plan

## Application Overview

Conclusão explícita do upload. O dono informa as partes enviadas (`partNumber` + `etag`); a API confere as partes e a soma dos tamanhos contra o storage **antes** de completar o multipart, completa o objeto `videos/<id>/original`, move o vídeo de `draft` para `processing` (transição condicional) e publica o job `process-video` na fila `video-processing` (BullMQ/Redis), com `jobId` igual ao id do vídeo. Responde `202 Accepted` porque o processamento é assíncrono. Partes faltando/inválidas → `400 UPLOAD_INCOMPLETE` (vídeo segue `draft` e retomável); vídeo fora de `draft` → `409 UPLOAD_NOT_IN_PROGRESS`; `parts` vazio → `400 VALIDATION_ERROR`.

## Test Scenarios

### 1. Concluir upload e disparar o processamento

**Setup:** `beforeEach` limpa as tabelas e esvazia a fila `video-processing` (`queue.obliterate({ force: true })`); `beforeAll` sobe a aplicação via `Test.createTestingModule({ imports: [AppModule] })` com `ValidationPipe` + filtros globais, contra `db`, `minio` e `redis` do Compose (sem worker — o job deve permanecer na fila); usuário registrado, confirmado e logado; vídeo criado com `POST /videos` e partes enviadas por `fetch` PUT nas URLs pré-assinadas, guardando os `ETag` das respostas.

#### 1.1. conclui-upload-move-para-processing-e-enfileira

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos/:id/upload/complete com o token do dono e `{ "parts": [{ "partNumber": 1, "etag": "<etag>" }] }`
    - expect: status `202` com `{ id, slug, status: "processing" }`
  2. Consultar storage, banco e fila
    - expect: o objeto `videos/<id>/original` existe no bucket com `ContentLength` igual ao `fileSize` declarado
    - expect: a linha do vídeo tem `status = 'processing'` e `upload_id` nulo
    - expect: a fila `video-processing` tem o job `process-video` com id igual ao `id` do vídeo e payload `{ "videoId": "<id>" }`

### 2. Rejeições na conclusão

**Setup:** mesmo do grupo 1.

#### 2.1. parte-faltando-retorna-400-e-mantem-rascunho

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. Criar um vídeo de 2 partes e enviar apenas a parte 1
  2. POST /videos/:id/upload/complete com as partes 1 e 2 (ETag da parte 2 inventado)
    - expect: status `400` com `error: "UPLOAD_INCOMPLETE"`
  3. GET /videos/:id/upload com o token do dono
    - expect: status `200` com `status: "draft"` e a parte 2 em `parts` (retomável)

#### 2.2. video-ja-em-processing-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. Concluir o upload com sucesso (status `processing`)
  2. POST /videos/:id/upload/complete novamente com as mesmas partes
    - expect: status `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`

#### 2.3. lista-de-partes-vazia-retorna-400

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-22T02:24:00Z

**Steps:**
  1. POST /videos/:id/upload/complete com `{ "parts": [] }`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
