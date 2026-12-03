import React from "react";
import type { WidgetProps, ThemeStyle } from "../../models";
import type { FooterSettings } from "./settings";
import { NavLink } from "../../components/nav-link";
import { Image } from "../../components/image";
import { FooterSocialLinks } from "./social-links";
import {
  Caption,
  Header3,
  Header4,
  Link as PrimitiveLink,
  Section,
  Text2,
} from "../../primitives";

export function FooterWidget({
  settings: {
    showLogo = true,
    socials,
    tagline: ownTagline,
    columns = [],
    copyrightText,
    layout = "columns",
    showThemeSwitcher = true,
    showLanguageSwitcher = true,
    cssId,
    maxWidth,
    verticalPadding,
    background,
  },
  state: { theme },
  pageData,
  themeSwitcher,
}: WidgetProps<FooterSettings>) {
  // Logo text is always Branding's title; the tagline falls back to its
  // subtitle. Unset branding renders nothing.
  const logoText = pageData.siteTitle;
  const tagline = ownTagline || pageData.siteSubtitle;
  const logoImage = showLogo ? pageData.siteLogoUrl : null;
  const overriddenTheme: ThemeStyle = JSON.parse(JSON.stringify(theme.theme));
  overriddenTheme.structure.page.width = maxWidth || theme.theme.structure.page.width;
  overriddenTheme.structure.section.padding.y =
    verticalPadding || theme.theme.structure.section.padding.y;

  const languages = pageData.languageLinks ?? [];
  const languageMenu =
    showLanguageSwitcher && languages.length > 1 ? (
      <nav aria-label="Language">
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {languages.map((language) => (
            <li key={language.locale}>
              {/* A full navigation: the whole page changes language. */}
              <a
                href={language.href}
                hrefLang={language.locale}
                lang={language.locale}
                aria-current={language.current ? "true" : undefined}
                className="no-underline"
              >
                <PrimitiveLink
                  theme={overriddenTheme}
                  className={
                    language.current
                      ? "text-xs underline underline-offset-4"
                      : "text-xs no-underline"
                  }
                >
                  {language.label}
                </PrimitiveLink>
              </a>
            </li>
          ))}
        </ul>
      </nav>
    ) : null;
  const themeControl = showThemeSwitcher ? themeSwitcher : null;
  const colorModeControl =
    languageMenu || themeControl ? (
      <div className="flex flex-wrap items-center gap-4">
        {languageMenu}
        {themeControl}
      </div>
    ) : null;

  const brand = (TitleTag: typeof Header3 | typeof Header4) =>
    logoImage || logoText ? (
      <div className="flex items-center gap-2">
        {logoImage && (
          <Image
            src={logoImage}
            alt={pageData.siteLogoAlt || logoText || ""}
            width="w-8"
            height="h-8"
            sizes="32px"
            className="aspect-square shrink-0"
            noDefaultImage
          />
        )}
        {logoText && (
          <TitleTag theme={overriddenTheme} as="p">
            {logoText}
          </TitleTag>
        )}
      </div>
    ) : null;
  const socialLinks = <FooterSocialLinks socials={socials} theme={overriddenTheme} />;

  return (
    <Section
      theme={overriddenTheme}
      component="footer"
      id={cssId}
      background={background}
      className="border-t"
    >
      {layout === "minimal" ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-4">
          {brand(Header4)}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {columns.flatMap((column) =>
              column.links.map((link) => (
                <NavLink
                  key={`${column.id}-${link.id}`}
                  href={link.href}
                  className="no-underline"
                >
                  <PrimitiveLink theme={overriddenTheme} className="text-xs">
                    {link.label}
                  </PrimitiveLink>
                </NavLink>
              )),
            )}
            {copyrightText && (
              <Caption theme={overriddenTheme}>{copyrightText}</Caption>
            )}
            {socialLinks}
            {colorModeControl}
          </div>
        </div>
      ) : layout === "centered" ? (
        <div className="flex w-full flex-col items-center gap-6 text-center">
          <div className="flex max-w-sm flex-col items-center gap-3">
            {brand(Header3)}
            {tagline && <Text2 theme={overriddenTheme}>{tagline}</Text2>}
          </div>
          {socialLinks}
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            {columns.flatMap((column) =>
              column.links.map((link) => (
                <NavLink
                  key={`${column.id}-${link.id}`}
                  href={link.href}
                  className="no-underline"
                >
                  <PrimitiveLink theme={overriddenTheme} className="text-xs">
                    {link.label}
                  </PrimitiveLink>
                </NavLink>
              )),
            )}
          </div>
        </div>
      ) : (
        <div className="flex w-full flex-col gap-8 lg:!flex-row lg:justify-between">
          <div className="flex max-w-sm flex-col gap-3">
            {brand(Header3)}
            {tagline && <Text2 theme={overriddenTheme}>{tagline}</Text2>}
            <FooterSocialLinks
              socials={socials}
              theme={overriddenTheme}
              className="mt-2 flex flex-wrap items-center gap-2"
            />
          </div>
          <div className="flex flex-col flex-wrap gap-8 lg:!flex-row">
            {columns.map((column) => (
              <div key={column.id} className="flex flex-col gap-3 lg:min-w-[140px]">
                <Header4 theme={overriddenTheme} as="h2" className="text-sm">
                  {column.title}
                </Header4>
                <div className="flex flex-col gap-2">
                  {column.links.map((link) => (
                    <NavLink key={link.id} href={link.href} className="no-underline">
                      <PrimitiveLink theme={overriddenTheme} className="text-xs">
                        {link.label}
                      </PrimitiveLink>
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {(copyrightText || colorModeControl) && layout !== "minimal" && (
        <div
          className={
            layout === "centered"
              ? "mt-8 flex flex-col items-center gap-4 border-t pt-6 text-center"
              : "mt-8 flex items-center justify-between gap-4 border-t pt-6"
          }
        >
          {copyrightText && <Caption theme={overriddenTheme}>{copyrightText}</Caption>}
          {colorModeControl && (
            <div className={layout === "centered" ? undefined : "ml-auto"}>
              {colorModeControl}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
