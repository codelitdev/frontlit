"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { installDiscord, listChannels, type Channels } from "@/lib/api";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { CHANNEL_INFO, channelTitle } from "@/components/workspace/channel-info";
import { Loading } from "@/components/workspace/loading";
import { PageHeader } from "@/components/workspace/page-header";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { SettingRow } from "@/components/workspace/setting-row";
import { useWorkspaceAccess } from "@/components/workspace/workspace-access";
import { Button } from "@/components/ui/codelit/button";
import { Card } from "@/components/ui/codelit/card";

export default function ChannelsSettingsPage() {
  useSetBreadcrumb([{ label: "Settings" }, { label: "Channels" }]);
  const { currentTeam } = useWorkspaceAccess();
  const [channels, setChannels] = useState<Channels | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listChannels()
      .then(setChannels)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load channels."),
      );
  }, [currentTeam?.teamId]);

  const canConnect = Boolean(
    currentTeam?.isOwner ||
      currentTeam?.effectivePermissions.includes(CHANNEL_INFO.discord.write),
  );

  async function connectDiscord() {
    setConnecting(true);
    try {
      window.location.assign((await installDiscord()).url);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't open Discord.");
      setConnecting(false);
    }
  }

  return (
    <ScrollablePage>
      <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
        <PageHeader
          title="Channels"
          description="Where people reach your support team. Every conversation lands in your inbox."
        />
        {error ? (
          <p role="alert">{error}</p>
        ) : !channels ? (
          <Loading />
        ) : (
          <Card className="divide-y overflow-clip">
            {channels.items.map((connection) => {
              const label = channelTitle(connection);
              const { icon, description } = CHANNEL_INFO[connection.channel];
              const aiOn = channels.aiConfigured && connection.autoReply;
              const badge =
                connection.status === "error"
                  ? "Not connected"
                  : connection.status === "paused"
                    ? "Paused"
                    : aiOn
                      ? "AI replies on"
                      : "AI replies off";
              return (
                <SettingRow
                  key={connection.connectionId}
                  icon={icon}
                  title={label}
                  badge={badge}
                  description={description}
                >
                  <Button asChild variant="outline">
                    <Link
                      href={`/settings/channels/${connection.connectionId}`}
                      aria-label={`Manage ${label}`}
                    >
                      Manage
                    </Link>
                  </Button>
                </SettingRow>
              );
            })}
            {canConnect && channels.connectable.includes("discord") && (
              <SettingRow
                icon={CHANNEL_INFO.discord.icon}
                title={
                  channels.items.some(({ channel }) => channel === "discord")
                    ? "Another Discord server"
                    : "Discord"
                }
                description="Add the FrontLit bot to your Discord server to answer questions there."
              >
                <Button disabled={connecting} onClick={() => void connectDiscord()}>
                  {connecting ? "Opening Discord…" : "Connect"}
                </Button>
              </SettingRow>
            )}
          </Card>
        )}
      </div>
    </ScrollablePage>
  );
}
