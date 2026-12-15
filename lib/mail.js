const nodemailer = require('nodemailer');
const t = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587,
  secure: +process.env.SMTP_PORT === 465,
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
}) : null;
exports.send = async (to, subject, html) => {
  if (!t) { console.log(`\n[MAIL → ${to}] ${subject}\n${html.replace(/<[^>]+>/g, ' ')}\n`); return; }
  await t.sendMail({ from: process.env.MAIL_FROM, to, subject, html });
};
