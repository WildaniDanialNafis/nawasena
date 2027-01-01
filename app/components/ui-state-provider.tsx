"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./ui-primitives";

type NoticeKind = "success" | "error" | "info";
type ConfirmOptions = {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};
type PendingConfirmation = ConfirmOptions & {
  id: number;
  resolve: (accepted: boolean) => void;
  restoreFocus: HTMLElement | null;
};
type Notice = { id: number; kind: NoticeKind; message: string };
type UIStateContextValue = {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  notify: (message: string, kind?: NoticeKind) => void;
  clearNotice: () => void;
};

const UIStateContext = createContext<UIStateContextValue | null>(null);

/**
 * Owns app-wide transient UI state only (confirmations and notices).
 * Business data remains with the route/page that owns it.
 */
export function UIStateProvider({ children }: { children: ReactNode }) {
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const queueRef = useRef<PendingConfirmation[]>([]);
  const activeRef = useRef<PendingConfirmation | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const noticeIdRef = useRef(0);

  const activateNext = useCallback(() => {
    if (activeRef.current) return;
    const next = queueRef.current.shift();
    if (!next) return;
    activeRef.current = next;
    setConfirmation(next);
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => {
    requestIdRef.current += 1;
    const request: PendingConfirmation = {
      ...options,
      id: requestIdRef.current,
      confirmLabel: options.confirmLabel ?? "Ya, lanjutkan",
      cancelLabel: options.cancelLabel ?? "Batal",
      destructive: options.destructive ?? false,
      resolve,
      restoreFocus: typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
    };
    queueRef.current.push(request);
    activateNext();
  }), [activateNext]);

  const finishConfirmation = useCallback((accepted: boolean) => {
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    active.resolve(accepted);
    setConfirmation(null);
    if (dialogRef.current?.open) dialogRef.current.close();

    // Let the native dialog close before the next request is shown or focus restored.
    window.setTimeout(() => {
      if (queueRef.current.length > 0) activateNext();
      else active.restoreFocus?.focus({ preventScroll: true });
    }, 0);
  }, [activateNext]);

  const notify = useCallback((message: string, kind: NoticeKind = "success") => {
    const normalized = message.trim();
    if (!normalized) return;
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeIdRef.current += 1;
    setNotice({ id: noticeIdRef.current, kind, message: normalized });
    noticeTimerRef.current = setTimeout(() => setNotice(null), 4400);
  }, []);

  const clearNotice = useCallback(() => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = null;
    setNotice(null);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (confirmation && dialog && !dialog.open) {
      dialog.showModal();
      cancelButtonRef.current?.focus({ preventScroll: true });
    }
  }, [confirmation]);

  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    if (activeRef.current) activeRef.current.resolve(false);
    for (const request of queueRef.current) request.resolve(false);
    queueRef.current = [];
    activeRef.current = null;
  }, []);

  return (
    <UIStateContext.Provider value={{ confirm, notify, clearNotice }}>
      {children}
      <dialog
        ref={dialogRef}
        className="ui-confirm-dialog"
        aria-labelledby="ui-confirm-title"
        aria-describedby="ui-confirm-description"
        onCancel={(event) => { event.preventDefault(); finishConfirmation(false); }}
        onMouseDown={(event) => { if (event.target === dialogRef.current) finishConfirmation(false); }}
      >
        {confirmation && (
          <div className="ui-confirm-content" key={confirmation.id}>
            <div className={confirmation.destructive ? "ui-confirm-mark is-danger" : "ui-confirm-mark"} aria-hidden="true">
              {confirmation.destructive ? "!" : "?"}
            </div>
            <p className="ui-confirm-eyebrow">KONFIRMASI TINDAKAN</p>
            <h2 id="ui-confirm-title">{confirmation.title}</h2>
            <p id="ui-confirm-description" className="ui-confirm-description">{confirmation.description}</p>
            <div className="ui-confirm-actions">
              {/* eslint-disable-next-line react-a11y/click-events-have-key-events -- Button merender <button> native */}
              <Button ref={cancelButtonRef} variant="outline" className="ui-confirm-cancel" onClick={() => finishConfirmation(false)}>
                {confirmation.cancelLabel}
              </Button>
              {/* eslint-disable-next-line react-a11y/click-events-have-key-events -- Button merender <button> native */}
              <Button variant={confirmation.destructive ? "danger" : "primary"} onClick={() => finishConfirmation(true)}>
                {confirmation.confirmLabel}
              </Button>
            </div>
          </div>
        )}
      </dialog>
      {notice && (
        <div key={notice.id} className={`ui-global-notice is-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live={notice.kind === "error" ? "assertive" : "polite"}>
          <span className="ui-global-notice-mark" aria-hidden="true">{notice.kind === "success" ? "✓" : notice.kind === "error" ? "!" : "i"}</span>
          <p>{notice.message}</p>
          <button type="button" onClick={clearNotice} aria-label="Tutup pemberitahuan">×</button>
        </div>
      )}
    </UIStateContext.Provider>
  );
}

export function useUIState(): UIStateContextValue {
  const value = useContext(UIStateContext);
  if (!value) throw new Error("useUIState harus digunakan di dalam UIStateProvider.");
  return value;
}
