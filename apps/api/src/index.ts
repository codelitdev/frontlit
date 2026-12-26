import { startDocumentationPublicationWorker } from "./documentation/publication-worker";
import { config as loadDotFile } from "dotenv";
loadDotFile();

import { logger, observability } from "./services/log";
import { checkDatabaseConnection } from "./db/client";
import { createSuperAdminIfMissing } from "./bootstrap";
import { createApp } from "./app";
import { startOutboxWorker } from "./email/worker";
import { buildMcpServer } from "./mcp/server";
import { describeChatProvider } from "./ai/provider";
import { startAuthorizationMaintenance } from "./team/maintenance";
import { attachInboxLive, startLiveBackplane } from "./tickets/live-server";
import { startDeliveryWorker, startInboxAiWorker } from "./inbox-ai/worker";
import { startAutomationWorker } from "./mcp-connections/automations";
import { startDiscord } from "./channels/discord";
import { startSearchIndexWorker } from "./search/indexer";
import { startSiteCacheWorker } from "./services/site-cache";

import { createGracefulShutdown } from "@codelitdev/platform";
import { pool } from "./db/client";

const app = createApp();
const port = process.env.PORT || 4000;

checkConfig()
  .then(checkDatabaseConnection)
  .then(createSuperAdminIfMissing)
  .then(() => {
    // The first build compiles every tool schema and blocks the process for
    // seconds, so do it before any request is waiting. Later builds reuse them.
    buildMcpServer();
    const server = app.listen(port, () => {
      logger.info(`FrontLit API running at ${port}`);
      logger.info(describeChatProvider());
    });
    attachInboxLive(server);
    startLiveBackplane();
    startOutboxWorker();
    startInboxAiWorker();
    startDeliveryWorker();
    startAutomationWorker();
    const stopDiscord = startDiscord();
    startSearchIndexWorker();
    startDocumentationPublicationWorker();
    startSiteCacheWorker();
    startAuthorizationMaintenance();

    const shutdown = createGracefulShutdown({
      timeoutMs: 5000,
      hooks: [
        () => new Promise<void>((resolve) => server.close(() => resolve())),
        () => observability.shutdown(1000),
        async () => {
          // It holds a database connection.
          await stopDiscord();
          await pool.end();
        },
      ],
    });

    const handleSignal = () => {
      logger.info("Received termination signal, starting graceful shutdown...");
      shutdown
        .shutdown()
        .then(() => process.exit(0))
        .catch((err) => {
          logger.error({ error: err.message }, "Graceful shutdown failed");
          process.exit(1);
        });
    };

    process.on("SIGTERM", handleSignal);
    process.on("SIGINT", handleSignal);
  })
  .catch((err) => {
    logger.error({ error: err.message }, "Failed to start FrontLit API");
    process.exit(1);
  });

async function checkConfig() {
  if (!process.env.DB_CONNECTION_STRING) {
    throw new Error("DB_CONNECTION_STRING is not set");
  }
  const authSecret = process.env.BETTER_AUTH_SECRET;
  if (!authSecret || Buffer.byteLength(authSecret, "utf8") < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET is required and must be at least 32 bytes (256 bits). " +
        "Generate one with: openssl rand -base64 48",
    );
  }
  if (!process.env.PROVISIONING_SECRET) {
    throw new Error("PROVISIONING_SECRET is not set");
  }
}
