import { Suspense } from "react";
import PaymentSimulationClient from "./simulation-client";

type PaymentSimulationSearchParams = Promise<{
  order_id?: string | string[];
}>;

async function SimulationFromSearchParams({ searchParams }: { searchParams: PaymentSimulationSearchParams }) {
  const params = await searchParams;
  const rawOrderId = params.order_id;
  const orderId = Array.isArray(rawOrderId) ? (rawOrderId[0] ?? "") : (rawOrderId ?? "");
  return <PaymentSimulationClient orderId={orderId} />;
}

function SimulationFallback() {
  return (
    <main className="payment-simulation-page">
      <section className="payment-simulation-card" aria-live="polite">
        <p className="payment-simulation-kicker">NAWASENA STAY · MODE DEVELOPMENT</p>
        <h1>Menyiapkan simulasi</h1>
        <p className="payment-simulation-state">Memuat detail reservasi…</p>
      </section>
    </main>
  );
}

export default function PaymentSimulationPage({ searchParams }: { searchParams: PaymentSimulationSearchParams }) {
  return (
    <Suspense fallback={<SimulationFallback />}>
      <SimulationFromSearchParams searchParams={searchParams} />
    </Suspense>
  );
}
