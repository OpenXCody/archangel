#!/usr/bin/env bash
# Runs one of the repository's scripts against production, from any machine,
# without a GitHub workflow:
#
#   bash scripts/prod.sh geo/assign-keys.mjs            # a dry run
#   bash scripts/prod.sh geo/assign-keys.mjs --apply    # writes
#   bash scripts/prod.sh migrate.mjs
#   bash scripts/prod.sh ingest/run.mjs postings --rehearse
#
# The connection string is read from .env.production.local (never committed:
# DATABASE_URL=postgresql://…), or from PROD_DATABASE_URL. Behind an HTTPS proxy
# (a cloud session, a locked-down network) the scripts reach Neon over a
# WebSocket on port 443 (scripts/lib/db.mjs); elsewhere over TCP as usual.
# Each script keeps its own refusals: assign-keys is passed --remote, and the
# intake runner --yes-this-database with the production host, so naming this
# wrapper is how one says "production, on purpose".
set -euo pipefail
cd "$(dirname "$0")/.."

script="${1:?Name a script under scripts/, e.g. geo/assign-keys.mjs}"
shift
[ -f "scripts/$script" ] || { echo "prod.sh: there is no scripts/$script" >&2; exit 2; }

url="${PROD_DATABASE_URL:-}"
if [ -z "$url" ] && [ -f .env.production.local ]; then
  url="$(sed -n 's/^DATABASE_URL=//p' .env.production.local | tail -1 | tr -d '"'"'"'')"
fi
[ -n "$url" ] || { echo "prod.sh: put DATABASE_URL=… in .env.production.local, or set PROD_DATABASE_URL" >&2; exit 2; }
host="$(node -e 'console.log(new URL(process.argv[1]).hostname)' "$url")"

extra=()
case "$script" in
  geo/assign-keys.mjs) extra=(--remote) ;;
  ingest/run.mjs) extra=(--yes-this-database "$host") ;;
esac

echo "prod.sh: scripts/$script on $host" >&2
DATABASE_URL="$url" NODE_USE_ENV_PROXY=1 NODE_NO_WARNINGS=1 exec node "scripts/$script" "$@" "${extra[@]}"
