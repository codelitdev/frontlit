import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import { changeChannel, readChannels, type ChannelActor } from "./access";

const router = Router();
router.use("/channels", requireAuth, requireTeam);

function actorOf(req: any): ChannelActor {
  return {
    isOwner: Boolean(req.isOwner),
    permissions: req.effectivePermissions ?? [],
  };
}

const s = initServer();
const impl = s.router(
  contract.channels,
  authorizeHandlers(
    {
      list: async ({ req }) => ({
        status: 200,
        body: await readChannels((req as any).teamId, actorOf(req)),
      }),
      update: async ({ params, body, req }) => {
        const result = await changeChannel(
          (req as any).teamId,
          actorOf(req),
          params.connectionId,
          body,
        );
        if ("status" in result)
          return {
            status: result.status,
            body: { error: result.error, error_description: result.description },
          };
        return { status: 200, body: result.connection };
      },
    },
    {
      list: "channels.list",
      update: "channels.update",
    },
  ),
);

createExpressEndpoints(contract.channels, impl, router);

export default router;
