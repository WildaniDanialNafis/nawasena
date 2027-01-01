"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { type FormEvent, useState } from "react";

export type GuestFeedback = {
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
};

type Props = {
  bookingId: number;
  feedback?: GuestFeedback;
  onSaved: (feedback: GuestFeedback) => void;
};

const categoryLabels: Record<string, string> = {
  service: "Pelayanan", cleanliness: "Kebersihan", room: "Kamar dan fasilitas",
  booking: "Proses reservasi", payment: "Pembayaran", other: "Lainnya",
};
const statusLabels: Record<GuestFeedback["status"], string> = {
  new: "Menunggu ditinjau", in_review: "Sedang ditinjau", responded: "Sudah dibalas admin", closed: "Ditutup",
};

export default function GuestFeedbackPanel({ bookingId, feedback, onSaved }: Props) {
  const [rating, setRating] = useState(feedback?.rating ?? 0);
  const [category, setCategory] = useState(feedback?.category ?? "service");
  const [message, setMessage] = useState(feedback?.message ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const locked = feedback?.status === "responded" || feedback?.status === "closed";


  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || locked) return;
    setBusy(true); setNotice(""); setError("");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ booking_id: bookingId, rating, category, message }),
      });
      const result = await readApiResponse(response);
      if (!response.ok || !result.success || !result.feedback) throw new Error(result.message || "Feedback belum berhasil dikirim.");
      onSaved(result.feedback as GuestFeedback);
      setNotice(result.message || "Feedback berhasil dikirim.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Feedback belum berhasil dikirim.");
    } finally { setBusy(false); }
  }

  return (
    <details className="guest-feedback-panel">
      <summary>{feedback ? `Feedback · ${statusLabels[feedback.status]}` : "Kirim feedback kepada tim Nawasena"}</summary>
      <div className="guest-feedback-content">
        {feedback && <div className="guest-feedback-existing"><div className="guest-feedback-existing-top"><strong>Feedback kamu</strong><span className={`feedback-status feedback-status-${feedback.status}`}>{statusLabels[feedback.status]}</span></div><div className="feedback-stars" aria-label={`Rating ${feedback.rating} dari 5`}>{"★".repeat(feedback.rating)}{"☆".repeat(5 - feedback.rating)} <span>{feedback.rating}/5</span></div><p className="guest-feedback-category">{categoryLabels[feedback.category] || "Lainnya"}</p><p className="guest-feedback-message">{feedback.message}</p>{feedback.admin_response && <div className="guest-feedback-reply"><strong>Balasan admin</strong><p>{feedback.admin_response}</p><small>Terima kasih sudah memberi masukan. Balasan ini tersimpan di riwayat reservasi.</small></div>}</div>}
        {!locked && <form className="guest-feedback-form" onSubmit={(event) => void submit(event)}>
          <label><span>Penilaian</span><select value={rating} onChange={(event) => setRating(Number(event.target.value))} required><option value={0} disabled>Pilih rating</option><option value={5}>5 · Sangat baik</option><option value={4}>4 · Baik</option><option value={3}>3 · Cukup</option><option value={2}>2 · Kurang</option><option value={1}>1 · Sangat kurang</option></select></label>
          <label><span>Topik</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="service">Pelayanan</option><option value="cleanliness">Kebersihan</option><option value="room">Kamar dan fasilitas</option><option value="booking">Proses reservasi</option><option value="payment">Pembayaran</option><option value="other">Lainnya</option></select></label>
          <label className="guest-feedback-message-field"><span>Masukan <small>5–2.000 karakter</small></span><textarea value={message} onChange={(event) => setMessage(event.target.value)} minLength={5} maxLength={2000} rows={3} placeholder="Ceritakan pengalaman atau hal yang perlu kami perbaiki…" required /></label>
          {error && <p className="guest-feedback-error" role="alert">{error}</p>}{notice && <p className="guest-feedback-notice" role="status">{notice}</p>}
          <button className="button button-primary" type="submit" disabled={busy || rating < 1 || message.trim().length < 5}>{busy ? "Mengirim feedback…" : feedback ? "Perbarui feedback" : "Kirim feedback"}</button>
          <p className="guest-feedback-help">Feedback tersimpan di sistem dan dapat ditinjau serta dibalas admin. Form ini tidak mengirim email otomatis.</p>
        </form>}
      </div>
    </details>
  );
}
