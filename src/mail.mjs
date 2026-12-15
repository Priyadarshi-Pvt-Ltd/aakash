// Shared layout for every Resend email. CSS stays inline for email clients.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOOK_COVER_VERSION = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets/img/book-cover.jpg'))).digest('hex').slice(0, 8);

export const escHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const mailButton = (url, label) => `<p style="margin:24px 0"><a href="${escHtml(url)}" style="display:inline-block;background-color:#F2B35B;border:1px solid #F2B35B;border-radius:24px;color:#12141C;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;padding:12px 20px;text-decoration:none">${escHtml(label)}</a></p>`;

const plainHtml = text => escHtml(text).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');

export function renderMail({ origin, host, name, book, subject, text, bodyHtml }) {
  const home = escHtml(origin), author = escHtml(name), title = escHtml(book);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(subject)}</title></head>
<body bgcolor="#12141C" style="margin:0;background-color:#12141C;color:#EDEAE3">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#12141C"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#1B1E29" style="max-width:600px;border:1px solid #3A3F52;border-top:3px solid #F2B35B;border-radius:12px;text-align:left">
<tr><td style="padding:24px 24px 16px;font-family:Georgia,serif;font-size:19px"><a href="${home}/" style="color:#F2B35B;text-decoration:none">${author}</a></td></tr>
<tr><td style="padding:0 24px 22px;color:#EDEAE3;font-family:Arial,sans-serif;font-size:16px;line-height:1.6;overflow-wrap:anywhere"><h1 style="margin:0 0 18px;color:#EDEAE3;font-family:Georgia,serif;font-size:29px;line-height:1.2;font-weight:normal">${escHtml(subject)}</h1>${bodyHtml ?? plainHtml(text)}</td></tr>
<tr><td style="padding:0 24px 24px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #3A3F52"><tr>
<td width="58" valign="top" style="padding-top:20px"><img src="${home}/assets/img/email-signature.jpg" width="48" height="48" alt="" style="display:block;border:0;border-radius:24px"></td>
<td valign="middle" style="padding:20px 8px 0 0;color:#EDEAE3;font-family:Arial,sans-serif;font-size:14px;line-height:1.55"><strong style="font-family:Georgia,serif;font-size:17px">${author}</strong><br>Author of <em>${title}</em><br><a href="${home}/" style="color:#F2B35B">${escHtml(host)}</a></td>
<td width="42" valign="top" align="right" style="padding-top:20px"><a href="${home}/book"><img src="${home}/assets/img/book-cover.jpg?v=${BOOK_COVER_VERSION}" width="40" height="60" alt="The book" style="display:block;border:0"></a></td>
</tr></table></td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
