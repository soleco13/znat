# syntax=docker/dockerfile:1
#
# Конвертер презентаций (Э4.1 каркас + Э4.3 воркер). Собирается из контекста
# корня монорепо (`docker compose` передаёт `context: .`), чтобы переиспользовать
# pnpm-workspace + единый lockfile при `--frozen-lockfile`.
#
# Образ тяжёлый (~1,5 ГБ из-за LibreOffice) — поэтому это ОТДЕЛЬНЫЙ контейнер,
# не слой в основном `app` (§10.2 ТЗ).

# Сигнатуры ClamAV из официального образа (Docker Hub, сборка — build-time,
# §1.2 ТЗ): database.clamav.net с IP сервера отдаёт 403 «Blocked by CDN»
# (2026-10-11), и из-за этого конвертер два месяца был выключен — презентации
# не конвертировались вовсе (урок 2026-12-11).
FROM clamav/clamav:stable AS clamav-db

FROM node:22-bookworm-slim AS base
RUN corepack enable
ENV CI=true
WORKDIR /app

# --- установка зависимостей workspace (frozen) -------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY services/converter/package.json services/converter/package.json
# Патчи зависимостей из корневого package.json (pnpm.patchedDependencies) —
# без них `--frozen-lockfile` падает, даже если патч не для конвертера.
COPY patches patches
RUN pnpm install --frozen-lockfile --filter @school/converter

# --- сборка TypeScript ------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY services/converter services/converter
RUN pnpm --filter @school/converter run build

# --- только прод-зависимости (bullmq + его транзитивные) ------------------
FROM deps AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter @school/converter

# --- рантайм: node + LibreOffice + Poppler + ClamAV -------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
# LibreOffice под read_only rootfs держит профиль во writable HOME (=/tmp,
# смонтирован как tmpfs в docker-compose).
ENV HOME=/tmp

# ca-certificates — явно: при --no-install-recommends он не ставится (у
# libcurl это лишь Recommends), и freshclam ниже падал с «Problem with the
# SSL CA cert» на HTTPS к database.clamav.net (сборка 2026-10-11).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      libreoffice-impress \
      libreoffice-writer \
      poppler-utils \
      clamav \
      clamav-daemon \
      fonts-liberation2 \
      fonts-dejavu \
      fonts-noto-core \
      fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

# Сигнатурная база ClamAV скачивается на этапе СБОРКИ (у сборки есть интернет)
# и запекается в образ. В рантайме конвертер сети наружу не имеет
# (docker-сеть `convnet` c `internal: true`), поэтому freshclam там невозможен
# и не нужен — база освежается пересборкой образа (ночной ре-деплой).
# Сначала база из официального образа, затем попытка освежить её напрямую.
# Не вышло — остаётся база из образа (она обновляется вместе с ним). Без базы
# совсем сборка падает: проверять загрузки нечем — так задумано.
COPY --from=clamav-db /var/lib/clamav/ /var/lib/clamav/
RUN freshclam --quiet || echo "freshclam недоступен — база ClamAV из образа clamav/clamav"
RUN test -s /var/lib/clamav/main.cvd -o -s /var/lib/clamav/main.cld \
    && clamscan --no-summary /etc/hostname

RUN groupadd --system app && useradd --system --gid app --create-home app

# Раскладка повторяет pnpm workspace (как в корневом Dockerfile для apps/api):
# node из services/converter/dist резолвит зависимости в
# services/converter/node_modules → /app/node_modules.
WORKDIR /app/services/converter
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/services/converter/node_modules ./node_modules
COPY --from=build /app/services/converter/dist ./dist
COPY services/converter/package.json ./package.json

# /data/assets монтируется томом в docker-compose; каталог-точка должна
# существовать и быть доступна пользователю app.
RUN mkdir -p /data/assets && chown -R app:app /data/assets /var/lib/clamav
USER app

CMD ["node", "dist/index.js"]
