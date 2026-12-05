"use client";

import { useState } from "react";
import type { CookieConsentRecord } from "@frontlit/api-contract";
import { listCookieConsents } from "@/lib/api";
import { describeConsentRecord, normalizeConsentId } from "@/lib/consent-lookup";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
import { Button } from "@/components/ui/codelit/button";
import { Banner } from "@/components/workspace/banner";

/**
 * Finds a visitor's cookie banner decisions in the site's consent log by
 * the consent ID from their consent cookie, as proof of consent
 * (docs/cookie-consent.md §10). Owner only, like the banner.
 */
export function ConsentLookup() {
  const [value, setValue] = useState("");
  const [records, setRecords] = useState<CookieConsentRecord[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const consentId = normalizeConsentId(value);

  async function lookUp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consentId || busy) return;
    setBusy(true);
    setError(null);
    try {
      setRecords((await listCookieConsents({ consentId })).items);
    } catch (err) {
      setRecords(null);
      setError(err instanceof Error ? err.message : "Couldn't look up the consent ID.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <div>
          <h2 className="text-base font-semibold">Consent log</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Every choice a visitor makes in the cookie banner is logged for 12 months
            with an anonymized IP address, so you can show that they consented. Visitors
            find their consent ID in the site_consent cookie.
          </p>
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => void lookUp(event)}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="consent-id">Look up a consent ID</Label>
            <Input
              id="consent-id"
              value={value}
              placeholder="8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60"
              className="font-mono text-xs"
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" disabled={!consentId || busy}>
            {busy ? "Looking up…" : "Look up"}
          </Button>
        </form>
        {error && <Banner>{error}</Banner>}
        {records && records.length === 0 && (
          <p
            className="text-sm text-muted-foreground"
            data-testid="consent-lookup-empty"
          >
            No decisions with this consent ID in the last 12 months.
          </p>
        )}
        {records && records.length > 0 && (
          <ul
            className="divide-y rounded-md border text-sm"
            data-testid="consent-lookup-results"
          >
            {records.map((record) => {
              const shown = describeConsentRecord(record);
              return (
                <li key={record.id} className="space-y-1 p-3">
                  <p className="font-medium">
                    {shown.action} · {shown.categories}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {shown.recordedAt} · Banner revision {record.revision}
                    {shown.language ? ` · ${shown.language}` : ""}
                    {record.anonymizedIp ? ` · ${record.anonymizedIp}` : ""}
                  </p>
                  {record.userAgent && (
                    <p className="truncate text-xs text-muted-foreground">
                      {record.userAgent}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
