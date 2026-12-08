#!/usr/bin/env bash
# Vendor the kit into a brand repo: scripts/sync.sh <path to the app folder that has src/>
# Copies src/ to <app>/src/lib/agent-kit/ and records the kit commit in VERSION. Edit the kit, never the copy.
set -euo pipefail
kit="$(cd "$(dirname "$0")/.." && pwd)"
app="${1:?usage: scripts/sync.sh <app folder containing src/>}"
dest="$app/src/lib/agent-kit"
[ -d "$app/src" ] || { echo "no src/ in $app" >&2; exit 1; }
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$kit/src/." "$dest/"
printf 'Vendored from github.com/Kelin-Studio/agent-kit @ %s\nDo not edit here: change the kit and run scripts/sync.sh again.\n' "$(git -C "$kit" rev-parse --short HEAD)" > "$dest/VENDORED.md"
echo "synced $(find "$dest" -name '*.ts' | wc -l | tr -d ' ') files to $dest"
echo "needs in the app: @modelcontextprotocol/sdk 1.32.2 and zod ^4"
