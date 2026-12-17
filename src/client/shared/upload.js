// Uploading files, with a progress bar: to the media library, or straight to the bucket where the site allows it.
import { api, csrf } from './api.js';
import { BASE } from './env.js';
import { el, root } from './ui.js';

/**
 * Sends a file and reports how much has gone (0 to 1). fetch cannot tell, so this uses XMLHttpRequest.
 * Resolves to { status, text }.
 */
export function sendFile(url, { method = 'POST', headers = {}, body, onProgress }) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = () => reject(new Error('The upload was interrupted. Check your connection and try again'));
    x.send(body);
  });
}

/** A card in the corner showing a file's upload, with a bar that fills as it goes. */
export function uploadProgress(name) {
  progressStyle();
  const bar = el('span', { className: 'fill' });
  const label = el('span', { className: 'what', textContent: `Uploading ${name}` });
  const pct = el('span', { className: 'pct', textContent: '0%' });
  const card = el(
    'div',
    { className: 'upload-card', role: 'status' },
    el('div', { className: 'line' }, label, pct),
    el('span', { className: 'track' }, bar),
  );
  card.setAttribute('aria-live', 'polite');
  uploads().append(card);
  return {
    set(f) {
      const n = Math.round(Math.max(0, Math.min(1, f)) * 100);
      bar.style.width = `${n}%`;
      pct.textContent = n === 100 ? 'Checking…' : `${n}%`;
    },
    done() {
      card.remove();
    },
  };
}
export let uploadBox;
export const uploads = () => {
  if (!uploadBox?.isConnected) {
    uploadBox = el('div', { className: 'uploads' });
    root().append(uploadBox);
  }
  return uploadBox;
};
export let progressStyled = false;
export function progressStyle() {
  if (progressStyled) return;
  progressStyled = true;
  root().append(
    el('style', {
      textContent: `
      .uploads { position: fixed; z-index: 2147483001; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; width: min(320px, 90vw); }
      .upload-card { padding: 10px 12px; border-radius: 10px; background: #1a1d23; color: #fff; font: 13px/1.3 system-ui, sans-serif; box-shadow: 0 12px 34px #0005; }
      .upload-card .line { display: flex; gap: 8px; justify-content: space-between; margin-bottom: 7px; }
      .upload-card .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .upload-card .pct { flex: none; color: #b8c0cc; font-variant-numeric: tabular-nums; }
      .upload-card .track { display: block; height: 5px; border-radius: 3px; background: #ffffff2e; overflow: hidden; }
      .upload-card .fill { display: block; height: 100%; width: 0; background: #7ee2b0; transition: width .15s; }`,
    }),
  );
}

/** Sends a file to the API (POST or PUT), with a progress card. Resolves to the response's JSON. */
export async function apiUpload(path, file, method = 'POST') {
  const shown = uploadProgress(file.name);
  try {
    const res = await sendFile(BASE + '/api' + path, {
      method,
      headers: csrf ? { 'x-csrf-token': csrf } : {},
      body: file,
      onProgress: shown.set,
    });
    let data = {};
    try {
      data = JSON.parse(res.text);
    } catch {
      /* not JSON: reported below */
    }
    if (res.status < 200 || res.status >= 300) throw Object.assign(new Error(data.error || 'Upload failed'), { status: res.status });
    return data;
  } finally {
    shown.done();
  }
}

export let direct;
export async function upload(file) {
  direct ??= !!(await api('/me')).direct;
  if (!direct) return apiUpload('/media?name=' + encodeURIComponent(file.name), file);
  // The browser sends the file straight to the bucket, then the server checks and files it.
  const shown = uploadProgress(file.name);
  try {
    const t = await api('/media/direct', { method: 'POST', body: { name: file.name, size: file.size } });
    const put = await sendFile(t.url, { method: 'PUT', headers: t.headers, body: file, onProgress: shown.set });
    if (put.status < 200 || put.status >= 300)
      throw new Error('The storage service refused the upload. Its CORS settings may need to allow this site');
    shown.set(1);
    return await api('/media/direct/' + t.id + '/finish', { method: 'POST', body: {} });
  } finally {
    shown.done();
  }
}
