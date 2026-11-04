# Scan worker image: PowerShell 7 + Exchange Online and PnP modules + Node 20, with the engine, report generator and worker code.
FROM mcr.microsoft.com/powershell:lts-ubuntu-22.04

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
 && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
 && apt-get install -y --no-install-recommends nodejs fonts-liberation fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

RUN pwsh -NoProfile -Command "Set-PSRepository PSGallery -InstallationPolicy Trusted; \
    Install-Module ExchangeOnlineManagement -MinimumVersion 3.8.0 -Scope AllUsers -Force; \
    Install-Module PnP.PowerShell -Scope AllUsers -Force"

WORKDIR /phc
COPY app/package.json app/package-lock.json ./app/
RUN cd app && npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY scripts ./scripts
COPY config/findings.json config/license-map.json config/settings.example.json config/dlp.json config/dlp-baselines.json ./config/
COPY report/generate-report.js report/generate-dlp-report.js ./report/
COPY app/lib ./app/lib
COPY app/worker ./app/worker

ENV PHC_ENGINE_ROOT=/phc NODE_ENV=production
CMD ["node", "app/worker/worker.js"]
