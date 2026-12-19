FROM node:24-slim

# Install tzdata for accurate Asia/Bangkok midnight cron scheduling
RUN apt-get update -y && apt-get install -y --no-install-recommends tzdata \
  && rm -rf /var/lib/apt/lists/*

ENV TZ=Asia/Bangkok
ENV NODE_ENV=production

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY . .

EXPOSE 3000

CMD ["node", "server.js"]
