import { format } from "node:util";
import { SHIPMATE_VERSION } from "@shipmate/core";
import { runMigrations } from "@shipmate/db";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { describe, isConnectionError, recordCrash, startRun, stopRun } from "./lifecycle.js";
import { ServerLog } from "./server-log.js";

const config = loadConfig();
const dataDir = config.dirs.root;
// Kept in the data folder too, so Settings > Logs still has it after a crash.
const serverLog = new ServerLog(dataDir);
// Parts of Shipmate that report problems with console.error / console.warn (chat bridges, push,
// tasks, usage) land in the same file.
for (const [method, level] of [
  ["error", "error"],
  ["warn", "warn"],
] as const) {
  const write = console[method].bind(console);
  console[method] = (...args: unknown[]) => {
    write(...args);
    serverLog.appendText(level, format(...args));
  };
}

// One bad promise or a socket that closed mid-write must not stop every chat in progress.
// A promise nobody waited for is logged and left; a thrown error from a connection that went
// away is logged and left; anything else is kept for the note in cut-off chats, and Shipmate
// stops so the container's restart policy brings it back in a clean state.
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
const log = (level: "error" | "fatal", msg: string, err: unknown) => {
  if (app) app.log[level]({ err }, msg);
  else console.error(`${msg}: ${describe(err)}`);
};
process.on("unhandledRejection", (err) => {
  log("error", "unhandled promise rejection (Shipmate keeps running)", err);
});
process.on("uncaughtException", (err) => {
  if (isConnectionError(err)) {
    log("error", "a connection closed mid-write (Shipmate keeps running)", err);
    return;
  }
  log("fatal", "uncaught error, Shipmate is stopping", err);
  recordCrash(dataDir, err);
  process.exit(1);
});

await runMigrations(config.DATABASE_URL);
const lastStop = startRun(dataDir);
serverLog.recordStart({
  kind: lastStop.kind,
  version: SHIPMATE_VERSION,
  ...(lastStop.detail ? { detail: lastStop.detail } : {}),
});
app = await buildApp(config, { lastStop, serverLog });
if (lastStop.kind === "unexpected") {
  app.log.warn(
    { detail: lastStop.detail },
    "Shipmate did not stop cleanly last time (a crash, or the container ran out of memory)",
  );
}

const shutdown = async (signal: string) => {
  app?.log.info({ signal }, "shutting down");
  stopRun(dataDir);
  await app?.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ port: config.PORT, host: config.HOST });
