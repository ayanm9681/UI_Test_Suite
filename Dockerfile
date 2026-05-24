FROM mcr.microsoft.com/playwright:v1.40.0-jammy

WORKDIR /app

COPY package*.json ./
RUN npm ci

# Playwright browsers are pre-installed in the base image
# but we still need to ensure chromium is available
RUN npx playwright install chromium

COPY . .

EXPOSE 3000

CMD ["node", "server.js"]
