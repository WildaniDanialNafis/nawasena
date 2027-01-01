"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useUIState } from "../components/ui-state-provider";
import { TableSkeleton } from "../components/ui-skeleton";

export type DataTableColumn<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number | null | undefined;
  exportValue?: (row: T) => string | number | null | undefined;
  hiddenByDefault?: boolean;
  hideable?: boolean;
  align?: "start" | "center" | "end";
};

export type DataTableFilter<T> = {
  key: string;
  label: string;
  options: Array<{ value: string; label: string }>;
  getValue: (row: T) => string | number | null | undefined;
  matches?: (row: T, selectedValue: string) => boolean;
};

export type DataTableBulkAction<T> = {
  key: string;
  label: string;
  onRun: (rows: T[]) => Promise<void> | void;
  confirmMessage?: (rows: T[]) => string;
  destructive?: boolean;
  disabled?: boolean;
};

type DataTableProps<T> = {
  rows: T[];
  columns: Array<DataTableColumn<T>>;
  getRowId: (row: T) => string | number;
  searchableText: (row: T) => string;
  searchPlaceholder?: string;
  initialSearch?: string;
  filters?: Array<DataTableFilter<T>>;
  toolbarEnd?: ReactNode;
  externalFilter?: (row: T) => boolean;
  externalFilterActive?: boolean;
  onClearExternalFilter?: () => void;
  renderRowActions?: (row: T) => ReactNode;
  bulkActions?: Array<DataTableBulkAction<T>>;
  selectable?: boolean;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  pageSizes?: number[];
  initialPageSize?: number;
  caption?: string;
};

