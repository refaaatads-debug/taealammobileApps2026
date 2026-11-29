# Separate push worker (proposal, nothing installed)

Today the push worker runs inside `ajyal-api.service`. This adds an optional separate process.

Switch on (needs approval, each step):
1. Build the API (`dist/worker.mjs` is produced next to `dist/index.mjs`).
2. Copy `ajyal-push-worker.service` to `/etc/systemd/system/`, confirm the EnvironmentFile line matches the API unit.
3. Add `PUSH_OUTBOX_WORKER=external` to the API's environment and restart the API (short blip), then `systemctl enable --now ajyal-push-worker`.
   Order matters: start the worker right after the API restart so pushes are not delayed. Pending events wait safely in `push_delivery_outbox`.

Roll back: `systemctl disable --now ajyal-push-worker`, remove `PUSH_OUTBOX_WORKER`, restart the API. Behavior returns to today's.

Expected cost: no money. RAM about 100-150 MB (estimate, not measured), capped at 256 MB by the unit.

## Startup resilience (2026-11-29)

Two layers, after the worker idled ~11 hours when its first DB check failed during a redeploy:

1. Code: `startPushOutboxWorker()` now retries the initial outbox inspection with backoff (5s doubling to 60s) instead of giving up, so a worker that starts before the database recovers on its own. No restart needed.
2. Optional unit hardening: `ajyal-push-worker.wait-for-db.conf` is a drop-in that makes systemd wait for the database and pooler before starting the worker, same as the one already on `ajyal-api.service`. Install steps are in the file's comments. Not installed by default.
