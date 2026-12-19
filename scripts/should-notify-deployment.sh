#!/usr/bin/env bash
set -euo pipefail

before=${1-}
after=${2-}
zero=0000000000000000000000000000000000000000

if [[ -z "$after" || "$after" == "$zero" ]]; then
  echo false
  exit 0
fi

if [[ -z "$before" || "$before" == "$zero" ]]; then
  subjects=$(git log --format=%s "$after")
else
  subjects=$(git log --format=%s "$before..$after")
fi
if [[ -z "$subjects" ]]; then
  echo false
elif grep -qv '^autogen: updated common files' <<< "$subjects"; then
  echo true
else
  echo false
fi
