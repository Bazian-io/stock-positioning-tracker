import type { Metadata } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import { Link } from "@/components/link";
import { Suspense, type ReactNode } from "react";
import { QuarterHomeLink, SiteNav, SiteNavFallback } from "@/components/site-nav";
import { VersionSummary } from "@/components/version-summary";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const sourceSerif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL), // Canonical links on each page are relative to this address.
  title: { default: "Stock Positioning Tracker", template: "%s · Stock Positioning Tracker" },
  description:
    "Research institutional ownership and short-interest trends in U.S.-listed stocks.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const brand = <>
    <svg className="brand-mark" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <rect x="2" y="10" width="4" height="8" rx="1" />
      <rect x="8" y="6" width="4" height="12" rx="1" />
      <rect x="14" y="2" width="4" height="16" rx="1" />
    </svg>
    Stock Positioning Tracker
  </>;
  return (
    <html lang="en" className={`${inter.variable} ${sourceSerif.variable}`}>
      <body>
        <header className="site-header">
          <div className="site-header-inner">
            <Suspense fallback={<Link href="/" className="brand">{brand}</Link>}>
              <QuarterHomeLink>{brand}</QuarterHomeLink>
            </Suspense>
            <Suspense fallback={<SiteNavFallback />}><SiteNav /></Suspense>
          </div>
        </header>
        <div className="site-main">{children}</div>
        <footer className="site-footer">
          <div className="site-footer-inner">
            Data from SEC EDGAR Form 13F filings. Reported values are historical disclosures, not
            investment performance or advice.
          </div>
          <VersionSummary />
        </footer>
      </body>
    </html>
  );
}
