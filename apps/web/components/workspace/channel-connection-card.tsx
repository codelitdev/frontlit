"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import {
  disconnectChannel,
  installDiscord,
  updateChannel,
  type ChannelConnection,
} from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { CHANNEL_LABELS } from "@/components/workspace/channel-info";
import { DeleteConfirm } from "@/components/workspace/delete-confirm";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";

/** Whether a chat app server is connected, with pause and disconnect. */
export function ChannelConnectionCard({
  connection,
  readOnly,
  onChange,
}: {
  connection: ChannelConnection;
  readOnly?: boolean;
  onChange: (connection: ChannelConnection) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const label = CHANNEL_LABELS[connection.channel];

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : failure);
    } finally {
      setBusy(false);
    }
  }

  const setStatus = (status: "active" | "paused") =>
    run(
      async () => onChange(await updateChannel(connection.connectionId, { status })),
      "Couldn't change this channel.",
    );
  const reconnect = () =>
    run(
      async () => window.location.assign((await installDiscord()).url),
      `Couldn't open ${label}.`,
    );
  const disconnect = () =>
    run(async () => {
      await disconnectChannel(connection.connectionId);
      router.push("/settings/channels");
    }, `Couldn't disconnect ${label}.`);

  return (
    <Card>
      <CardContent className="space-y-4">
        {connection.status === "error" && (
          <Banner variant="error">
            The FrontLit bot isn&apos;t in {connection.name} any more, so it can&apos;t
            receive or send messages. Reconnect to add it again. Your settings are kept.
          </Banner>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Connection</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {connection.status === "active"
                ? `Connected to ${connection.name}.`
                : connection.status === "paused"
                  ? `Paused. New messages in ${connection.name} are ignored until you resume.`
                  : "Not connected."}
            </p>
          </div>
          {!readOnly && (
            <div className="flex gap-2">
              {connection.status === "error" ? (
                <Button disabled={busy} onClick={() => void reconnect()}>
                  Reconnect
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void setStatus(connection.status === "paused" ? "active" : "paused")
                  }
                >
                  {connection.status === "paused" ? "Resume" : "Pause"}
                </Button>
              )}
              <DeleteConfirm
                title={`Disconnect ${connection.name}?`}
                description={`The FrontLit bot leaves the ${label} server and stops answering there. Its conversations stay in your inbox, and your settings come back if you connect it again.`}
                confirmLabel="Disconnect"
                onConfirm={disconnect}
                trigger={
                  <Button variant="outline" disabled={busy}>
                    Disconnect
                  </Button>
                }
              />
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
