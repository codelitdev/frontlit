import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followTicket } from "./follow-ticket";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: () => void;
  onclose?: () => void;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.onclose?.();
  }
}

const latestSocket = () => FakeSocket.all.at(-1)!;

describe("followTicket", () => {
  let loadedAt = 0;
  let loadsFail = false;
  let stop: () => void;
  const reload = vi.fn(() => {
    loadedAt = loadsFail ? 0 : Date.now();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    FakeSocket.all = [];
    loadsFail = false;
    reload.mockClear();
    // The chat loads the thread itself when it starts following.
    loadedAt = Date.now();
    stop = followTicket({
      streamUrl: new URL("ws://api.test/public/stream"),
      token: "secret",
      reload,
      lastLoadedAt: () => loadedAt,
    });
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function goLive() {
    latestSocket().onopen!();
    latestSocket().onmessage!();
    reload.mockClear();
  }

  it("polls every 30s while the socket is closed", () => {
    vi.advanceTimersByTime(10 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(20);
  });

  it("polls every 30s while the socket is open but not authorized", () => {
    latestSocket().onopen!();
    expect(latestSocket().sent).toEqual(['{"type":"auth","token":"secret"}']);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(20);
  });

  it("polls at most once per 5 minutes while live", () => {
    goLive();
    vi.advanceTimersByTime(5 * MINUTE - 1);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads on every message while live", () => {
    goLive();
    latestSocket().onmessage!();
    latestSocket().onmessage!();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("retries a failed reload every 30s while live", () => {
    goLive();
    loadsFail = true;
    latestSocket().onmessage!();
    vi.advanceTimersByTime(MINUTE);
    expect(reload).toHaveBeenCalledTimes(3);
    loadsFail = false;
    vi.advanceTimersByTime(4 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(4);
  });

  it("goes back to 30s polls on a drop, and reloads once reconnected", () => {
    goLive();
    latestSocket().onclose!();
    vi.advanceTimersByTime(MINUTE);
    expect(reload).toHaveBeenCalledTimes(2);

    expect(FakeSocket.all).toHaveLength(2);
    latestSocket().onopen!();
    latestSocket().onmessage!();
    expect(reload).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(4 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it("stops polling and reconnecting", () => {
    goLive();
    stop();
    vi.advanceTimersByTime(10 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(1);
  });
});
