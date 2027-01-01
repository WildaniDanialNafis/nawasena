import type { ReactNode } from "react";

type SkeletonProps = { rows?: number };

export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span className={`ui-skeleton-block ${className}`.trim()} aria-hidden="true" />;
}

export function TableSkeleton({ rows = 5 }: SkeletonProps) {
  return (
    <div className="ui-table-skeleton" role="status" aria-label="Memuat data tabel">
      <span className="sr-only">Memuat tabel…</span>
      <div className="ui-table-skeleton-head" aria-hidden="true"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div>
      {Array.from({ length: rows }, (_, index) => (
        <div className="ui-table-skeleton-row" key={index} aria-hidden="true">
          <SkeletonBlock className="is-check" />
          <SkeletonBlock className="is-primary" />
          <SkeletonBlock className="is-secondary" />
          <SkeletonBlock className="is-tertiary" />
          <SkeletonBlock className="is-action" />
        </div>
      ))}
    </div>
  );
}

export function RoomGridSkeleton({ count = 3, label = "Memuat pilihan kamar" }: { count?: number; label?: string }) {
  return (
    <div className="room-grid ui-room-grid-skeleton" role="status" aria-label={label}>
      <span className="sr-only">{label}…</span>
      {Array.from({ length: count }, (_, item) => (
        <article className="ui-room-skeleton-card" key={item} aria-hidden="true">
          <SkeletonBlock className="ui-room-skeleton-photo" />
          <div className="ui-room-skeleton-body">
            <div className="ui-room-skeleton-title"><SkeletonBlock /><SkeletonBlock className="ui-room-skeleton-price" /></div>
            <SkeletonBlock className="ui-room-skeleton-line" />
            <SkeletonBlock className="ui-room-skeleton-line is-short" />
            <div className="ui-room-skeleton-tags"><SkeletonBlock /><SkeletonBlock /></div>
            <SkeletonBlock className="ui-room-skeleton-button" />
          </div>
        </article>
      ))}
    </div>
  );
}

export function ReservationListSkeleton({ rows = 3 }: SkeletonProps) {
  return (
    <div className="ui-reservation-skeleton-list" role="status" aria-label="Memuat riwayat reservasi">
      <span className="sr-only">Memuat riwayat reservasi…</span>
      {Array.from({ length: rows }, (_, index) => (
        <article className="ui-reservation-skeleton-card" key={index} aria-hidden="true">
          <div className="ui-reservation-skeleton-heading"><SkeletonBlock /><SkeletonBlock className="ui-reservation-skeleton-status" /></div>
          <div className="ui-reservation-skeleton-details"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div>
          <SkeletonBlock className="ui-reservation-skeleton-footer" />
        </article>
      ))}
    </div>
  );
}

export function InvoiceSkeleton() {
  return (
    <section className="ui-invoice-skeleton" aria-label="Memuat detail invoice">
      <span className="sr-only">Menyiapkan dokumen…</span>
        <SkeletonBlock className="ui-invoice-mark" />
        <SkeletonBlock className="ui-invoice-eyebrow" />
        <SkeletonBlock className="ui-invoice-title" />
        <SkeletonBlock className="ui-invoice-line" />
        <div className="ui-invoice-details"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div>
      <SkeletonBlock className="ui-invoice-total" />
    </section>
  );
}

export function PaymentWorkspaceSkeleton() {
  return (
    <section className="payment-workspace-loading ui-payment-skeleton" role="status" aria-label="Memuat rincian tagihan">
      <span className="sr-only">Memeriksa reservasi dan status pembayaran…</span>
      <SkeletonBlock className="ui-payment-kicker" />
      <SkeletonBlock className="ui-payment-title" />
      <SkeletonBlock className="ui-payment-line" />
      <div className="ui-payment-summary"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div>
      <SkeletonBlock className="ui-payment-action" />
    </section>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <div className="ui-admin-dashboard-skeleton" role="status" aria-label="Memuat ringkasan operasional">
      <span className="sr-only">Memuat ringkasan operasional…</span>
      <div className="ui-admin-summary-grid">{[0, 1].map((item) => <section className="ui-admin-summary-card" key={item} aria-hidden="true"><SkeletonBlock className="ui-admin-summary-title" />{[0, 1, 2, 3].map((line) => <div className="ui-admin-summary-line" key={line}><SkeletonBlock /><SkeletonBlock className="ui-admin-summary-value" /></div>)}</section>)}</div>
      <section className="ui-admin-recent-skeleton" aria-hidden="true"><SkeletonBlock className="ui-admin-recent-title" /><TableSkeleton rows={4} /></section>
    </div>
  );
}

export function FeedbackStatsSkeleton() {
  return (
    <div className="admin-list-stats feedback-admin-stats ui-feedback-stats-skeleton" role="status" aria-label="Memuat ringkasan feedback">
      <span className="sr-only">Memuat ringkasan feedback…</span>
      {[0, 1, 2].map((item) => <div key={item} aria-hidden="true"><SkeletonBlock className="ui-feedback-stat-label" /><SkeletonBlock className="ui-feedback-stat-value" /></div>)}
    </div>
  );
}

export function FeedbackListSkeleton({ rows = 3 }: SkeletonProps) {
  return (
    <div className="ui-feedback-skeleton-list" role="status" aria-label="Memuat feedback tamu">
      <span className="sr-only">Memuat feedback tamu…</span>
      {Array.from({ length: rows }, (_, index) => <article className="ui-feedback-skeleton-card" key={index} aria-hidden="true"><div className="ui-feedback-skeleton-heading"><div><SkeletonBlock /><SkeletonBlock className="ui-feedback-skeleton-name" /></div><SkeletonBlock className="ui-feedback-skeleton-status" /></div><div className="ui-feedback-skeleton-meta"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div><SkeletonBlock className="ui-feedback-skeleton-message" /><SkeletonBlock className="ui-feedback-skeleton-message is-short" /><SkeletonBlock className="ui-feedback-skeleton-input" /><div className="ui-feedback-skeleton-footer"><SkeletonBlock /><SkeletonBlock className="ui-feedback-skeleton-button" /></div></article>)}
    </div>
  );
}

export function SkeletonSection({ children, label }: { children: ReactNode; label: string }) {
  return <div className="ui-skeleton-section" role="status" aria-label={label}>{children}</div>;
}
