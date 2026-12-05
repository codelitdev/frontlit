"use client";

import { docsLocaleName } from "@frontlit/api-contract";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";

/**
 * Picks one of the site's languages (pages i18n PRD P7): the builder's page
 * language switcher and per-language settings such as the cookie banner
 * text. `describe` adds a note to a language's name, e.g. "(add
 * translation)".
 */
export function SiteLanguageSelect({
  value,
  defaultLocale,
  locales,
  onChange,
  disabled,
  ariaLabel,
  describe,
  testId,
}: {
  value: string;
  defaultLocale: string;
  locales: string[];
  onChange: (locale: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  describe?: (locale: string) => string | null;
  testId?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={ariaLabel}
        className="h-8 w-auto gap-2"
        data-testid={testId}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {[defaultLocale, ...locales.filter((locale) => locale !== defaultLocale)].map(
          (locale) => {
            const note = describe?.(locale);
            return (
              <SelectItem key={locale} value={locale}>
                {note ? `${docsLocaleName(locale)} ${note}` : docsLocaleName(locale)}
              </SelectItem>
            );
          },
        )}
      </SelectContent>
    </Select>
  );
}
