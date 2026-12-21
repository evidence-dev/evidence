#!/usr/bin/env bash
# Smoke-tests a compiled CLI binary end to end against a Postgres warehouse:
# version, init, validate, query, and serve (page render, bundled assets, query API).
#
# Usage: cli/scripts/smoke-test.sh <path-to-binary> [expected-version]
# Needs psql and SMOKE_PG_HOST, SMOKE_PG_PORT, SMOKE_PG_USER, SMOKE_PG_PASSWORD, SMOKE_PG_DATABASE.
set -euo pipefail

if [ $# -lt 1 ]; then
	echo "usage: $0 <path-to-binary> [expected-version]" >&2
	exit 2
fi
BIN="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
EXPECTED_VERSION="${2:-}"
: "${SMOKE_PG_HOST:?}" "${SMOKE_PG_PORT:?}" "${SMOKE_PG_USER:?}" "${SMOKE_PG_PASSWORD:?}" "${SMOKE_PG_DATABASE:?}"
PORT="${SMOKE_PORT:-5391}"

export DO_NOT_TRACK=1

WORK="$(mktemp -d)"
SERVE_PID=""
cleanup() {
	if [ -n "$SERVE_PID" ]; then kill "$SERVE_PID" 2>/dev/null || true; fi
	cd /
	# Best effort: on Windows the killed server can hold the directory a moment longer.
	rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT

fail() {
	echo "FAIL: $*" >&2
	if [ -f "$WORK/serve.log" ]; then
		echo "--- serve log ---" >&2
		cat "$WORK/serve.log" >&2
	fi
	exit 1
}
step() { echo "==> $*"; }

step "version"
version="$("$BIN" --version)"
echo "$version"
if [ -n "$EXPECTED_VERSION" ] && [ "$version" != "$EXPECTED_VERSION" ]; then
	fail "--version printed '$version', expected '$EXPECTED_VERSION'"
fi
"$BIN" version --format json | grep -q "\"cli\"" || fail "version --format json has no cli field"

step "seed Postgres"
PGPASSWORD="$SMOKE_PG_PASSWORD" psql -h "$SMOKE_PG_HOST" -p "$SMOKE_PG_PORT" -U "$SMOKE_PG_USER" \
	-d "$SMOKE_PG_DATABASE" -v ON_ERROR_STOP=1 -q -c "
	DROP TABLE IF EXISTS smoke_orders;
	CREATE TABLE smoke_orders (id int, region text, amount numeric);
	INSERT INTO smoke_orders VALUES (1, 'east', 100), (2, 'west', 250), (3, 'east', 50);"

step "init"
cd "$WORK"
"$BIN" init demo --warehouse postgres
[ -f demo/evidence.config.yaml ] || fail "init did not write evidence.config.yaml"
cat > demo/connection.yaml <<EOF
type: postgres
host: "$SMOKE_PG_HOST"
port: $SMOKE_PG_PORT
user: "$SMOKE_PG_USER"
password: "$SMOKE_PG_PASSWORD"
database: "$SMOKE_PG_DATABASE"
sslmode: disable
EOF
cat > demo/pages/orders.md <<'EOF'
# Orders

{% big_value data="smoke_orders" value="sum(amount)" title="Total sales" /%}

{% table data="smoke_orders" /%}
EOF

step "validate"
"$BIN" validate --project demo --format json > validate.json || fail "validate failed: $(cat validate.json)"
grep -q '"valid":true' validate.json || fail "validate did not report valid: $(cat validate.json)"
grep -q '"mode":"warehouse"' validate.json || fail "validate did not check against the warehouse: $(cat validate.json)"
printf '{%% table data="no_such_table" /%%}\n' > demo/pages/broken.md
if "$BIN" validate --project demo --format json > invalid.json; then
	fail "validate passed a page that reads a missing table"
fi
grep -q 'no_such_table' invalid.json || fail "validate did not name the missing table: $(cat invalid.json)"
rm demo/pages/broken.md

step "query"
"$BIN" query --project demo --format json "select sum(amount) as total from smoke_orders" > query.json
grep -q '"total":400' query.json || fail "query returned $(cat query.json)"

step "serve"
"$BIN" serve --project demo --port "$PORT" --no-open > serve.log 2>&1 &
SERVE_PID=$!
for _ in $(seq 1 60); do
	if curl -sf -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
	kill -0 "$SERVE_PID" 2>/dev/null || fail "serve exited before it was ready"
	sleep 1
done
curl -sf -o page.html "http://127.0.0.1:$PORT/orders" || fail "GET /orders failed"
grep -q 'data-render="big_value"' page.html || fail "/orders did not render big_value"
grep -q 'data-render="table"' page.html || fail "/orders did not render table"
asset="$(grep -o '/_app/immutable/[^"]*\.js' page.html | head -1)"
[ -n "$asset" ] || fail "/orders references no bundled script"
curl -sf -o /dev/null "http://127.0.0.1:$PORT$asset" || fail "GET $asset failed"
curl -sf -X POST -H 'content-type: application/json' \
	-d '{"sql":"select sum(amount) as total from smoke_orders"}' \
	"http://127.0.0.1:$PORT/api/query" > api.json || fail "POST /api/query failed"
grep -q '"total":400' api.json || fail "/api/query returned $(cat api.json)"

echo "Smoke test passed: $version"
