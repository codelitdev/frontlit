# Multi-arch:
# docker buildx build --platform linux/amd64,linux/arm64 \
#   -f apps/sites/Dockerfile -t codelit/frontlit-sites:k3s --push .
# Install and build run on the build machine's own platform ($BUILDPLATFORM):
# the output is JavaScript, the same for every target, and emulating arm64 on
# an x86 builder (or the reverse) is several times slower. Only the runtime
# stage below is the target platform, with sharp's native binaries for it.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.1-alpine AS base

FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json bun.lock ./
COPY patches ./patches
COPY apps/sites ./apps/sites
COPY packages/api-contract ./packages/api-contract
COPY packages/page-builder ./packages/page-builder
COPY packages/text-editor ./packages/text-editor
COPY packages/media-uploader ./packages/media-uploader
COPY packages/site-seo ./packages/site-seo

RUN bun install --frozen-lockfile

FROM deps AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
# Read by `next build` (next.config.mjs), not at runtime.
ARG DEPLOYMENT_ID
ARG ASSET_PREFIX
ENV DEPLOYMENT_ID=$DEPLOYMENT_ID ASSET_PREFIX=$ASSET_PREFIX

# One command, so packages that don't depend on each other build in parallel.
RUN bun run --filter @frontlit/api-contract --filter @frontlit/text-editor --filter @frontlit/media-uploader --filter @frontlit/page-builder --filter @frontlit/site-seo build
RUN bun run --filter @frontlit/sites build

# What the image runs: the standalone server with its static files. The .nft.json
# traces are only read during the build.
RUN cp -r apps/sites/.next/static apps/sites/.next/standalone/apps/sites/.next/static \
    && cp -r apps/sites/public apps/sites/.next/standalone/apps/sites/public \
    && find apps/sites/.next/standalone -name '*.nft.json' -delete

# sharp (Next.js image optimization) is the one native module traced into the
# standalone output. Replace the binaries traced for the build platform with
# the target platform's (@img/sharp-*, which include libvips), at the version
# the lockfile resolved, without running anything for that platform. The
# runtime is Alpine, so only the musl builds are needed.
ARG TARGETARCH
RUN version=$(ls node_modules/.bun | sed -n 's/^sharp@\([0-9.]*\).*/\1/p' | head -n 1) \
    && test -n "$version" \
    && mkdir -p /target-sharp && cd /target-sharp \
    && printf '{"dependencies":{"sharp":"%s"}}' "$version" > package.json \
    && bun install --production --os=linux \
        --cpu=$([ "$TARGETARCH" = amd64 ] && echo x64 || echo "$TARGETARCH") \
    && cd /app/apps/sites/.next/standalone \
    && find . -path '*/@img/sharp-*' -prune -exec rm -rf {} + \
    && rm -rf node_modules/.bun/@img+sharp-* \
    && dir=$(ls -d node_modules/.bun/sharp@*/node_modules) \
    && mkdir -p "$dir/@img" \
    && cp -R /target-sharp/node_modules/@img/sharp-*linuxmusl-* "$dir/@img/"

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
ENV PORT=3002

COPY --from=builder --chown=1001:1001 /app/apps/sites/.next/standalone ./

USER 1001:1001

EXPOSE 3002

CMD ["node", "apps/sites/server.js"]
