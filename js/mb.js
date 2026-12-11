// Deadwax · MusicBrainz en Cover Art Archive, plus het herkennen van gedeelde links en teksten.
const BASE = 'https://musicbrainz.org/ws/2/';
const VARIOUS = '89ad4ac3-39f7-470e-963a-56509c546377';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let next = 0;

async function mb(path, tries = 0) {
  const now = Date.now(); const wait = Math.max(0, next - now); next = now + wait + 1050; // ±1 verzoek per seconde
  if (wait) await sleep(wait);
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 9000);
  let r;
  try { r = await fetch(BASE + path + (path.includes('?') ? '&' : '?') + 'fmt=json', { signal: ctl.signal }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'MusicBrainz reageert niet' : 'Geen verbinding met MusicBrainz'); }
  finally { clearTimeout(to); }
  if ((r.status === 503 || r.status === 429) && tries < 2) { await sleep(1500); return mb(path, tries + 1); }
  if (!r.ok) throw new Error('MusicBrainz gaf fout ' + r.status);
  return r.json();
}

export const coverUrl = (mbid, size = 500) => `https://coverartarchive.org/release-group/${mbid}/front-${size}`;
const creditName = ac => (ac || []).map(c => c.name + (c.joinphrase || '')).join('');
const lq = s => String(s).replace(/([+\-!(){}\[\]^"~*?:\\\/]|&&|\|\|)/g, '\\$1').trim();
const words = s => lq(s).split(/\s+/).filter(Boolean);

function mapRg(rg) {
  const ac = rg['artist-credit'] || []; const various = ac[0]?.artist?.id === VARIOUS;
  return {
    mbid: rg.id, title: rg.title, artist: various ? 'Various Artists' : creditName(ac),
    artistId: ac[0]?.artist?.id || null, year: Number((rg['first-release-date'] || '').slice(0, 4)) || null,
    type: [rg['primary-type'], ...(rg['secondary-types'] || [])].filter(Boolean).join(' · '),
    is_compilation: various || (rg['secondary-types'] || []).includes('Compilation'),
  };
}
async function run(query) {
  const j = await mb(`release-group?query=${encodeURIComponent(query)}&limit=20`);
  return (j['release-groups'] || []).filter(rg => !rg['primary-type'] || ['Album', 'EP'].includes(rg['primary-type'])).map(mapRg);
}

// q is vrije tekst, of { artist, title } uit een gedeelde tekst. Probeert zo nodig een ruimere zoekopdracht.
export async function searchAlbums(q) {
  const tries = [];
  if (typeof q === 'object') {
    const { artist, title } = q;
    if (artist && title) tries.push(`artist:(${lq(artist)}) AND releasegroup:(${lq(title)})`, `artist:(${lq(title)}) AND releasegroup:(${lq(artist)})`);
    q = [title, artist].filter(Boolean).join(' ');
  } else {
    q = String(q).trim(); if (!q) return [];
    const parts = q.split(/\s+[-–]\s+/);
    if (parts.length === 2) tries.push(`artist:(${lq(parts[0])}) AND releasegroup:(${lq(parts[1])})`, `artist:(${lq(parts[1])}) AND releasegroup:(${lq(parts[0])})`);
  }
  const w = words(q.replace(/\s+[-–]\s+/g, ' '));
  if (w.length) {
    tries.push(w.map(t => `(releasegroup:${t} OR artist:${t})`).join(' AND '));
    tries.push(w.map(t => `releasegroup:${t} OR artist:${t}`).join(' OR '));
  }
  for (const t of tries) { const res = await run(t); if (res.length) return res; }
  return [];
}

// Streaminglinks uit de url-relaties van MusicBrainz
const LINK_HOSTS = [[/(^|\.)qobuz\.com$/, 'qobuz_url'], [/(^|\.)spotify\.com$/, 'spotify_url'], [/(^|\.)tidal\.com$/, 'tidal_url'], [/music\.apple\.com$/, 'apple_music_url']];
function linksFrom(rels, out = {}) {
  for (const r of rels || []) {
    const u = r.url?.resource; if (!u || !/^https:/i.test(u)) continue;
    try { const h = new URL(u).hostname; for (const [re, f] of LINK_HOSTS) if (re.test(h) && !out[f] && /album|release/i.test(u)) out[f] = u; } catch {}
  }
  return out;
}

// Alles wat MusicBrainz over een album weet: naam, artiest, jaar, label, land, genres en streaminglinks.
// Mag deels mislukken: wat niet lukt, blijft leeg.
export async function albumDetails(r) {
  const out = { title: null, artist: null, year: null, label: null, country: null, genres: [], links: {} };
  try {
    const rg = await mb(`release-group/${r.mbid}?inc=genres+tags+releases+artist-credits+url-rels`);
    out.title = rg.title || null;
    const ac = rg['artist-credit'] || [];
    out.artist = ac[0]?.artist?.id === VARIOUS ? 'Various Artists' : (creditName(ac) || null);
    out.year = Number((rg['first-release-date'] || '').slice(0, 4)) || null;
    out.genres = [...(rg.genres || [])].sort((a, b) => b.count - a.count).map(g => g.name).slice(0, 5);
    if (!out.genres.length) out.genres = [...(rg.tags || [])].sort((a, b) => b.count - a.count).map(g => g.name).slice(0, 3);
    linksFrom(rg.relations, out.links);
    const artistId = r.artistId || ac[0]?.artist?.id;
    if (artistId && artistId !== VARIOUS) {
      const a = await mb(`artist/${artistId}`);
      out.country = a.country || a.area?.['iso-3166-1-codes']?.[0] || null;
    }
    const rels = (rg.releases || []).filter(x => x.status === 'Official').sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    for (const r0 of rels.slice(0, 2)) {
      const rel = await mb(`release/${r0.id}?inc=labels+url-rels`);
      if (!out.label) out.label = rel['label-info']?.find(li => li.label && li.label.name !== '[no label]')?.label.name || null;
      linksFrom(rel.relations, out.links);
      if (out.label && out.links.qobuz_url) break;
    }
  } catch (e) {
    // Geen verbinding of MusicBrainz is te druk: doorgeven, zodat een ronde kan pauzeren in plaats van 'niets gevonden' te melden
    if (/verbinding|reageert niet|fout (503|429)/.test(String(e.message))) throw e;
    console.warn(e);
  }
  return out;
}

// Gedeelde tekst of geplakte link → { url, service, query, artist, title }
export function parseShared(text) {
  text = String(text || '').trim(); if (!text) return null;
  const m = text.match(/https?:\/\/\S+/);
  let url = null, service = null, hint = '';
  if (m) {
    url = m[0].replace(/[)\].,]+$/, '');
    try {
      const u = new URL(url); const p = u.pathname.split('/').filter(Boolean);
      if (/(^|\.)spotify\.com$/.test(u.hostname)) service = 'spotify_url';
      else if (/(^|\.)qobuz\.com$/.test(u.hostname)) { service = 'qobuz_url'; const i = p.indexOf('album'); if (i >= 0 && p[i + 2]) hint = p[i + 1]; }
      else if (/(^|\.)tidal\.com$/.test(u.hostname)) service = 'tidal_url';
      else if (/music\.apple\.com$/.test(u.hostname)) { service = 'apple_music_url'; const i = p.indexOf('album'); if (i >= 0 && p[i + 2]) hint = p[i + 1]; }
      hint = decodeURIComponent(hint).replace(/[-_]+/g, ' ').trim();
    } catch { url = null; }
    if (url && !/^https:/i.test(url)) url = null;
  }
  let rest = (m ? text.replace(m[0], '') : text).replace(/\s+/g, ' ').trim()
    .replace(/^(listen to|check out|luister naar|bekijk)\s+/i, '')
    .replace(/\s+(on|op)\s+(spotify|qobuz|tidal|apple music|deezer)\b.*$/i, '')
    .replace(/[“”"]/g, '').trim();
  let artist = '', title = '';
  const by = rest.match(/^(.+?)\s+(?:by|door)\s+(.+)$/i);
  if (by) { title = by[1].trim(); artist = by[2].trim(); }
  if (!url && !rest) return null;
  return { url, service, query: by ? null : (rest || hint), artist, title };
}

export async function spotifyTitle(url) {
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 6000);
    const r = await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(url), { signal: ctl.signal });
    if (r.ok) return (await r.json()).title || '';
  } catch {}
  return '';
}
