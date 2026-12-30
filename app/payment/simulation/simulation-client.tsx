"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type PaymentSummary = {
  booking_id: number;
  order_id: string;
  amount: number;
  status: "pending" | "paid" | "cancelled" | "expired" | "failed" | "refunded" | "partially_refunded";
  provider_status: string | null;
  payment_type: string | null;
};

type PaymentResponse = {
  success: boolean;
  message?: string;
  payment?: PaymentSummary;
};

type SimulationAction = "simulate_success" | "simulate_failure" | "simulate_cancel";

function currency(amount: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function statusText(payment: PaymentSummary) {
  if (payment.provider_status === "local_simulation_paid") return "Lunas — simulasi lokal";
  if (payment.provider_status === "local_simulation_failed") return "Gagal — simulasi lokal";
  if (payment.provider_status === "local_simulation_cancelled") return "Dibatalkan — simulasi lokal";
  if (payment.status === "pending") return "Menunggu pilihan simulasi";
  return payment.status;
}

export default function PaymentSimulationClient({ orderId }: { orderId: string }) {
  const [payment, setPayment] = useState<PaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    if (!orderId) return () => controller.abort();
    void fetch(`/payment?order_id=${encodeURIComponent(orderId)}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const result = await response.json() as PaymentResponse;
      if (!response.ok || !result.success || !result.payment) {
        throw new Error(result.message || "Detail simulasi pembayaran belum dapat dimuat.");
      }
      if (!result.payment.provider_status?.startsWith("local_simulation_")) {
        throw new Error("Transaksi ini bukan pembayaran simulasi lokal.");
      }
      setPayment(result.payment);
    }).catch((cause: unknown) => {
      if (cause instanceof Error && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "Detail pembayaran belum dapat dimuat.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [orderId]);

  async function finishSimulation(action: SimulationAction) {
    if (!orderId || !payment || payment.status !== "pending") return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action, order_id: orderId }),
      });
      const result = await response.json() as PaymentResponse;
      if (!response.ok || !result.success || !result.payment) {
        throw new Error(result.message || "Aksi simulasi belum dapat diselesaikan.");
      }
      setPayment(result.payment);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Simulasi pembayaran belum dapat diselesaikan.");
    } finally {
      setBusy(false);
    }
  }

  const isPending = payment?.status === "pending";
  const isPaidSimulation = payment?.provider_status === "local_simulation_paid";
  const visibleError = error || (!orderId ? "Order ID tidak tersedia. Buka kembali pembayaran dari halaman reservasi." : "");

  return (
    <main className="payment-simulation-page">
      <section className="payment-simulation-card" aria-labelledby="simulation-title">
        <div className="payment-simulation-mark" aria-hidden="true">N</div>
        <p className="payment-simulation-kicker">NAWASENA STAY · MODE DEVELOPMENT</p>
        <h1 id="simulation-title">Simulasi pembayaran</h1>
        <p className="payment-simulation-lead">
          Halaman ini hanya untuk menguji alur aplikasi. Tidak ada koneksi transaksi ke Midtrans dan tidak ada dana yang dipindahkan.
        </p>

        {loading && orderId ? <p className="payment-simulation-state" role="status">Memuat detail reservasi…</p> : null}
        {visibleError ? <p className="payment-simulation-error" role="alert">{visibleError}</p> : null}

        {payment ? (
          <>
            <dl className="payment-simulation-summary">
              <div><dt>Reservasi</dt><dd>#{payment.booking_id}</dd></div>
              <div><dt>Nomor referensi</dt><dd>{payment.order_id}</dd></div>
              <div><dt>Nominal ilustratif</dt><dd>{currency(payment.amount)}</dd></div>
              <div><dt>Status</dt><dd>{statusText(payment)}</dd></div>
            </dl>

            {isPending ? (
              <>
                <p className="payment-simulation-help">Pilih hasil simulasi untuk menguji tampilan status pembayaran dan riwayat reservasi.</p>
                <div className="payment-simulation-actions">
                  <button className="button button-primary" type="button" disabled={busy} onClick={() => void finishSimulation("simulate_success")}>
                    {busy ? "Memproses…" : "Simulasikan berhasil"}
                  </button>
                  <button className="button payment-simulation-secondary" type="button" disabled={busy} onClick={() => void finishSimulation("simulate_failure")}>
                    Simulasikan gagal
                  </button>
                  <button className="button payment-simulation-secondary" type="button" disabled={busy} onClick={() => void finishSimulation("simulate_cancel")}>
                    Batalkan simulasi
                  </button>
                </div>
              </>
            ) : (
              <p className={isPaidSimulation ? "payment-simulation-success" : "payment-simulation-state"} role="status">
                {isPaidSimulation
                  ? "Berhasil disimulasikan. Ini bukan bukti pembayaran nyata dan tidak ada dana yang berpindah."
                  : `Simulasi selesai dengan status: ${statusText(payment)}.`}
              </p>
            )}
          </>
        ) : null}

        <div className="payment-simulation-footer">
          <Link href="/reservasi">Kembali ke Reservasi Saya</Link>
          <span>Pengembangan lokal · bukan transaksi nyata</span>
        </div>
      </section>
    </main>
  );
}
