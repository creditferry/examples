import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "CreditFerry + Next.js + Stripe Starter",
  description: "Prepaid credit wallet, Stripe Checkout top-ups, idempotent usage charges, and append-only ledger in Next.js App Router.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
