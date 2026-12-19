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
elif ! git cat-file -e "${before}^{commit}" 2>/dev/null; then
  echo true
  exit 0
else
  subjects=$(git log --format=%s "$before..$after")
fi
if [[ -z "$subjects" ]]; then
  if [[ -n "$before" && "$before" != "$after" ]] && git merge-base --is-ancestor "$after" "$before"; then
    echo true
  else
    echo false
  fi
elif grep -qv '^autogen: updated common files' <<< "$subjects"; then
  echo true
else
  echo false
fi
