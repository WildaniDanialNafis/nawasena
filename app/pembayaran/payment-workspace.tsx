"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BrandMark, Icon } from "../components/site-brand";
import { PaymentWorkspaceSkeleton } from "../components/ui-skeleton";

const ELIGIBLE_BOOKINGS_KEY = "nawasena-sandbox-payment-eligible-bookings";

type PaymentStatus = "pending" | "paid" | "cancelled" | "expired" | "failed" | "refunded" | "partially_refunded";
type CheckoutMethod = "all" | "bank_transfer" | "bca_va" | "bni_va" | "bri_va" | "permata_va" | "echannel" | "other_qris" | "gopay" | "shopeepay" | "credit_card";
type InvoicePayment = {
  order_id: string;
  status: PaymentStatus;
  payment_type: string | null;
  requested_payment_method: CheckoutMethod | string | null;
  provider_status: string | null;
  transaction_id: string | null;
  created_at: string | null;
  paid_at: string | null;
  expires_at: string | null;
};
type Invoice = {
  invoice_number: string;
  booking_id: number;
  booking_status: string;
  guest_name: string;
  guest_email: string;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  nights: number;
  nightly_rate: number;
  subtotal: number;
  total: number;
  created_at: string | null;
  payment: InvoicePayment | null;
  document_type: "receipt" | "bill" | "refund-record";
  is_paid: boolean;
  is_refund: boolean;
  environment_notice: string;
  payment_environment?: "sandbox" | "local-simulation";
};
type InvoiceResponse = { success: boolean; message?: string; invoice?: Invoice };
type PaymentCreateResponse = {
  success: boolean;
  message?: string;
  code?: string;
  environment?: "sandbox" | "local-simulation";
  payment?: {
    booking_id: number;
    order_id: string;
    amount: number;
    status: PaymentStatus;
    redirect_url: string | null;
    requested_payment_method?: string;
    environment?: "sandbox" | "local-simulation";
  };
};

type FeedbackNotice = { kind: "success" | "info" | "error"; title: string; message: string } | null;

const CHECKOUT_METHOD_OPTIONS: { value: CheckoutMethod; short: string; label: string; description: string }[] = [
  { value: "all", short: "ALL", label: "Semua metode", description: "Tampilkan semua metode yang aktif di merchant." },
  { value: "bank_transfer", short: "VA", label: "Virtual Account", description: "Pilih bank yang tersedia pada checkout." },
  { value: "bca_va", short: "BCA", label: "BCA Virtual Account", description: "Pembayaran melalui VA BCA." },
  { value: "bni_va", short: "BNI", label: "BNI Virtual Account", description: "Pembayaran melalui VA BNI." },
  { value: "bri_va", short: "BRI", label: "BRI Virtual Account", description: "Pembayaran melalui VA BRI." },
  { value: "permata_va", short: "VA", label: "Permata Virtual Account", description: "Pembayaran melalui VA Permata." },
  { value: "echannel", short: "MDR", label: "Mandiri Bill Payment", description: "Kode bayar melalui Mandiri." },
  { value: "other_qris", short: "QR", label: "QRIS", description: "Bayar dengan memindai kode QR." },
  { value: "gopay", short: "GP", label: "GoPay", description: "GoPay atau alur QR yang didukung." },
  { value: "shopeepay", short: "SP", label: "ShopeePay", description: "Pembayaran melalui ShopeePay." },
  { value: "credit_card", short: "••", label: "Kartu kredit", description: "Kartu dengan autentikasi aman jika diaktifkan." },
];

