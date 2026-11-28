import { headers } from "next/headers";
import type { Metadata } from "next";
import "./globals.css";
import CookieConsent from "./cookie-consent";
export const metadata: Metadata = {
  title: "Shapes and Pieces | Dispatch",
  description:
    "Sign in to book your shipment dispatch date on Monday to Friday.",
  icons: { icon: "/favicon.svg" },
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Nonces must be generated per request, including otherwise static pages.
  const nonce = (await headers()).get("x-nonce") || undefined;
  return (
    <html lang="en">
      <head>
        <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3633448965513063"
          crossOrigin="anonymous"
          nonce={nonce}
        />
      </head>
      <body>{children}<CookieConsent /></body>
    </html>
  );
}
