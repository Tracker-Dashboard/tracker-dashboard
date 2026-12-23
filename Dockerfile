FROM node:22-bookworm-slim AS builder

WORKDIR /app
ARG NPM_VERSION=11.17.0
RUN npm install -g "npm@${NPM_VERSION}" \
  && node -e "const v=require('/usr/local/lib/node_modules/npm/node_modules/tar/package.json').version; const [a,b,c]=v.split('.').map(Number); if (a < 7 || (a === 7 && (b < 5 || (b === 5 && c < 16)))) throw new Error('npm embeds vulnerable tar '+v); console.log('npm tar', v);"
COPY package*.json tsconfig.json ./
COPY scripts/ensure-domutils.mjs ./scripts/
RUN npm ci
COPY src/ ./src/
RUN npm run build

# ── Image finale (sans devDependencies ni sources TS) ──────────────────────
FROM node:22-bookworm-slim

WORKDIR /app
ARG NPM_VERSION=11.17.0
RUN npm install -g "npm@${NPM_VERSION}" \
  && node -e "const v=require('/usr/local/lib/node_modules/npm/node_modules/tar/package.json').version; const [a,b,c]=v.split('.').map(Number); if (a < 7 || (a === 7 && (b < 5 || (b === 5 && c < 16)))) throw new Error('npm embeds vulnerable tar '+v); console.log('npm tar', v);"
ARG APP_IMAGE_SOURCE=local
ARG APP_IMAGE_VERSION=dev
ARG APP_IMAGE_REVISION=unknown
ARG APP_IMAGE_REF=local
ENV APP_IMAGE_SOURCE=$APP_IMAGE_SOURCE \
    APP_IMAGE_VERSION=$APP_IMAGE_VERSION \
    APP_IMAGE_REVISION=$APP_IMAGE_REVISION \
    APP_IMAGE_REF=$APP_IMAGE_REF
COPY package*.json ./
COPY scripts/ensure-domutils.mjs ./scripts/
# Image principale allégée : aucun navigateur embarque. Playwright/Chromium et
# CloakBrowser vivent dans l'image tracker-dashboard-browser (service optionnel).
# On retire même le paquet npm playwright : les trackers mode:browser affichent
# alors un message clair tant qu'aucun runtime navigateur n'est configuré.
RUN npm ci --omit=dev \
  && rm -rf node_modules/playwright node_modules/playwright-core
# Les correctifs Debian peuvent précéder la reconstruction de l’image Node.
ARG DEBIAN_REFRESH=local
RUN apt-get update -o APT::Update::Error-Mode=any \
  && DEBIAN_FRONTEND=noninteractive apt-get -y --no-install-recommends upgrade \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# ── curl-impersonate (fast-path : lecture HTTP avec empreinte navigateur) ────
# Télécharge le binaire pour l'arch cible. Étape NON bloquante : si indisponible,
# le fast-path est simplement désactivé et l'app utilise le navigateur.
ARG TARGETARCH
ENV CURL_IMPERSONATE_BIN=curl_impersonate \
    PATH="/opt/curl-impersonate:${PATH}" \
    LD_LIBRARY_PATH="/opt/curl-impersonate"
RUN set -u; \
  case "${TARGETARCH:-amd64}" in \
    amd64) CI_ARCH=x86_64 ;; \
    arm64) CI_ARCH=aarch64 ;; \
    *) CI_ARCH='' ;; \
  esac; \
  if [ -n "$CI_ARCH" ]; then \
    ver=v1.1.1; \
    url="https://github.com/lexiforest/curl-impersonate/releases/download/${ver}/curl-impersonate-${ver}.${CI_ARCH}-linux-gnu.tar.gz"; \
    mkdir -p /opt/curl-impersonate; \
    ( curl -fsSL "$url" -o /tmp/ci.tar.gz \
      && tar -xzf /tmp/ci.tar.gz -C /opt/curl-impersonate \
      && rm -f /tmp/ci.tar.gz \
      && ln -sf "$(ls /opt/curl-impersonate/curl_chrome* | sort | tail -1)" /opt/curl-impersonate/curl_impersonate \
      && /opt/curl-impersonate/curl_impersonate --version >/dev/null \
      && echo "curl-impersonate installe ($CI_ARCH)" ) \
    || echo "::warning:: curl-impersonate non installé — fast-path désactivé, navigateur utilisé."; \
  fi

# npm/npx ne sont nécessaires qu'à la construction. Les retirer du runtime évite
# d'embarquer les dépendances internes de npm dans l'image finale.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
  && node -e "const fs=require('fs'); for (const p of ['/usr/local/lib/node_modules/npm','/usr/local/bin/npm','/usr/local/bin/npx']) if (fs.existsSync(p)) throw new Error('Artefact npm encore present: '+p); console.log('npm retire de l image runtime');"

COPY --from=builder /app/dist ./dist
COPY public/ ./public/
COPY config/trackers/ ./default-trackers/

EXPOSE 3000
CMD ["node", "--experimental-sqlite", "dist/index.js"]
