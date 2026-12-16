/*
 * Downloads a file from a public web address, for "upload from an address" in the media library.
 * The server is the one fetching, so it must never be steered at itself or its private network: every address the
 * name resolves to is checked at the moment of connecting (so a name cannot change its answer between a check and
 * the connection), IP addresses written directly are checked too, redirects are followed by hand and checked again,
 * only the standard ports are allowed, and the size and time are limited.
 */
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { HttpError } from './security.js';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
])
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
])
  blocked.addSubnet(net, bits, 'ipv6');

/** True for loopback, private, link-local and other addresses that are not on the public internet. */
export function isPrivateAddress(ip) {
  const family = isIP(ip);
  if (!family) return true;
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return isPrivateAddress(mapped[1]);
    return blocked.check(ip, 'ipv6');
  }
  return blocked.check(ip, 'ipv4');
}

const refuse = () => new HttpError(400, 'That address is not on the public internet');

function checkedLookup(allowPrivate) {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      if (!allowPrivate && addresses.some((a) => isPrivateAddress(a.address))) return callback(refuse());
      if (options?.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function getOnce(u, { maxBytes, deadline, allowPrivate }) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(
      u,
      {
        lookup: checkedLookup(allowPrivate),
        headers: {
          accept: 'image/*,application/pdf;q=0.9,video/mp4;q=0.8,video/webm;q=0.8,text/plain;q=0.7,text/csv;q=0.7,text/markdown;q=0.7',
          'user-agent': 'contentment-media/1',
        },
        timeout: Math.max(1, deadline - Date.now()),
      },
      (res) => {
        const { statusCode = 0, headers } = res;
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          res.resume();
          return resolve({ redirect: new URL(headers.location, u) });
        }
        if (statusCode !== 200) {
          res.resume();
          return reject(new HttpError(400, `The address answered ${statusCode}`));
        }
        if (Number(headers['content-length']) > maxBytes) {
          res.destroy();
          return reject(new HttpError(413, 'That file is too large'));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new HttpError(413, 'That file is too large'));
          } else chunks.push(c);
        });
        res.on('end', () => resolve({ body: Buffer.concat(chunks), finalUrl: u }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new HttpError(400, 'The address took too long to answer')));
    req.on('error', (e) => reject(e instanceof HttpError ? e : new HttpError(400, 'The address could not be reached')));
  });
}

function checkUrl(raw, allowPrivate) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    throw new HttpError(400, 'That is not a web address');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, 'Only http and https addresses can be used');
  if (u.username || u.password) throw new HttpError(400, 'The address must not contain a password');
  if (u.port && !['80', '443'].includes(u.port) && !allowPrivate) throw new HttpError(400, 'Only the standard web ports can be used');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && (isIP(host) ? isPrivateAddress(host) : host === 'localhost' || host.endsWith('.localhost'))) throw refuse();
  return u;
}

/**
 * GETs a public address. Returns { body, finalUrl }.
 * allowPrivate is for tests against a local server only; it is never set from a request.
 */
export async function fetchPublic(raw, { maxBytes, timeoutMs = 15000, allowPrivate = false } = {}) {
  const deadline = Date.now() + timeoutMs;
  let u = checkUrl(raw, allowPrivate);
  for (let hop = 0; hop < 4; hop++) {
    const r = await getOnce(u, { maxBytes, deadline, allowPrivate });
    if (!r.redirect) return r;
    u = checkUrl(r.redirect.href, allowPrivate);
  }
  throw new HttpError(400, 'The address redirected too many times');
}
