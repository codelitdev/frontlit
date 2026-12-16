"use client";

import * as React from "react";

export interface PageBuilderLinkProps {
  href: string;
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  target?: string;
  rel?: string;
  /** Primary navigation (the header): a host may prefetch it as soon as it
   * is visible instead of waiting for hover. */
  eagerPrefetch?: boolean;
}

/**
 * Optional host-supplied link. Next.js apps can pass `next/link`; Vite / Remix
 * / plain React hosts can omit it and NavLink will render a native `<a>`.
 */
export type PageBuilderLinkComponent = React.ComponentType<PageBuilderLinkProps>;

// Server-rendered pages load this module more than once (each client island is
// bundled on its own), so the context is shared through the global registry
// rather than created per copy. Otherwise a provider from one copy would be
// invisible to a NavLink from another.
const LINK_CONTEXT_KEY = Symbol.for("@frontlit/page-builder/link-context");
const globalRegistry = globalThis as typeof globalThis & {
  [LINK_CONTEXT_KEY]?: React.Context<PageBuilderLinkComponent | null>;
};
const PageBuilderLinkContext = (globalRegistry[LINK_CONTEXT_KEY] ??=
  React.createContext<PageBuilderLinkComponent | null>(null));

export function PageBuilderLinkProvider({
  component,
  children,
}: {
  component?: PageBuilderLinkComponent | null;
  children: React.ReactNode;
}) {
  return (
    <PageBuilderLinkContext.Provider value={component ?? null}>
      {children}
    </PageBuilderLinkContext.Provider>
  );
}

export function usePageBuilderLinkComponent() {
  return React.useContext(PageBuilderLinkContext);
}

interface NavLinkProps {
  href: string;
  children?: React.ReactNode;
  openInSameTab?: boolean;
  style?: React.CSSProperties;
  className?: string;
  onClick?: () => void;
  /** See `PageBuilderLinkProps.eagerPrefetch`. */
  eagerPrefetch?: boolean;
}

/**
 * A navigation-aware link used inside block widgets. In-page anchors scroll
 * to the target. Internal paths (`/...`) use the host `linkComponent` when
 * one is provided (e.g. Next.js `Link`); everything else is a native `<a>`.
 */
export function NavLink({
  href,
  children,
  openInSameTab = true,
  style,
  className = "",
  onClick,
  eagerPrefetch,
}: NavLinkProps) {
  const LinkComponent = usePageBuilderLinkComponent();
  const isInternal = Boolean(href && href.startsWith("/"));
  const isInPageNavigation = Boolean(href && href.startsWith("#"));
  const target = openInSameTab ? undefined : "_blank";
  const rel = target === "_blank" ? "noopener noreferrer" : undefined;
  const handleClick: React.MouseEventHandler<HTMLAnchorElement> = () => {
    onClick?.();
  };

  if (!isInPageNavigation && isInternal && LinkComponent) {
    return (
      <LinkComponent
        href={href}
        style={style}
        className={className}
        onClick={handleClick}
        target={target}
        rel={rel}
        eagerPrefetch={eagerPrefetch}
      >
        {children}
      </LinkComponent>
    );
  }

  return (
    <a
      href={href}
      style={style}
      className={className}
      target={target}
      rel={rel}
      onClick={handleClick}
    >
      {children}
    </a>
  );
}
