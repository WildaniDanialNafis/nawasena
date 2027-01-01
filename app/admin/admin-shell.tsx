"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BrandMark, Icon } from "../components/site-brand";

type Props = { children: ReactNode };
type AdminClientIdentity = { id: number; name: string; email: string; roles: string[]; permissions: string[] };
const navItems = [
  { href: "/admin", label: "Ringkasan", icon: "grid", permission: "dashboard.view" },
  { href: "/admin/kamar", label: "Kamar", icon: "bed", permission: "rooms.view" },
  { href: "/admin/reservasi", label: "Reservasi", icon: "calendar", permission: "reservations.view" },
  { href: "/admin/pembayaran", label: "Pembayaran", icon: "chart", permission: "payments.view" },
  { href: "/admin/feedback", label: "Feedback tamu", icon: "clock", permission: "reservations.view" },
  { href: "/admin/pengguna", label: "Pengguna", icon: "users", permission: "users.view" },
  { href: "/admin/akses", label: "Peran dan izin akses", icon: "shield", permission: "users.manage_roles" },
  { href: "/admin/audit", label: "Audit log", icon: "clock", permission: "audit.view" },
  { href: "/panel-penelitian", label: "Panel penelitian", icon: "chart", permission: "research.view" },
] as const;

export default function AdminShell({ children }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<AdminClientIdentity | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          const next = `${window.location.pathname}${window.location.search}`;
          window.location.replace(`/login?next=${encodeURIComponent(next)}`);
          return;
        }
        const result = await readApiResponse(response);
        if (!response.ok || !result.success || !result.admin) throw new Error(result.message || "Sesi admin belum dapat diverifikasi.");
        const identity = result.admin as AdminClientIdentity;
        if (!Array.isArray(identity.permissions) || identity.permissions.length === 0) throw new Error("Akun tidak memiliki izin akses aktif.");
        const currentPath = window.location.pathname;
        const currentItem = navItems.find((item) => item.href === "/admin" ? currentPath === "/admin" : currentPath === item.href || currentPath.startsWith(`${item.href}/`));
        if (currentItem && !identity.permissions.includes(currentItem.permission)) {
          const firstAllowed = navItems.find((item) => identity.permissions.includes(item.permission));
          if (firstAllowed) { window.location.replace(firstAllowed.href); return; }
        }
        setAdmin(identity);
      })
      .catch((cause: unknown) => {
        if (!(cause instanceof Error && cause.name === "AbortError")) setSessionError(cause instanceof Error ? cause.message : "Sesi admin belum dapat diverifikasi.");
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  const gateActive = checking || !admin;

  async function logout() {
    if (!admin || checking) return;
    try { await fetch("/api/auth/logout", { method: "POST", cache: "no-store" }); } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <>
      {gateActive && (
        <main className="admin-gate admin-gate-overlay" role={checking ? "status" : undefined} aria-live={checking ? "polite" : undefined}>
          {checking ? <><span className="large-spinner" />Memeriksa sesi admin…</> : (
            <div className="admin-gate-card">
              <span className="admin-gate-icon"><Icon name="shield" size={24} /></span>
              <h1>Panel admin belum tersedia.</h1>
              <p>{sessionError || "Sesi admin sudah berakhir. Silakan masuk kembali."}</p>
              <Link className="button button-primary" href="/login">Buka halaman login <Icon name="arrow" size={15} /></Link>
            </div>
          )}
        </main>
      )}
      <div className={`admin-app-shell${gateActive ? " is-auth-gated" : ""}`} aria-hidden={gateActive} inert={gateActive}>
        <div className="demo-banner" role="note"><strong>Prototipe skripsi.</strong> Tarif dan detail kamar bersifat ilustratif; pembayaran menggunakan Midtrans Sandbox dan tidak menimbulkan tagihan nyata.</div>
        <aside className="admin-sidebar">
          <Link href="/admin" className="brand admin-brand"><BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>OPERASIONAL PENGINAPAN</small></span></Link>
          <div className="admin-sidebar-label">MENU OPERASIONAL</div>
          <nav className="admin-nav" aria-label="Navigasi admin">
            {navItems.filter((item) => admin?.permissions.includes(item.permission)).map((item) => {
              const active = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
              return <Link key={item.href} href={item.href} className={active ? "admin-nav-link is-active" : "admin-nav-link"} aria-current={active ? "page" : undefined}><Icon name={item.icon} size={18} /><span>{item.label}</span>{active && <span className="admin-nav-dot" />}</Link>;
            })}
          </nav>
          <div className="admin-sidebar-bottom"><Link href="/" className="admin-public-link"><Icon name="arrow" size={15} /> Lihat situs publik</Link></div>
        </aside>
        <div className="admin-main-column">
          <header className="admin-topbar"><div><span className="admin-topbar-kicker">NAWASENA STAY</span><span className="admin-topbar-divider">/</span><span>Panel operasional</span></div><div className="admin-account"><span className="admin-avatar" aria-hidden="true">{admin?.name.trim().charAt(0).toUpperCase() || "A"}</span><span className="admin-account-copy"><strong>{admin?.name || "Administrator"}</strong><small>{admin?.email || "Sesi belum diverifikasi"}</small></span><button className="admin-logout-button" type="button" onClick={() => void logout()} disabled={gateActive} aria-label="Keluar dari akun"><Icon name="logout" size={17} /><span>Keluar</span></button></div></header>
          <main className="admin-content">{children}</main>
          <footer className="admin-footer"><span>Nawasena Stay · Panel pengelola</span><span>Panel operasional · Data dari basis data</span></footer>
        </div>
      </div>
    </>
  );
}
