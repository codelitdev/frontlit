"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Building2,
  Code,
  ContactRound,
  FileText,
  History,
  Globe,
  Images,
  Inbox,
  LayoutGrid,
  Library,
  Mail,
  Languages,
  Palette,
  Plug,
  Send,
  Settings,
  MessagesSquare,
  Sparkles,
  Users,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarRail,
} from "@/components/ui/sidebar";
import { NavMain, NavItems, type NavItem } from "@/components/workspace/nav-main";
import { NavUser } from "@/components/workspace/nav-user";
import { TeamSwitcher } from "@/components/workspace/team-switcher";
import { Banner } from "@/components/workspace/banner";
import { useWorkspaceAccess } from "@/components/workspace/workspace-access";
import { CONTENT_TYPE_NAV } from "@/components/content/content-type-nav";
import { useInboxCount } from "@/lib/use-inbox-count";
import { canAccessWorkspacePath } from "@/lib/workspace-access";
import { WEBSITE_TABS, websiteTabHref } from "@/lib/website-tabs";

const WEBSITE_TAB_ICONS = {
  pages: FileText,
  releases: History,
  branding: Palette,
  languages: Languages,
  domain: Globe,
  "code-injection": Code,
  chatbot: Bot,
} as const;

const NAV: NavItem[] = [
  { href: "/", label: "Inbox", icon: Inbox },
  { href: "/email?tab=broadcasts", label: "Email", icon: Mail },
  {
    href: "/content",
    label: "Content",
    icon: Library,
    items: CONTENT_TYPE_NAV.map((item) => ({
      href: `/content?type=${item.type}`,
      label: item.label,
      icon: item.icon,
    })),
  },
  {
    href: "/website",
    label: "Website",
    icon: LayoutGrid,
    items: WEBSITE_TABS.map((tab) => ({
      href: websiteTabHref(tab.id),
      label: tab.label,
      icon: WEBSITE_TAB_ICONS[tab.id],
    })),
  },
  { href: "/contacts", label: "Contacts", icon: ContactRound },
];

const FOOTER_NAV: NavItem[] = [
  { href: "/teams", label: "Account", icon: Building2 },
  { href: "/media", label: "Media library", icon: Images },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
    items: [
      { href: "/settings/members", label: "Members", icon: Users },
      { href: "/settings/esp", label: "ESP", icon: Send },
      { href: "/settings/ai", label: "AI", icon: Sparkles },
      { href: "/settings/content", label: "Content", icon: Library },
      { href: "/settings/channels", label: "Channels", icon: MessagesSquare },
      { href: "/settings/integrations", label: "Integrations", icon: Plug },
    ],
  },
];

interface CurrentAccount {
  email: string;
  name?: string | null;
}

function visibleNavItems(
  items: NavItem[],
  canAccess: (href: string) => boolean,
): NavItem[] {
  return items.flatMap((item) => {
    const children = item.items ? visibleNavItems(item.items, canAccess) : undefined;
    if (item.items) {
      return children?.length ? [{ ...item, items: children }] : [];
    }
    return canAccess(item.href) ? [item] : [];
  });
}

export function AppSidebar() {
  const { teams, currentTeamId, currentTeam, error } = useWorkspaceAccess();
  const [account, setAccount] = useState<CurrentAccount | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/get-session", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        const session = (await res.json()) as {
          user?: CurrentAccount;
        };
        return session.user ?? null;
      })
      .then((user) => {
        if (!cancelled && user) setAccount(user);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const canAccess = useCallback(
    (href: string) => canAccessWorkspacePath(href, currentTeam),
    [currentTeam],
  );
  const waiting = useInboxCount(canAccess("/") ? currentTeamId : null);
  const mainNav = useMemo(
    () =>
      visibleNavItems(NAV, canAccess).map((item) =>
        item.href === "/" ? { ...item, waiting } : item,
      ),
    [canAccess, waiting],
  );
  const footerNav = useMemo(() => visibleNavItems(FOOTER_NAV, canAccess), [canAccess]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <TeamSwitcher teams={teams} currentTeamId={currentTeamId} />
      </SidebarHeader>

      {error && (
        <div className="px-2 group-data-[collapsible=icon]:hidden">
          <Banner>{error}</Banner>
        </div>
      )}

      <SidebarContent>
        {currentTeamId &&
          currentTeam?.subdomain == null &&
          canAccess("/website/domain") && (
            <div className="px-2 pb-2 group-data-[collapsible=icon]:hidden">
              <Banner variant="warning">
                <Link href="/website?tab=domain" className="font-medium underline">
                  Finish website setup
                </Link>{" "}
                by choosing your public subdomain.
              </Banner>
            </div>
          )}
        <Suspense>
          <NavMain items={mainNav} />
          <SidebarMenu className="mt-auto px-2">
            <NavItems items={footerNav} />
          </SidebarMenu>
        </Suspense>
      </SidebarContent>

      <SidebarFooter>
        <NavUser account={account} />
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
