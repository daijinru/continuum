#!/usr/bin/env bash
set -euo pipefail

# A source-only rename can break a link in any tracked Markdown file.
git ls-files -z -- '*.md' |
  xargs -0 lychee --offline --include-fragments --no-progress --root-dir . --
