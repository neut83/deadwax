// Deadwax · MusicBrainz en Cover Art Archive, plus het herkennen van gedeelde links.
const BASE = 'https://musicbrainz.org/ws/2/';
const VARIOUS = '89ad4ac3-39f7-470e-963a-56509c546377';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let next = 0;

async function mb(path) {
  const now = Date.now(); const wait = Math.max(0, next - now); next = now + wait + 1100; // max. ±1 verzoek per seconde
  if (wait) await sleep(wait);
  const r = await fetch(BASE + path + (path.includes('?') ? '&' : '?') + 'fmt=json');
  if (r.status === 503) { await sleep(1500); return mb(path); }
  if (!r.ok) throw new Error('MusicBrainz gaf fout ' + r.status);
  return r.json();
}

export const coverUrl = (mbid, size = 500) => `https://coverartarchive.org/release-group/${mbid}/front-${size}`;
const creditName = ac => (ac || []).map(c => c.name + (c.joinphrase || '')).join('');
const esc = s => s.replace(/([+\-!(){}\[\]^"~*?:\\\/]|&&|\|\|)/g, '\\$1');

export async function searchAlbums(q) {
  q = q.trim(); if (!q) return [];
  let query;
  const parts = q.split(/\s+[-–]\s+/);
  if (parts.length === 2) query = `artist:(${esc(parts[0])}) AND releasegroup:(${esc(parts[1])})`;
  else query = q.split(/\s+/).map(t => `(releasegroup:${esc(t)} OR artist:${esc(t)})`).join(' AND ');
  const j = await mb(`release-group?query=${encodeURIComponent(query)}&limit=20`);
  return (j['release-groups'] || [])
    .filter(rg => !rg['primary-type'] || ['Album', 'EP'].includes(rg['primary-type']))
    .map(rg => {
      const ac = rg['artist-credit'] || [];
      const various = ac[0]?.artist?.id === VARIOUS;
      return {
        mbid: rg.id, title: rg.title, artist: various ? 'Various Artists' : creditName(ac),
        artistId: ac[0]?.artist?.id || null, year: Number((rg['first-release-date'] || '').slice(0, 4)) || null,
        type: [rg['primary-type'], ...(rg['secondary-types'] || [])].filter(Boolean).join(' · '),
        is_compilation: various || (rg['secondary-types'] || []).includes('Compilation'),
      };
    });
}

// Haalt label, land en genres op bij een gekozen zoekresultaat. Duurt ±3 s door de limiet van MusicBrainz.
export async function albumDetails(r) {
  const out = { label: null, country: null, genres: [] };
  try {
    const rg = await mb(`release-group/${r.mbid}?inc=genres+tags+releases`);
    out.genres = [...(rg.genres || [])].sort((a, b) => b.count - a.count).map(g => g.name).slice(0, 5);
    if (!out.genres.length) out.genres = [...(rg.tags || [])].sort((a, b) => b.count - a.count).map(g => g.name).slice(0, 3);
    const rels = (rg.releases || []).filter(x => x.status === 'Official').sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    if (rels[0]) {
      const rel = await mb(`release/${rels[0].id}?inc=labels`);
      out.label = rel['label-info']?.find(li => li.label && li.label.name !== '[no label]')?.label.name || null;
    }
    if (r.artistId && r.artistId !== VARIOUS) {
      const a = await mb(`artist/${r.artistId}`);
      out.country = a.country || a.area?.['iso-3166-1-codes']?.[0] || null;
    }
  } catch (e) { console.warn(e); }
  return out;
}

// Herkent links van streamingdiensten en maakt er een zoekterm van.
export function parseLink(text) {
  const m = (text || '').match(/https?:\/\/\S+/); if (!m) return null;
  const url = m[0].replace(/[)\].,]+$/, '');
  const rest = text.replace(m[0], '').replace(/\s+/g, ' ').trim();
  let service = null, hint = '';
  try {
    const u = new URL(url); const p = u.pathname.split('/').filter(Boolean);
    if (/spotify\.com$/.test(u.hostname)) service = 'spotify_url';
    else if (/qobuz\.com$/.test(u.hostname)) { service = 'qobuz_url'; const i = p.indexOf('album'); if (i >= 0 && p[i + 2]) hint = p[i + 1]; }
    else if (/tidal\.com$/.test(u.hostname)) service = 'tidal_url';
    else if (/music\.apple\.com$/.test(u.hostname)) { service = 'apple_music_url'; const i = p.indexOf('album'); if (i >= 0 && p[i + 2]) hint = p[i + 1]; }
    hint = decodeURIComponent(hint).replace(/[-_]+/g, ' ');
  } catch { return null; }
  return { url, service, query: rest.replace(/^(listen to|luister naar)\s+/i, '').replace(/\s+(on|op)\s+(spotify|qobuz|tidal|apple music).*$/i, '') || hint };
}

export async function spotifyTitle(url) {
  try { const r = await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(url)); if (r.ok) return (await r.json()).title || ''; } catch {}
  return '';
}

// Koppelt een MusicBrainz-genre aan een of meer hoofdgenres (id's 1–15).
const RULES = [
  [/metal|hardcore|grindcore|djent|sludge|doom|deathcore|metalcore/, [3]], [/punk|emo|screamo/, [4]],
  [/hip ?hop|rap|trap|grime/, [5]], [/r&b|rnb|soul|funk|neo soul|motown/, [6]],
  [/electro|techno|house|ambient|idm|trance|drum and bass|dubstep|synth|downtempo|trip hop|edm|electronica/, [7]],
  [/jazz|bebop|swing/, [8]], [/blues/, [9]], [/country|americana|bluegrass|alt-country/, [10]],
  [/folk|singer-songwriter|acoustic/, [11]], [/reggae|dub|ska|dancehall/, [12]],
  [/afro|latin|world|bossa|flamenco|fado|k-pop|j-pop|cumbia|highlife/, [13]],
  [/classical|baroque|opera|orchestral|chamber|minimalism|modern classical/, [14]], [/soundtrack|score|film/, [15]],
  [/rock|grunge|shoegaze|post-rock|stoner|psychedelic|garage/, [2]], [/pop/, [1]],
];
export function guessMains(name) {
  const n = name.toLowerCase();
  for (const [re, m] of RULES) if (re.test(n)) return m;
  return [];
}
