# ── Build stage ────────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Install build tools for better-sqlite3 native compilation
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Copy source + config
COPY tsconfig.json ./
COPY src/ ./src/

# Build TypeScript
RUN npx tsc

# ── Production stage ──────────────────────────────────────
FROM node:20-slim

WORKDIR /app

# Install runtime deps for better-sqlite3 + MCP servers that use npx
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

# Copy package files and install production deps + tsx for any runtime needs
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install tsx

# Copy built output
COPY --from=builder /app/dist ./dist

# Copy config files needed at runtime
COPY soul.md ./
COPY mcp-servers.json ./
COPY skills/ ./skills/

# Pre-install MCP server packages to avoid cold-start delays
RUN npx -y @pinecone-database/mcp --help > /dev/null 2>&1 || true
RUN npx -y @supabase/mcp-server-supabase@latest --help > /dev/null 2>&1 || true
RUN npx -y @upstash/context7-mcp@latest --help > /dev/null 2>&1 || true
RUN npx -y @apify/actors-mcp-server --help > /dev/null 2>&1 || true
RUN npx -y @netlify/mcp --help > /dev/null 2>&1 || true

# No port needed — bot uses long-polling
ENV NODE_ENV=production

# Start the bot
CMD ["node", "dist/index.js"]
