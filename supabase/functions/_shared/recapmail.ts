/** The end-of-week email: the recap's fire and the week in two words. Class names and grades stay in the app. */
import { HEAT, recapWords, type WeekFacts } from './core/recap.ts';

const SITE = 'https://inklein.app';
const FACE = "'Barlow Condensed','Arial Narrow',Impact,Arial,sans-serif", TEXT = "Inter,-apple-system,'Segoe UI',Arial,sans-serif";
const INK = ['#ffb25c', '#ff7a2f', '#ff4326'];

export function recapMail(w: WeekFacts): { subject: string; html: string; text: string } {
  const { title, body } = recapWords(w), n = (x: number) => `${x} due`;
  const half = (label: string, heat: 0 | 1 | 2, due: number) => `<td width="50%" valign="top" style="padding:22px 24px;font-family:${TEXT};color:#c9c2be;font-size:14px">${label}<br>
<span style="font:800 60px/1 ${FACE};color:${due ? INK[heat] : '#8f8782'};text-transform:uppercase">${due ? HEAT[heat] : 'Free'}</span><br>${n(due)}</td>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><title>${title}</title></head>
<body style="margin:0;background:#000000">
<div style="display:none;max-height:0;overflow:hidden">${body}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#000000"><tr><td align="center" style="padding:0 0 32px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#000000">
<tr><td colspan="2" style="padding:28px 24px 0"><img src="${SITE}/media/recap/wordmark.png" width="112" alt="Inklein" style="display:block;border:0"></td></tr>
<tr><td colspan="2" style="padding:26px 24px 0;font:800 58px/.95 ${FACE};color:#ffffff;text-transform:uppercase">${title.replace(/ 🔥$/, '')}</td></tr>
<tr><td colspan="2" style="padding:12px 24px 0;font:400 16px/1.5 ${TEXT};color:#f4f2f1">${w.finished ? `You finished <b>${w.finished} ${w.finished === 1 ? 'thing' : 'things'}</b>.` : 'Here is how it looks from here.'}</td></tr>
<tr><td colspan="2" style="padding:0"><img src="${SITE}/media/recap/fire.gif" width="600" alt="" style="display:block;border:0;width:100%;height:auto"></td></tr>
<tr>${half('This week', w.heat, w.due)}${half('Next week', w.nextHeat, w.nextDue)}</tr>
<tr><td colspan="2" style="padding:8px 24px 34px"><a href="${SITE}/#/recap/play" style="display:inline-block;padding:15px 26px;background:#9e1631;color:#ffffff;font:700 16px/1 ${TEXT};text-decoration:none;border-radius:4px">Watch your week</a></td></tr>
<tr><td colspan="2" style="padding:18px 24px 26px;border-top:1px solid #2a2625;font:400 12px/1.6 ${TEXT};color:#8f8782">You asked for this in Inklein. Turn it off in <a href="${SITE}/#/settings/notifications" style="color:#c9c2be">Settings, Notifications</a>.</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${title}\n\n${body}\n\nWatch your week: ${SITE}/#/recap/play\n\nTurn this off in Settings, Notifications: ${SITE}/#/settings/notifications`;
  return { subject: title, html, text };
}
