FROM node:22-alpine AS builder

WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY test ./test

RUN npm install --ignore-scripts --no-audit --no-fund && npm run build

FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/dist/src ./dist/src

USER node
EXPOSE 8080

CMD ["node", "dist/src/server.js"]
