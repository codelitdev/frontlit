"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { isNavHrefActive, isNavItemActive } from "@/lib/nav-active";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items?: NavItem[];
  /** Conversations waiting on the team, shown as a count. */
  waiting?: number;
}

function isGroupActive(pathname: string, search: string, item: NavItem): boolean {
  if (item.items?.length) {
    return item.items.some((child) => isNavHrefActive(pathname, child.href, search));
  }
  return isNavItemActive(pathname, item.href);
}

function NavCollapsibleItem({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const children = item.items ?? [];
  const active = isGroupActive(pathname, search, item);
  const [open, setOpen] = useState(active);

  // The sidebar persists across client-side navigations, so a plain
  // `defaultOpen` only applies once at mount — without this, navigating
  // between group sub-pages (or into the group from elsewhere) doesn't
  // keep the group expanded.
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);

  return (
    <Collapsible
      asChild
      open={open}
      onOpenChange={setOpen}
      className="group/collapsible"
    >
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton isActive={active} tooltip={item.label}>
            <item.icon />
            <span>{item.label}</span>
            <ChevronRight className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {children.map((child) => {
              const itemActive = isNavHrefActive(pathname, child.href, search);
              return (
                <SidebarMenuSubItem key={child.href}>
                  <SidebarMenuSubButton asChild isActive={itemActive}>
                    <Link href={child.href}>
                      <child.icon />
                      <span>{child.label}</span>
                    </Link>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

/** The count, or a dot when the sidebar is collapsed to icons. */
function WaitingBadge({ count }: { count: number }) {
  return (
    <>
      <SidebarMenuBadge className="rounded-full bg-primary px-1.5 font-semibold text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">
        <span aria-hidden>{count > 99 ? "99+" : count}</span>
        <span className="sr-only">
          {count === 1
            ? "1 conversation needs a reply"
            : `${count} conversations need a reply`}
        </span>
      </SidebarMenuBadge>
      <span
        aria-hidden
        className="pointer-events-none absolute right-1 top-1 hidden size-2 rounded-full bg-primary group-data-[collapsible=icon]:block"
      />
    </>
  );
}

/** Bare `<SidebarMenuItem>`s for `items` — compose inside your own `<SidebarMenu>`. */
export function NavItems({ items }: { items: NavItem[] }) {
  const pathname = usePathname();

  return (
    <>
      {items.map((item) => {
        if (item.items?.length) {
          return <NavCollapsibleItem key={item.label} item={item} />;
        }

        const active = isNavItemActive(pathname, item.href);
        return (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
              <Link href={item.href}>
                <item.icon />
                <span>{item.label}</span>
              </Link>
            </SidebarMenuButton>
            {!!item.waiting && <WaitingBadge count={item.waiting} />}
          </SidebarMenuItem>
        );
      })}
    </>
  );
}

export function NavMain({ items }: { items: NavItem[] }) {
  return (
    <SidebarGroup>
      <SidebarMenu>
        <NavItems items={items} />
      </SidebarMenu>
    </SidebarGroup>
  );
}
