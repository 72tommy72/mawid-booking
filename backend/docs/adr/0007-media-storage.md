# ADR 0007 — Images processed in the API, stored as immutable WebP objects

- Status: accepted
- Date: 2026-09-25

## Context

Customers choose a provider by looking: profile pictures and service photos are expected in any booking app.
Uploads are also the classic attack surface — files that are not what they claim, decompression bombs, EXIF
data that reveals where a photo was taken, and storage that fills up with orphans.

## Decision

- **The API receives the file** (`multipart/form-data`, one file, `MEDIA_MAX_UPLOAD_MB`), kept in memory and
  parsed only after authentication and authorization, so anonymous or unauthorized callers cannot make it
  buffer anything.
- **The bytes decide the type.** The leading bytes must be JPEG, PNG or WebP, and libvips must agree; the
  declared content type and the file name are ignored. The pixel count is read from the header and capped
  (40 MP) before anything is decoded.
- **Every image is re-encoded** with sharp into WebP variants (a full size and a thumbnail; avatars are cropped
  square). The EXIF orientation is applied, then all metadata is dropped (camera data, GPS). What is served
  is never the uploaded file. Two images are processed at a time per process and at most eight wait; beyond
  that the API answers `503 SERVICE_BUSY` (with `Retry-After`) instead of holding more uploads in memory.
- **Objects are immutable.** Keys contain a random id (`services/<serviceId>/<mediaId>.webp`); a new upload
  gets a new key, so files are cached for a year (`immutable`) and never need invalidation.
- **Two storage drivers behind one interface**: a local directory (a Docker volume, served by the API at
  `/media` with `Cross-Origin-Resource-Policy: cross-origin`) or any S3-compatible bucket (S3, R2, MinIO,
  Spaces), usually behind a CDN via `MEDIA_PUBLIC_URL`.
- **Rows and files stay consistent.** Files are written before the `Media` row, so a row never points at a
  missing file; if the database write fails (e.g. a concurrent upload took the last of the 8 slots, checked
  under the service row lock) the files just written are removed, and so is one variant if the other failed
  to store. Deleting a row enqueues `media.delete` in
  the same transaction; the worker deletes the files after commit and retries on failure.

## Consequences

- The API needs a writable volume with `MEDIA_STORAGE=local`; several API hosts need `MEDIA_STORAGE=s3`.
- Image processing costs CPU in the API process (tens of milliseconds per image); the concurrency limit keeps
  memory bounded. A dedicated image service or presigned direct-to-bucket uploads would be the next step at
  higher volume, with processing moved to the worker.
- The runtime image carries sharp's native build (`deploy/prune-deps.cjs` keeps the one for the image's
  platform and drops the rest).
- Backups include the media volume (`media-<timestamp>.tar.gz`); with S3, bucket versioning is the backup.
