FROM node:24-alpine
RUN apk add --no-cache openssl && mkdir -p /var/log/approvalchain && chown node:node /var/log/approvalchain
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=4s --start-period=60s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "src/server.js"]
