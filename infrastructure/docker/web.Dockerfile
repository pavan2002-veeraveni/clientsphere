FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/validation/package.json packages/validation/
COPY packages/api-contracts/package.json packages/api-contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile || pnpm install --no-frozen-lockfile

COPY packages ./packages
COPY apps/web ./apps/web

RUN pnpm --filter @clientsphere/shared-types build \
 && pnpm --filter @clientsphere/validation build \
 && pnpm --filter @clientsphere/api-contracts build \
 && pnpm --filter @clientsphere/web build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=base /app ./
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@clientsphere/web", "start"]
