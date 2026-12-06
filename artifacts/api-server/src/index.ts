import cluster from "node:cluster";
import os from "node:os";

import app from "./app";
import { logger } from "./lib/logger";
import { startPushOutboxWorker } from "./lib/pushOutbox";
import { startSessionReminderScheduler } from "./lib/sessionReminderScheduler";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Background jobs that must run exactly once (push outbox when not external,
// session reminder scheduler) live in the cluster primary when clustered,
// or in the single process when not.
function startBackgroundJobs(): void {
  // PUSH_OUTBOX_WORKER=external means a separate worker process (dist/worker.mjs) sends pushes.
  // Default (unset) keeps today's behavior: the worker runs inside this process.
  if (process.env["PUSH_OUTBOX_WORKER"] !== "external") void startPushOutboxWorker();
  void startSessionReminderScheduler();
}

// API_WORKERS overrides the worker count; default is one per CPU (Oracle 4, Hostinger 2).
const requestedWorkers = Number(process.env["API_WORKERS"] ?? "0");
const cpuCount =
  typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
const workerCount = requestedWorkers > 0 ? Math.floor(requestedWorkers) : cpuCount;

if (workerCount > 1 && cluster.isPrimary) {
  logger.info({ workerCount }, "Starting API cluster primary");
  startBackgroundJobs();
  for (let i = 0; i < workerCount; i++) cluster.fork();
  cluster.on("exit", (worker, code, signal) => {
    logger.error(
      { workerId: worker.id, code, signal },
      "API worker exited; starting a replacement",
    );
    cluster.fork();
  });
} else {
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port, workerId: cluster.worker?.id ?? 0 }, "Server listening");
    if (workerCount <= 1) startBackgroundJobs();
  });
}
