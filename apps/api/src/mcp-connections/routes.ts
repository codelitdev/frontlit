import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import {
  McpConnectionError,
  authorizeMcpConnection,
  createMcpConnection,
  finishMcpSignIn,
  inspectMcpServer,
  listMcpConnections,
  refreshMcpTools,
  removeMcpConnection,
  updateMcpConnection,
} from "./connections";
import { CLIENT_METADATA_PATH, clientMetadataDocument } from "./oauth";

const router = Router();

// Sign-in providers read this to find out who FrontLit is.
router.get(CLIENT_METADATA_PATH, (_req, res) => {
  res.json(clientMetadataDocument());
});

router.use("/mcp-connections", requireAuth, requireTeam);

/** Runs the action and turns a problem into the response that explains it. */
async function respond<S extends number, T>(status: S, action: () => Promise<T>) {
  try {
    return { status, body: await action() };
  } catch (error) {
    if (!(error instanceof McpConnectionError)) throw error;
    return {
      status: error.status,
      body: { error: error.code, error_description: error.message },
    } as any;
  }
}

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
    },
  ),
);

createExpressEndpoints(contract.mcpConnections, impl, router);

export default router;
