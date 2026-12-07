FROM node:22-alpine AS build

WORKDIR /app/redline3d
RUN apk add --no-cache python3 make g++
COPY redline3d/package.json redline3d/package-lock.json ./
RUN npm ci --legacy-peer-deps
COPY redline3d/ .
COPY packages/engine/ /app/packages/engine/
ARG VITE_PRIVY_APP_ID
ARG VITE_WALLET
ARG VITE_SOLANA_CLUSTER
ARG VITE_PYTH_API_KEY
# mainnet: the L1 RPC the browser uses, the deployed program ids, and the stake (USDC default)
ARG VITE_BASE_RPC
ARG VITE_RAIDER_PROGRAM_ID
ARG VITE_CRATE_ROLL_PROGRAM_ID
ARG VITE_STAKE_CURRENCY
ENV VITE_PRIVY_APP_ID=$VITE_PRIVY_APP_ID \
    VITE_WALLET=$VITE_WALLET \
    VITE_SOLANA_CLUSTER=$VITE_SOLANA_CLUSTER \
    VITE_PYTH_API_KEY=$VITE_PYTH_API_KEY \
    VITE_BASE_RPC=$VITE_BASE_RPC \
    VITE_RAIDER_PROGRAM_ID=$VITE_RAIDER_PROGRAM_ID \
    VITE_CRATE_ROLL_PROGRAM_ID=$VITE_CRATE_ROLL_PROGRAM_ID \
    VITE_STAKE_CURRENCY=$VITE_STAKE_CURRENCY
RUN npm run build

FROM caddy:2-alpine
COPY redline3d/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/redline3d/dist /usr/share/caddy
