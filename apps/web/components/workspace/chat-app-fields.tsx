"use client";

import { useCallback, useEffect, useState } from "react";
import type { ChannelOptions } from "@frontlit/api-contract";
import { ApiError } from "@/lib/api-client";
import { getChannelOptions, type ChannelConnection } from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { Loading } from "@/components/workspace/loading";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Checkbox } from "@/components/ui/codelit/checkbox";
import { Label } from "@/components/ui/codelit/label";

type ServerChannel = ChannelOptions["channels"][number];

/** Where the bot listens, and who counts as a teammate there. */
export function ChatAppFields({
  connection,
  disabled,
  onChange,
}: {
  connection: ChannelConnection;
  disabled?: boolean;
  onChange: (patch: Partial<ChannelConnection>) => void;
}) {
  const [options, setOptions] = useState<ChannelOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { connectionId } = connection;

  const load = useCallback(() => {
    setError(null);
    setOptions(null);
    getChannelOptions(connectionId)
      .then(setOptions)
      .catch((e) =>
        setError(
          e instanceof ApiError ? e.message : "Couldn't load the server's channels.",
        ),
      );
  }, [connectionId]);
  useEffect(load, [load]);

  if (error)
    return (
      <Card>
        <CardContent className="space-y-4">
          <p role="alert" className="text-sm">
            {error}
          </p>
          <Button type="button" variant="outline" onClick={load}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  if (!options) return <Loading />;

  const listening = new Set(connection.listensIn.map(({ id }) => id));
  const chosen = options.channels.filter(({ id }) => listening.has(id));
  const blocked = chosen.filter((channel) => channel.missingPermissions.length > 0);

  const toggleChannel = ({ id, name }: ServerChannel, on: boolean) =>
    onChange({
      listensIn: on
        ? [...connection.listensIn, { id, name }]
        : connection.listensIn.filter((channel) => channel.id !== id),
    });
  const toggleRole = (id: string, on: boolean) =>
    onChange({
      staffRoleIds: on
        ? [...connection.staffRoleIds, id]
        : connection.staffRoleIds.filter((role) => role !== id),
    });

  return (
    <>
      <Card>
        <CardContent className="space-y-5">
          <div>
            <h2 className="text-base font-semibold">Where it listens</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              The bot ignores every channel you don&apos;t choose.
            </p>
          </div>
          {chosen.length === 0 && (
            <Banner variant="warning">
              Choose at least one channel, or the bot won&apos;t answer anywhere.
            </Banner>
          )}
          <ChannelChoices
            legend="Text channels"
            help="It answers when someone mentions it, in a thread on their message."
            channels={options.channels.filter(({ kind }) => kind === "text")}
            listening={listening}
            disabled={disabled}
            onToggle={toggleChannel}
          />
          <ChannelChoices
            legend="Forum channels"
            help="It answers every new post, without a mention."
            channels={options.channels.filter(({ kind }) => kind === "forum")}
            listening={listening}
            disabled={disabled}
            onToggle={toggleChannel}
          />
          {blocked.map((channel) => (
            <Banner key={channel.id} variant="warning">
              The bot can&apos;t work in #{channel.name} yet. In Discord, open that
              channel&apos;s settings, then Permissions, and allow the bot:{" "}
              {channel.missingPermissions.join(", ")}.
            </Banner>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-5">
          <div>
            <h2 className="text-base font-semibold">Your team&apos;s roles</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              When someone with one of these roles writes in a thread, AI stops and your
              team has the conversation.
            </p>
          </div>
          {options.roles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This server has no roles yet. Create one in Discord for your team, then
              choose it here.
            </p>
          ) : (
            <fieldset className="space-y-2.5">
              <legend className="sr-only">Your team&apos;s roles</legend>
              {options.roles.map((role) => (
                <Label key={role.id} className="flex items-center gap-2 font-normal">
                  <Checkbox
                    checked={connection.staffRoleIds.includes(role.id)}
                    disabled={disabled}
                    onCheckedChange={(on) => toggleRole(role.id, on === true)}
                  />
                  {role.name}
                </Label>
              ))}
            </fieldset>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function ChannelChoices({
  legend,
  help,
  channels,
  listening,
  disabled,
  onToggle,
}: {
  legend: string;
  help: string;
  channels: ServerChannel[];
  listening: ReadonlySet<string>;
  disabled?: boolean;
  onToggle: (channel: ServerChannel, on: boolean) => void;
}) {
  if (channels.length === 0) return null;
  return (
    <fieldset className="space-y-2.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-xs text-muted-foreground">{help}</p>
      {channels.map((channel) => (
        <Label key={channel.id} className="flex items-center gap-2 font-normal">
          <Checkbox
            checked={listening.has(channel.id)}
            disabled={disabled}
            onCheckedChange={(on) => onToggle(channel, on === true)}
          />
          <span>
            #{channel.name}
            {channel.group && (
              <span className="text-muted-foreground"> · {channel.group}</span>
            )}
          </span>
        </Label>
      ))}
    </fieldset>
  );
}
