/**
 * Reading Google Docs, Sheets and Slides through their own APIs (documents.readonly, spreadsheets.readonly,
 * presentations.readonly). These are "sensitive" scopes, so Inklein can be verified by Google without the paid
 * audit that Drive's "restricted" read-anything scope needs. The trade: a PDF or Word file in Drive can't be
 * opened this way, so the student uploads it once.
 *
 * Each read returns the file's text, its title, and a revision string that changes when the file does, used to
 * re-read only edited documents.
 */
import { gfetch, GoogleError, type Deps } from './google.ts';

export type GKind = 'doc' | 'sheet' | 'slides';
export interface GDoc { id: string; kind: GKind; name: string; rev: string; url: string; text: string; /** A Sheet's tabs, each as CSV. */ tabs?: { title: string; text: string }[] }

const DOCS = 'https://docs.googleapis.com/v1/documents';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const SLIDES = 'https://slides.googleapis.com/v1/presentations';

/** Not a Google Doc, Sheet or Slides file (a PDF, a Word file, an image): the student has to upload it. */
export class NotGoogleFile extends Error {}

type TextRun = { textRun?: { content?: string } };
type Para = { elements?: TextRun[] };
type Cell = { content?: Struct[] };
type Struct = { paragraph?: Para; table?: { tableRows?: { tableCells?: Cell[] }[] } };
type Tab = { documentTab?: { body?: { content?: Struct[] } }; childTabs?: Tab[]; tabProperties?: { title?: string } };

