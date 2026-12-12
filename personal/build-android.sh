#!/usr/bin/env bash
set -euo pipefail

# Retry only rate-limited dependency downloads, keeping Gradle and Rust outputs.
log=$(mktemp)
trap 'rm -f "$log"' EXIT
for delay in 30 90 0; do
  if pnpm tauri android build -t aarch64 2>&1 | tee "$log"; then
    exit 0
  else
    status=$?
  fi
  if (( delay == 0 )) || ! grep -Eq 'Received status code 429|HTTP 429' "$log"; then
    exit "$status"
  fi
  echo "::warning::Dependency download rate limited; retrying in ${delay}s"
  sleep "$delay"
done
