"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { finishMcpSignIn } from "@/lib/api";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Button } from "@/components/ui/codelit/button";

/** Where an MCP server's sign-in page returns to. */
export default function McpSignInCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; state?: string; iss?: string }>;
}) {
  const { code, state, iss } = use(searchParams);
  const router = useRouter();
  const [error, setError] = useState<string | null>(
    // There's no code when they cancelled or the server refused.
    code && state ? null : "The sign-in wasn't completed.",
  );
  const started = useRef(false);
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Integrations", href: "/settings/integrations" },
    { label: "MCP server" },
  ]);

  useEffect(() => {
    // The code works only once.
    if (!code || !state || started.current) return;
    started.current = true;
    finishMcpSignIn({ code, state, iss })
      .then(({ connectionId }) =>
        router.replace(`/settings/integrations/mcp/${connectionId}`),
      )
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to finish signing in."),
      );
  }, [code, iss, router, state]);

  return (
    <ScrollablePage>
      {error ? (
        <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
          <p role="alert">{error}</p>
          <Button asChild variant="outline">
            <Link href="/settings/integrations">All integrations</Link>
          </Button>
        </div>
      ) : (
        <Loading label="Finishing sign-in…" />
      )}
    </ScrollablePage>
  );
}
