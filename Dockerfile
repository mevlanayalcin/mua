FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.mjs ./
COPY lib ./lib
COPY seed ./seed
COPY public ./public
CMD ["node", "server.mjs"]
