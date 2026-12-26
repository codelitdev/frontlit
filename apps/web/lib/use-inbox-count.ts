"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { listChannels, listTickets } from "./api";
import { aiReplyChannels, needsTeamReply } from "./inbox-queue";
import { useInboxLiveBatch } from "./use-inbox-live";

/** How many conversations wait on the team, kept current by live inbox
 * events, page changes and returning to the tab. Channel settings send no
 * events, so only the last two reload them. Pass null when the member can't
 * read the inbox. */
export function useInboxCount(teamId: string | null) {
  const pathname = usePathname();
  const [counted, setCounted] = useState<{ teamId: string; count: number } | null>(
    null,
  );
  const latest = useRef(0);
  const channels = useRef<{ teamId: string; ai: ReadonlySet<string> } | null>(null);

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    if (!teamId) return;
    const loadAiChannels = async () => {
      if (channels.current?.teamId === teamId) return channels.current.ai;
      try {
        const ai = aiReplyChannels(await listChannels());
        if (request === latest.current) channels.current = { teamId, ai };
        return ai;
      } catch {
        // Same fallback as the inbox: without channel settings, no AI queue.
        return new Set<string>();
      }
    };
    try {
      const [tickets, aiChannels] = await Promise.all([
        listTickets({ status: "open", itemsPerPage: 100 }),
        loadAiChannels(),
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

  const reload = useCallback(() => {
    channels.current = null;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    reload();
  }, [reload, pathname]);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);

  // A hidden tab shows no badge; returning to it refreshes the count above.
  useInboxLiveBatch(
    () => void refresh(),
    teamId,
    () => document.hidden,
  );

  return counted && counted.teamId === teamId ? counted.count : 0;
}
