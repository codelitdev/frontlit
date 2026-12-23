"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type {
  CreateMcpConnectionBody,
  McpAuthType,
  McpServerSignIn,
} from "@frontlit/api-contract";
import { toast } from "sonner";
import {
  authorizeMcpConnection,
  createMcpConnection,
  inspectMcpServer,
} from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import {
  EMPTY_MCP_HEADER,
  McpHeaderFields,
} from "@/components/workspace/mcp-header-fields";
import { PageHeader } from "@/components/workspace/page-header";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { useWorkspaceAccess } from "@/components/workspace/workspace-access";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/codelit/radio-group";

const AUTH_LABELS: Record<McpAuthType, string> = {
  oauth: "Sign in on the server's own page",
  header: "Use an API key",
  none: "No sign-in",
};

export default function NewMcpConnectionPage() {
  const router = useRouter();
  const { currentTeam } = useWorkspaceAccess();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  /** Set once we know how the server wants to be signed in to. */
  const [signIn, setSignIn] = useState<McpServerSignIn | null>(null);
  const [authType, setAuthType] = useState<McpAuthType>("oauth");
  const [header, setHeader] = useState(EMPTY_MCP_HEADER);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Integrations", href: "/settings/integrations" },
    { label: "Connect an MCP server" },
  ]);

  const canWrite = Boolean(
    currentTeam?.isOwner ||
      currentTeam?.effectivePermissions.includes("integrations:write"),
  );

  async function checkAddress() {
    const found = await inspectMcpServer(url);
    setSignIn(found);
    setAuthType(found.authType);
    if (!name) setName(new URL(url.trim()).hostname);
  }

  async function connect() {
    const auth: CreateMcpConnectionBody["auth"] =
      authType === "oauth"
        ? {
            type: "oauth",
            ...(signIn?.needsClient && {
              clientId,
              clientSecret: clientSecret.trim() || undefined,
            }),
          }
        : authType === "header"
          ? { type: "header", header }
          : { type: "none" };
    const { connectionId } = await createMcpConnection({ name, url, auth });
    const page = `/settings/integrations/mcp/${connectionId}`;
    if (authType !== "oauth") return router.push(page);
    try {
      window.location.assign((await authorizeMcpConnection(connectionId)).url);
    } catch (e) {
      // It's saved, so they can try signing in again from its page.
      toast.error(e instanceof Error ? e.message : "Couldn't open the sign-in page.");
      router.push(page);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (signIn ? connect() : checkAddress());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect this server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollablePage>
      <div className="mx-auto w-full max-w-2xl space-y-6 p-6">
        <PageHeader
          title="Connect an MCP server"
          description="Connecting doesn't give your AI access to anything yet. It only lets you see which tools the server offers."
        />
        {!canWrite ? (
          <p>You do not have permission to connect MCP servers.</p>
        ) : (
          <Card>
            <CardContent>
              <form onSubmit={submit} className="space-y-5">
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-url">Server address</Label>
                  <div className="flex gap-2">
                    <Input
                      id="mcp-url"
                      type="url"
                      required
                      autoFocus
                      maxLength={2000}
                      placeholder="https://mcp.example.com/mcp"
                      value={url}
                      disabled={Boolean(signIn) || busy}
                      onChange={(event) => setUrl(event.target.value)}
                    />
                    {signIn && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setSignIn(null);
                          setError(null);
                        }}
                      >
                        Change
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    The service&apos;s documentation lists it, usually under MCP.
                  </p>
                </div>

                {signIn && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="mcp-name">Name</Label>
                      <Input
                        id="mcp-name"
                        required
                        maxLength={60}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        Only your team sees it.
                      </p>
                    </div>

                    <fieldset className="space-y-2">
                      <legend className="text-[0.8125rem] font-semibold">
                        How to sign in
                      </legend>
                      <RadioGroup
                        value={authType}
                        onValueChange={(value) => setAuthType(value as McpAuthType)}
                        aria-label="How to sign in"
                      >
                        {(["oauth", "header", "none"] as const)
                          .filter(
                            (type) => type !== "oauth" || signIn.authType === "oauth",
                          )
                          .map((type) => (
                            <div key={type} className="flex items-center gap-2.5">
                              <RadioGroupItem value={type} id={`mcp-auth-${type}`} />
                              <Label
                                htmlFor={`mcp-auth-${type}`}
                                className="text-sm font-normal"
                              >
                                {AUTH_LABELS[type]}
                                {type === signIn.authType && (
                                  <span className="text-muted-foreground">
                                    (what this server asks for)
                                  </span>
                                )}
                              </Label>
                            </div>
                          ))}
                      </RadioGroup>
                    </fieldset>

                    {authType === "header" && (
                      <McpHeaderFields header={header} onChange={setHeader} />
                    )}

                    {authType === "oauth" && signIn.needsClient && (
                      <>
                        <div className="space-y-1.5 text-sm">
                          <p>
                            This server needs you to create an app for FrontLit in its
                            settings first. When it asks for a redirect or callback URL,
                            enter:
                          </p>
                          <code className="block break-all rounded-md border bg-muted/40 p-3 font-mono text-xs select-all">
                            {signIn.redirectUrl}
                          </code>
                          <p>Then copy the app&apos;s client ID and secret here.</p>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="mcp-client-id">Client ID</Label>
                          <Input
                            id="mcp-client-id"
                            required
                            autoComplete="off"
                            value={clientId}
                            onChange={(event) => setClientId(event.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="mcp-client-secret">Client secret</Label>
                          <Input
                            id="mcp-client-secret"
                            type="password"
                            autoComplete="off"
                            value={clientSecret}
                            onChange={(event) => setClientSecret(event.target.value)}
                          />
                          <p className="text-xs text-muted-foreground">
                            Leave it empty if the app has none. It&apos;s stored
                            encrypted and never shown again.
                          </p>
                        </div>
                      </>
                    )}

                    {authType !== "none" && (
                      <Banner variant="warning">
                        FrontLit will act as whoever{" "}
                        {authType === "oauth" ? "signs in" : "owns this key"}, with
                        everything they can access. Use a separate account made for
                        FrontLit, with only the access it needs.
                      </Banner>
                    )}
                  </>
                )}

                {error && (
                  <div role="alert">
                    <Banner>{error}</Banner>
                  </div>
                )}
                <Button type="submit" disabled={busy}>
                  {!signIn
                    ? busy
                      ? "Checking…"
                      : "Continue"
                    : authType === "oauth"
                      ? busy
                        ? "Opening sign-in…"
                        : "Continue to sign-in"
                      : busy
                        ? "Connecting…"
                        : "Connect"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </ScrollablePage>
  );
}
