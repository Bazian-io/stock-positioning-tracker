"use client";

import { Link } from "@/components/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LinkPending } from "./link-pending";
import { reportingQuarter, researchHref } from "@/lib/research";

// The site's main sections. A section stays highlighted on its own pages, e.g. Investors on an
// investor dashboard. New sections are added here.
const SECTIONS = [
  { href: "/", label: "Home" },
  { href: "/search", label: "Search" },
  { href: "/investors", label: "Investors" },
  { href: "/stocks", label: "Stocks" },
  { href: "/compare", label: "Compare" },
];

function NavigationLinks({ pathname = "", quarter }: { pathname?: string; quarter?: string }) {
  const navRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    function positionIndicator() {
      if (!nav) return;
      const link = nav.querySelector("[data-link-pending]")?.closest("a")
        ?? nav.querySelector<HTMLAnchorElement>("a[aria-current]");
      if (!link) {
        delete nav.dataset.indicator;
        return;
      }
      nav.style.setProperty("--indicator-x", link.offsetLeft + "px");
      nav.style.setProperty("--indicator-y", (link.offsetTop + link.offsetHeight / 2 + 11) + "px");
      nav.style.setProperty("--indicator-width", link.offsetWidth + "px");
      nav.dataset.indicator = "";
    }

    positionIndicator();
    const state = new MutationObserver(positionIndicator);
    state.observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-current", "data-link-pending"] });
    const size = new ResizeObserver(positionIndicator);
    size.observe(nav);
    for (const link of nav.querySelectorAll("a")) size.observe(link);
    return () => {
      state.disconnect();
      size.disconnect();
    };
  }, []);

  return (
    <nav ref={navRef} className="site-nav" aria-label="Main">
      {SECTIONS.map(({ href, label }) => {
        const inSection = href !== "/" && pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={researchHref(href, { quarter, stock: href === "/search" ? /^\/stocks\/([A-Z0-9.-]+)$/.exec(pathname)?.[1] : undefined })} aria-current={pathname === href ? "page" : inSection ? "true" : undefined}>
            {label}
            <LinkPending />
          </Link>
        );
      })}
    </nav>
  );
}

export function SiteNav() {
  const pathname = usePathname();
  const quarter = reportingQuarter(useSearchParams().get("quarter"));
  return <NavigationLinks pathname={pathname} quarter={quarter} />;
}

export function SiteNavFallback() {
  return <NavigationLinks />;
}

export function QuarterHomeLink({ children }: { children: ReactNode }) {
  const quarter = reportingQuarter(useSearchParams().get("quarter"));
  return <Link href={researchHref("/", { quarter })} className="brand">{children}</Link>;
}
