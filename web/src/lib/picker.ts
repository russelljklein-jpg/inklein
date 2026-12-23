/**
 * Google's file picker (drive.file). Inklein can open only the Drive files a student picks here, so the picker
 * opens showing just the class files Inklein found (setFileIds). Google doesn't tick them for the student, so the
 * app tells them to select all (Ctrl+A / ⌘A) and press Select; see chooseDocs.
 * The token it uses carries drive.file alone (see pickerToken in _shared/google.ts).
 */

export interface Picked { id: string; name?: string; mimeType?: string; url?: string }
export interface PickerSetup { token: string; apiKey: string | null; appId: string | null; files: { id: string; title: string | null }[] }

// deno-lint-ignore no-explicit-any
type Any = any;
const w = () => window as unknown as { gapi?: Any; google?: Any };

const MIMES = [
  'application/vnd.google-apps.document', 'application/vnd.google-apps.spreadsheet', 'application/vnd.google-apps.presentation',
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
].join(',');

/** Google shows this above the files, so the instruction is in view while the student picks. */
export const pickerTitle = (n: number) => n > 1 ? `Press ${selectAllKeys()} to select all ${n} files, then press Select` : n === 1 ? 'Click the file, then press Select' : 'Choose the class files Inklein can read';

let loading: Promise<void> | null = null;
/** Google's picker script, loaded once, only when a student opens the picker. */
function loadPicker(): Promise<void> {
  if (w().google?.picker) return Promise.resolve();
  return loading ??= new Promise<void>((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.async = true;
    s.onload = () => w().gapi.load('picker', { callback: () => res(), onerror: () => rej(new Error('Google\'s file picker didn\'t load.')) });
    s.onerror = () => { loading = null; rej(new Error('Google\'s file picker didn\'t load. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
}

/**
 * Open the picker. Resolves with the files the student picked (none if they closed it). With preselected files the
 * picker shows just those; "Browse Drive" (a second tab) lets the student pick any other Doc, Sheet,
 * Slides, PDF or Word file.
 */
/** The select-all shortcut as this computer spells it. */
export const selectAllKeys = () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘A' : 'Ctrl+A');

export async function openPicker(setup: PickerSetup, title = pickerTitle(setup.files.length)): Promise<Picked[]> {
  await loadPicker();
  const gp = w().google.picker;
  const ids = setup.files.map(f => f.id);
  const found = new gp.DocsView(gp.ViewId.DOCS).setMimeTypes(MIMES).setIncludeFolders(false).setSelectFolderEnabled(false);
  if (ids.length) found.setFileIds(ids.join(','));
  const browse = new gp.DocsView(gp.ViewId.DOCS).setMimeTypes(MIMES).setIncludeFolders(true).setSelectFolderEnabled(false).setOwnedByMe(false);
  const shared = new gp.DocsView(gp.ViewId.DOCS).setMimeTypes(MIMES).setEnableDrives(true).setIncludeFolders(true);
  return new Promise<Picked[]>(res => {
    let b = new gp.PickerBuilder()
      .setOAuthToken(setup.token)
      .setTitle(title)
      .enableFeature(gp.Feature.MULTISELECT_ENABLED)
      .enableFeature(gp.Feature.SUPPORT_DRIVES)
      .setMaxItems(100)
      .addView(found).addView(browse).addView(shared)
      .setOrigin(window.location.protocol + '//' + window.location.host)
      .setCallback((data: Any) => {
        const action = data[gp.Response.ACTION];
        if (action === gp.Action.PICKED) {
          res((data[gp.Response.DOCUMENTS] ?? []).map((d: Any) => ({ id: d[gp.Document.ID], name: d[gp.Document.NAME], mimeType: d[gp.Document.MIME_TYPE], url: d[gp.Document.URL] })));
        } else if (action === gp.Action.CANCEL) res([]);
      });
    if (setup.apiKey) b = b.setDeveloperKey(setup.apiKey);
    if (setup.appId) b = b.setAppId(setup.appId);
    b.build().setVisible(true);
  });
}
