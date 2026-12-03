FROM node:24.19.0-bookworm-slim@sha256:3638d9a6fe4030bd716be989438248074489337ba3275657f93595428be4fc03 AS build

RUN npm install --global pnpm@11.23.0 \
  && npm cache clean --force

WORKDIR /workspace
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY tsconfig.json ./tsconfig.json
RUN pnpm install --frozen-lockfile
COPY tools/infra ./tools/infra
COPY tools/health ./tools/health
COPY tools/production ./tools/production
COPY tools/control ./tools/control
COPY tools/dev/control-auth-fixture.ts ./tools/dev/control-auth-fixture.ts
COPY tests/fixtures/locked-articles.ts ./tests/fixtures/locked-articles.ts
COPY src ./src
COPY messages ./messages
RUN pnpm exec esbuild tools/infra/test-production-foundation.ts --bundle --format=cjs --platform=node --target=node24 --outfile=/runner.cjs
RUN pnpm exec esbuild tools/infra/maintenance-host-heartbeat.ts --bundle --format=cjs --platform=node --target=node24 --outfile=/maintenance-host-heartbeat.cjs
RUN pnpm exec esbuild tools/infra/test-recovery.ts --bundle --format=cjs --platform=node --target=node24 --outfile=/recovery-runner.cjs

FROM node:24.19.0-bookworm-slim@sha256:3638d9a6fe4030bd716be989438248074489337ba3275657f93595428be4fc03

ARG AGE_SHA256=cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10
ARG AGE_VERSION=1.3.2
ARG COMPOSE_SHA256=837fd1d35bf6a494f41b5b5988269a7be79de337cf1a1a6ff0e45ab51bb4e9be
ARG COMPOSE_VERSION=5.4.0

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates curl docker.io openssl \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /usr/local/libexec/docker/cli-plugins \
  && curl --fail --location --silent --show-error --retry 3 --retry-all-errors --connect-timeout 15 --max-time 300 \
    "https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-linux-x86_64" \
    --output /tmp/docker-compose \
  && echo "${COMPOSE_SHA256}  /tmp/docker-compose" | sha256sum --check --strict \
  && install -m 0755 /tmp/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose \
  && curl --fail --location --silent --show-error --retry 3 --retry-all-errors --connect-timeout 15 --max-time 300 \
    "https://github.com/FiloSottile/age/releases/download/v${AGE_VERSION}/age-v${AGE_VERSION}-linux-amd64.tar.gz" \
    --output /tmp/age.tar.gz \
  && echo "${AGE_SHA256}  /tmp/age.tar.gz" | sha256sum --check --strict \
  && tar --extract --gzip --file /tmp/age.tar.gz --strip-components=1 --directory /usr/local/bin \
    "age/age" "age/age-keygen" \
  && rm -f /tmp/docker-compose /tmp/age.tar.gz

COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /runner.cjs /runner.cjs
COPY --from=build /recovery-runner.cjs /recovery-runner.cjs
COPY --from=build /maintenance-host-heartbeat.cjs /maintenance-host-heartbeat.cjs

ENTRYPOINT ["node", "/runner.cjs"]
