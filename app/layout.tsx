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
  await headers();
  return (
    <html lang="en">
      <body>{children}<CookieConsent /></body>
    </html>
  );
}
