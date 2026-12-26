# Multi-arch:
# docker buildx build --platform linux/amd64,linux/arm64 \
#   -f apps/web/Dockerfile -t codelit/frontlit-web:k3s --push .
# Install and build run on the build machine's own platform ($BUILDPLATFORM):
# the output is JavaScript, the same for every target, and emulating arm64 on
# an x86 builder (or the reverse) is several times slower. Only the runtime
# stage below is the target platform.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.1-alpine AS base

FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json bun.lock ./
COPY patches ./patches
COPY apps/web ./apps/web
COPY packages/api-contract ./packages/api-contract
COPY packages/page-builder ./packages/page-builder
COPY packages/text-editor ./packages/text-editor
COPY packages/media-uploader ./packages/media-uploader

RUN bun install --frozen-lockfile

FROM deps AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# One command, so packages that don't depend on each other build in parallel.
RUN bun run --filter @frontlit/api-contract --filter @frontlit/text-editor --filter @frontlit/media-uploader --filter @frontlit/page-builder build
RUN bun run --filter @frontlit/web build

# What the image runs: the standalone server with its static files. The .nft.json
# traces are only read during the build. sharp (with libvips) is traced into
# every standalone output, but only the image optimizer loads it, and the admin
# app turns that off (next.config.mjs).
RUN cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static \
    && cp -r apps/web/public apps/web/.next/standalone/apps/web/public \
    && find apps/web/.next/standalone -name '*.nft.json' -delete \
    && rm -rf apps/web/.next/standalone/node_modules/.bun/sharp@* \
        apps/web/.next/standalone/node_modules/.bun/@img+*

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
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

COPY --from=builder --chown=1001:1001 /app/apps/web/.next/standalone ./

USER 1001:1001

EXPOSE 3000

CMD ["node", "apps/web/server.js"]
