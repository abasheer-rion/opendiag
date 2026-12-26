// The status notice remembers that it was dismissed. Storage can be missing or full, so every call is guarded.

export const NOTICE_KEY = "opendiag.notice.";

export interface NoticeStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

const store = (): NoticeStore | null => {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
};

/** True when this notice (by id) was dismissed before. */
export function wasDismissed(id: string, s: NoticeStore | null = store()): boolean {
  try { return s?.getItem(NOTICE_KEY + id) === "1"; } catch { return false; }
}

export function dismiss(id: string, s: NoticeStore | null = store()): void {
  try { s?.setItem(NOTICE_KEY + id, "1"); } catch { /* the notice just comes back next visit */ }
}
