FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/engine/package.json packages/engine/
COPY services/calc-worker/package.json services/calc-worker/

RUN npm ci --workspace @poe2-intel/core --workspace @poe2-intel/engine --workspace @poe2-intel/calc-worker

COPY packages/core packages/core
COPY packages/engine packages/engine
COPY services/calc-worker services/calc-worker
COPY apps/web/public/pob-calc apps/web/public/pob-calc

RUN npm run build --workspace @poe2-intel/core \
 && npm run build --workspace @poe2-intel/engine \
 && npm run build --workspace @poe2-intel/calc-worker

ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787

CMD ["node", "services/calc-worker/dist/server.js"]
