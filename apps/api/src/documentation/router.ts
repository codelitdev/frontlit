import { Router } from "express";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import docsRoutes from "../documents/docs-routes";
import docsGitHubRoutes from "./github/routes";
import docSectionsRoutes from "./routes";

/** Everything under `/content/documentation`. The children have no guards of
 * their own, so a request signs in once: mount them only here. */
const router = Router();
router.use("/content/documentation", requireAuth, requireTeam, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex");
  next();
});

// Literal documentation section/search paths precede the document-id
// wildcard because Express matches routes in registration order.
router.use(docSectionsRoutes);
router.use(docsGitHubRoutes);
router.use(docsRoutes);

export default router;
