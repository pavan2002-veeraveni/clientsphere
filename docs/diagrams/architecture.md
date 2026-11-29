# ClientSphere High-Level Architecture Diagram

```mermaid
flowchart TB
    Client["Browser / External Webhooks"] -->|HTTPS :443| Nginx["Nginx Reverse Proxy"]
    Nginx -->|/| Web["Next.js 15 App Router (:3000)"]
    Nginx -->|/api/v1 & /api-docs| Api["Express Core API (:4000)"]

    Web -->|Axios + JWT + CSRF| Api
    Api -->|Prisma ORM| PG[("PostgreSQL (:5432)")]
    Api -->|Cache & Rate Limits| Redis[("Redis (:6379)")]
    Api -->|Enqueue Jobs| Redis
    Redis -->|Consume Jobs| Workers["BullMQ Workers"]
    Workers -->|Prisma ORM| PG
    Api -->|HTTPX Contract| Intel["FastAPI Intelligence (:8000)"]
    Workers -->|Batch CSV & Rules| Intel
```
