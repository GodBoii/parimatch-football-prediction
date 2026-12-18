import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import "@fontsource-variable/fredoka/index.css";
import "@fontsource-variable/nunito/index.css";
import { WorkspaceTabs } from "./workspace-tabs";
import "./globals.css";
import "./editions.css";

export const viewport: Viewport = { themeColor: "#121e32" };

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
