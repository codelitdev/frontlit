"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { completeDocumentationGitSetup } from "@/lib/api";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Button } from "@/components/ui/codelit/button";

/** Finishes a GitHub authorization with the signed-in person's session. */
export default function GitHubSetupCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; state?: string }>;
}) {
  const { code, state } = use(searchParams);
  const router = useRouter();
  const [error, setError] = useState<string | null>(
    code && state ? null : "The GitHub authorization wasn't completed.",
  );
  const started = useRef(false);
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Integrations", href: "/settings/integrations" },
    { label: "GitHub" },
  ]);

  useEffect(() => {
    // The code works only once.
    if (!code || !state || started.current) return;
    started.current = true;
    completeDocumentationGitSetup({ code, state })
      .then(({ setupId, returnPath }) =>
        router.replace(`${returnPath}&githubSetup=${encodeURIComponent(setupId)}`),
      )
      .catch((e) =>
        setError(
          e instanceof Error ? e.message : "Unable to finish the GitHub authorization.",
        ),
      );
  }, [code, router, state]);

  return (
    <ScrollablePage>
      {error ? (
        <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
          <p role="alert">{error}</p>
          <Button asChild variant="outline">
            <Link href="/settings/integrations?tab=github">
              Back to GitHub settings
            </Link>
          </Button>
        </div>
      ) : (
        <Loading label="Finishing GitHub setup…" />
      )}
    </ScrollablePage>
  );
}
