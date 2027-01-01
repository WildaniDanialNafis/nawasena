"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "../../components/site-brand";
import { Surface } from "../../components/ui-primitives";
import { FeedbackListSkeleton, FeedbackStatsSkeleton } from "../../components/ui-skeleton";
import { useUIState } from "../../components/ui-state-provider";

type FeedbackRow = {
  id: number;
  booking_id: number;
  rating: number;
  category: string;
  message: string;
  status: "new" | "in_review" | "responded" | "closed";
  admin_response: string | null;
  created_at: string | null;
  updated_at: string | null;
  responded_at: string | null;
  guest_name: string;
  guest_email: string;
  room_name: string;
  room_type: string;
  check_in: string;
  check_out: string;
};

type Counts = { total: number; new: number; in_review: number; responded: number };
const categories: Record<string, string> = { service: "Pelayanan", cleanliness: "Kebersihan", room: "Kamar dan fasilitas", booking: "Proses reservasi", payment: "Pembayaran", other: "Lainnya" };
const statuses: Record<FeedbackRow["status"], string> = { new: "Baru", in_review: "Sedang ditinjau", responded: "Sudah dibalas", closed: "Ditutup" };
const fmtDate = (value: string | null) => value ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${value.replace(" ", "T")}Z`)) : "—";

export default function AdminFeedbackPage() {
  const { notify } = useUIState();
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [counts, setCounts] = useState<Counts>({ total: 0, new: 0, in_review: 0, responded: 0 });
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/feedback", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Ffeedback"); return; }
        if (response.status === 403) { window.location.replace("/admin"); return; }
        if (!response.ok || !result.success || !Array.isArray(result.feedbacks)) throw new Error(result.message || "Daftar feedback belum dapat dimuat.");
        if (controller.signal.aborted) return;
        const nextRows = result.feedbacks as FeedbackRow[];
        setRows(nextRows);
        setCounts(result.counts as Counts);
        setDrafts(Object.fromEntries(nextRows.map((row) => [row.id, row.admin_response ?? ""])));
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Daftar feedback belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  async function sendReply(row: FeedbackRow) {
    const responseText = (drafts[row.id] ?? "").trim();
    if (savingId !== null) return;
    if (responseText.length < 5 || responseText.length > 2000) { setError("Balasan harus berisi 5–2.000 karakter."); return; }
    setSavingId(row.id); setError("");
    try {
      const response = await fetch("/api/admin/feedback", { method: "PATCH", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ id: row.id, response: responseText }) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Ffeedback"); return; }
      if (!response.ok || !result.success) throw new Error(result.message || "Balasan belum berhasil disimpan.");
      notify(result.message || "Balasan berhasil disimpan.", "success");
      setLoading(true); setRetry((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Balasan belum berhasil disimpan."); }
    finally { setSavingId(null); }
  }

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">SUARA TAMU</p><h1>Feedback tamu</h1><p>Tinjau masukan, balas langsung dari panel, dan pastikan tamu dapat melihat tanggapan pada halaman reservasinya.</p></div><button className="button button-outline admin-refresh" type="button" disabled={loading} onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}><Icon name="clock" size={16} /> Perbarui data</button></div>
    {loading ? <FeedbackStatsSkeleton /> : <div className="admin-list-stats feedback-admin-stats"><div><span>Total feedback</span><strong>{counts.total}</strong></div><div><span>Perlu ditinjau</span><strong>{counts.new + counts.in_review}</strong></div><div><span>Sudah dibalas</span><strong>{counts.responded}</strong></div></div>}
    {error && <p className="admin-inline-error" role="alert">{error}</p>}
    {loading ? <FeedbackListSkeleton rows={3} /> : rows.length === 0 ? <Surface as="section" className="admin-panel-card feedback-empty"><strong>Belum ada feedback.</strong><p>Masukan yang dikirim tamu dari halaman reservasi akan muncul di sini.</p></Surface> : <div className="feedback-admin-list">{rows.map((row) => <article className="feedback-admin-card" key={row.id}>
      <header className="feedback-admin-card-head"><div><span className="feedback-admin-booking">RESERVASI #{String(row.booking_id).padStart(4, "0")}</span><h2>{row.guest_name}</h2><a href={`mailto:${row.guest_email}`} className="feedback-admin-email">{row.guest_email}</a></div><span className={`feedback-status feedback-status-${row.status}`}>{statuses[row.status]}</span></header>
      <div className="feedback-admin-meta"><span className="feedback-stars" aria-label={`Rating ${row.rating} dari 5`}>{"★".repeat(row.rating)}{"☆".repeat(5 - row.rating)} <span>{row.rating}/5</span></span><span>{categories[row.category] || "Lainnya"}</span><span>{fmtDate(row.created_at)}</span></div>
      <p className="feedback-admin-message">{row.message}</p>
      <div className="feedback-admin-booking-line"><span>{row.room_name} · {row.room_type}</span><Link href={`/invoice/${row.booking_id}`} target="_blank">Buka invoice <Icon name="arrow" size={13} /></Link></div>
      <label className="feedback-admin-reply"><span>Balasan untuk tamu</span><textarea rows={3} maxLength={2000} value={drafts[row.id] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Tulis tanggapan yang jelas dan membantu…" /><small>{(drafts[row.id] ?? "").length}/2.000 karakter. Setelah disimpan, balasan dapat dilihat tamu di halaman reservasi.</small></label>
      <footer className="feedback-admin-card-actions"><span>{row.responded_at ? `Dibalas ${fmtDate(row.responded_at)}` : "Belum ada balasan"}</span><button className="button button-primary" type="button" disabled={savingId !== null || (drafts[row.id] ?? "").trim().length < 5} onClick={() => void sendReply(row)}>{savingId === row.id ? "Menyimpan…" : row.admin_response ? "Perbarui balasan" : "Kirim balasan"}</button></footer>
    </article>)}</div>}
    <p className="admin-helper-text">Balasan tersimpan di sistem dan ditampilkan kepada tamu saat membuka riwayat reservasi. Pengiriman email otomatis belum dikonfigurasi.</p>
  </div>;
}
