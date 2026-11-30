FROM node:24.19.0-bookworm-slim@sha256:3638d9a6fe4030bd716be989438248074489337ba3275657f93595428be4fc03 AS build
WORKDIR /workspace
RUN npm install --global pnpm@11.23.0 && npm cache clean --force
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY services/health-activity-sync ./services/health-activity-sync
COPY src ./src
COPY tsconfig.json ./
RUN pnpm exec esbuild services/health-activity-sync/main.ts --bundle --format=cjs --platform=node --target=node24 --outfile=/workspace/health-sync.cjs

FROM python:3.13.12-slim-bookworm@sha256:a58daefb915e1e03ad48f3ca4df8832065412c5c35cacb9d39f4229184de12b6
ARG SITE_DEPLOYMENT_SHA
LABEL org.opencontainers.image.revision=${SITE_DEPLOYMENT_SHA}
LABEL org.opencontainers.image.source="https://github.com/tungchiahui/tungchiahui_web"
ENV HOME=/var/lib/health-sync \
    NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    TZ=Asia/Shanghai
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /workspace/health-sync.cjs /app/health-sync.cjs
COPY ops/health/requirements.lock /tmp/requirements.lock
RUN python -m venv /opt/mifit \
  && /opt/mifit/bin/python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r /tmp/requirements.lock \
  && rm /tmp/requirements.lock \
  && test -r /usr/share/zoneinfo/Asia/Shanghai \
  && /usr/local/bin/node --version \
  && groupadd --gid 10007 health-sync \
  && useradd --uid 10007 --gid 10007 --no-create-home --home-dir /var/lib/health-sync --shell /usr/sbin/nologin health-sync \
  && install -d -o 10007 -g 10007 -m 0700 /var/lib/health-sync/.mifit
USER 10007:10007
WORKDIR /app
ENTRYPOINT ["node", "health-sync.cjs"]
