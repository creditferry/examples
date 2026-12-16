import Link from "next/link";

export default function BillingCancelPage() {
  return (
    <section className="card stack">
      <h1>Checkout canceled</h1>
      <p>No payment was captured and no credits were added.</p>
      <div className="row">
        <Link href="/" className="btn btn-primary">
          Back to wallet
        </Link>
      </div>
    </section>
  );
}
