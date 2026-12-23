FROM node:24-alpine
RUN apk add --no-cache openssl && mkdir -p /data /public && chown node:node /data /public
WORKDIR /app
COPY package.json server.js ./
USER node
ENV TSA_DIR=/data TSA_PUBLIC_DIR=/public
EXPOSE 3161
HEALTHCHECK --interval=5s --timeout=3s --start-period=30s CMD wget -qO- http://127.0.0.1:3161/health || exit 1
CMD ["node", "server.js"]
