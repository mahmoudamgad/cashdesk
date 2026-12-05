# Used by docker-compose.yml (local) and deploy/compose.dokploy.yaml (Dokploy). Render builds natively and ignores it.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
