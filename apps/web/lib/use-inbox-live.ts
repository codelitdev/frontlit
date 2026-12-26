"use client";

import { useEffect, useRef } from "react";
import { useApiPublicUrl } from "./public-config";
import { getTeamIdFromCookie } from "./tokens";

function inboxSocketUrl(apiPublicUrl: string, teamId: string): string {
  const base = apiPublicUrl.replace(/\/$/, "");
  const wsBase = base.replace(/^http/, "ws");
  return `${wsBase}/inbox/stream?teamId=${encodeURIComponent(teamId)}`;
}

export type RequesterMessage = { from: string; preview: string };

/** Keeps the inbox list/thread in sync with ticket writes on this team.
 * `requesterMessage` is set when the update is a new message from the
 * requester. */
export function useInboxLive(
  onUpdate: (ticketId: string, requesterMessage?: RequesterMessage) => void,
  teamId?: string | null,
) {
  const apiPublicUrl = useApiPublicUrl();
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    const resolvedTeamId = teamId || getTeamIdFromCookie();
    if (!resolvedTeamId) return;

    let stopped = false;
    let socket: WebSocket | null = null;
    let retryMs = 1000;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(inboxSocketUrl(apiPublicUrl, resolvedTeamId));
      socket.onopen = () => {
        retryMs = 1000;
      };
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            ticketId?: string;
            requesterMessage?: RequesterMessage;
          };
          if (
            payload.type === "inbox.updated" &&
            typeof payload.ticketId === "string"
          ) {
            onUpdateRef.current(payload.ticketId, payload.requesterMessage);
          }
        } catch {
          // Ignore malformed frames.
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        retryTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 15_000);
      };
    };

    connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [teamId, apiPublicUrl]);
}

const BATCH_MS = 250;

/** `useInboxLive` for refetching: one reply sends several events within
 * milliseconds, so tickets changed in the same window are handed over at once.
 * The first event starts the window and later ones don't extend it, so steady
 * traffic can't hold a refresh back. While `skip` returns true, on arrival or
 * when the window ends, events are dropped. */
export function useInboxLiveBatch(
  onFlush: (ticketIds: Set<string>) => void,
  teamId?: string | null,
  skip?: () => boolean,
) {
  const onFlushRef = useRef(onFlush);
  useEffect(() => {
    onFlushRef.current = onFlush;
  }, [onFlush]);
  const ticketIds = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      ticketIds.current = new Set();
    },
    [teamId],
  );

  useInboxLive((ticketId) => {
    if (skip?.()) return;
    ticketIds.current.add(ticketId);
    timer.current ??= setTimeout(() => {
      const changed = ticketIds.current;
      ticketIds.current = new Set();
      timer.current = undefined;
      if (!skip?.()) onFlushRef.current(changed);
    }, BATCH_MS);
  }, teamId);
}
