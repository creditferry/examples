import { CreditsDashboard } from "@/components/credits-dashboard";

export default function HomePage() {
  return (
    <div className="stack">
      <header>
        <h1>CreditFerry + Next.js + Stripe</h1>
        <p>
          Prepaid credit wallet demo using Next.js App Router, Stripe Checkout, and the{" "}
          <span className="mono">creditferry</span> TypeScript SDK.
        </p>
      </header>
      <CreditsDashboard />
    </div>
  );
}
