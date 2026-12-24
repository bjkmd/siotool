#!/usr/bin/env bash
#
# Checks that the last run made it through the whole pipeline of
# monitoring/docker-compose.yml: graphite_exporter mapping, Prometheus,
# the provisioned dashboard, the run annotations and the link to the report.
#
#   docker compose -f monitoring/docker-compose.yml up -d
#   MONITORING=1 ./scripts/run.sh
#   ./scripts/check-monitoring.sh
#
# Needs curl and jq.
set -euo pipefail

SLUG="${SLUG:-demoblaze}"

fail() {
  echo "FAIL  $*" >&2
  exit 1
}

# Every metric the dashboard and the alert rules are built on.
metrics=(
  sitespeed_budget_diff_percent
  sitespeed_budget_value
  sitespeed_budget_limit
  sitespeed_budget_passed
  sitespeed_budget_run_timestamp_seconds
  sitespeed_browsertime_median
  sitespeed_browsertime_marked_as_failure
  sitespeed_user_timing_median
  sitespeed_cpu_median
  sitespeed_pagexray_total
  sitespeed_pagexray_content_type
)
exporter="$(curl -fsS localhost:9108/metrics)"
for metric in "${metrics[@]}"; do
  series="$(grep -c "^${metric}{.*slug=\"${SLUG}\"" <<<"$exporter" || true)"
  [[ "$series" -gt 0 ]] || fail "graphite_exporter has no ${metric} for ${SLUG}"
  echo "ok    graphite_exporter  ${metric}: ${series} series"
done

query() {
  curl -fsS --get localhost:9090/api/v1/query --data-urlencode "query=$1" |
    jq -r '.data.result[0].value[1] // "0"'
}
rules=0
for _ in {1..12}; do # Prometheus scrapes every 15 seconds
  rules="$(query "count(sitespeed_budget_diff_percent{slug=\"${SLUG}\"})")"
  [[ "$rules" != 0 ]] && break
  sleep 5
done
[[ "$rules" != 0 ]] || fail "Prometheus has no sitespeed_budget_diff_percent for ${SLUG}"
echo "ok    prometheus         ${rules} budget rules"

# The exporter repeats a result for 90 minutes: make sure this is the run that just finished.
age="$(query "round(time() - max(sitespeed_budget_run_timestamp_seconds{slug=\"${SLUG}\"}))")"
[[ "$age" -lt 600 ]] || fail "The newest result of ${SLUG} is ${age} s old, run the journey first"
echo "ok    prometheus         newest result is ${age} s old"

alerts="$(curl -fsS localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.type == "alerting" and .health != "err")] | length')"
[[ "$alerts" -eq 4 ]] || fail "Prometheus loaded ${alerts} healthy alert rules, expected 4"
echo "ok    prometheus         ${alerts} alert rules"

dashboard="$(curl -fsS localhost:3000/api/dashboards/uid/performance-budget | jq -r '.dashboard.title')"
echo "ok    grafana            dashboard '${dashboard}'"

annotations="$(curl -fsS -u admin:admin "localhost:3000/api/annotations?tags=${SLUG}&limit=100")"
[[ "$(jq length <<<"$annotations")" -gt 0 ]] || fail "Grafana has no run annotations tagged ${SLUG}"
echo "ok    grafana            $(jq length <<<"$annotations") run annotations"

report="$(jq -r '.[0].text' <<<"$annotations" | { grep -o "http://localhost:8080[^'\" <]*" || true; } | head -n 1)"
[[ -n "$report" ]] || fail "The latest annotation has no link to the report"
curl -fsS -o /dev/null "$report" || fail "The report the annotation links to is not served: ${report}"
echo "ok    results            ${report}"
