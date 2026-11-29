# ClientSphere Core Operational Data Flows

```mermaid
sequenceDiagram
    participant U as User / UI
    participant API as Express Core API
    participant DB as PostgreSQL
    participant Q as Redis / BullMQ
    participant PY as FastAPI Intelligence

    Note over U,PY: 1. CSV Import & Duplicate Review Flow
    U->>API: POST /api/v1/imports/preview
    API->>PY: POST /api/v1/processing/csv/preview
    PY-->>API: Suggested column mapping + normalized sample
    API-->>U: Preview response
    U->>API: POST /api/v1/imports
    API->>DB: Create ImportJob (PENDING)
    API->>Q: Enqueue process-csv-import
    Q->>PY: POST /api/v1/processing/csv/validate
    PY-->>Q: Valid rows + Duplicate candidates + Row errors
    Q->>DB: Persist Leads, ImportRecords, ImportErrors, DuplicateCandidates
```
