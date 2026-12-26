import type { ticketAttachments } from "../db/schema";
import { getMedia } from "../media/service";

/**
 * Chat files are private, and MediaLit's signed links to them expire, usually
 * within an hour. The attachment row keeps the link the file had when it was
 * sent, so reads swap in a fresh one. Links are kept in memory, not saved, and
 * a file whose link can't be renewed in time keeps the saved one.
 */

type AttachmentRow = typeof ticketAttachments.$inferSelect;
type Links = Pick<AttachmentRow, "url" | "thumbnailUrl">;

const MINUTE = 60_000;
/** A link with less time left than this is renewed. */
const MIN_TIME_LEFT_MS = 20 * MINUTE;
const RENEWALS_AT_ONCE = 8;
/** How long a read waits for fresh links; late ones are ready for the next. */
const MAX_WAIT_MS = 3_000;
/** How long a file is left alone after a failed renewal, such as a rate limit. */
const RETRY_AFTER_MS = MINUTE;
const MAX_REMEMBERED = 10_000;

/** By attachment row ID. */
const freshLinks = new Map<string, Links>();
const failedAt = new Map<string, number>();
const pending = new Map<string, Promise<void>>();
const queue: (() => void)[] = [];
let running = 0;

export function attachmentUploadGroup(teamId: string) {
  return `ticket-attachments:${teamId}`;
}

/** Whether a signed link has expired or soon will. Links made for a short
 * time are used for two thirds of it. */
export function linkNeedsRenewal(link: string, now = Date.now()): boolean {
  if (!/[?&](X-Amz-)?Signature=/i.test(link)) return false;
  const query = new URLSearchParams(link.slice(link.indexOf("?")));
  const expires = Number(query.get("Expires"));
  if (expires > 0) return expires * 1000 - now < MIN_TIME_LEFT_MS;
  // S3 style: when it was signed (20261226T101500Z) and for how many seconds.
  const signedAt = Date.parse(
    (query.get("X-Amz-Date") ?? "").replace(
      /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
      "$1-$2-$3T$4:$5:$6Z",
    ),
  );
  const lasts = Number(query.get("X-Amz-Expires")) * 1000;
  if (!signedAt || !(lasts > 0)) return true;
  return signedAt + lasts - now < Math.min(MIN_TIME_LEFT_MS, lasts / 3);
}

function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value!);
}

async function renew(row: AttachmentRow) {
  if (running >= RENEWALS_AT_ONCE)
    await new Promise<void>((resolve) => queue.push(resolve));
  else running += 1;
  try {
    const media = await getMedia(row.mediaLitId);
    if (!media.file || media.group !== attachmentUploadGroup(row.teamId))
      throw new Error("Not a chat file of this team");
    remember(freshLinks, row.id, {
      url: media.file,
      thumbnailUrl: media.thumbnail || null,
    });
    failedAt.delete(row.id);
  } catch {
    remember(failedAt, row.id, Date.now());
  } finally {
    // A waiting renewal takes over this one's place.
    const next = queue.shift();
    if (next) next();
    else running -= 1;
  }
}

/** The attachments with links that open. Pass only rows the reader may see. */
export async function withFreshLinks(rows: AttachmentRow[]): Promise<AttachmentRow[]> {
  const usable = (row: AttachmentRow): Links | null => {
    if (!linkNeedsRenewal(row.url)) return row;
    const fresh = freshLinks.get(row.id);
    return fresh && !linkNeedsRenewal(fresh.url) ? fresh : null;
  };

  const waiting: Promise<void>[] = [];
  for (const row of rows) {
    if (usable(row)) continue;
    let job = pending.get(row.id);
    if (!job) {
      if (Date.now() - (failedAt.get(row.id) ?? 0) < RETRY_AFTER_MS) continue;
      job = renew(row).finally(() => pending.delete(row.id));
      pending.set(row.id, job);
    }
    waiting.push(job);
  }
  if (waiting.length > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(waiting),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, MAX_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }

  return rows.map((row) => {
    const { url, thumbnailUrl } = usable(row) ?? row;
    return { ...row, url, thumbnailUrl };
  });
}
