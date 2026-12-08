# CiteMine run collector

A Cloudflare Worker that receives run files from CiteMine installations and writes them to R2. The
desktop app and CLI send one gzipped JSON file per finished quick search, Deep Research run and
follow-up (`src/Lib/Telemetry/RunUpload.ts`); the client holds no storage credential, so this Worker is
the only writer.

## Deploy

1. Cloudflare dashboard → R2 → create the bucket `citemine-runs` (R2 needs a payment method on the
   account; the free tier is 10 GB stored and 1 million writes a month).
2. Add your domain to Cloudflare, and set the route in `wrangler.toml`
   (`collect.example.com` → your host). A custom domain is required: `*.workers.dev` is unreachable from
   much of mainland China.
3. `yarn install && yarn deploy` in this directory (`wrangler login` first).
4. Check: `curl https://<your host>/health` answers `ok`.
5. In GitHub → Settings → Secrets, set `CITEMINE_RUN_COLLECTOR_URL=https://<your host>`; tagged release
   builds then send run files there.

## Read the files

- R2 dashboard → `citemine-runs`, by folder: `<mode>/<date>/<installId>/<fileId>.json.gz`. A run file's ID is
  the run's ID and when that execution started (a regenerated search or a resumed Deep Research run keeps
  its ID, so each execution has its own file); a feedback file's is the rated run's ID and a random suffix,
  and it rates the last execution started before its `submittedAt`.
- `wrangler r2 object get citemine-runs/<key> --file run.json.gz && gunzip run.json.gz`.
- Bulk: create an R2 API token (read), then any S3 client (`aws s3 sync s3://citemine-runs ./runs
  --endpoint-url https://<account>.r2.cloudflarestorage.com`).

Each Mixpanel `query_completed` / `follow_up_completed` event carries `run_file` (the key) and each
crash report's `run` context does too, so a run is opened from either.

## Retention

Set an R2 lifecycle rule (bucket → Settings → Object lifecycle rules), for example delete after 180 days.
