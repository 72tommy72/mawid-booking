#!/bin/sh
# Periodic logical backups of the booking database (runs in the `backup` service).
#
# Every BACKUP_INTERVAL_SECONDS: pg_dump in the custom format (compressed, restorable with
# pg_restore, table by table if needed) to /backups/booking-<UTC timestamp>.dump, written to a
# temporary name first so a half-written file is never mistaken for a backup. Dumps older than
# BACKUP_RETENTION_DAYS are deleted. Connection settings come from PGHOST/PGUSER/PGPASSWORD/PGDATABASE.
#
# When the uploaded-images volume is mounted at /media (MEDIA_STORAGE=local), it is archived alongside
# as /backups/media-<UTC timestamp>.tar.gz, same retention. With MEDIA_STORAGE=s3 the bucket keeps the
# images (turn on bucket versioning there instead).
set -eu

interval="${BACKUP_INTERVAL_SECONDS:-86400}"
retention="${BACKUP_RETENTION_DAYS:-14}"
dir=/backups

backup_once() {
    ts="$(date -u +%Y%m%dT%H%M%SZ)"
    tmp="$dir/.booking-$ts.dump.partial"
    out="$dir/booking-$ts.dump"
    if pg_dump --format=custom --no-owner --file="$tmp"; then
        mv "$tmp" "$out"
        echo "{\"level\":\"info\",\"msg\":\"backup written\",\"file\":\"$out\",\"bytes\":$(wc -c <"$out")}"
    else
        rm -f "$tmp"
        echo "{\"level\":\"error\",\"msg\":\"backup failed\"}" >&2
    fi
    if [ -d /media ]; then
        mtmp="$dir/.media-$ts.tar.gz.partial"
        mout="$dir/media-$ts.tar.gz"
        # an image deleted while tar runs makes it exit non-zero with a complete archive of the rest:
        # keep the archive whenever it is a valid gzip file
        tar -czf "$mtmp" -C /media . 2>"$dir/.media-$ts.err" || true
        if gzip -t "$mtmp" 2>/dev/null; then
            mv "$mtmp" "$mout"
            echo "{\"level\":\"info\",\"msg\":\"media backup written\",\"file\":\"$mout\",\"bytes\":$(wc -c <"$mout"),\"warnings\":$(wc -l <"$dir/.media-$ts.err")}"
        else
            rm -f "$mtmp"
            echo "{\"level\":\"error\",\"msg\":\"media backup failed\"}" >&2
        fi
        rm -f "$dir/.media-$ts.err"
    fi
    find "$dir" \( -name 'booking-*.dump' -o -name 'media-*.tar.gz' \) -type f -mtime +"$retention" -print -delete
}

until pg_isready --quiet; do sleep 2; done
while true; do
    backup_once
    sleep "$interval"
done
