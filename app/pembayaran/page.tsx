import { Suspense } from "react";
import PaymentWorkspace from "./payment-workspace";
import { PaymentWorkspaceSkeleton } from "../components/ui-skeleton";

type PaymentSearchParams = Promise<{
  booking_id?: string | string[];
  order_id?: string | string[];
  payment?: string | string[];
}>;

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

async function PaymentWorkspaceFromSearch({ searchParams }: { searchParams: PaymentSearchParams }) {
  const params = await searchParams;
  return (
    <PaymentWorkspace
      bookingId={first(params.booking_id)}
      orderId={first(params.order_id)}
      returnedFromGateway={first(params.payment) === "finished"}
    />
  );
}

function PaymentFallback() {
  return (
    <main className="payment-workspace-page" aria-busy="true">
      <PaymentWorkspaceSkeleton />
    </main>
  );
}

export default function PaymentPage({ searchParams }: { searchParams: PaymentSearchParams }) {
  return (
    <Suspense fallback={<PaymentFallback />}>
      <PaymentWorkspaceFromSearch searchParams={searchParams} />
    </Suspense>
  );
}
