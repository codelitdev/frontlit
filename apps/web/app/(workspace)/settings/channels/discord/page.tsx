"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { connectDiscord } from "@/lib/api";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Button } from "@/components/ui/codelit/button";

/** Where Discord returns after someone adds the bot to their server. */
export default function DiscordConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; state?: string }>;
}) {
  const { code, state } = use(searchParams);
  const router = useRouter();
  const [error, setError] = useState<string | null>(
    // Discord sends no code when they press Cancel.
    code && state ? null : "Discord wasn't connected.",
  );
  const started = useRef(false);
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Channels", href: "/settings/channels" },
    { label: "Discord" },
  ]);

  useEffect(() => {
    // The code works only once.
    if (!code || !state || started.current) return;
    started.current = true;
    connectDiscord({ code, state })
      .then((connection) =>
        router.replace(`/settings/channels/${connection.connectionId}`),
      )
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to connect Discord."),
      );
  }, [code, router, state]);

  return (
    <ScrollablePage>
      {error ? (
        <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
          <p role="alert">{error}</p>
          <Button asChild variant="outline">
            <Link href="/settings/channels">All channels</Link>
          </Button>
        </div>
      ) : (
        <Loading />
      )}
    </ScrollablePage>
  );
}
