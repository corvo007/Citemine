# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS node
FROM ubuntu:24.04 AS base
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libstdc++6 libssl3t64 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 citemine \
    && useradd --uid 10001 --gid 10001 --create-home citemine \
    && mkdir -p /data && chown citemine:citemine /data

FROM base AS build
COPY --from=node /usr/local/ /usr/local/
COPY --from=node /opt/ /opt/
ARG TARGETARCH
RUN test "$TARGETARCH" = amd64
WORKDIR /app
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --ignore-scripts && npm rebuild better-sqlite3
COPY . .
RUN node -e 'const fs=require("node:fs"); for(const p of ["resources/models/pp_doclayoutv3.onnx","resources/models/tatr_structure.onnx","resources/models/discourse/discourse.int8.onnx"]) { if(fs.readFileSync(p).subarray(0,80).toString().startsWith("version https://git-lfs")) throw new Error("Run git lfs pull before building: "+p); }'
# package.mjs stages the current wrapper and verifies the native API (scripts/stage-docext.mjs).
RUN yarn --cwd frontend install --frozen-lockfile && yarn --cwd frontend build
# .git is not in the build context: the commit Settings → About shows comes in as a build argument.
ARG CITEMINE_COMMIT_HASH=""
# Telemetry keys for official images only (scripts/build-meta.mjs); a self-built image sends nothing.
ARG CITEMINE_SENTRY_DSN=""
ARG CITEMINE_MIXPANEL_TOKEN=""
RUN node scripts/package.mjs

FROM base AS runtime
WORKDIR /app
COPY --from=build /app/release/citemine/ ./
ENV CITEMINE_DATA_DIR=/data CITEMINE_HOST=0.0.0.0 PORT=3000 CITEMINE_FORCE_CPU=1
USER citemine
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
    CMD ["/app/node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(h=>{if(h.service!=='citemine')process.exit(1)}).catch(()=>process.exit(1))"]
ENTRYPOINT ["/app/node", "--disable-wasm-trap-handler", "/app/citemine.js"]
CMD ["serve"]
