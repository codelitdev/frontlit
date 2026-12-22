import { Mail, MessageCircle } from "lucide-react";
import type { Channel } from "@frontlit/api-contract";
import { DiscordLogo } from "./discord-logo";

export const CHANNEL_LABELS: Record<Channel, string> = {
  web: "Web chat",
  email: "Email",
  discord: "Discord",
};

/** Its name, with the server for a chat app. */
export function channelTitle(connection: { channel: Channel; name: string | null }) {
  const label = CHANNEL_LABELS[connection.channel];
  return connection.name ? `${label} · ${connection.name}` : label;
}

export const CHANNEL_INFO: Record<
  Channel,
  {
    icon: React.ReactNode;
    description: string;
    /** The permission needed to change it. */
    write: "chatbot:write" | "helpdesk:write";
  }
> = {
  web: {
    icon: <MessageCircle />,
    description: "Chats from the widget on your website and in your app.",
    write: "chatbot:write",
  },
  email: {
    icon: <Mail />,
    description: "Support form, email and API tickets, answered by email.",
    write: "helpdesk:write",
  },
  discord: {
    icon: <DiscordLogo />,
    description: "Questions asked in your Discord server, answered in a thread.",
    write: "helpdesk:write",
  },
};
