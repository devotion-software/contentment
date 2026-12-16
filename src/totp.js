/* Time-based one-time passwords (RFC 6238), with node:crypto only. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newSecret = () => base32(randomBytes(20));

export function base32(buf) {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}
function unbase32(text) {
  let bits = 0,
    value = 0;
  const out = [];
  for (const ch of text) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function code(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', unbase32(secret)).update(counter).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** The time step the code belongs to (checking one step either side for clock drift), or null. */
export function verify(secret, given, now = Date.now()) {
  const text = String(given).replace(/\s/g, '');
  if (!/^\d{6}$/.test(text)) return null;
  const base = Math.floor(now / 30000);
  let found = null;
  for (const step of [base - 1, base, base + 1]) {
    const a = Buffer.from(code(secret, step)),
      b = Buffer.from(text);
    if (timingSafeEqual(a, b)) found = step;
  }
  return found;
}

export const otpauth = (secret, account, issuer) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