/** A document's words: paragraphs on their own lines, table rows on one line with cells split by tabs. */
export function docText(doc: { body?: { content?: Struct[] }; tabs?: Tab[] }): string {
  const para = (p?: Para) => (p?.elements ?? []).map(e => e.textRun?.content ?? '').join('');
  const walk = (content: Struct[] = []): string => content.map(s => {
    if (s.paragraph) return para(s.paragraph);
    if (s.table) return (s.table.tableRows ?? []).map(r => (r.tableCells ?? []).map(c => walk(c.content).replace(/\s*\n\s*/g, ' ').trim()).join('\t')).join('\n') + '\n';
    return '';
  }).join('');
  const tabs = (ts: Tab[] = []): string => ts.map(t => walk(t.documentTab?.body?.content) + tabs(t.childTabs)).join('\n');
  const text = doc.tabs?.length ? tabs(doc.tabs) : walk(doc.body?.content);
  return text.replace(/\u000b/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Rows as CSV, the format the gradebook and syllabus readers already take. */
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return rows.map(r => r.map(cell).join(',')).join('\n');
}

async function hash(s: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b.slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function readDocFile(id: string, token: string, d: Deps): Promise<GDoc> {
  const doc = await gfetch<{ title: string; revisionId?: string; body?: { content?: Struct[] }; tabs?: Tab[] }>(`${DOCS}/${encodeURIComponent(id)}?includeTabsContent=true`, token, d);
  const text = docText(doc);
  return { id, kind: 'doc', name: doc.title, rev: doc.revisionId ?? await hash(text), url: `https://docs.google.com/document/d/${id}/edit`, text };
}

/** One tab (by gid) or every tab, each as CSV under its name. */
async function readSheetFile(id: string, token: string, d: Deps, gid?: string | null, prefer?: (tab: string) => boolean): Promise<GDoc> {
  const meta = await gfetch<{ properties: { title: string }; sheets?: { properties: { sheetId: number; title: string } }[] }>(`${SHEETS}/${encodeURIComponent(id)}?fields=properties.title,sheets.properties(sheetId,title)`, token, d);
  const tabs = (meta.sheets ?? []).map(s => s.properties);
  // A tab of the student's own (a teacher's sheet with a tab per student) is read on its own; otherwise the first six.
  const own = prefer ? tabs.filter(t => prefer(t.title)) : [];
  const pick = gid != null && gid !== '' ? tabs.filter(t => String(t.sheetId) === String(gid)) : own.length ? own.slice(0, 2) : tabs.slice(0, 6);
  const parts: string[] = [], read: { title: string; text: string }[] = [];
  for (const t of pick.length ? pick : tabs.slice(0, 1)) {
    const v = await gfetch<{ values?: unknown[][] }>(`${SHEETS}/${encodeURIComponent(id)}/values/${encodeURIComponent(`'${t.title.replace(/'/g, "''")}'`)}?valueRenderOption=FORMATTED_VALUE`, token, d);
    const csv = toCsv(v.values ?? []);
    read.push({ title: t.title, text: csv });
    parts.push((pick.length > 1 ? `${t.title}\n` : '') + csv);
  }
  const text = parts.join('\n\n');
  return { id, kind: 'sheet', name: meta.properties.title, rev: await hash(text), url: `https://docs.google.com/spreadsheets/d/${id}/edit${gid ? `#gid=${gid}` : ''}`, text, tabs: read };
}

type SlideText = { textElements?: TextRun[] };
type PageEl = { shape?: { text?: SlideText }; table?: { tableRows?: { tableCells?: { text?: SlideText }[] }[] }; elementGroup?: { children?: PageEl[] } };
async function readSlidesFile(id: string, token: string, d: Deps): Promise<GDoc> {
  const p = await gfetch<{ title: string; revisionId?: string; slides?: { pageElements?: PageEl[] }[] }>(`${SLIDES}/${encodeURIComponent(id)}`, token, d);
  const t = (x?: SlideText) => (x?.textElements ?? []).map(e => e.textRun?.content ?? '').join('');
  const el = (e: PageEl): string => e.shape ? t(e.shape.text) : e.table ? (e.table.tableRows ?? []).map(r => (r.tableCells ?? []).map(c => t(c.text).trim()).join('\t')).join('\n') + '\n' : (e.elementGroup?.children ?? []).map(el).join('');
  const text = (p.slides ?? []).map(s => (s.pageElements ?? []).map(el).join('')).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return { id, kind: 'slides', name: p.title, rev: p.revisionId ?? await hash(text), url: `https://docs.google.com/presentation/d/${id}/edit`, text };
}

/** Wrong API for this file: a Doc asked for as a Sheet, or a PDF asked for as anything. */
const wrongKind = (e: unknown) => e instanceof GoogleError && (e.status === 400 || (e.status === 404 && /not supported|not found/i.test(e.message)) || /not supported for this document|operation is not supported/i.test(e.message));

/**
 * Read a Google file. With its kind (from the link Classroom gives) it's one call; without, Docs, then Sheets,
 * then Slides are tried. Throws NotGoogleFile for anything else (PDF, Word) and GoogleError for no access.
 */
export async function readGoogle(id: string, kind: GKind | 'file' | null | undefined, token: string, d: Deps, gid?: string | null, prefer?: (tab: string) => boolean): Promise<GDoc> {
  if (kind === 'doc') return readDocFile(id, token, d);
  if (kind === 'sheet') return readSheetFile(id, token, d, gid, prefer);
  if (kind === 'slides') return readSlidesFile(id, token, d);
  if (kind === 'file') throw new NotGoogleFile('This file is a PDF or another kind of file.');
  let last: unknown = null;
  for (const f of [readDocFile, readSheetFile, readSlidesFile] as const) {
    try { return await f(id, token, d); } catch (e) { if (!wrongKind(e)) throw e; last = e; }
  }
  throw new NotGoogleFile(last instanceof Error ? last.message : 'Not a Google Doc, Sheet or Slides file.');
}

/** What kind of Google file a link points to, as far as the link says. */
export function kindOfUrl(url: string | null | undefined): GKind | 'file' | null {
  if (!url) return null;
  if (/docs\.google\.com\/document\//.test(url)) return 'doc';
  if (/docs\.google\.com\/spreadsheets\//.test(url)) return 'sheet';
  if (/docs\.google\.com\/presentation\//.test(url)) return 'slides';
  if (/drive\.google\.com\/file\/|docs\.google\.com\/file\//.test(url)) return 'file';
  return null;
}

/**
 * The file's current revision, as cheaply as each API allows: Docs and Slides report one; a Sheet's is a hash of
 * its values. Used every few minutes to notice a teacher's edits without reading the whole document each time.
 */
export async function revisionOf(id: string, kind: GKind | 'file' | null | undefined, token: string, d: Deps): Promise<string> {
  const e = encodeURIComponent(id);
  if (kind === 'doc') return (await gfetch<{ revisionId?: string }>(`${DOCS}/${e}?fields=revisionId`, token, d)).revisionId ?? (await readDocFile(id, token, d)).rev;
  if (kind === 'slides') return (await gfetch<{ revisionId?: string }>(`${SLIDES}/${e}?fields=revisionId`, token, d)).revisionId ?? (await readSlidesFile(id, token, d)).rev;
  return (await readGoogle(id, kind, token, d)).rev;
}

