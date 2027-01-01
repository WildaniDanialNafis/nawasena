"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useCallback, useEffect, useMemo, useState } from "react";
import DataTable, { type DataTableColumn, type DataTableFilter } from "../data-table";

type AuditEvent = {
  id: number;
  actor_user_id: number | null;
  actor_name: string;
  actor_email: string;
  action_code: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  metadata: unknown;
  created_at: string;
};
const dateTime = (value: string) => value ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(`${value.replace(" ", "T")}Z`)) : "—";

function printableMetadata(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Tidak ada metadata tambahan.";
  if (typeof value === "string") {
    try { return JSON.stringify(JSON.parse(value) as unknown, null, 2); } catch { return value; }
  }
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

export default function AdminAuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/audit", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Faudit"); return; }
        if (response.status === 403) { window.location.replace("/admin"); return; }
        if (!response.ok || !result.success || !Array.isArray(result.events)) throw new Error(result.message || "Audit log belum tersedia.");
        setEvents(result.events as AuditEvent[]);
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Audit log belum tersedia."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);
  const matchesDateRange = useCallback((event: AuditEvent) => {
    const day = event.created_at.slice(0, 10);
    if (dateFrom && day < dateFrom) return false;
    if (dateTo && day > dateTo) return false;
    return true;
  }, [dateFrom, dateTo]);
  const filters = useMemo<DataTableFilter<AuditEvent>[]>(() => [
    { key: "entity_type", label: "Objek", options: [...new Set(events.map((event) => event.entity_type))].sort().map((value) => ({ value, label: value })), getValue: (row) => row.entity_type },
    { key: "action_code", label: "Tindakan", options: [...new Set(events.map((event) => event.action_code))].sort().map((value) => ({ value, label: value })), getValue: (row) => row.action_code },
  ], [events]);
  const columns = useMemo<DataTableColumn<AuditEvent>[]>(() => [
    { key: "created_at", label: "Waktu (UTC)", render: (row) => <span>{dateTime(row.created_at)}</span>, sortValue: (row) => row.created_at, exportValue: (row) => row.created_at },
    { key: "actor", label: "Aktor", render: (row) => <><strong>{row.actor_name}</strong><small>{row.actor_email || `ID #${row.actor_user_id ?? "—"}`}</small></>, sortValue: (row) => row.actor_email || row.actor_name, exportValue: (row) => `${row.actor_name} <${row.actor_email}>` },
    { key: "action_code", label: "Tindakan", render: (row) => <code>{row.action_code}</code>, sortValue: (row) => row.action_code },
    { key: "entity_type", label: "Objek", render: (row) => <span>{row.entity_type}<small>{row.entity_id ? `ID ${row.entity_id}` : "Tanpa ID"}</small></span>, sortValue: (row) => row.entity_type, exportValue: (row) => `${row.entity_type} ${row.entity_id}` },
    { key: "summary", label: "Ringkasan", render: (row) => <span className="data-table-wrap-cell">{row.summary}</span>, sortValue: (row) => row.summary },
  ], []);
  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">AKSES DAN AUDIT</p><h1>Jejak aktivitas</h1><p>Catatan tindakan administratif yang berhasil diproses. Password, cookie, dan token sesi tidak dicatat.</p></div></div>
    <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">CATATAN AUDIT</p><h2>{events.length.toLocaleString("id-ID")} catatan terbaru</h2><p>Menampilkan hingga 1.000 catatan terakhir. Filter dan ekspor bekerja pada data yang dimuat.</p></div></div>
      <DataTable rows={events} columns={columns} getRowId={(row) => row.id} searchableText={(row) => `${row.actor_name} ${row.actor_email} ${row.action_code} ${row.entity_type} ${row.entity_id} ${row.summary}`} searchPlaceholder="Cari aktor, tindakan, objek, atau ringkasan…" filters={filters} externalFilter={matchesDateRange} externalFilterActive={Boolean(dateFrom || dateTo)} onClearExternalFilter={() => { setDateFrom(""); setDateTo(""); }} toolbarEnd={<div className="data-table-date-range"><label>Dari tanggal<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} /></label><label>Sampai tanggal<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} /></label><button type="button" className="data-table-clear-date" disabled={!dateFrom && !dateTo} onClick={() => { setDateFrom(""); setDateTo(""); }}>Reset tanggal</button></div>} renderRowActions={(row) => <button type="button" onClick={() => setSelectedEvent(row)}>Detail</button>} loading={loading} error={error} onRetry={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} caption="Catatan audit tindakan administrator" initialPageSize={25} emptyTitle="Belum ada catatan audit" emptyDescription="Ubah pencarian atau filter tanggal, atau perbarui data." />
    </section>
    {selectedEvent && <div className="data-table-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedEvent(null); }}><section className="data-table-modal" role="dialog" aria-modal="true" aria-labelledby="audit-details-heading"><div className="data-table-modal-heading"><div><p className="section-kicker">DETAIL CATATAN AUDIT</p><h2 id="audit-details-heading">{selectedEvent.action_code}</h2></div><button type="button" className="admin-icon-button" aria-label="Tutup detail audit" onClick={() => setSelectedEvent(null)}>×</button></div><dl className="data-table-detail-grid"><div><dt>Waktu (UTC)</dt><dd>{dateTime(selectedEvent.created_at)}</dd></div><div><dt>Aktor</dt><dd>{selectedEvent.actor_name} · {selectedEvent.actor_email || `ID #${selectedEvent.actor_user_id ?? "—"}`}</dd></div><div><dt>Objek</dt><dd>{selectedEvent.entity_type} · {selectedEvent.entity_id || "Tanpa ID"}</dd></div><div><dt>Ringkasan</dt><dd>{selectedEvent.summary}</dd></div></dl><div><p className="section-kicker">RINCIAN TAMBAHAN (JSON)</p><pre className="data-table-json">{printableMetadata(selectedEvent.metadata)}</pre></div><div className="admin-form-actions"><button type="button" className="button button-outline" onClick={() => setSelectedEvent(null)}>Tutup detail</button></div></section></div>}
  </div>;
}
