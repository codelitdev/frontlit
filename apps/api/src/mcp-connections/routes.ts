import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import {
  authorizeMcpConnection,
  createMcpConnection,
  finishMcpSignIn,
  inspectMcpServer,
  listMcpConnections,
  refreshMcpTools,
  removeMcpConnection,
  updateMcpConnection,
} from "./connections";
import {
  listAutomationRuns,
  listAutomations,
  removeAutomation,
  retryAutomationRun,
  saveAutomation,
} from "./automations";
import { CLIENT_METADATA_PATH, clientMetadataDocument } from "./oauth";
import { respond } from "./respond";

const router = Router();

// Sign-in providers read this to find out who FrontLit is.
router.get(CLIENT_METADATA_PATH, (_req, res) => {
  res.json(clientMetadataDocument());
});

router.use("/mcp-connections", requireAuth, requireTeam);

const s = initServer();
const impl = s.router(
  contract.mcpConnections,
  authorizeHandlers(
    {
      list: ({ req }) =>
        respond(200, async () => ({
          items: await listMcpConnections((req as any).teamId),
        })),
      inspect: ({ req, body }) =>
        respond(200, () => inspectMcpServer((req as any).teamId, body.url)),
      create: ({ req, body }) => {
        const { teamId, accountId } = req as any;
        return respond(201, () => createMcpConnection(teamId, accountId, body));
      },
      update: ({ req, params, body }) => {
        const { teamId, accountId } = req as any;
        return respond(200, () =>
          updateMcpConnection(teamId, accountId, params.connectionId, body),
        );
      },
      remove: ({ req, params }) =>
        respond(204, () =>
          removeMcpConnection((req as any).teamId, params.connectionId),
        ),
      authorize: ({ req, params }) => {
        const { teamId, accountId } = req as any;
        return respond(200, () =>
          authorizeMcpConnection(teamId, accountId, params.connectionId),
        );
      },
      finishSignIn: ({ req, body }) => {
        const { teamId, accountId } = req as any;
        return respond(200, () => finishMcpSignIn(teamId, accountId, body));
      },
      refreshTools: ({ req, params }) =>
        respond(200, () => refreshMcpTools((req as any).teamId, params.connectionId)),
      automations: ({ req, params }) =>
        respond(200, async () => ({
          items: await listAutomations((req as any).teamId, params.connectionId),
        })),
      saveAutomation: ({ req, params, body }) =>
        respond(200, () =>
          saveAutomation((req as any).teamId, params.connectionId, body),
        ),
      removeAutomation: ({ req, params }) =>
        respond(204, () =>
          removeAutomation(
            (req as any).teamId,
            params.connectionId,
            params.automationId,
          ),
        ),
      automationRuns: ({ req, params }) =>
        respond(200, async () => ({
          items: await listAutomationRuns((req as any).teamId, params.connectionId),
        })),
      retryRun: ({ req, params }) =>
        respond(204, () =>
          retryAutomationRun((req as any).teamId, params.connectionId, params.runId),
        ),
    },
    {
      list: "mcpConnections.list",
      inspect: "mcpConnections.inspect",
      create: "mcpConnections.create",
      update: "mcpConnections.update",
      remove: "mcpConnections.remove",
      authorize: "mcpConnections.authorize",
      finishSignIn: "mcpConnections.finishSignIn",
      refreshTools: "mcpConnections.refreshTools",
      automations: "mcpConnections.automations",
      saveAutomation: "mcpConnections.saveAutomation",
      removeAutomation: "mcpConnections.removeAutomation",
      automationRuns: "mcpConnections.automationRuns",
      retryRun: "mcpConnections.retryRun",
    },
  ),
);

createExpressEndpoints(contract.mcpConnections, impl, router);

export default router;
