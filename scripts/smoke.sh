#!/usr/bin/env bash
# Smoke test a deployed stack: health, readiness, and (with an API key) the main flow end to end without model or
# WhatsApp send keys: set up the society, a vendor and a resident, receive a signed WhatsApp complaint (and its
# redelivery), wait for the worker to classify and assign it, close it with the vendor's DONE reply, check the dashboard.
# Without the webhook secret, the complaint is logged by staff and closed by staff instead.
# Usage: scripts/smoke.sh <base-url> [api-key] [whatsapp-app-secret]
set -euo pipefail
BASE="${1:?usage: smoke.sh <base-url> [api-key] [whatsapp-app-secret]}"
KEY="${2:-}"
SECRET="${3:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
field() { sed -n "s/.*\"$1\":\([0-9][0-9]*\).*/\1/p" | head -1; }

[ "$(status "$BASE/healthz")" = 200 ] || fail "healthz"
[ "$(status "$BASE/readyz")" = 200 ] || fail "readyz"

if [ -n "$KEY" ]; then
  AUTH=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
  post() { curl -sf -X POST "$BASE$1" "${AUTH[@]}" "${@:3}" -d "$2"; }
  get() { curl -sf "$BASE$1" "${AUTH[@]}"; }
  TAG="$RANDOM$RANDOM"
  NUMBER="770000$TAG" # the WhatsApp number id must be at least 5 digits; $RANDOM can be short
  RESIDENT="9198$(printf '%08d' "$((TAG % 100000000))")"
  VENDOR="9197$(printf '%08d' "$((TAG % 100000000))")"
  curl -sf -X PUT "$BASE/v1/society" "${AUTH[@]}" -d "{\"name\":\"Smoke CHS $TAG\",\"waPhoneNumberId\":\"$NUMBER\"}" >/dev/null || fail "set up society"
  post /v1/residents "{\"phone\":\"$RESIDENT\",\"flat\":\"A-$TAG\",\"name\":\"Smoke Resident\"}" >/dev/null || fail "add resident"
  VBODY="{\"name\":\"Smoke Plumber $TAG\",\"phone\":\"$VENDOR\",\"categories\":[\"plumbing\"]}"
  VID=$(post /v1/vendors "$VBODY" -H "idempotency-key: smoke-vendor-$TAG" | field id)
  [ -n "$VID" ] || fail "add vendor"
  [ "$(post /v1/vendors "$VBODY" -H "idempotency-key: smoke-vendor-$TAG" | field id)" = "$VID" ] || fail "idempotent retry created a second vendor"

  webhook() {
    local body="{\"object\":\"whatsapp_business_account\",\"entry\":[{\"changes\":[{\"value\":{\"metadata\":{\"phone_number_id\":\"$NUMBER\"},\"messages\":[{\"id\":\"$1\",\"from\":\"$2\",\"type\":\"text\",\"text\":{\"body\":\"$3\"}}]}}]}]}"
    local sig
    sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
    curl -sf -X POST "$BASE/webhooks/whatsapp" -H "content-type: application/json" -H "x-hub-signature-256: sha256=$sig" -d "$body"
  }

  if [ -n "$SECRET" ]; then
    webhook "wamid.smoke.$TAG" "$RESIDENT" "Kitchen tap leaking since morning" | grep -q '"handled":1' || fail "signed webhook"
    webhook "wamid.smoke.$TAG" "$RESIDENT" "Kitchen tap leaking since morning" >/dev/null || fail "webhook redelivery"
    [ "$(status -X POST "$BASE/webhooks/whatsapp" -H 'content-type: application/json' -H 'x-hub-signature-256: sha256=00' -d '{}')" = 401 ] ||
      fail "an unsigned webhook was accepted"
    ID=$(get "/v1/tickets?limit=1" | field id)
  else
    ID=$(post /v1/tickets "{\"text\":\"Kitchen tap leaking since morning\",\"phone\":\"$RESIDENT\",\"by\":\"smoke\"}" | field id)
  fi
  [ -n "$ID" ] || fail "no ticket"
  for _ in $(seq 1 60); do
    get "/v1/tickets/$ID" | grep -q '"status":"assigned"' && break
    sleep 1
  done
  T=$(get "/v1/tickets/$ID")
  echo "$T" | grep -q "\"flat\":\"A-$TAG\"" || fail "flat not taken from the resident directory: $T"
  echo "$T" | grep -q '"category":"plumbing"' || fail "classification: $T"
  echo "$T" | grep -q "\"vendor\":{\"id\":$VID" || fail "not assigned to the plumber: $T"
  echo "$T" | grep -q "Reply START $ID" || fail "vendor job message not queued: $T"

  if [ -n "$SECRET" ]; then
    [ "$(get "/v1/tickets?limit=100" | grep -o "\"flat\":\"A-$TAG\"" | wc -l | tr -d ' ')" = 1 ] || fail "redelivery opened a second ticket"
    webhook "wamid.smoke.done.$TAG" "$VENDOR" "DONE $ID" >/dev/null || fail "vendor DONE"
  else
    [ "$(status -X POST "$BASE/v1/tickets/$ID" "${AUTH[@]}" -d '{"status":"resolved","by":"smoke"}')" = 204 ] || fail "resolve"
  fi
  get "/v1/tickets/$ID" | grep -q '"status":"resolved"' || fail "ticket not resolved"
  get /v1/dashboard | grep -q "\"name\":\"Smoke Plumber $TAG\",\"open\":0,\"resolved30d\":1" || fail "dashboard vendor record"
fi
echo "smoke ok: $BASE"
