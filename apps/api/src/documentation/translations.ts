/**
 * Docs translations (docs i18n PRD D2, D9.1). A translation is an ordinary
 * docs row with `locale` and `translationOf` set. It owns its title, body,
 * description, featured image, search toggle and optional slug; section,
 * order and Git path come from its source page.
 */
import { and, eq, inArray } from "drizzle-orm";
import { canonicalDocsLocale } from "@frontlit/api-contract";
import { DocsContentError, diagnostic } from "@frontlit/text-editor/docs";
import { db } from "../db/client";
import {
  documentationMemberships as memberships,
  documentationSettings,
  documents,
} from "../db/schema";
import { deriveDocumentStatus } from "../documents/queries";

type Executor = typeof db;

export function translationError(code: string, message: string, status = 422): never {
  const error = new DocsContentError([
    diagnostic(code, message, { fieldPath: undefined }),
  ]);
  (error as any).status = status;
  throw error;
}

/** Fields a translation can't set: they belong to its source (rule 2). */
export function rejectSourceOwnedFields(patch: any) {
  const owned = [
    patch.gitSourcePath !== undefined && "gitSourcePath",
    patch.meta?.sectionId !== undefined && "sectionId",
    patch.meta?.order !== undefined && "order",
  ].filter(Boolean);
  if (owned.length)
    translationError(
      "TRANSLATION_FIELD_OWNED_BY_SOURCE",
      `${owned.join(", ")} can only be set on the source page; translations inherit it.`,
    );
}

/** Resolves an enabled translation locale for a team, or fails. */
export function requireTranslationLocale(
  settings: { defaultLocale?: string; locales?: string[] },
  value: unknown,
) {
  const locale = canonicalDocsLocale(value);
  if (!locale || !(settings.locales ?? []).includes(locale))
    translationError(
      "LOCALE_NOT_ENABLED",
      `Enable this language in the docs settings first. Enabled: ${(settings.locales ?? []).join(", ") || "none"}.`,
    );
  return locale;
}

/** Source page → its revision in the active publication. */
async function activeRevisions(
  teamId: string,
  documentIds: string[],
  executor: Executor,
) {
  const settings = await executor.query.documentationSettings.findFirst({
    where: eq(documentationSettings.teamId, teamId),
  });
  if (!settings?.activePublicationId || !documentIds.length)
    return new Map<string, string>();
  const rows = await executor.query.documentationMemberships.findMany({
    where: and(
      eq(memberships.publicationId, settings.activePublicationId),
      inArray(memberships.documentId, documentIds),
    ),
  });
  return new Map(rows.map((row) => [row.documentId, row.revisionId]));
}

export async function sourceActiveRevision(
  teamId: string,
  sourceId: string,
  executor: Executor = db,
) {
  return (await activeRevisions(teamId, [sourceId], executor)).get(sourceId) ?? null;
}

/**
 * Adds `outdated` to translations and a `translations` map to source pages,
 * so one read shows where a page stands in every language.
 */
export async function attachTranslationState<
  T extends { teamId?: string; documentId: string; translationOf?: string | null },
>(docs: T[], executor: Executor = db): Promise<T[]> {
  const teamId = docs[0]?.teamId;
  if (!teamId) return docs;
  const sourceIds = docs.filter((d) => !d.translationOf).map((d) => d.documentId);
  const translations = sourceIds.length
    ? await executor.query.documents.findMany({
        where: and(
          eq(documents.teamId, teamId),
          inArray(documents.translationOf, sourceIds),
        ),
      })
    : [];
  const pairs = [
    ...docs.filter((d) => d.translationOf),
    ...(translations as unknown as T[]),
  ];
  const revisions = await activeRevisions(
    teamId,
    [...new Set(pairs.map((d) => d.translationOf!))],
    executor,
  );
  const outdated = (doc: any) => {
    const current = revisions.get(doc.translationOf);
    return !!current && current !== doc.translatedFromRevisionId;
  };
  return docs.map((doc: any) =>
    doc.translationOf
      ? { ...doc, outdated: outdated(doc) }
      : {
          ...doc,
          translations: Object.fromEntries(
            translations
              .filter((t) => t.translationOf === doc.documentId)
              .map((t) => [
                t.locale,
                {
                  documentId: t.documentId,
                  status: deriveDocumentStatus(t as any),
                  outdated: outdated(t),
                },
              ]),
          ),
        },
  );
}

/** Default-language pages whose `locale` translation is missing or outdated. */
export async function needsTranslation(teamId: string, locale: string) {
  const sources = await db.query.documents.findMany({
    where: and(eq(documents.teamId, teamId), eq(documents.kind, "doc")),
  });
  const withState = await attachTranslationState(
    sources.filter((doc) => !doc.translationOf),
  );
  return withState.filter((doc: any) => {
    const translation = doc.translations?.[locale];
    return !translation || translation.outdated;
  });
}
