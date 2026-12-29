#!/bin/sh
# Post-deploy smoke test against a running instance.
#   deploy/smoke.sh https://api.example.com
# Exits non-zero on the first failed check. Written for production; against a development server
# (where /metrics is open without a token) run it with SMOKE_METRICS_PRIVATE=0.
set -eu

base="${1:?usage: smoke.sh <base-url>}"
base="${base%/}"

check() {
    name="$1"
    expected="$2"
    shift 2
    code="$(curl -s -o /tmp/smoke-body -w '%{http_code}' --max-time 10 "$@")"
    if [ "$code" = "$expected" ]; then
        echo "ok    $name ($code)"
    else
        echo "FAIL  $name: expected $expected, got $code" >&2
        head -c 500 /tmp/smoke-body >&2 || true
        echo >&2
        exit 1
    fi
}

check 'liveness'               200 "$base/health"
check 'readiness (database)'   200 "$base/ready"
check 'public catalog'         200 "$base/api/v1/services"
check 'OpenAPI document'       200 "$base/api-docs.json"
check 'auth required'          401 "$base/api/v1/me"
check 'unknown route'          404 "$base/api/v1/definitely-not-a-route"
if [ "${SMOKE_METRICS_PRIVATE:-1}" = 1 ]; then
    check 'metrics not public' 404 "$base/metrics"
fi

# security headers from the API (helmet) and the edge (HSTS on HTTPS)
headers="$(curl -sI --max-time 10 "$base/health")"
echo "$headers" | grep -qi '^x-content-type-options: nosniff' && echo 'ok    nosniff header' || {
    echo 'FAIL  missing X-Content-Type-Options' >&2
    exit 1
}
case "$base" in
https://*)
    echo "$headers" | grep -qi '^strict-transport-security:' && echo 'ok    HSTS header' || {
        echo 'FAIL  missing Strict-Transport-Security' >&2
        exit 1
    }
    ;;
esac

echo "smoke test passed: $base"
