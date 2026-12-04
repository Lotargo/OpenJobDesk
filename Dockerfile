FROM node:24-bookworm-slim
WORKDIR /opt/jobs
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
RUN npm run check && printf '#!/bin/sh\nexec node /opt/jobs/src/main.ts "$@"\n' >/usr/local/bin/jobs && chmod +x /usr/local/bin/jobs
USER node
CMD ["jobs","serve"]
