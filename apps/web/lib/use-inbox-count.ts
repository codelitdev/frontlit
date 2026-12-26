"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { listChannels, listTickets } from "./api";
import { aiReplyChannels, needsTeamReply } from "./inbox-queue";
import { useInboxLive } from "./use-inbox-live";

/** How many conversations wait on the team, kept current by live inbox
 * events, page changes and returning to the tab. Pass null when the member
 * can't read the inbox. */
export function useInboxCount(teamId: string | null) {
  const pathname = usePathname();
  const [counted, setCounted] = useState<{ teamId: string; count: number } | null>(
    null,
  );
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    if (!teamId) return;
    try {
      const [tickets, aiChannels] = await Promise.all([
        listTickets({ status: "open", itemsPerPage: 100 }),
        // Same fallback as the inbox: without channel settings, no AI queue.
        listChannels().then(aiReplyChannels, () => new Set<string>()),
      ]);
      if (request !== latest.current) return;
      const count = tickets.items.filter((ticket) =>
        needsTeamReply(ticket, aiChannels),
      ).length;
      setCounted({ teamId, count });
    } catch {
      // Keep the last count; the next event or page change tries again.
    }
  }, [teamId]);

  useEffect(() => {
    void refresh();
  }, [refresh, pathname]);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // A hidden tab shows no badge; returning to it refreshes the count above.
  useInboxLive(() => {
    if (!document.hidden) void refresh();
  }, teamId);

  return counted && counted.teamId === teamId ? counted.count : 0;
}
