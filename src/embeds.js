/*
 * Embeds for the embed section block: a page address from an allow-listed provider (a YouTube video, a Spotify
 * playlist…) becomes that provider's own player address, worked out here from the address alone, without asking
 * the provider anything. Anything else is refused. Players are shown in a sandboxed iframe.
 */
const ID = /^[\w-]{1,64}$/;

const PROVIDERS = [
  {
    name: 'youtube',
    label: 'YouTube',
    ratio: '16 / 9',
    match(u) {
      let id;
      if (u.hostname === 'youtu.be') id = u.pathname.slice(1);
      else if (/^(www\.|m\.)?youtube(-nocookie)?\.com$/.test(u.hostname))
        id = u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1];
      return id && ID.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    },
  },
  {
    name: 'vimeo',
    label: 'Vimeo',
    ratio: '16 / 9',
    match(u) {
      const id = /^(www\.|player\.)?vimeo\.com$/.test(u.hostname) && u.pathname.match(/^\/(?:video\/)?(\d{1,20})(?:\/([0-9a-f]{1,20}))?/);
      return id ? `https://player.vimeo.com/video/${id[1]}${id[2] ? `?h=${id[2]}` : ''}` : null;
    },
  },
  {
    name: 'spotify',
    label: 'Spotify',
    height: 352,
    match(u) {
      const m =
        u.hostname === 'open.spotify.com' &&
        u.pathname.match(/^\/(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{10,40})/);
      return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null;
    },
  },
  {
    name: 'soundcloud',
    label: 'SoundCloud',
    height: 166,
    match(u) {
      if (u.hostname !== 'soundcloud.com' || !/^\/[\w-]+\/[\w-]+(\/[\w-]+)?\/?$/.test(u.pathname)) return null;
      return `https://w.soundcloud.com/player/?url=${encodeURIComponent(`https://soundcloud.com${u.pathname}`)}`;
    },
  },
  {
    name: 'maps',
    label: 'Google Maps',
    ratio: '4 / 3',
    match(u) {
      // Only the address from Share → Embed a map, which is made for this.
      return u.hostname === 'www.google.com' && u.pathname.startsWith('/maps/embed') ? u.href : null;
    },
  },
  {
    name: 'loom',
    label: 'Loom',
    ratio: '16 / 9',
    match(u) {
      const id = u.hostname === 'www.loom.com' && u.pathname.match(/^\/(?:share|embed)\/([0-9a-f]{20,40})/)?.[1];
      return id ? `https://www.loom.com/embed/${id}` : null;
    },
  },
];

export const EMBED_PROVIDERS = PROVIDERS.map((p) => p.label);

/** The player for a page address: { provider, src, ratio?, height? }, or null when it is not one we embed. */
export function embedFor(address) {
  let u;
  try {
    u = new URL(String(address).trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  for (const p of PROVIDERS) {
    const src = p.match(u);
    if (src) return { provider: p.name, src, ...(p.ratio && { ratio: p.ratio }), ...(p.height && { height: p.height }) };
  }
  return null;
}

/** The iframe for a stored embed block. Nothing in it comes from the editor unescaped. */
export const EMBED_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups';
