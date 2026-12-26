import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Request, Response, NextFunction } from "express";
import { db } from "../db/client";
import { rateLimitBuckets } from "../db/schema";
import { incrementCounter } from "../services/metrics";

/** Counts one use of `key`. False once it is over `max` for the window. */
export async function hit(
  key: string,
  windowMs: number,
  max: number,
): Promise<boolean> {
  const now = new Date();
  const existing = await db.query.rateLimitBuckets.findFirst({
    where: eq(rateLimitBuckets.key, key),
  });
  if (!existing || existing.resetAt <= now) {
    await db
      .insert(rateLimitBuckets)
      .values({
        key,
        count: 1,
        resetAt: new Date(now.getTime() + windowMs),
      })
      .onConflictDoUpdate({
        target: rateLimitBuckets.key,
        set: {
          count: 1,
          resetAt: new Date(now.getTime() + windowMs),
        },
      });
    return true;
  }
  if (existing.count >= max) return false;
  await db
    .update(rateLimitBuckets)
    .set({ count: sql`${rateLimitBuckets.count} + 1` })
    .where(eq(rateLimitBuckets.key, key));
  return true;
}

/** Express resolves `req.ip` from `trust proxy`. Never read `X-Forwarded-For`
 * here: clients can put anything in it. */
function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function publicTeamIdFromPath(req: Request): string {
  const match = (req.originalUrl || req.url || "").match(/\/public\/([^/?#]+)/);
  return match?.[1] ?? "unknown";
}

/** True when apps/sites made this call: it proves it holds the shared webhook
 * secret (lib/api.ts there). Grants separate rate limit buckets, nothing else. */
export function isSitesRead(req: Request): boolean {
  const secret = process.env.REVALIDATE_WEBHOOK_SECRET;
  const proof = req.headers["x-frontlit-sites-read"];
  if (!secret || typeof proof !== "string") return false;
  const expected = Buffer.from(
    createHmac("sha256", secret).update("sites-read").digest("hex"),
  );
  const given = Buffer.from(proof);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Limit = { key: string; windowMs: number; max: number };

export function postgresPublicLimit(input: {
  route: string;
  limits: (req: Request) => Limit[] | Promise<Limit[]>;
  message?: string;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      for (const limit of await input.limits(req)) {
        const allowed = await hit(limit.key, limit.windowMs, limit.max);
        if (!allowed) {
          incrementCounter("rate_limit_hits_total", {
            route: input.route,
          });
          res.status(429).json({
            error: "too_many_requests",
            error_description:
              input.message ?? "Too many requests. Please wait a moment and try again.",
          });
          return;
        }
      }
      next();
    } catch {
      next();
    }
  };
}

export { clientIp };
