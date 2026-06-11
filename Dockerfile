FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY index.html styles.css app.js game-core.js server.js ./

ENV NODE_ENV=production
EXPOSE 4173

CMD ["npm", "start"]
