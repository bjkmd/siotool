#!/usr/bin/env bash
#
# Checks that recent results of one test and profile made it through the
# pipeline of monitoring/docker-compose.yml: graphite_exporter mapping,
# Prometheus, the alert and recording rules, the provisioned dashboard, the run
# annotations and the link to the report.
#
#   docker compose -f monitoring/docker-compose.yml up -d
#   PROFILE=4g MONITORING=1 ./scripts/run.sh
#   PROFILE=4g ./scripts/check-monitoring.sh
#
# It proves that fresh results of that test and profile arrived, not that
# every step of the journey did, and it does not run the dashboard queries.
# A previous run less than MAX_AGE old can pass it too: nothing links an
# annotation to a specific run.
#
# Needs curl, jq and awk.
set -euo pipefail

SLUG="${SLUG:-demoblaze}"
PROFILE="${PROFILE:-native}"
CONNECTIVITY="${CONNECTIVITY:-$PROFILE}"
MAX_AGE="${MAX_AGE:-600}"
selector="slug=\"${SLUG}\", connectivity=\"${CONNECTIVITY}\""

fail() {
  echo "FAIL  $*" >&2
  exit 1
}

for tool in curl jq awk; do
  command -v "$tool" >/dev/null || fail "${tool} is not installed"
done
# The stack only listens on 127.0.0.1: no proxy, no ::1, and never wait forever.
http() {
  curl -fsS -4 --noproxy '*' --max-time 10 "$@"
}

# The lines of one metric family on the exporter page that belong to this test
# and profile, whatever the order of their labels.
series_of() {
  grep "^$1{" <<<"$exporter" | grep -F "slug=\"${SLUG}\"" | grep -F "connectivity=\"${CONNECTIVITY}\"" || true
}

# Every metric the dashboard and the alert rules are built on.
metrics=(
  sitespeed_budget_diff_percent
  sitespeed_budget_value
  sitespeed_budget_limit
  sitespeed_budget_passed
  sitespeed_budget_rule_timestamp_seconds
  sitespeed_budget_run_timestamp_seconds
  sitespeed_browsertime_median
  sitespeed_browsertime_marked_as_failure
  sitespeed_user_timing_median
  sitespeed_cpu_median
  sitespeed_pagexray_total
  sitespeed_pagexray_content_type
)
exporter="$(http 127.0.0.1:9108/metrics)"
for metric in "${metrics[@]}"; do
  series="$(series_of "$metric" | grep -c . || true)"
  [[ "$series" -gt 0 ]] || fail "graphite_exporter has no ${metric} for ${SLUG} (${CONNECTIVITY})"
  echo "ok    graphite_exporter  ${metric}: ${series} series"
done

# The exporter repeats a result for 90 minutes: make sure the newest one is from a run that just finished.
newest_of() {
  series_of "$1" | awk '$NF > max { max = $NF } END { printf "%d", max }'
}
fresh() {
  [[ "$1" =~ ^[0-9]+$ ]] || return 1
  local age=$(($(date +%s) - $1))
  [[ "$1" -gt 0 && "$age" -ge -60 && "$age" -lt "$MAX_AGE" ]]
}
newest="$(newest_of sitespeed_budget_run_timestamp_seconds)"
fresh "$newest" || fail "The newest result of ${SLUG} (${CONNECTIVITY}) is $(($(date +%s) - newest)) s old, run the journey first"
# The budget alert counts the runs of each rule: their time has to arrive too.
# The plugin gives the rules of a run the same time as the run itself.
newest_rule="$(newest_of sitespeed_budget_rule_timestamp_seconds)"
[[ "$newest_rule" == "$newest" ]] ||
  fail "The newest rule timestamp of ${SLUG} (${CONNECTIVITY}) is not from the newest run"
echo "ok    graphite_exporter  newest result is $(($(date +%s) - newest)) s old"

# The value of an instant query, or nothing when it has no result.
query() {
  http --get 127.0.0.1:9090/api/v1/query --data-urlencode "query=$1" |
    jq -r '.data.result[0].value[1] // empty'
}

# Prometheus scrapes every 15 seconds: wait until it has the run and rule
# times the exporter shows.
scraped() {
  local value
  value="$(query "max($1{${selector}})")"
  [[ -n "$value" && "$(printf '%.0f' "$value")" == "$newest" ]]
}
query 'vector(1)' >/dev/null || fail "Prometheus does not answer on 127.0.0.1:9090"
ok=0
for _ in {1..12}; do
  if scraped sitespeed_budget_run_timestamp_seconds && scraped sitespeed_budget_rule_timestamp_seconds; then
    ok=1
    break
  fi
  sleep 5
done
[[ "$ok" == 1 ]] || fail "Prometheus does not have the newest result of ${SLUG} (${CONNECTIVITY}) yet"
rules="$(query "count(sitespeed_budget_diff_percent{${selector}})")"
[[ -n "$rules" ]] || fail "Prometheus has no sitespeed_budget_diff_percent for ${SLUG} (${CONNECTIVITY})"
echo "ok    prometheus         newest result scraped, ${rules} budget rules"

# Every alert and recording rule is loaded and has been evaluated without an
# error. Prometheus evaluates every 30 seconds, so a fresh start may still say "unknown".
expected=(
  alerting/PerformanceBudgetExceeded alerting/PerformanceTestFailed
  alerting/PerformanceTestNotReporting alerting/PerformanceMetricsExporterDown
  recording/sitespeed:budget_red:confirmed recording/sitespeed:budget_rules:count
)
missing=("${expected[@]}")
for _ in {1..12}; do
  healthy="$(http 127.0.0.1:9090/api/v1/rules |
    jq -r '[.data.groups[].rules[] | select(.health == "ok") | "\(.type)/\(.name)"] | join(" ")')"
  missing=()
  for name in "${expected[@]}"; do
    [[ " ${healthy} " == *" ${name} "* ]] || missing+=("$name")
  done
  [[ "${#missing[@]}" -eq 0 ]] && break
  sleep 5
done
[[ "${#missing[@]}" -eq 0 ]] || fail "Rules not loaded or not healthy: ${missing[*]}"
echo "ok    prometheus         ${#expected[@]} alert and recording rules healthy"

http 127.0.0.1:3000/api/dashboards/uid/performance-budget |
  jq -e '.dashboard.title == "Performance budget"' >/dev/null ||
  fail "Grafana has no provisioned dashboard 'Performance budget'"
echo "ok    grafana            dashboard 'Performance budget'"

# Grafana returns the newest annotations first; both tags must match.
annotations="$(http -u admin:admin --get 127.0.0.1:3000/api/annotations \
  --data-urlencode "tags=${SLUG}" --data-urlencode "tags=${CONNECTIVITY}" --data-urlencode "limit=100")"
[[ "$(jq length <<<"$annotations")" -gt 0 ]] || fail "Grafana has no run annotations tagged ${SLUG} and ${CONNECTIVITY}"
latest="$(jq -r '.[0].time / 1000 | floor' <<<"$annotations")"
fresh "$latest" ||
  fail "The newest run annotation of ${SLUG} (${CONNECTIVITY}) is not from the last ${MAX_AGE} s"
echo "ok    grafana            $(jq length <<<"$annotations") run annotations, the newest is fresh"

report="$(jq -r '.[0].text' <<<"$annotations" | { grep -o "http://localhost:8080[^'\" <]*" || true; } | head -n 1)"
[[ -n "$report" ]] || fail "The latest annotation has no link to the report"
http -o /dev/null "$report" || fail "The report the annotation links to is not served: ${report}"
echo "ok    results            ${report}"
