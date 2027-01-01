"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BrandMark, Icon } from "../components/site-brand";
import GuestFeedbackPanel, { type GuestFeedback } from "../components/guest-feedback-panel";
import { ReservationListSkeleton } from "../components/ui-skeleton";

type ReservationStatus = "confirmed" | "cancelled";
type Reservation = {
  id: number;
  user_id: number;
  guest_name: string;
  room_id: number;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  status: ReservationStatus;
  created_at: string | null;
};
type Filter = "all" | ReservationStatus;
type PaymentState = "pending" | "paid" | "cancelled" | "expired" | "failed" | "refunded" | "partially_refunded";
type PaymentSummary = {
  booking_id: number;
  order_id: string;
  amount: number;
  status: PaymentState;
  payment_type: string | null;
  provider_status: string | null;
  expires_at: string | null;
  created_at: string;
};
const SANDBOX_ELIGIBLE_BOOKINGS_KEY = "nawasena-sandbox-payment-eligible-bookings";

function readSandboxEligibleBookingIds(): number[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(SANDBOX_ELIGIBLE_BOOKINGS_KEY) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id >= 51) : [];
  } catch {
    return [];
  }
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount);
}

function paymentStatusLabel(status: PaymentState | undefined, providerStatus?: string | null): string {
  if (providerStatus === "local_simulation_paid") return "Lunas (simulasi lokal)";
  if (providerStatus === "local_simulation_pending") return "Menunggu simulasi lokal";
  if (providerStatus === "local_simulation_failed") return "Gagal (simulasi lokal)";
  if (providerStatus === "local_simulation_cancelled") return "Dibatalkan (simulasi lokal)";
  if (status === "paid") return providerStatus ? "Pembayaran terverifikasi Midtrans Sandbox" : "Status lunas perlu diverifikasi";
  if (status === "pending") return "Menunggu pembayaran";
  if (status === "cancelled") return "Transaksi dibatalkan";
  if (status === "expired") return "Pembayaran kedaluwarsa";
  if (status === "failed") return "Pembayaran gagal";
  if (status === "refunded") return "Dana dikembalikan";
  if (status === "partially_refunded") return "Pengembalian sebagian";
  return "Belum dibayar";
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function nightsBetween(start: string, end: string): number {
  return Math.max(0, Math.round((new Date(`${end}T00:00:00.000Z`).getTime() - new Date(`${start}T00:00:00.000Z`).getTime()) / 86_400_000));
}

function ReservationCard({
  reservation,
  payment,
  paymentEligible,
  busy,
  feedback,
  onFeedbackSaved,
  onPay,
}: {
  reservation: Reservation;
  payment?: PaymentSummary;
  paymentEligible: boolean;
  busy: boolean;
  feedback?: GuestFeedback;
  onFeedbackSaved: (feedback: GuestFeedback) => void;
  onPay: (reservation: Reservation) => void;
}) {
  const cancelled = reservation.status === "cancelled";
  const nights = nightsBetween(reservation.check_in, reservation.check_out);
  const supportsPayment = reservation.id >= 51 && !cancelled;
  const canOpenCheckout = paymentEligible || Boolean(payment);
  const showPayButton = supportsPayment && canOpenCheckout && payment?.status !== "paid" && payment?.status !== "refunded" && payment?.status !== "partially_refunded";
  return (
    <article className="reservation-card">
      <div className={`reservation-photo ${reservation.room_type.toLowerCase()}`} role="img" aria-label={`Ilustrasi kamar ${reservation.room_type}`}>
        <span className="reservation-room-no">{reservation.room_name}</span>
      </div>
      <div className="reservation-card-body">
        <div className="reservation-card-topline">
          <span className="reservation-code">RESERVASI #{String(reservation.id).padStart(4, "0")}</span>
          <span className={`reservation-status ${cancelled ? "status-cancelled" : "status-confirmed"}`}><span />{cancelled ? "Dibatalkan" : "Dikonfirmasi"}</span>
        </div>
        <h2>{reservation.room_type}</h2>
        <p className="reservation-room-meta">{reservation.room_name} <span>·</span> Kapasitas {reservation.capacity} tamu</p>
        <div className="reservation-dates">
          <div><span>Check-in</span><strong>{formatDate(reservation.check_in)}</strong></div>
          <span className="reservation-date-arrow"><Icon name="arrow" size={16} /></span>
          <div><span>Check-out</span><strong>{formatDate(reservation.check_out)}</strong></div>
          <div className="reservation-nights"><Icon name="calendar" size={15} /><strong>{nights} malam</strong></div>
        </div>
        <div className="reservation-card-foot"><span>Tamu: {reservation.guest_name || "Pengguna demo"}</span></div>
        {supportsPayment && (
          <div className="reservation-payment-row">
            <div className="reservation-payment-copy">
              <span>Status pembayaran</span>
              <strong className={`payment-state-text payment-state-${payment?.status ?? "unpaid"}`}>
                {paymentStatusLabel(payment?.status, payment?.provider_status)}
              </strong>
              {payment && <small>{formatCurrency(payment.amount)}{payment.payment_type ? ` · ${payment.payment_type.replaceAll("_", " ")}` : ""}</small>}
              {payment?.provider_status?.startsWith("local_simulation_") && <small>Mode simulasi lokal · tidak ada dana yang berpindah.</small>}
            </div>
            {showPayButton && (
              <button className="button button-primary reservation-pay-button" type="button" onClick={() => onPay(reservation)} disabled={busy}>
                {busy ? <><span className="button-spinner" /> Menyiapkan…</> : payment?.provider_status === "local_simulation_pending" ? "Lanjutkan simulasi" : payment?.status === "pending" ? "Lanjutkan pembayaran" : payment ? "Coba bayar lagi" : "Bayar · mode development"}
              </button>
            )}
            {payment && <Link className="button button-outline reservation-invoice-button" href={`/invoice/${reservation.id}`}>{payment.status === "paid" && Boolean(payment.provider_status) && !payment.provider_status?.startsWith("local_simulation_") ? "Invoice / bukti pembayaran" : "Lihat rincian tagihan"}</Link>}
            {supportsPayment && !canOpenCheckout && <small className="reservation-payment-eligibility">Checkout hanya ditampilkan untuk reservasi mode S2 yang dibuat dari alur pemesanan pada browser ini.</small>}
          </div>
        )}
        {supportsPayment && <GuestFeedbackPanel key={`${reservation.id}-${feedback?.updated_at ?? feedback?.id ?? "new"}`} bookingId={reservation.id} feedback={feedback} onSaved={onFeedbackSaved} />}
      </div>
    </article>
  );
}

export default function ReservationsPage() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [payments, setPayments] = useState<Record<number, PaymentSummary>>({});
  const [feedbacks, setFeedbacks] = useState<Record<number, GuestFeedback>>({});
  const [eligibleBookingIds, setEligibleBookingIds] = useState<Set<number>>(() => new Set());
  const [payingBookingId, setPayingBookingId] = useState<number | null>(null);
  function requestPayment(reservation: Reservation) {
    setPayingBookingId(reservation.id);
    window.location.assign(`/pembayaran?booking_id=${reservation.id}`);
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/bookings", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (!response.ok || !result.success || !Array.isArray(result.reservations)) {
          throw new Error(result.message || "Riwayat belum dapat dimuat.");
        }
        const nextReservations = result.reservations as Reservation[];
        setReservations(nextReservations);
        setEligibleBookingIds(new Set(readSandboxEligibleBookingIds()));
        const billableIds = nextReservations.filter((reservation) => reservation.id >= 51).map((reservation) => reservation.id);
        setFeedbacks({});
        if (billableIds.length > 0) {
          void fetch(`/api/feedback?booking_ids=${billableIds.join(",")}`, { cache: "no-store", signal: controller.signal })
            .then(async (feedbackResponse) => {
              const feedbackResult = await readApiResponse(feedbackResponse);
              if (feedbackResponse.ok && feedbackResult.success && Array.isArray(feedbackResult.feedbacks) && !controller.signal.aborted) {
                const mapped: Record<number, GuestFeedback> = {};
                for (const feedback of feedbackResult.feedbacks as GuestFeedback[]) mapped[feedback.booking_id] = feedback;
                setFeedbacks(mapped);
              }
            })
            .catch(() => { /* Feedback is optional until the guest opens the feedback panel. */ });
        }
        setPayments({});
        if (billableIds.length > 0) {
          void fetch(`/payment?booking_ids=${billableIds.join(",")}`, { cache: "no-store", signal: controller.signal })
            .then(async (paymentResponse) => {
              const paymentResult = await readApiResponse(paymentResponse);
              if (paymentResponse.ok && paymentResult.success && paymentResult.payments) {
                const mapped: Record<number, PaymentSummary> = {};
                for (const [id, payment] of Object.entries(paymentResult.payments)) mapped[Number(id)] = payment as PaymentSummary;
                if (!controller.signal.aborted) setPayments(mapped);
                // Reconcile a small batch of pending attempts against Midtrans, so returning here reflects external payments.
                await Promise.all(Object.values(mapped).filter((payment) => payment.status === "pending").slice(0, 10).map(async (payment) => {
                  try {
                    const statusResponse = await fetch(`/payment?order_id=${encodeURIComponent(payment.order_id)}`, { cache: "no-store", signal: controller.signal });
                    const statusResult = await readApiResponse(statusResponse);
                    if (statusResponse.ok && statusResult.success && statusResult.payment && !controller.signal.aborted) {
                      setPayments((current) => ({ ...current, [payment.booking_id]: statusResult.payment as PaymentSummary }));
                    }
                  } catch { /* A later manual refresh can reconcile status. */ }
                }));
              }
            })
            .catch(() => { /* Payment setup is optional until a guest starts the sandbox checkout. */ });
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Riwayat belum dapat dimuat.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [retryCount]);

  const filteredReservations = useMemo(
    () => filter === "all" ? reservations : reservations.filter((reservation) => reservation.status === filter),
    [filter, reservations],
  );
  const confirmedCount = reservations.filter((reservation) => reservation.status === "confirmed").length;
  const cancelledCount = reservations.length - confirmedCount;

  return (
    <main className="subpage-shell reservations-page">
      <div className="demo-banner" role="note">
        <strong>Prototipe skripsi.</strong> Pembayaran menggunakan Midtrans Sandbox; transaksi uji tidak menimbulkan tagihan nyata.
      </div>
      <header className="site-header">
        <div className="page-container header-inner">
          <Link className="brand" href="/" aria-label="Nawasena Stay, beranda"><BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>PENGINAPAN · SURABAYA</small></span></Link>
          <nav className="main-nav" aria-label="Navigasi utama"><Link href="/#rooms">Kamar</Link></nav>
          <Link className="header-admin-link" href="/login">Admin</Link>
          <Link className="header-cta" href="/#booking">Cari kamar <Icon name="arrow" size={16} /></Link>
        </div>
      </header>

      <section className="subpage-hero page-container">
        <Link className="back-link" href="/"><Icon name="arrow" size={16} /> Kembali ke beranda</Link>
        <p className="section-kicker">RIWAYAT PEMESANAN</p>
        <h1>Riwayat reservasi</h1>
        <p className="subpage-intro">Lihat pemesanan yang tercatat pada akun uji dan detail periode menginapnya.</p>
        <div className="reservation-summary-stats">
          <div><span>Total reservasi</span><strong>{loading ? "—" : reservations.length}</strong></div>
          <div><span>Dikonfirmasi</span><strong>{loading ? "—" : confirmedCount}</strong></div>
          <div><span>Dibatalkan</span><strong>{loading ? "—" : cancelledCount}</strong></div>
        </div>
      </section>

      <section className="reservation-list-section page-container" aria-labelledby="reservation-list-heading" aria-busy={loading}>
        <div className="reservation-list-heading">
          <div><h2 id="reservation-list-heading">Pemesananmu</h2></div>
          <button className="refresh-button" type="button" onClick={() => { setLoading(true); setError(""); setRetryCount((current) => current + 1); }} disabled={loading}><Icon name="clock" size={15} /> Perbarui</button>
        </div>
        <div className="reservation-filters" role="group" aria-label="Filter status reservasi">
          <button type="button" className={filter === "all" ? "filter-active" : ""} onClick={() => setFilter("all")}>Semua <span>{reservations.length}</span></button>
          <button type="button" className={filter === "confirmed" ? "filter-active" : ""} onClick={() => setFilter("confirmed")}>Dikonfirmasi <span>{confirmedCount}</span></button>
          <button type="button" className={filter === "cancelled" ? "filter-active" : ""} onClick={() => setFilter("cancelled")}>Dibatalkan <span>{cancelledCount}</span></button>
        </div>
        {loading ? (
          <ReservationListSkeleton rows={3} />
        ) : error ? (
          <div className="subpage-state subpage-state-error" role="alert"><strong>Riwayat belum dapat dimuat.</strong><span>{error}</span><button className="button button-primary" type="button" onClick={() => { setLoading(true); setError(""); setRetryCount((current) => current + 1); }}>Coba lagi</button></div>
        ) : filteredReservations.length === 0 ? (
          <div className="subpage-state"><span className="empty-illustration"><Icon name="calendar" size={26} /></span><strong>{reservations.length === 0 ? "Belum ada reservasi." : "Tidak ada reservasi pada filter ini."}</strong><span>{reservations.length === 0 ? "Pilih kamar dan tanggal menginap untuk membuat reservasi uji pertamamu." : "Pilih filter status lain untuk melihat reservasi yang tercatat."}</span>{reservations.length === 0 && <Link className="button button-primary" href="/#booking">Cari kamar <Icon name="arrow" size={16} /></Link>}</div>
        ) : (
          <div className="reservations-list">{filteredReservations.map((reservation) => (
            <ReservationCard
              key={reservation.id}
              reservation={reservation}
              payment={payments[reservation.id]}
              feedback={feedbacks[reservation.id]}
              onFeedbackSaved={(feedback) => setFeedbacks((current) => ({ ...current, [feedback.booking_id]: feedback }))}
              paymentEligible={eligibleBookingIds.has(reservation.id)}
              busy={payingBookingId === reservation.id}
              onPay={requestPayment}
            />
          ))}</div>
        )}

      </section>

      <footer className="site-footer"><div className="page-container footer-bottom"><span>© 2026 Nawasena Stay · Surabaya, Jawa Timur</span><Link href="/panel-penelitian">Buka panel penelitian →</Link></div></footer>
    </main>
  );
}
