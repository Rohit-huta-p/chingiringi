# Build context is backend/. Runs on ARM64 Fargate (see infra/aws/).
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
EXPOSE 5000
# Run node directly (not `npm start`) so ECS's SIGTERM reaches the app.
CMD ["node", "src/server.js"]
