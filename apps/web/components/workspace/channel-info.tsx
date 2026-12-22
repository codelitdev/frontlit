import { Mail, MessageCircle, MessagesSquare } from "lucide-react";
import type { Channel } from "@frontlit/api-contract";

export const CHANNEL_LABELS: Record<Channel, string> = {
  web: "Web chat",
  email: "Email",
  discord: "Discord",
};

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
    icon: <MessagesSquare />,
    description: "Questions asked in your Discord server.",
    write: "helpdesk:write",
  },
};
