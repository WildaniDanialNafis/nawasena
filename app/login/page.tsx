"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandMark, Icon } from "../components/site-brand";

function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/admin";
  return value;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
    const controller = new AbortController();
    void fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then((response) => { if (response.ok) router.replace(next); })
      .catch(() => undefined)
      .finally(() => { if (!controller.signal.aborted) setCheckingSession(false); });
    return () => controller.abort();
  }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ email, password }),
      });
      const result = await readApiResponse(response);
      if (!response.ok || !result.success) throw new Error(result.message || "Proses masuk belum berhasil.");
      const nextPath = safeNextPath(new URLSearchParams(window.location.search).get("next"));
      const destination = nextPath === "/admin" && typeof result.admin?.default_route === "string" ? result.admin.default_route : nextPath;
      router.replace(destination);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Proses masuk belum berhasil. Periksa koneksi dan coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="demo-banner" role="note"><strong>Prototipe skripsi.</strong> Tarif dan detail kamar bersifat ilustratif; tidak ada transaksi pembayaran.</div>
      <section className="auth-visual" aria-label="Nawasena Stay">
        <div className="auth-visual-wash" />
        <Link className="brand auth-brand" href="/" aria-label="Nawasena Stay, kembali ke beranda"><BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>PENGINAPAN · SURABAYA</small></span></Link>
        <div className="auth-visual-copy"><p className="eyebrow"><span className="eyebrow-line" /> PANEL PENGELOLA</p><h1>Operasional yang jelas,<br />akses yang terjaga.</h1><p>Periksa ketersediaan kamar, reservasi, dan hak akses dari panel operasional Nawasena Stay.</p></div>
        <span className="auth-visual-caption">NAWASENA STAY · OPERASIONAL</span>
      </section>
      <section className="auth-form-side">
        <div className="auth-form-wrap">
          <Link className="auth-back-link" href="/"><Icon name="arrow" size={15} /> Kembali ke situs hotel</Link>
          <div className="auth-form-heading"><span className="auth-overline">AKSES PENGELOLA</span><h2>Masuk ke panel pengelola</h2><p>Masuk menggunakan akun internal Nawasena dengan alamat email @nawasena.com.</p></div>
          {checkingSession ? <div className="auth-checking" role="status"><span className="button-spinner" /> Memeriksa sesi…</div> : (
            <form className="auth-form" onSubmit={(event) => void submit(event)}>
              <label htmlFor="admin-email">Email internal</label>
              <input id="admin-email" name="email" type="email" autoComplete="username" inputMode="email" maxLength={190} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@nawasena.com" />
              <div className="auth-password-label"><label htmlFor="admin-password">Kata sandi</label><span>@nawasena.com</span></div>
              <input id="admin-password" name="password" type="password" autoComplete="current-password" maxLength={1024} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Masukkan kata sandi" />
              {error && <p className="auth-error" role="alert">{error}</p>}
              <button className="button button-primary auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="button-spinner" /> Memverifikasi…</> : <>Masuk ke panel <Icon name="arrow" size={16} /></>}</button>
              <p className="auth-security-note"><Icon name="check" size={16} /> Sesi terlindungi dengan cookie HttpOnly dan berakhir otomatis.</p>
            </form>
          )}
          <div className="auth-form-foot"><span>Belum punya akses pengelola?</span><small>Akun tidak dibuat dari halaman ini. Untuk lingkungan lokal, ikuti panduan ADMIN-SETUP.md.</small></div>
        </div>
      </section>
    </main>
  );
}
