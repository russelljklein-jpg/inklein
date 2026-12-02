/**
 * Open Google Classroom beside Inklein instead of in place of it. Classroom can't be shown inside another
 * site (Google blocks being framed, for good security reasons), so on a computer it opens in its own window
 * on the right half of the screen and Inklein stays where you were. The same window is reused for the next
 * link. On phones and tablets, and with ⌘/Ctrl/Shift held, the link behaves normally.
 */
export function openBeside(url: string, e?: MouseEvent): boolean {
  if (typeof window === 'undefined' || matchMedia('(max-width: 900px), (pointer: coarse)').matches) return false;
  if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) return false;
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  const w = Math.min(1120, Math.round(s.availWidth * 0.5)), h = s.availHeight;
  const left = (s.availLeft ?? 0) + s.availWidth - w, top = s.availTop ?? 0;
  const win = window.open('', 'inklein-classroom', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  if (!win) return false;   // a blocked popup: let the link open normally
  try { win.opener = null; } catch { /* already cross-origin: it was opened by us before */ }
  win.location.href = url;
  win.focus();
  e?.preventDefault();
  return true;
}
