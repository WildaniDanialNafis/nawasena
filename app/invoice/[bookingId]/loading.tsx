import { InvoiceSkeleton } from "../../components/ui-skeleton";

export default function InvoiceLoading() {
  return (
    <main className="invoice-page">
      <div className="invoice-loading-region" role="status" aria-live="polite">
        <InvoiceSkeleton />
      </div>
    </main>
  );
}
