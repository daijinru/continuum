#!/usr/bin/env bash
set -euo pipefail

check="$(git rev-parse --show-toplevel)/scripts/check-doc-links.sh"
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
cd "$fixture"
git init -q
mkdir tests
touch tests/recovery.test.ts
printf '# Guide\n\n[Recovery](tests/recovery.test.ts)\n[Details](details.md#恢复)\n' > README.md
printf '# 恢复\n' > details.md
git add -- README.md details.md tests/recovery.test.ts
bash "$check"

expect_broken_link() {
  if bash "$check" > result.log 2>&1; then
    echo "Expected a broken link to $1" >&2
    exit 1
  fi
  cat result.log
  grep -Fq 'README.md' result.log
  grep -F "$1" result.log | grep -Fq "(at $2:"
}

git mv tests/recovery.test.ts tests/restart.test.ts
expect_broken_link 'tests/recovery.test.ts' 3
printf '# Guide\n\n[Recovery](tests/restart.test.ts)\n[Details](details.md#恢复)\n' > README.md
bash "$check"

printf '# 重启\n' > details.md
expect_broken_link 'details.md#' 4
printf '# Guide\n\n[Recovery](tests/restart.test.ts)\n[Details](details.md#重启)\n' > README.md
bash "$check"
