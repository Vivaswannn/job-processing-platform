FROM node:20-alpine
WORKDIR /app

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN chown -R nodejs:nodejs /app

USER nodejs
EXPOSE 3000
CMD ["node", "src/index.js"]
