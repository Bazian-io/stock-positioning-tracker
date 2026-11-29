import type { Metadata } from "next";
import { Link } from "@/components/link";
import { Suspense } from "react";
import { QuarterNavigation } from "@/components/dashboard/quarter-navigation";
import { ResearchHighlights, ResearchHighlightsLoading } from "@/components/research-highlights";
import { ResearchSearch } from "@/components/research-search";
import { reportingQuarter, researchHref, type ResearchParams } from "@/lib/research";

// A canonical link tells search engines that every ?quarter= view is this one page.
export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function HomePage({ searchParams }: { searchParams: Promise<ResearchParams> }) {
  const quarter = reportingQuarter((await searchParams).quarter);
  return (
    <QuarterNavigation>
      <main className="home">
        <header className="home-hero home-inner">
          <div className="home-intro">
            <p className="eyebrow">Investment research</p>
            <h1>Follow institutional positioning</h1>
            <p className="description">
              Find a stock or investor. Explore reported holdings, see what changed, and follow the quarters behind the numbers.
            </p>
          </div>
          <div className="home-search">
            <ResearchSearch quarter={quarter} />
          </div>
        </header>
        <div className="home-highlights home-inner">
          <Suspense key={quarter ?? "latest"} fallback={<ResearchHighlightsLoading />}>
            <ResearchHighlights quarter={quarter} />
          </Suspense>
        </div>
        <section className="home-browse" aria-labelledby="research-sections">
          <div className="home-inner">
            <h2 id="research-sections" className="home-section">Research sections</h2>
            <div className="section-cards">
              <Link href={researchHref("/investors", { quarter })} className="section-card">
                <span className="section-name">Investor Analysis</span>
                <span className="section-detail">
                  Browse tracked institutional investors, their reported holdings and how their portfolios change
                  from quarter to quarter.
                </span>
                <span className="section-arrow" aria-hidden="true">
                  →
                </span>
              </Link>
              <Link href={researchHref("/stocks", { quarter })} className="section-card">
                <span className="section-name">Stock Analysis</span>
                <span className="section-detail">
                  Search a stock and see which tracked investors report holding it, and how their holdings change from
                  quarter to quarter.
                </span>
                <span className="section-arrow" aria-hidden="true">
                  →
                </span>
              </Link>
              <Link href={researchHref("/compare", { quarter })} className="section-card">
                <span className="section-name">Compare Investors</span>
                <span className="section-detail">Compare two portfolios in the same quarter. Find shared holdings and see how their weights differ.</span>
                <span className="section-arrow" aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        </section>
      </main>
    </QuarterNavigation>
  );
}
