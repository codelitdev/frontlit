"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import type { TeamPermission } from "@frontlit/api-contract";
import { listChannels, type Channels } from "@/lib/api";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { CHANNEL_INFO, channelTitle } from "@/components/workspace/channel-info";
import { ChannelConnectionCard } from "@/components/workspace/channel-connection-card";
import { ChannelToolsCard } from "@/components/workspace/channel-tools-card";
import { ChannelSettingsForm } from "@/components/workspace/channel-settings-form";
import { Loading } from "@/components/workspace/loading";
import { PageHeader } from "@/components/workspace/page-header";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { useWorkspaceAccess } from "@/components/workspace/workspace-access";
import { Button } from "@/components/ui/codelit/button";

export default function ChannelSettingsPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const { currentTeam } = useWorkspaceAccess();
  const [channels, setChannels] = useState<Channels | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connection = channels?.items.find((item) => item.connectionId === connectionId);
  const label = connection ? channelTitle(connection) : "Channel";
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Channels", href: "/settings/channels" },
    { label },
  ]);

  useEffect(() => {
    listChannels()
      .then(setChannels)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load this channel."),
      );
  }, [currentTeam?.teamId]);

  if (error || (channels && !connection)) {
    return (
      <ScrollablePage>
        <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
          <p role="alert">{error ?? "This channel doesn't exist in this workspace."}</p>
          <Button asChild variant="outline">
            <Link href="/settings/channels">All channels</Link>
          </Button>
        </div>
      </ScrollablePage>
    );
  }
  if (!channels || !connection) {
    return (
      <ScrollablePage>
        <Loading />
      </ScrollablePage>
    );
  }

  const info = CHANNEL_INFO[connection.channel];
  const can = (permission: TeamPermission) =>
    Boolean(
      currentTeam?.isOwner || currentTeam?.effectivePermissions.includes(permission),
    );
  const canWrite = can(info.write);
  return (
    <ScrollablePage>
      <div className="mx-auto w-full max-w-2xl space-y-6 p-6">
        <PageHeader
          title={label}
          description={info.description}
          action={
            connection.channel === "web" && (
              <Button asChild variant="outline">
                <Link href="/website?tab=chatbot">Widget settings</Link>
              </Button>
            )
          }
        />
        {connection.name !== null && (
          <ChannelConnectionCard
            connection={connection}
            readOnly={!canWrite}
            onChange={(updated) =>
              setChannels({
                ...channels,
                items: channels.items.map((item) =>
                  item.connectionId === updated.connectionId ? updated : item,
                ),
              })
            }
          />
        )}
        <ChannelSettingsForm
          key={connection.connectionId}
          initial={connection}
          aiConfigured={channels.aiConfigured}
          docSections={channels.docSections}
          readOnly={!canWrite}
        />
        {canWrite && can("integrations:read") && (
          <ChannelToolsCard
            key={`tools-${connection.connectionId}`}
            channel={connection}
            canWrite={can("integrations:write")}
          />
        )}
      </div>
    </ScrollablePage>
  );
}
