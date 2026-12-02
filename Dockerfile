FROM mcr.microsoft.com/playwright:v1.58.2-noble
WORKDIR /review
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
USER pwuser
CMD ["node", "dist/src/cli.js", "demo", "/tmp/design-qa-review"]
