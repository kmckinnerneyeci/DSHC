FROM node:22-bookworm-slim
# Python is needed for the offline report builders in tools/ (Word and executive reports).
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
# PowerShell 7 and the read-only collection modules, so collection can run on the server (device-code sign-in).
ARG PWSH_VERSION=7.4.6
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates libicu72 libssl3 \
 && curl -fsSL -o /tmp/pwsh.tgz https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/powershell-${PWSH_VERSION}-linux-x64.tar.gz \
 && mkdir -p /opt/microsoft/powershell/7 && tar -xzf /tmp/pwsh.tgz -C /opt/microsoft/powershell/7 && chmod +x /opt/microsoft/powershell/7/pwsh \
 && ln -s /opt/microsoft/powershell/7/pwsh /usr/local/bin/pwsh && rm /tmp/pwsh.tgz && rm -rf /var/lib/apt/lists/*
ENV PURVIEW_REVIEW_MODULES=/opt/purview-modules
RUN pwsh -NoProfile -Command '$ErrorActionPreference = "Stop"; foreach ($m in @(@{n="ExchangeOnlineManagement";v="3.4.0"},@{n="Microsoft.Graph.Authentication";v="2.0.0"})) { Save-Module -Name $m.n -MinimumVersion $m.v -Path $env:PURVIEW_REVIEW_MODULES -Force }; if (-not (Test-Path (Join-Path $env:PURVIEW_REVIEW_MODULES "ExchangeOnlineManagement"))) { exit 1 }'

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
