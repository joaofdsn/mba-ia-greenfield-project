---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-21T22:07:17-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T22:05:55-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "Who may stream/download a ready video in Phase 03 (public vs owner-only)"
    resolved_by: phase-03-videos/TD-09
  - id: AMB-2
    status: resolved
    summary: "Video status `draft` overlaps Phase 04's rascunho → publicação flow"
    resolved_by: phase-03-videos/TD-10
  - id: AMB-3
    status: resolved
    summary: "Which metadata the client sends when the upload (draft) is initiated"
    resolved_by: phase-03-videos/TD-02
  - id: MD-1
    status: resolved
    summary: "No TD fixes the canonical env/config keys for storage, queue and worker"
    resolved_by: phase-03-videos/TD-12
  - id: MD-2
    status: resolved
    summary: "No TD defines which file types are accepted as video uploads"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-1
    status: resolved
    summary: "TD-12 pending — Configuration Keys for Storage, Queue and Video Limits"
    resolved_by: phase-03-videos/TD-12
  - id: OQ-2
    status: resolved
    summary: "TD-13 pending — Accepted Upload File Types"
    resolved_by: phase-03-videos/TD-13
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **MD-1** _(resolved_by phase-03-videos/TD-12)_ — No TD fixed the canonical env/config keys for storage, queue and worker; `/research` added TD-12 to the phase-scope doc.
- **MD-2** _(resolved_by phase-03-videos/TD-13)_ — No TD defined which file types are accepted as video uploads; `/research` added TD-13 to the phase-scope doc.
- **AMB-1** _(resolved_by phase-03-videos/TD-09)_ — Stream/download access in Phase 03: public by slug for `ready` videos; Phase 04 adds publication/visibility. Recorded as a Revision on TD-09.
- **AMB-2** _(resolved_by phase-03-videos/TD-10)_ — `draft → processing → ready | failed` kept as the upload/processing lifecycle; Phase 04 models publication as a separate attribute. Recorded as a Revision on TD-10.
- **AMB-3** _(resolved_by phase-03-videos/TD-02)_ — Draft created from filename, size and content type (optional title; default = filename without extension). Recorded as a Revision on TD-02.
- **OQ-1** _(resolved_by phase-03-videos/TD-12)_ — TD-12 decided: B (everything in env, three namespaces: storage, queue, videos).
- **OQ-2** _(resolved_by phase-03-videos/TD-13)_ — TD-13 decided: A (allowlist of declared MIME types at initiation + probe as the real gate).
