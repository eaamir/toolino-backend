
FROM node:26-bookworm-slim

WORKDIR /app

# Install Ghostscript
RUN apt-get update \
    && apt-get install -y --no-install-recommends ghostscript \
    && rm -rf /var/lib/apt/lists/*

# Copy dependency manifests
COPY package.json package-lock.json ./

# Install all dependencies
RUN npm ci

# Copy project
COPY . .

# Generate Prisma Client
RUN DIRECT_URL="postgresql://toolino:build_placeholder@localhost:5432/toolino?schema=public" \
    DATABASE_URL="postgresql://toolino:build_placeholder@localhost:5432/toolino?schema=public" \
    npx prisma generate

# Build NestJS
RUN npm run build

ENV NODE_ENV=production

EXPOSE 4000

CMD ["node", "dist/main.js"]
