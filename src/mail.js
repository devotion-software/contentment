/*
 * Sending email: sign-in codes and password reset links. The mail option is one of
 *   { send({ to, subject, text }) }           your own function (any provider)
 *   { resend: { apiKey }, from }               Resend's API (https://resend.com)
 *   { smtp: 'smtps://user:pass@host' | { host, port, secure, user, pass }, from }   any SMTP server, through nodemailer
 * Keys and passwords belong in environment variables (mailFromEnv), never in code.
 */
const FROM = /^(?:[^<>\r\n]{1,100} )?<?[^\s@<>]+@[^\s@<>]+>?$/;

let nodemailer;
const loadNodemailer = () =>
  (nodemailer ??= import('nodemailer')
    .then((m) => m.default ?? m)
    .catch(() => {
      throw new Error('mail.smtp needs the "nodemailer" package: npm install nodemailer');
    }));

/** Checks the mail option and returns { send, kind }, or null without one. Nothing is sent or connected here. */
export function defineMail(option, origin) {
  if (option == null || option === false) return null;
  if (typeof option !== 'object') throw new TypeError('mail must be an object');
  if (!origin) throw new TypeError('mail needs the origin option (your public address, used in links)');
  if (typeof option.send === 'function') return { send: (m) => option.send(m), kind: 'custom' };
  const from = option.from;
  if (typeof from !== 'string' || !FROM.test(from)) throw new TypeError('mail.from must be the sender, such as "Site <cms@example.com>"');
  if (option.resend) {
    const key = option.resend.apiKey;
    if (typeof key !== 'string' || !/^re_\w{8,}$/.test(key)) throw new TypeError('mail.resend.apiKey must be a Resend API key (re_…)');
    return {
      kind: 'resend',
      async send({ to, subject, text }) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ from, to: [to], subject, text }),
          signal: AbortSignal.timeout(15000),
        });
        // The answer's text can echo what was sent: only the status is reported.
        if (!res.ok) throw new Error(`Resend answered ${res.status}`);
      },
    };
  }
  if (option.smtp) {
    const smtp = option.smtp;
    let settings;
    if (typeof smtp === 'string') {
      if (!/^smtps?:\/\//.test(smtp))
        throw new TypeError('mail.smtp must be an smtp:// or smtps:// address, or { host, port, user, pass }');
      settings = smtp;
    } else if (typeof smtp === 'object' && typeof smtp.host === 'string') {
      const port = smtp.port ?? (smtp.secure === false ? 587 : 465);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('mail.smtp.port must be a port number');
      settings = {
        host: smtp.host,
        port,
        secure: smtp.secure ?? port === 465,
        // Never fall back to an unencrypted connection when the server offers encryption.
        requireTLS: smtp.secure === false ? smtp.requireTLS !== false : undefined,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      };
    } else throw new TypeError('mail.smtp must be an smtp:// or smtps:// address, or { host, port, user, pass }');
    let transport;
    return {
      kind: 'smtp',
      async send({ to, subject, text }) {
        transport ??= (await loadNodemailer()).createTransport(settings);
        await transport.sendMail({ from, to, subject, text });
      },
    };
  }
  throw new TypeError('mail needs a send function, resend: { apiKey } or smtp settings');
}

/**
 * The mail option from environment variables: CONTENTMENT_MAIL_FROM with CONTENTMENT_RESEND_API_KEY or
 * CONTENTMENT_SMTP_URL. Undefined when neither is set.
 */
export function mailFromEnv(env = process.env) {
  const from = env.CONTENTMENT_MAIL_FROM;
  if (env.CONTENTMENT_RESEND_API_KEY) return { from, resend: { apiKey: env.CONTENTMENT_RESEND_API_KEY } };
  if (env.CONTENTMENT_SMTP_URL) return { from, smtp: env.CONTENTMENT_SMTP_URL };
  return undefined;
}
