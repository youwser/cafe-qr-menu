#!/usr/bin/env bash
# Backups hold customer names. Anyone signed in to GitHub can download the files a PUBLIC
# repository's workflows save, so refuse to make one unless the repository is private.
set -euo pipefail
private=$(gh api "repos/${GITHUB_REPOSITORY:?}" --jq .private) || private=unknown
if [ "$private" != true ]; then
  echo "::error::No backup made: this repository is not private (private=$private), so anyone could download the file. Settings > General > Danger Zone > Change visibility."
  exit 1
fi
echo "ok   the repository is private"
