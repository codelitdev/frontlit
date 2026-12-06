import { generateThemeStyles, ServerPageRenderer } from "@frontlit/page-builder/server";
import type { PageData, WidgetInstance } from "@frontlit/page-builder/models";
import { resolveSiteTheme } from "@/lib/site-theme";
import { SiteProviders } from "@/components/site-providers";
import { SiteThemeSwitcher } from "@/components/site-theme-switcher";
import "@/lib/images";

/**
 * Renders a page on the server. Static blocks send no JavaScript; only the
 * interactive blocks (mobile menu, forms, marquee, copy buttons) are client
 * components. The team theme is resolved here, never in the browser.
 */
export function SitePageRenderer({
  layout,
  themeId,
  themeStyle,
  pageData,
  children,
  dataSlots,
  overlay,
}: {
  layout: WidgetInstance[];
  themeId: string | null;
  themeStyle: Record<string, unknown> | null;
  pageData: PageData;
  children?: React.ReactNode;
  dataSlots?: Record<string, React.ReactNode>;
  overlay?: React.ReactNode;
}) {
  const theme = resolveSiteTheme(themeId, themeStyle);

  return (
    <SiteProviders theme={theme}>
      {/* The team theme on <html> too, so <body> and the overscroll area
          past the page's top and bottom paint the theme's background. */}
      <style>{generateThemeStyles(theme, ":root")}</style>
      <ServerPageRenderer
        layout={layout}
        theme={theme}
        pageData={pageData}
        dataSlots={dataSlots}
        themeSwitcher={<SiteThemeSwitcher />}
        overlay={overlay}
      >
        {children}
      </ServerPageRenderer>
    </SiteProviders>
  );
}
