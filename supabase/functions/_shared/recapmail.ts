/** The Monday morning email: both weeks' shapes and how heavy each is. Class names and grades stay in the app. */
import { HEAT, type WeekFacts } from './core/recap.ts';

const SITE = 'https://inklein.app';
const FACE = "'Barlow Condensed','Arial Narrow',Impact,Arial,sans-serif", TEXT = "Inter,-apple-system,'Segoe UI',Arial,sans-serif";

export function recapMail(w: WeekFacts, stop: string): { subject: string; html: string; text: string } {
  const n = (x: number) => `${x} due`, things = (x: number) => `${x} ${x === 1 ? 'thing' : 'things'}`;
  const title = w.nextDue ? `Your week: ${HEAT[w.nextHeat].toLowerCase()}, ${things(w.nextDue)} due` : 'Your week: nothing due so far';
  const body = w.finished ? `You finished ${things(w.finished)} last week.` : 'Here is how it looks.';
  // Tables, because mail apps draw little else: seven bars, each with a cap, as in the app.
  const H = 104, bars = (days: number[], stem: string) => { const top = Math.max(...days, 1); return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0 6px"><tr>${days.map((m, i) => {
    const h = Math.round(m / top * H), block = (px: number, color: string) => `<div style="width:15px;height:${px}px;line-height:${px}px;font-size:1px;background:${color}">&nbsp;</div>`;
    return `<td valign="bottom" height="${H + 40}" style="padding-right:6px;font:600 12px/1 ${TEXT};color:#a39c98">${block(14, m ? '#c4213f' : '#3b3635')}${m ? `<div style="height:4px;line-height:4px;font-size:1px">&nbsp;</div>${block(Math.max(3, h), m === top ? '#ffffff' : stem)}` : ''}<div style="padding-top:8px">${'MTWTFSS'[i]}</div></td>`; }).join('')}</tr></table>`; };
  const half = (label: string, heat: 0 | 1 | 2, due: number, days: number[]) => `<td width="50%" valign="top" style="padding:26px 0 0 24px;font-family:${TEXT};color:#c9c2be;font-size:14px">${label}<br>
<span style="font:800 52px/1 ${FACE};color:#ffffff;text-transform:uppercase">${due ? HEAT[heat] : 'Clear'}</span><br>${n(due)}${bars(days, '#57504f')}</td>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><title>${title}</title></head>
<body style="margin:0;background:#000000">
<div style="display:none;max-height:0;overflow:hidden">${body}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#000000"><tr><td align="center" style="padding:0 0 32px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#000000">
<tr><td colspan="2" style="padding:22px 24px;background:#9e1631"><img src="${SITE}/media/recap/wordmark.png" width="112" alt="Inklein" style="display:block;border:0"></td></tr>
<tr><td colspan="2" style="padding:26px 24px 0;font:800 50px/.98 ${FACE};color:#ffffff;text-transform:uppercase">Your week</td></tr>
<tr><td colspan="2" style="padding:12px 24px 0;font:400 16px/1.5 ${TEXT};color:#f4f2f1">${body}</td></tr>
<tr>${half('This week', w.nextHeat, w.nextDue, w.nextDays)}${half('Last week', w.heat, w.due, w.days)}</tr>
<tr><td colspan="2" style="padding:22px 24px 34px"><a href="${SITE}/#/recap/play" style="display:inline-block;padding:15px 26px;background:#9e1631;color:#ffffff;font:700 16px/1 ${TEXT};text-decoration:none;border-radius:4px">Watch your week</a></td></tr>
<tr><td colspan="2" style="padding:18px 24px 26px;border-top:1px solid #2a2625;font:400 12px/1.6 ${TEXT};color:#8f8782">You get this on Mondays because you use Inklein. <a href="${stop}" style="color:#c9c2be">Unsubscribe</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${title}\n\n${body}\n\nWatch your week: ${SITE}/#/recap/play\n\nStop this email: ${stop}`;
  return { subject: title, html, text };
}
