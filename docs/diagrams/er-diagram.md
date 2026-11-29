# ClientSphere Entity-Relationship Diagram

```mermaid
erDiagram
    organizations ||--o{ users : contains
    organizations ||--o{ leads : owns
    organizations ||--o{ contacts : owns
    organizations ||--o{ companies : owns
    organizations ||--o{ opportunities : owns
    organizations ||--o{ pipelines : configures

    contacts ||--o{ contact_companies : affiliates
    companies ||--o{ contact_companies : employs
    pipelines ||--o{ pipeline_stages : contains
    pipelines ||--o{ opportunities : tracks
    pipeline_stages ||--o{ opportunities : stage
    opportunities ||--o{ opportunity_team_members : collaborates
    users ||--o{ opportunity_team_members : assigned
    opportunities ||--o{ opportunity_contacts : links
    opportunities ||--o{ opportunity_companies : links
    activities ||--o{ activity_associations : targets
    import_jobs ||--o{ import_records : processes
    import_jobs ||--o{ import_errors : errors
    automation_rules ||--o{ automation_executions : triggers
```
