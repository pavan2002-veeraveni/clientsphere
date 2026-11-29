FROM node:22-alpine AS base
RUN apk add --no-cache openssl && corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/validation/package.json packages/validation/
COPY packages/api-contracts/package.json packages/api-contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile || pnpm install --no-frozen-lockfile

COPY packages ./packages
COPY apps/api ./apps/api

RUN pnpm --filter @clientsphere/shared-types build \
 && pnpm --filter @clientsphere/validation build \
 && pnpm --filter @clientsphere/api-contracts build \
 && DATABASE_URL="postgresql://build:build@localhost:5432/build" pnpm --filter @clientsphere/api prisma:generate \
 && pnpm --filter @clientsphere/api build

FROM node:22-alpine AS runner
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production

COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/packages ./packages
COPY --from=base /app/apps/api/dist ./apps/api/dist
COPY --from=base /app/apps/api/package.json ./apps/api/package.json
COPY --from=base /app/apps/api/prisma ./apps/api/prisma
COPY --from=base /app/apps/api/node_modules ./apps/api/node_modules

USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
