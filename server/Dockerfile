FROM node:20-alpine

# better-sqlite3 wird beim Installieren uebersetzt.
RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src

ENV NODE_ENV=production
ENV DB_FILE=/data/reise.sqlite
EXPOSE 8080

# Die Datenbank liegt im Volume, nicht im Abbild.
VOLUME ["/data"]

CMD ["node", "src/index.js"]
