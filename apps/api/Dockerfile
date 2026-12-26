# Multi-arch:
# docker buildx build --platform linux/amd64,linux/arm64 \
#   -f apps/api/Dockerfile -t codelit/frontlit:k3s --push .
# Install and build run on the build machine's own platform ($BUILDPLATFORM):
# the output is JavaScript, the same for every target, and emulating arm64 on
# an x86 builder (or the reverse) is several times slower. The API is bundled
# with its dependencies (apps/api/scripts/bundle.mjs), so the image has no
# node_modules. A dependency with native binaries would need them added here.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.1-alpine AS base

FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/api-contract ./packages/api-contract
COPY packages/text-editor ./packages/text-editor
COPY packages/page-builder ./packages/page-builder
COPY packages/media-uploader/package.json ./packages/media-uploader/package.json
COPY apps/api ./apps/api

RUN bun install --frozen-lockfile --filter=@frontlit/api --filter=@frontlit/api-contract --filter=@frontlit/text-editor --filter=@frontlit/page-builder

FROM deps AS builder
WORKDIR /app
# One command, so packages that don't depend on each other build in parallel.
RUN bun run --filter @frontlit/api-contract --filter @frontlit/text-editor build
# Only the React-free entries: page/site file validation and the canonical
# serializer (zod and jsonc-parser are bundled into it), and the consent core.
RUN bun run --filter @frontlit/page-builder build:schema
RUN bun run --filter @frontlit/api build
# Only drizzle-kit reads the schema snapshots; the migrator needs the SQL files
# and the journal.
RUN rm apps/api/drizzle/meta/*_snapshot.json

# The runtime: a shell, Node.js and the libraries it needs, as a root file system
# of its own. Leaves out what node:24-alpine adds (npm, yarn, headers, OpenSSL)
# and the debug symbols of the node binary. Keep this stage identical in the
# three app Dockerfiles, so the images share the layer.
FROM node:24-alpine AS runtime
RUN apk add --no-cache binutils \
    && mkdir -p /rootfs/etc/apk /rootfs/usr/local/bin /rootfs/app \
    && install -d -m 1777 /rootfs/tmp \
    && cp -r /etc/apk/keys /etc/apk/repositories /rootfs/etc/apk/ \
    && apk add --root /rootfs --initdb --no-cache \
        alpine-release busybox ca-certificates-bundle libstdc++ \
    && strip --strip-unneeded -o /rootfs/usr/local/bin/node /usr/local/bin/node \
    && echo 'app:x:1001:' >> /rootfs/etc/group \
    && echo 'app:x:1001:1001:app:/app:/sbin/nologin' >> /rootfs/etc/passwd \
    && chroot /rootfs /usr/local/bin/node --version

FROM scratch AS runner
COPY --from=runtime /rootfs /
WORKDIR /app

ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ENV NODE_ENV=production

COPY --from=builder --chown=1001:1001 /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=1001:1001 /app/apps/api/drizzle ./apps/api/drizzle
COPY --from=builder --chown=1001:1001 /app/apps/api/dist ./apps/api/dist

USER 1001:1001

EXPOSE 4000

CMD ["sh", "-c", "node apps/api/dist/db/migrate.js && exec node apps/api/dist/index.js"]
