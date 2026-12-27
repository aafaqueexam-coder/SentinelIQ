#!/bin/sh
# Saves the database in /backups once a day and deletes copies older than KEEP_DAYS.
# With the argument "now", it saves one copy and stops.
set -eu
umask 077

save() {
  file="/backups/sentineliq-$(date -u +%Y-%m-%d-%H%M%S).dump"
  # An interrupted copy must not look like a complete one
  if pg_dump --format=custom --file="$file.partial" && mv "$file.partial" "$file"; then
    echo "Saved $file"
    find /backups -name 'sentineliq-*.dump' -mtime "+$KEEP_DAYS" -delete
  else
    rm -f "$file.partial"
    echo "The backup failed" >&2
    return 1
  fi
}

if [ "${1:-}" = now ]; then
  save
  exit
fi
while true; do
  if save; then sleep 86400; else sleep 600; fi
done
