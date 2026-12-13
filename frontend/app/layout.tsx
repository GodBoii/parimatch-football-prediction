import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import "@fontsource-variable/dm-sans/index.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "./globals.css";
import "./editions.css";

export const metadata: Metadata = {
  title: "Touchline | Football analyst",
  description: "Browse football fixtures and run evidence-based pre-match forecasts.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="touchline">
        <a href="#main-content" className="skip-link">Skip to content</a>
        <Suspense fallback={<p role="status">Opening Touchline…</p>}>
          {children}
        </Suspense>
      </body>
    </html>
  );
}
