# syntax=docker/dockerfile:1
# Build context: repository root (render.yaml sets dockerContext: .)

# ---- build: full workspace install (tsc lives in root devDependencies) ----
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/engine/package.json packages/engine/
COPY packages/analyzer/package.json packages/analyzer/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
COPY services/calc-worker/package.json services/calc-worker/
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY packages/core packages/core
COPY packages/engine packages/engine
COPY services/calc-worker services/calc-worker
RUN npm run build --workspace @poe2-intel/core \
 && npm run build --workspace @poe2-intel/engine \
 && npm run build --workspace @poe2-intel/calc-worker

# ---- runtime: compiled JS + pinned PoB2 WASM runtime only (no third-party runtime deps) ----
FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    PORT=8787 \
    POB2_RUNTIME_DIR=/app/pob-calc
WORKDIR /app

COPY --from=build /src/packages/core/package.json node_modules/@poe2-intel/core/package.json
COPY --from=build /src/packages/core/dist node_modules/@poe2-intel/core/dist
COPY --from=build /src/packages/engine/package.json node_modules/@poe2-intel/engine/package.json
COPY --from=build /src/packages/engine/dist node_modules/@poe2-intel/engine/dist
COPY --from=build /src/services/calc-worker/package.json services/calc-worker/package.json
COPY --from=build /src/services/calc-worker/dist services/calc-worker/dist

COPY apps/web/public/pob-calc/manifest.json \
     apps/web/public/pob-calc/engine.mjs \
     apps/web/public/pob-calc/engine.wasm \
     apps/web/public/pob-calc/engine-core.mjs \
     apps/web/public/pob-calc/pack.mjs \
     pob-calc/
COPY apps/web/public/pob-calc/packs pob-calc/packs

RUN printf '{"type":"module","private":true}\n' > package.json
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/calc-worker/dist/server.js"]
