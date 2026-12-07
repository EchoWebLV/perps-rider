#!/bin/sh
# Deploy the PaperWheels web build (mainnet) to Railway: project redline3d-live, service paperwheels-web.
#
#   sh redline3d/scripts/deploy-web.sh            # from the repo root, on a clean commit
#
# Uploads only COMMITTED files (git archive of HEAD), never the working tree, so untracked
# folders with keys (launch/, onchain/.mainnet) can't ride along. The upload is just what the
# Dockerfile copies: redline3d/ and packages/engine/. Two differences from redline-web:
#   - the car models are NOT uploaded (redline3d/.railwayignore; with them the upload is ~250 MB
#     and Railway answers 413). The Caddyfile proxies /models/* to perpsrider.com, whose copies
#     are byte-identical (redline-web mounts them from a Railway volume);
#   - the service builds redline3d/Dockerfile via its RAILWAY_DOCKERFILE_PATH variable (a
#     railway.json in the upload was ignored and Railpack ran instead).
# The upload carries the dockerignore rules as a root .dockerignore (Railway didn't use an edited
# redline3d/Dockerfile.dockerignore).
# The service's VITE_* build variables live on Railway (see the service's Variables tab).
set -eu
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
if [ -n "$(git status --porcelain -- redline3d packages/engine)" ]; then
  echo "redline3d/ or packages/engine/ has uncommitted changes: commit them first (only HEAD is deployed)" >&2
  exit 1
fi
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
git archive HEAD redline3d packages/engine | tar -x -C "$OUT"
rm -rf "$OUT/redline3d/android"
grep -v '^redline3d/public/models/$' redline3d/Dockerfile.dockerignore > "$OUT/.dockerignore"
rm -f "$OUT/redline3d/Dockerfile.dockerignore"
echo "deploying $(git rev-parse --short HEAD) ($(du -sh "$OUT" | cut -f1)) to redline3d-live / paperwheels-web"
cd "$OUT"
railway link -p redline3d-live -e production -s paperwheels-web >/dev/null
railway up -s paperwheels-web -e production --ci