const csvCell = (value: unknown) => {
  let text = value === null || value === undefined ? "" : String(value);
  // Avoid spreadsheet formula injection for untrusted values exported from names/notes.
  if (typeof value === "string" && /^[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return /[\",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function compareValues(a: unknown, b: unknown): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "id", { numeric: true, sensitivity: "base" });
}

export default function DataTable<T>({
  rows,
  columns,
  getRowId,
  searchableText,
  searchPlaceholder = "Cari data…",
  initialSearch = "",
  filters = [],
  toolbarEnd,
  externalFilter,
  externalFilterActive = false,
  onClearExternalFilter,
  renderRowActions,
  bulkActions = [],
  selectable,
  loading = false,
  error = "",
  onRetry,
  emptyTitle = "Tidak ada data yang cocok.",
  emptyDescription = "Ubah pencarian atau filter untuk melihat hasil lain.",
  pageSizes = [10, 25, 50, 100],
  initialPageSize = 10,
  caption,
}: DataTableProps<T>) {
  const { confirm, notify } = useUIState();
  const [search, setSearch] = useState(initialSearch);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [sortKey, setSortKey] = useState("");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [pageSize, setPageSize] = useState(initialPageSize);
  const rowIdentitySignature = JSON.stringify(rows.map((row) => String(getRowId(row))));
  const [pageState, setPageState] = useState<{ rowIdentitySignature: string; externalFilter: DataTableProps<T>["externalFilter"]; value: number }>({ rowIdentitySignature: "", externalFilter: undefined, value: 1 });
  const pageScopeMatches = pageState.rowIdentitySignature === rowIdentitySignature && pageState.externalFilter === externalFilter;
  const page = pageScopeMatches ? pageState.value : 1;
  const setPage = (nextPage: number | ((current: number) => number)) => {
    setPageState((current) => {
      const currentPage = current.rowIdentitySignature === rowIdentitySignature && current.externalFilter === externalFilter ? current.value : 1;
      return { rowIdentitySignature, externalFilter, value: typeof nextPage === "function" ? nextPage(currentPage) : nextPage };
    });
  };
  const [selectionState, setSelectionState] = useState<{ rowIdentitySignature: string; externalFilter: DataTableProps<T>["externalFilter"]; ids: string[] }>({ rowIdentitySignature: "", externalFilter: undefined, ids: [] });
  const selectionScopeMatches = selectionState.rowIdentitySignature === rowIdentitySignature && selectionState.externalFilter === externalFilter;
  const selectedIds = selectionScopeMatches ? selectionState.ids : [];
  const setSelectedIds = (nextIds: string[] | ((current: string[]) => string[])) => {
    setSelectionState((current) => {
      const currentIds = current.rowIdentitySignature === rowIdentitySignature && current.externalFilter === externalFilter ? current.ids : [];
      return {
        rowIdentitySignature,
        externalFilter,
        ids: typeof nextIds === "function" ? nextIds(currentIds) : nextIds,
      };
    });
  };
  const [hiddenKeys, setHiddenKeys] = useState<string[]>(columns.filter((column) => column.hiddenByDefault).map((column) => column.key));
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState("");

  const visibleColumns = columns.filter((column) => !hiddenKeys.includes(column.key));
  const canSelectRows = selectable ?? bulkActions.length > 0;
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return rows.filter((row) => {
      if (externalFilter && !externalFilter(row)) return false;
      if (query && !searchableText(row).toLocaleLowerCase("id-ID").includes(query)) return false;
      for (const filter of filters) {
        const selected = filterValues[filter.key];
        if (selected && (filter.matches ? !filter.matches(row, selected) : String(filter.getValue(row) ?? "") !== selected)) return false;
      }
      return true;
    });
  }, [rows, search, searchableText, filters, filterValues, externalFilter]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    const column = columns.find((item) => item.key === sortKey);
    if (!column?.sortValue) return filteredRows;
    return [...filteredRows].sort((left, right) => {
      const result = compareValues(column.sortValue?.(left), column.sortValue?.(right));
      return sortDirection === "asc" ? result : -result;
    });
  }, [filteredRows, columns, sortKey, sortDirection]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageIds = pageRows.map((row) => String(getRowId(row)));
  const selectedPageRows = pageRows.filter((row) => selectedIds.includes(String(getRowId(row))));
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
  const selectionCount = selectedIds.length;
  const hasActiveFilters = Boolean(search.trim()) || Object.values(filterValues).some(Boolean) || externalFilterActive;

  function clearFilters() {
    setSearch("");
    setFilterValues({});
    setPage(1);
    setSelectedIds([]);
    onClearExternalFilter?.();
  }

  function toggleSort(column: DataTableColumn<T>) {
    if (!column.sortValue) return;
    if (sortKey === column.key) setSortDirection((current) => current === "asc" ? "desc" : "asc");
    else { setSortKey(column.key); setSortDirection("asc"); }
    setPage(1);
    setSelectedIds([]);
  }

  function toggleColumn(key: string) {
    setHiddenKeys((current) => {
      const visibleCount = columns.length - current.length;
      if (!current.includes(key) && visibleCount <= 1) return current;
      return current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    });
  }

  function exportCsv() {
    const exportRows = selectedIds.length
      ? sortedRows.filter((row) => selectedIds.includes(String(getRowId(row))))
      : sortedRows;
    const exportColumns = visibleColumns.filter((column) => column.exportValue || column.sortValue || column.key);
    const content = [
      exportColumns.map((column) => csvCell(column.label)).join(","),
      ...exportRows.map((row) => exportColumns.map((column) => csvCell(column.exportValue ? column.exportValue(row) : column.sortValue ? column.sortValue(row) : "")).join(",")),
    ].join("\r\n");
    const blob = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `nawasena-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function runBulkAction(action: DataTableBulkAction<T>) {
    if (!selectedPageRows.length || bulkBusy || action.disabled) return;
    const message = action.confirmMessage?.(selectedPageRows);
    if (message) {
      const accepted = await confirm({
        title: action.destructive ? "Konfirmasi tindakan berisiko" : "Konfirmasi tindakan",
        description: message,
        confirmLabel: action.label,
        cancelLabel: "Kembali",
        destructive: Boolean(action.destructive),
      });
      if (!accepted) return;
    }
    setBulkBusy(true); setBulkError("");
    try {
      await action.onRun(selectedPageRows);
      setSelectedIds([]);
      notify(`${action.label} berhasil diselesaikan.`, "success");
    } catch (cause) {
      setBulkError(cause instanceof Error ? cause.message : "Tindakan massal gagal diselesaikan.");
    } finally {
      setBulkBusy(false);
    }
  }

  const start = sortedRows.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, sortedRows.length);

  return <section className="data-table-card" aria-label={caption || "Tabel data"}>
    <div className="data-table-toolbar">
      <label className="data-table-search"><span className="sr-only">Cari dalam tabel</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.2 4.2" /></svg><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); setSelectedIds([]); }} placeholder={searchPlaceholder} /></label>
      <div className="data-table-controls">
        {filters.map((filter) => <label className="data-table-filter" key={filter.key}><span>{filter.label}</span><select value={filterValues[filter.key] ?? ""} onChange={(event) => { setFilterValues((current) => ({ ...current, [filter.key]: event.target.value })); setPage(1); setSelectedIds([]); }}><option value="">Semua</option>{filter.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>)}
        {toolbarEnd}
        {hasActiveFilters && <button type="button" className="button button-outline data-table-clear-filters" onClick={clearFilters}>Hapus filter</button>}
        {onRetry && <button type="button" className="button button-outline data-table-refresh" onClick={onRetry} disabled={loading || bulkBusy}>↻ Perbarui</button>}
        <details className="data-table-columns" open={visibilityOpen} onToggle={(event) => setVisibilityOpen((event.currentTarget as HTMLDetailsElement).open)}><summary>Kolom</summary><div className="data-table-column-menu">{columns.filter((column) => column.hideable !== false).map((column) => <label key={column.key}><input type="checkbox" checked={!hiddenKeys.includes(column.key)} onChange={() => toggleColumn(column.key)} />{column.label}</label>)}</div></details>
        <button type="button" className="button button-outline data-table-export" onClick={exportCsv}>Ekspor CSV{selectionCount ? ` (${selectionCount})` : ""}</button>
      </div>
    </div>

    {bulkActions.length > 0 && <div className="data-table-bulkbar"><span>{selectionCount ? `${selectionCount} baris dipilih pada halaman ini` : "Pilih baris untuk tindakan massal"}</span>{bulkActions.map((action) => <button key={action.key} type="button" className={action.destructive ? "data-table-bulk-action is-destructive" : "data-table-bulk-action"} disabled={!selectionCount || bulkBusy || action.disabled} onClick={() => void runBulkAction(action)}>{bulkBusy ? "Memproses…" : action.label}</button>)}</div>}

    {bulkError && <div className="data-table-error" role="alert"><div><strong>Tindakan untuk baris terpilih belum selesai.</strong><span>{bulkError}</span></div><button type="button" className="button button-outline" onClick={() => setBulkError("")}>Tutup</button></div>}
    {error && <div className="data-table-error" role="alert"><div><strong>Data belum dapat dimuat.</strong><span>{error}</span></div>{onRetry && <button type="button" className="button button-outline" onClick={onRetry}>Coba lagi</button>}</div>}

    {loading ? <TableSkeleton rows={5} /> : sortedRows.length === 0 ? <div className="data-table-empty"><strong>{emptyTitle}</strong><span>{search || Object.values(filterValues).some(Boolean) || externalFilterActive ? emptyDescription : "Belum ada data untuk ditampilkan."}</span>{(search || Object.values(filterValues).some(Boolean) || externalFilterActive) && <button type="button" className="button button-outline" onClick={clearFilters}>Hapus pencarian dan semua filter</button>}</div> : <>
      <div className="data-table-scroll" role="region" aria-label={caption || "Data tabel"} tabIndex={0}><table className="admin-table data-table"><caption className="sr-only">{caption || "Data Nawasena Stay"}</caption><thead><tr>
        {canSelectRows && <th className="data-table-select-cell"><input type="checkbox" aria-label="Pilih semua baris pada halaman ini" checked={allPageSelected} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...new Set([...current, ...pageIds])] : current.filter((id) => !pageIds.includes(id)))} /></th>}
        {visibleColumns.map((column) => <th key={column.key} aria-sort={sortKey === column.key ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className={column.align === "end" ? "is-align-end" : column.align === "center" ? "is-align-center" : undefined}>{column.sortValue ? <button className="data-table-sort" type="button" onClick={() => toggleSort(column)}>{column.label}<span aria-hidden="true">{sortKey === column.key ? sortDirection === "asc" ? " ↑" : " ↓" : " ↕"}</span></button> : column.label}</th>)}
        {renderRowActions && <th className="data-table-action-heading">Tindakan</th>}
      </tr></thead><tbody>{pageRows.map((row) => { const id = String(getRowId(row)); return <tr key={id}>
        {canSelectRows && <td className="data-table-select-cell"><input type="checkbox" aria-label={`Pilih baris ${id}`} checked={selectedIds.includes(id)} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...new Set([...current, id])] : current.filter((value) => value !== id))} /></td>}
        {visibleColumns.map((column) => <td key={column.key} className={column.align === "end" ? "is-align-end" : column.align === "center" ? "is-align-center" : undefined}>{column.render(row)}</td>)}
        {renderRowActions && <td className="data-table-row-actions">{renderRowActions(row)}</td>}
      </tr>; })}</tbody></table></div>
      <div className="data-table-pagination"><span className="data-table-count">Menampilkan <strong>{start}–{end}</strong> dari <strong>{sortedRows.length}</strong> hasil{sortedRows.length !== rows.length ? ` · ${rows.length} total data` : ""}</span><div className="data-table-page-controls"><label>Baris<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); setSelectedIds([]); }}>{pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}</select></label><button type="button" className="data-table-page-button" onClick={() => { setPage((value) => Math.max(1, value - 1)); setSelectedIds([]); }} disabled={currentPage <= 1} aria-label="Halaman sebelumnya">‹</button><span className="data-table-page-number">{currentPage} / {pageCount}</span><button type="button" className="data-table-page-button" onClick={() => { setPage((value) => Math.min(pageCount, value + 1)); setSelectedIds([]); }} disabled={currentPage >= pageCount} aria-label="Halaman berikutnya">›</button></div></div>
    </>}
  </section>;
}
