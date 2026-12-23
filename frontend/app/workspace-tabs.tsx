"use client";

import Link from "next/link";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CalendarDays, ChartColumn, History, Trophy, ChevronDown } from "lucide-react";

const sections = [
  { id: "fixtures", label: "Fixtures", Icon: CalendarDays },
  { id: "analysis", label: "Analysis", Icon: ChartColumn },
  { id: "history", label: "History", Icon: History },
  { id: "results", label: "Results", Icon: Trophy },
] as const;

export function WorkspaceTabs() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(error => {
        console.warn("Touchline offline support unavailable", error);
      });
    }
  }, []);

  const params = useSearchParams();
  const path = usePathname();
  const saved = params.get("source") === "saved" || path.startsWith("/analysis/saved-");
  const active =
    path === "/predictions"
      ? "results"
      : path.startsWith("/analysis/")
        ? "analysis"
        : (params.get("tab") ?? "fixtures");

  function destination(id: string) {
    if (id === "results") return saved ? "/predictions?source=saved" : "/predictions";
    const query = new URLSearchParams();
    if (saved) query.set("source", "saved");
    if (id !== "fixtures") query.set("tab", id);
    return query.size ? "/?" + query : "/";
  }

  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <Link prefetch={false} className="wordmark" href={destination("fixtures")} aria-label="Touchline home">
          <span className="brand-mark" aria-hidden="true" />
          Touchline
        </Link>
        <nav aria-label="Workspace">
          {sections.map(({ id, label, Icon }) => (
            <Link prefetch={false} key={id} href={destination(id)} aria-current={active === id ? "page" : undefined}>
              <Icon size={20} strokeWidth={2} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="source" data-saved={saved}>
          <label>
            <select
              aria-label="Fixture source"
              value={saved ? "saved" : "live"}
              onChange={(e) => {
                const url = new URL(window.location.href);
                if (path.startsWith("/analysis/")) {
                  url.pathname = "/";
                  url.search = "?tab=analysis";
                }
                if (e.target.value === "saved") url.searchParams.set("source", "saved");
                else url.searchParams.delete("source");
                window.location.assign(url);
              }}
            >
              <option value="saved">Saved fixtures</option>
              <option value="live">Live workspace</option>
            </select>
            <ChevronDown size={15} />
          </label>
        </div>
      </div>
    </header>
  );
}
