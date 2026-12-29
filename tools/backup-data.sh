#!/usr/bin/env bash
# Copies data/ to a dated archive. While this machine serves the team, data/ is the only copy
# of the library, reports, dossiers and benchmark runs. Run it before a demo.
#
#   tools/backup-data.sh                 # ~/Syntheos-backups/syntheos-data-<date>.tar.gz
#   tools/backup-data.sh /Volumes/usb    # somewhere else
set -euo pipefail
cd "$(dirname "$0")/.."

dest="${1:-$HOME/Syntheos-backups}"
mkdir -p "$dest"
file="$dest/syntheos-data-$(date +%Y%m%d-%H%M%S).tar.gz"
tar -czf "$file" data
echo "$file"
du -h "$file" | cut -f1
ls -1t "$dest"/syntheos-data-*.tar.gz | tail -n +11 | xargs rm -f 2>/dev/null || true
