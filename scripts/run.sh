#!/usr/bin/env bash
#
# Runs a user journey for one network profile.
#
#   ./scripts/run.sh                      # native network, budgets/native.json
#   PROFILE=4g ./scripts/run.sh           # 4g throttling, budgets/4g.json
#   MONITORING=1 ./scripts/run.sh         # also send metrics and annotations to monitoring/
#   RUNNER=npx ./scripts/run.sh --debug   # sitespeed.io from npm and your own Chrome instead of Docker;
#                                         # extra arguments are passed on to sitespeed.io
#
# The profile picks both files that belong together: config/<profile>.json
# (connectivity) and, through it, budgets/<profile>.json. In CI the profile is
# the one parameter of the job.
set -euo pipefail
cd "$(dirname "$0")/.."

PROFILE="${PROFILE:-native}"
TEST="${TEST:-journeys/demoblaze.mjs}"
SLUG="${SLUG:-demoblaze}"
RUNNER="${RUNNER:-docker}"
SITESPEED_VERSION="${SITESPEED_VERSION:-44.7.0}"
IMAGE="${IMAGE:-sitespeedio/sitespeed.io:${SITESPEED_VERSION}}"
MONITORING="${MONITORING:-0}"

if [[ ! -f "config/${PROFILE}.json" || ! -f "budgets/${PROFILE}.json" ]]; then
  echo "Unknown profile '${PROFILE}'. Available: $(basename -s .json budgets/*.json | xargs)" >&2
  exit 2
fi
if [[ "$RUNNER" != docker && "$RUNNER" != npx ]]; then
  echo "Unknown runner '${RUNNER}'. Available: docker npx" >&2
  exit 2
fi

# The compose file serves this folder. Create it here, or Docker creates it as root.
mkdir -p sitespeed-result

args=("$TEST" --config "config/${PROFILE}.json" --slug "$SLUG")
docker_args=(--rm --shm-size 2g -v "$PWD:/sitespeed.io")

# Throttling the network with tc needs this capability inside the container.
[[ "$PROFILE" != native ]] && docker_args+=(--cap-add NET_ADMIN)

if [[ "$MONITORING" == 1 ]]; then
  if [[ "$RUNNER" == docker ]]; then
    # Join the network of monitoring/docker-compose.yml and use its service names.
    docker_args+=(--network siotool-monitoring_default)
    graphite_host=graphite-exporter
    grafana_host=grafana
  else
    graphite_host=localhost
    grafana_host=localhost
  fi
  args+=(
    --graphite.host "${GRAPHITE_HOST:-$graphite_host}"
    --graphite.port "${GRAPHITE_PORT:-9109}"
    # graphite_exporter is not a Graphite server: the annotations go to Grafana.
    --grafana.host "${GRAFANA_HOST:-$grafana_host}"
    --grafana.port "${GRAFANA_PORT:-3000}"
    --grafana.auth "${GRAFANA_AUTH:-Basic $(printf 'admin:admin' | base64)}"
    # Where a human finds the HTML report. Here the nginx of the compose
    # file, in production the S3 bucket (see README).
    --resultBaseURL "${RESULT_BASE_URL:-http://localhost:8080}"
  )
fi

if [[ "$RUNNER" == docker ]]; then
  exec docker run "${docker_args[@]}" "$IMAGE" "${args[@]}" "$@"
else
  exec npx --yes "sitespeed.io@${SITESPEED_VERSION}" "${args[@]}" "$@"
fi
