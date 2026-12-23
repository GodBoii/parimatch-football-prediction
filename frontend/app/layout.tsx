import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import "@fontsource/barlow-condensed/latin-800.css";
import "@fontsource-variable/inter/index.css";
import { WorkspaceTabs } from "./workspace-tabs";
import "./globals.css";
import "./editions.css";

export const viewport: Viewport = { themeColor: "#0c0e10" };

export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Touchline" },
  icons: { apple: { url: "/touchline-180.png", sizes: "180x180" } },
  title: "Touchline | Football analyst",
  description: "Browse football fixtures and run evidence-based pre-match forecasts.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="touchline">
        <a href="#main-content" className="skip-link">Skip to content</a>
        <Suspense fallback={<p role="status">Opening Touchline…</p>}>
          <WorkspaceTabs />
          {children}
        </Suspense>
      </body>
    </html>
  );
}
