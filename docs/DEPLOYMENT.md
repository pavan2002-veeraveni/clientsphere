# ClientSphere Deployment Guide

## 1. Local Development Setup
1. Copy `.env.example` to `.env` and set `DATABASE_URL`, `REDIS_URL`, and random JWT secrets.
2. Install Node workspace packages: `pnpm install`.
3. Build shared packages and generate Prisma client:
   ```bash
   pnpm --filter @clientsphere/shared-types build
   pnpm --filter @clientsphere/validation build
   pnpm --filter @clientsphere/api-contracts build
   pnpm prisma:generate
   ```
4. Apply database migrations & synthetic seed data:
   ```bash
   pnpm prisma:migrate
   pnpm prisma:seed
   ```
5. Start FastAPI Intelligence (`services/intelligence`), Express API (`apps/api`), BullMQ Workers, and Next.js (`apps/web`).

## 2. Containerized Stack (`docker-compose.yml`)
- **Edge Network (`edge_net`)**: Nginx (`:80`, `:443` TLS) proxies `/` to Next.js (`web:3000`) and `/api/` + `/api-docs` to Express (`api:4000`).
- **Private Backend Network (`backend_net`, `internal: true`)**: PostgreSQL (`:5432`), Redis (`:6379`), FastAPI Intelligence (`:8000`), and BullMQ Workers (`worker`) are isolated from public exposure.
- **Persistent Volumes**: `pg_data` and `redis_data`.
- Generate dev TLS certs via `bash infrastructure/scripts/generate-dev-certs.sh` and launch:
  ```bash
  docker compose up --build -d
  ```

## 3. Backups, Restore & Rollback
- **Compressed Backup + SHA-256 Checksum**: `DATABASE_URL=... bash infrastructure/scripts/backup.sh`
- **Restore & Integrity Check**: `DATABASE_URL=... bash infrastructure/scripts/restore.sh backups/clientsphere_<timestamp>.sql.gz`
- **Deployment Rollback**: `.github/workflows/deploy.yml` tags every service image with immutable Git SHA (`ghcr.io/<repo>/*:<sha>`). To roll back, trigger `workflow_dispatch` with the previous verified `image_tag` and restore DB snapshot if an incompatible schema change occurred.