function paymentMethodLabel(method: string | null | undefined): string {
  if (!method || method === "all") return "Semua metode";
  return CHECKOUT_METHOD_OPTIONS.find((option) => option.value === method)?.label ?? method.replaceAll("_", " ");
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const dateOnly = value.slice(0, 10);
  const date = new Date(`${dateOnly}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  const timestamp = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (!Number.isFinite(timestamp.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(timestamp);
}

function isLocalSimulation(payment: InvoicePayment | null): boolean {
  return Boolean(payment?.provider_status?.startsWith("local_simulation_"));
}

function paymentLabel(payment: InvoicePayment | null): string {
  if (!payment) return "Belum dibuat";
  if (payment.provider_status === "local_simulation_paid") return "Selesai · simulasi lokal";
  if (payment.provider_status === "local_simulation_failed") return "Gagal · simulasi lokal";
  if (payment.provider_status === "local_simulation_cancelled") return "Dibatalkan · simulasi lokal";
  if (payment.provider_status === "local_simulation_pending") return "Menunggu simulasi lokal";
  switch (payment.status) {
    case "pending": return "Menunggu pembayaran";
    case "paid": return "Pembayaran terverifikasi";
    case "cancelled": return "Transaksi dibatalkan";
    case "expired": return "Kedaluwarsa";
    case "failed": return "Pembayaran gagal";
    case "refunded": return "Dana dikembalikan";
    case "partially_refunded": return "Pengembalian sebagian";
  }
}

function statusClass(payment: InvoicePayment | null): string {
  if (payment?.status === "paid" && payment.provider_status && !isLocalSimulation(payment)) return "is-paid";
  if (payment?.status === "failed" || payment?.status === "cancelled" || payment?.status === "expired") return "is-failed";
  if (payment?.status === "refunded" || payment?.status === "partially_refunded") return "is-refund";
  return "is-pending";
}

function readEligibleBookingIds(): number[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(ELIGIBLE_BOOKINGS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 51) : [];
  } catch {
    return [];
  }
}

function friendlyPaymentError(result: PaymentCreateResponse): string {
  if (result.code === "INVALID_ORIGIN") return "Asal halaman tidak cocok dengan alamat aplikasi. Buka kembali Nawasena Stay dari URL yang sama (alamat lokal atau HTTPS ngrok), lalu coba lagi.";
  if (result.code === "BOOKING_NOT_PAYABLE") return "Reservasi ini tidak terhubung ke akun uji pembayaran. Buat reservasi baru melalui mode S2 pada browser ini.";
  if (result.code === "BOOKING_CONFLICT") return "Rentang menginap ini berbenturan dengan reservasi aktif. Pembayaran tidak dibuka agar tagihan tidak dibuat untuk data yang konflik.";
  if (result.code === "PAYMENT_CREATION_IN_PROGRESS") return "Transaksi pembayaran sedang disiapkan. Tunggu beberapa detik, lalu tekan Perbarui status sebelum mencoba lagi.";
  if (result.code === "PAYMENT_STATUS_UNVERIFIED") return "Pembayaran lama belum dapat dikonfirmasi ke Midtrans. Demi mencegah tagihan ganda, jangan membuat transaksi baru; coba Perbarui status beberapa saat lagi.";
  if (result.code === "INVALID_PAYMENT_METHOD") return "Pilihan metode pembayaran tidak dikenali. Pilih salah satu metode di halaman ini lalu coba lagi.";
  if (result.code === "MIDTRANS_NOT_CONFIGURED") return "Checkout Midtrans Sandbox belum dikonfigurasi lengkap. Periksa tiga kredensial Sandbox di file .env.";
  return result.message || "Pembayaran belum dapat dimulai. Periksa status reservasi dan coba lagi.";
}

export default function PaymentWorkspace({ bookingId, orderId, returnedFromGateway }: { bookingId: string; orderId: string; returnedFromGateway: boolean }) {
  const numericBookingId = Number(bookingId);
  const validBookingId = Number.isSafeInteger(numericBookingId) && numericBookingId >= 51;
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [eligible, setEligible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<FeedbackNotice>(null);
  const [selectedMethod, setSelectedMethod] = useState<CheckoutMethod>("all");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadInvoice() {
      if (!validBookingId) {
        setError("Nomor reservasi tidak valid. Buka pembayaran melalui halaman Reservasi Saya.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/invoices/${numericBookingId}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json() as InvoiceResponse;
        if (!response.ok || !result.success || !result.invoice) throw new Error(result.message || "Ringkasan tagihan belum dapat dimuat.");
        if (!active) return;
        setInvoice(result.invoice);
        setEligible(readEligibleBookingIds().includes(numericBookingId));

        const currentPayment = result.invoice.payment;
        if (currentPayment?.status === "pending" && currentPayment.requested_payment_method) {
          const storedMethod = CHECKOUT_METHOD_OPTIONS.find((option) => option.value === currentPayment.requested_payment_method)?.value;
          if (storedMethod) setSelectedMethod(storedMethod);
        }
        if (returnedFromGateway) {
          if (currentPayment?.order_id && (!orderId || currentPayment.order_id === orderId)) {
            if (currentPayment.status === "paid" && !isLocalSimulation(currentPayment)) {
              setNotice({ kind: "success", title: "Pembayaran terkonfirmasi", message: "Midtrans telah mengonfirmasi status pembayaran. Rincian transaksi dan bukti pembayaran tersedia pada invoice." });
            } else if (currentPayment.status === "paid" && isLocalSimulation(currentPayment)) {
              setNotice({ kind: "info", title: "Simulasi selesai", message: "Status ini hanya simulasi lokal, bukan transaksi nyata atau bukti dana telah diterima." });
            } else {
              setNotice({ kind: "info", title: "Pembayaran menunggu konfirmasi", message: "Status transaksi belum terkonfirmasi sebagai lunas. Perbarui status beberapa saat lagi atau lanjutkan pembayaran bila masih aktif." });
            }
          } else {
            setNotice({ kind: "info", title: "Kembali dari halaman pembayaran", message: "Status reservasi dimuat ulang dari catatan aplikasi. Pastikan nomor pesanan cocok sebelum mencoba pembayaran lagi." });
          }
        }
      } catch (cause) {
        if (cause instanceof Error && cause.name === "AbortError") return;
        if (active) setError(cause instanceof Error ? cause.message : "Ringkasan tagihan belum dapat dimuat.");
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    void loadInvoice();
    return () => { active = false; controller.abort(); };
  }, [numericBookingId, orderId, refreshKey, returnedFromGateway, validBookingId]);

  const payment = invoice?.payment ?? null;
  const simulation = isLocalSimulation(payment);
  const statusLabel = paymentLabel(payment);
  const paidOrFinal = Boolean(payment && (payment.status === "paid" || payment.status === "refunded" || payment.status === "partially_refunded"));
  const canStart = Boolean(invoice && (eligible || payment));
  const canPay = Boolean(invoice && canStart && invoice.booking_status === "confirmed" && !paidOrFinal);

  const stayDates = useMemo(() => ({ arrival: formatDate(invoice?.check_in), departure: formatDate(invoice?.check_out) }), [invoice?.check_in, invoice?.check_out]);

  function refreshStatus() {
    setRefreshing(true);
    setNotice(null);
    setRefreshKey((value) => value + 1);
  }

  async function continuePayment() {
    if (!canPay || !invoice || busy) return;
    setBusy(true);
    setError("");
    setNotice(null);
    try {
      const response = await fetch("/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ booking_id: invoice.booking_id, payment_method: selectedMethod }),
      });
      const result = await response.json() as PaymentCreateResponse;
      if (!response.ok || !result.success || !result.payment) throw new Error(friendlyPaymentError(result));
      const destination = result.payment.redirect_url;
      if (result.environment === "local-simulation") {
        if (!destination || !destination.startsWith("/payment/simulation?order_id=")) throw new Error("Tautan simulasi lokal tidak valid.");
        window.location.assign(destination);
        return;
      }
      if (result.environment !== "sandbox" || !destination) throw new Error("Tautan checkout Sandbox tidak tersedia. Periksa konfigurasi Midtrans.");
      const redirect = new URL(destination, window.location.origin);
      if (redirect.protocol !== "https:" || redirect.hostname !== "app.sandbox.midtrans.com") {
        throw new Error("Alamat checkout Midtrans tidak cocok dengan lingkungan Sandbox; pengalihan dibatalkan demi keamanan.");
      }
      setNotice({ kind: "info", title: "Mengalihkan ke checkout aman", message: "Kamu akan berpindah ke halaman checkout Midtrans di tab yang sama. Tidak ada pop-up atau jendela baru." });
      window.location.assign(redirect.toString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Pembayaran belum dapat dimulai.");
      setBusy(false);
    }
  }

  return (
    <main className="payment-workspace-page">
      <header className="site-header payment-workspace-header">
        <div className="page-container header-inner">
          <Link className="brand" href="/" aria-label="Nawasena Stay, beranda"><BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>PENGINAPAN · SURABAYA</small></span></Link>
          <Link className="header-admin-link" href="/reservasi">Reservasi saya</Link>
        </div>
      </header>

      <div className="payment-workspace-container page-container">
        <nav className="payment-breadcrumb" aria-label="Breadcrumb"><Link href="/">Beranda</Link><span>/</span><Link href="/reservasi">Reservasi</Link><span>/</span><strong>Pembayaran</strong></nav>
        <section className="payment-workspace-heading">
          <p className="section-kicker">LANGKAH 02 · PENYELESAIAN RESERVASI</p>
          <h1>Pembayaran yang <em>tenang.</em></h1>
          <p>Periksa kembali detail menginap dan jumlah tagihan sebelum memilih metode pembayaran pada checkout aman.</p>
        </section>

        <ol className="payment-stepper" aria-label="Tahapan reservasi">
          <li className="is-complete"><span>01</span><div><strong>Reservasi</strong><small>Detail tersimpan</small></div></li>
          <li className="is-current" aria-current="step"><span>02</span><div><strong>Pembayaran</strong><small>Periksa tagihan</small></div></li>
          <li><span>03</span><div><strong>Konfirmasi</strong><small>Status transaksi</small></div></li>
        </ol>

        {notice && <div className={`payment-workspace-notice is-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live="polite"><span className="payment-notice-mark" aria-hidden="true">{notice.kind === "success" ? "✓" : notice.kind === "error" ? "!" : "i"}</span><div><strong>{notice.title}</strong><p>{notice.message}</p></div></div>}
        {error && <div className="payment-workspace-notice is-error" role="alert"><span className="payment-notice-mark" aria-hidden="true">!</span><div><strong>Pembayaran belum dapat dilanjutkan</strong><p>{error}</p></div></div>}

        {loading ? (
          <PaymentWorkspaceSkeleton />
        ) : invoice ? (
          <div className="payment-workspace-grid">
            <section className="payment-workspace-main" aria-labelledby="payment-method-heading">
              <div className="payment-workspace-panel payment-method-panel">
                <div className="payment-panel-heading"><div><p className="section-kicker">PILIHAN PEMBAYARAN</p><h2 id="payment-method-heading">Lanjutkan secara aman</h2></div><span className="secure-payment-mark" aria-label="Checkout aman"><Icon name="shield" size={19} /></span></div>
                <p className="payment-panel-lead">Metode pembayaran yang tersedia akan ditampilkan pada checkout Midtrans sesuai aktivasi merchant. Kamu akan diarahkan ke halaman penuh—tanpa modal pop-up—lalu kembali ke Nawasena Stay untuk melihat statusnya.</p>
                {invoice.payment_environment === "sandbox" ? (
                  <fieldset className="payment-method-picker" disabled={busy || payment?.status === "pending"}>
                    <legend>Pilih metode pembayaran</legend>
                    <div className="payment-method-options">
                      {CHECKOUT_METHOD_OPTIONS.map((option) => (
                        <label key={option.value} className={`payment-method-option${selectedMethod === option.value ? " is-selected" : ""}`}>
                          <input
                            type="radio"
                            name="nawasena-payment-method"
                            value={option.value}
                            checked={selectedMethod === option.value}
                            onChange={() => setSelectedMethod(option.value)}
                          />
                          <span className={`payment-method-symbol${option.value === "other_qris" ? " payment-method-symbol-qr" : option.value === "credit_card" ? " payment-method-symbol-card" : ""}`} aria-hidden="true">{option.short}</span>
                          <span className="payment-method-option-copy"><strong>{option.label}</strong><small>{option.description}</small></span>
                          <span className="payment-method-check" aria-hidden="true">✓</span>
                        </label>
                      ))}
                    </div>
                    <p className="payment-method-help">Metode yang benar-benar tersedia mengikuti aktivasi merchant. Jika metode tertentu ditolak, pilih “Semua metode” atau metode lain yang aktif.</p>
                    {payment?.status === "pending" && <p className="payment-method-locked" role="status">Pilihan terkunci karena transaksi {paymentMethodLabel(payment.requested_payment_method)} sedang menunggu. Lanjutkan transaksi yang sama agar tidak membuat tagihan ganda.</p>}
                  </fieldset>
                ) : (
                  <div className="payment-local-mode-message" role="note"><span className="payment-method-symbol">DEV</span><div><strong>Simulasi pembayaran lokal aktif</strong><p>Tidak ada transaksi atau permintaan pembayaran yang dikirim ke Midtrans. Aktifkan mode Sandbox dengan kredensial yang benar untuk menguji metode bank, QRIS, kartu, dan dompet digital.</p></div></div>
                )}
                <div className="payment-security-note"><Icon name="shield" size={17} /><p><strong>Informasi pembayaran tetap terlindungi.</strong><span>Nawasena Stay tidak meminta PIN, kata sandi bank, atau OTP. Data pembayaran dimasukkan hanya pada halaman checkout resmi Midtrans.</span></p></div>
                {!canStart && <div className="payment-inline-warning" role="note"><strong>Checkout belum tersedia untuk reservasi ini.</strong><span>Untuk mencegah data eksperimen tertagih, pembayaran hanya dibuka untuk reservasi mode S2 yang dibuat pada browser ini.</span></div>}
                {invoice.booking_status !== "confirmed" && <div className="payment-inline-warning" role="note"><strong>Reservasi tidak aktif.</strong><span>Status reservasi saat ini tidak memungkinkan pembayaran baru.</span></div>}
                {paidOrFinal ? (
                  <div className={`payment-final-state ${statusClass(payment)}`} role="status"><strong>{statusLabel}</strong><span>{payment?.status === "paid" && simulation ? "Ini hanya simulasi lokal; tidak ada dana yang berpindah dan bukan bukti pembayaran nyata." : payment?.status === "paid" && !payment.provider_status ? "Status tercatat sebagai lunas tetapi belum memiliki konfirmasi provider. Jangan membayar ulang sebelum admin memverifikasi transaksi." : payment?.status === "paid" ? "Status lunas telah dikonfirmasi provider. Tidak perlu membuat transaksi baru." : "Transaksi ini sudah mencapai status akhir. Periksa detail di invoice."}</span></div>
                ) : (
                  <button className="button button-primary payment-continue-button" type="button" onClick={() => void continuePayment()} disabled={!canPay || busy}>
                    {busy ? <><span className="button-spinner" /> Menyiapkan checkout…</> : payment?.status === "pending" ? "Lanjutkan pembayaran" : "Pilih metode pembayaran"}<Icon name="arrow" size={16} />
                  </button>
                )}
                <p className="payment-redirect-caption">{busy ? "Menyiapkan transaksi dan memastikan nominal tagihan…" : payment?.status === "pending" ? `Metode transaksi ini: ${paymentMethodLabel(payment.requested_payment_method)}. Tidak dibuat tagihan baru saat melanjutkan transaksi yang sama.` : "Tidak ada transaksi yang dibuat sampai kamu menekan tombol di atas."}</p>
              </div>

              <div className="payment-workspace-help"><span className="payment-help-icon"><Icon name="info" size={17} /></span><div><strong>Butuh bantuan?</strong><p>Jika checkout ditutup atau koneksi terputus, kembali ke halaman ini melalui Reservasi Saya. Status akan diperiksa ulang sebelum transaksi dilanjutkan.</p><Link href="/reservasi">Buka riwayat reservasi <Icon name="arrow" size={14} /></Link></div></div>
            </section>

            <aside className="payment-workspace-aside" aria-label="Ringkasan pesanan">
              <section className="payment-workspace-panel payment-order-summary">
                <div className="payment-order-eyebrow"><span>RINGKASAN TAGIHAN</span><span className="payment-order-code">#{String(invoice.booking_id).padStart(4, "0")}</span></div>
                <div className="payment-room-illustration" aria-hidden="true"><span className="payment-room-window" /><span className="payment-room-bed" /><span className="payment-room-lamp" /></div>
                <p className="payment-room-kicker">NAWASENA STAY · SURABAYA</p>
                <h2>{invoice.room_type}</h2>
                <p className="payment-room-subtitle">{invoice.room_name} <span>·</span> {invoice.capacity} tamu</p>

                <div className="payment-stay-dates">
                  <div><span>Check-in</span><strong>{stayDates.arrival}</strong><small>Mulai menginap</small></div>
                  <span className="payment-stay-divider" aria-hidden="true">→</span>
                  <div><span>Check-out</span><strong>{stayDates.departure}</strong><small>Selesai menginap</small></div>
                </div>

                <div className="payment-cost-breakdown">
                  <div><span>{formatCurrency(invoice.nightly_rate)} × {invoice.nights} malam</span><strong>{formatCurrency(invoice.subtotal)}</strong></div>
                  <div className="payment-cost-total"><span>Total tagihan</span><strong>{formatCurrency(invoice.total)}</strong></div>
                </div>

                <div className={`payment-current-status ${statusClass(payment)}`}><span>Status saat ini</span><strong>{statusLabel}</strong>{payment?.order_id && <small>Order ID · {payment.order_id}</small>}{payment?.expires_at && payment.status === "pending" && <small>Batas waktu · {formatTimestamp(payment.expires_at)} WIB</small>}</div>
                <div className="payment-summary-actions"><Link href={`/invoice/${invoice.booking_id}`}><Icon name="file" size={15} /> Lihat rincian tagihan</Link><button type="button" onClick={() => void refreshStatus()} disabled={refreshing || loading}><Icon name="clock" size={15} /> {refreshing ? "Memperbarui…" : "Perbarui status"}</button></div>
              </section>
              <p className="payment-sandbox-disclaimer"><Icon name="shield" size={14} /><span>{invoice.environment_notice}</span></p>
            </aside>
          </div>
        ) : (
          <section className="payment-workspace-loading payment-workspace-error" role="alert"><span className="payment-empty-mark" aria-hidden="true">!</span><h2>Rincian reservasi belum tersedia</h2><p>{error || "Nomor reservasi tidak ditemukan atau tidak dapat diakses dari akun uji ini."}</p><Link className="button button-primary" href="/reservasi">Kembali ke Reservasi Saya</Link></section>
        )}

        <footer className="payment-workspace-footer"><span>© 2026 Nawasena Stay · Surabaya, Jawa Timur</span><Link href="/reservasi">Kembali ke reservasi</Link><span>Checkout eksternal menggunakan Midtrans Sandbox</span></footer>
      </div>
    </main>
  );
}
