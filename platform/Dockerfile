FROM node:22-bookworm-slim
# Python is needed for the offline report builders in tools/ (Word and executive reports).
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY platform/package.json platform/package-lock.json platform/
RUN cd platform && npm ci --omit=dev --no-audit --no-fund
COPY platform platform
COPY branding branding
COPY tools tools
COPY scripts scripts
ENV NODE_ENV=production PLATFORM_BACKEND=azure
USER node
EXPOSE 8780
CMD ["node", "platform/server.js"]
