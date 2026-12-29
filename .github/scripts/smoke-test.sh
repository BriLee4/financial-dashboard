#!/usr/bin/env bash
# Checks that a deployed demo loads, serves data from its database, and refuses writes.
set -euo pipefail

url="${1:?usage: smoke-test.sh https://demo.example.com}"
url="${url%/}"

get() {
	curl --fail --silent --show-error --max-time 20 --retry 5 --retry-delay 5 --retry-all-errors "$1"
}

get "$url/" | grep -q '<div id="root">'
get "$url/api/meta" | jq -e '.mode == "demo" and .readOnly' >/dev/null
get "$url/api/accounts" | jq -e 'length > 0' >/dev/null

status=$(curl --silent --output /dev/null --max-time 20 --write-out '%{http_code}' \
	--request DELETE --header "Origin: $url" "$url/api/rules/none")
if [[ "$status" != 403 ]]; then
	echo "Expected the demo to refuse a write with 403, got $status" >&2
	exit 1
fi

echo "$url is healthy"
