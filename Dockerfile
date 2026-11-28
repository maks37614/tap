FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY test ./test
RUN mkdir -p /app/data && chown node:node /app/data
USER node
CMD ["node", "src/main.mjs"]
