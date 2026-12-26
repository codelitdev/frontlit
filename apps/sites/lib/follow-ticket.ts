const POLL_MS = 30_000;
const LIVE_POLL_MS = 5 * 60_000;

/** While the socket delivers updates, a poll is only a safety net. A failed
 * load leaves `lastLoadedAt` at 0, so it is retried at the usual pace. */
export function shouldPoll(live: boolean, lastLoadedAt: number, now: number): boolean {
  return !live || now - lastLoadedAt >= LIVE_POLL_MS;
}

/** Calls `reload` when the ticket changes, over a WebSocket with a slow poll
 * for a dropped connection. The socket keeps working in background tabs.
 * Returns a function that stops it. */
export function followTicket({
  streamUrl,
  token,
  reload,
  lastLoadedAt,
}: {
  streamUrl: URL;
  token: string;
  reload: () => void;
  /** When the thread last loaded; 0 when the latest load didn't succeed. */
  lastLoadedAt: () => number;
}): () => void {
  let stopped = false;
  let socket: WebSocket | null = null;
  // An open socket isn't authorized yet. The server sends a first message
  // once it follows the ticket.
  let live = false;
  let retryMs = 1_000;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    const ws = new WebSocket(streamUrl);
    socket = ws;
    ws.onopen = () => {
      retryMs = 1_000;
      // The token goes in the first message, not the URL, so it stays out
      // of proxy and access logs.
      ws.send(JSON.stringify({ type: "auth", token }));
    };
    ws.onmessage = () => {
      live = true;
      reload();
    };
    // Also runs after an error.
    ws.onclose = () => {
      live = false;
      if (stopped) return;
      retry = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
    };
  };
  connect();
  const poll = setInterval(() => {
    if (shouldPoll(live, lastLoadedAt(), Date.now())) reload();
  }, POLL_MS);
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(poll);
    socket?.close();
  };
}
