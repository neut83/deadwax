// Deadwax · app
import { makeDb, pickAlbumFields, COVER_PATH } from './db.js';
import { ic } from './icons.js';
import { searchAlbums, albumDetails, parseShared, spotifyTitle, coverUrl } from './mb.js';
import { genreName, genreKey, canonKey, mainFor as mainForIn, similar, guessMains } from './genres.js';
import { esc, $, isDesk, screen, sheet, dialog, confirmDialog, toast, closeTop, closeThen, overlayCount, onOverlaysClosed, errMsg, setSessionErrorHandler } from './ui.js';
import { VERSION, BUILD, BUILD_DATE, CHANGELOG } from './config.js';

const year = () => new Date().getFullYear();
const SERVICES = { qobuz: ['Qobuz', 'qobuz_url'], spotify: ['Spotify', 'spotify_url'], tidal: ['Tidal', 'tidal_url'], apple_music: ['Apple Music', 'apple_music_url'] };
const SEARCH_URL = {
  qobuz: q => `https://www.qobuz.com/nl-nl/search?q=${q}`, spotify: q => `https://open.spotify.com/search/${q}`,
  tidal: q => `https://listen.tidal.com/search?q=${q}`, apple_music: q => `https://music.apple.com/nl/search?term=${q}`,
};
const regionNames = (() => { try { return new Intl.DisplayNames(['nl'], { type: 'region' }); } catch { return null; } })();
const countryName = c => { if (!c) return ''; try { return regionNames?.of(c) || c; } catch { return c; } };
const COUNTRIES = (() => {
  const out = []; const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of A) for (const b of A) { const c = a + b; try { const n = regionNames?.of(c); if (n && n !== c && !/^(XA|XB|EU|EZ|UN|QO|ZZ)$/.test(c)) out.push([c, n]); } catch {} }
  return out;
})();
const collator = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });
const sortKey = s => String(s || '').replace(/^(the|de|het)\s+/i, '');
const n = (k, one, more) => `${k} ${k === 1 ? one : more}`;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canShareTarget = /Android/i.test(navigator.userAgent);

let db;
const mkFilters = () => ({ mains: new Set(), subs: new Set(), countries: new Set(), labels: new Set(), artists: new Set(), from: null, to: null, favOnly: false, comps: true, noCover: false });
const cloneFilters = f => ({ ...f, mains: new Set(f.mains), subs: new Set(f.subs), countries: new Set(f.countries), labels: new Set(f.labels), artists: new Set(f.artists) });
// In de demo krijgen alle sleutels een eigen voorvoegsel, zodat je echte instellingen niet worden geraakt
const DK = k => (new URLSearchParams(location.search).has('demo') ? 'demo-' : '') + k;
const readJSON = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return d; } };
const S = {
  albums: [], subgenres: [], mains: [], settings: { preferred_service: 'qobuz', year_end_reminder: true },
  tab: 'nieuw', loaded: false, lastSync: null, offline: false, importing: null,
  view: readJSON(DK('dw-view2'), { nieuw: 'list', collectie: 'list', favorieten: 'list' }),
  sort: readJSON(DK('dw-sort2'), { nieuw: 'recent', collectie: 'jaar', favorieten: 'genre' }),
  tabFilters: { nieuw: mkFilters(), collectie: mkFilters(), favorieten: mkFilters() },
  get filters() { return this.tabFilters[this.tab]; },
  ...(() => { const k = (new URLSearchParams(location.search).has('demo') ? 'demo-' : '') + 'dw-years2';
    try { const v = JSON.parse(localStorage.getItem(k)); if (v && Array.isArray(v.open)) return { openYears: new Set(v.open), knownYears: new Set(v.known || v.open) }; } catch {}
    return { openYears: new Set([year(), year() - 1]), knownYears: new Set() }; })(), tipSeen: localStorage.getItem(DK('dw-tip')) === '1',
};
const saveYears = () => { try { localStorage.setItem((new URLSearchParams(location.search).has('demo') ? 'demo-' : '') + 'dw-years2', JSON.stringify({ open: [...S.openYears], known: [...S.knownYears] })); } catch {} };
const saveViewPrefs = () => { localStorage.setItem(DK('dw-view2'), JSON.stringify(S.view)); localStorage.setItem(DK('dw-sort2'), JSON.stringify(S.sort)); };

// ───────────────────────── Genres
const subById = id => S.subgenres.find(s => s.id === id);
const mainById = id => S.mains.find(m => m.id === id);
const mainFor = name => mainForIn(S.mains, name);
// Een subgenre met de naam van een hoofdgenre (bv. "Metal") koppelt alleen aan dat hoofdgenre en wordt niet als subgenre getoond.
const isMarker = s => !!(s && mainFor(s.name));
const realSubs = () => S.subgenres.filter(s => !isMarker(s));
const albumMains = a => { const m = new Set(); for (const sid of a.subgenres || []) for (const x of subById(sid)?.mains || []) m.add(x); return [...m].sort((x, y) => (mainById(x)?.sort ?? 99) - (mainById(y)?.sort ?? 99)); };
const primaryMain = (a, f = S.filters) => {
  const ms = albumMains(a); if (!ms.length) return 0;
  const hit = [...f.mains].find(m => ms.includes(m)); if (hit) return hit;
  for (const sid of a.subgenres || []) { const s = subById(sid); if (s?.mains.length) return s.mains[0]; }
  return ms[0];
};

// ───────────────────────── Lijsten en filters
const byTab = tab => S.albums.filter(a => tab === 'nieuw' ? a.status === 'nieuw' : tab === 'collectie' ? a.status === 'collectie' : a.is_favorite);
const filterCount = (f = S.filters) => f.mains.size + f.subs.size + f.countries.size + f.labels.size + f.artists.size + (f.from || f.to ? 1 : 0) + (f.favOnly ? 1 : 0) + (f.comps ? 0 : 1) + (f.noCover ? 1 : 0);
function applyFilters(list, f = S.filters) {
  return list.filter(a => {
    if (f.mains.size && !albumMains(a).some(m => f.mains.has(m))) return false;
    if (f.subs.size && !(a.subgenres || []).some(s => f.subs.has(s))) return false;
    if (f.countries.size && !f.countries.has(a.country)) return false;
    if (f.labels.size && !f.labels.has(a.label)) return false;
    if (f.artists.size && !f.artists.has(a.artist)) return false;
    if (f.from && !(a.year >= f.from)) return false;
    if (f.to && !(a.year <= f.to)) return false;
    if (f.favOnly && !a.is_favorite) return false;
    if (!f.comps && a.is_compilation) return false;
    if (f.noCover && a.cover_url) return false;
    return true;
  });
}
const byArtist = (a, b) => collator.compare(sortKey(a.artist), sortKey(b.artist)) || (a.year || 0) - (b.year || 0) || collator.compare(a.title, b.title);
const byAdded = (a, b) => String(b.added_at).localeCompare(String(a.added_at));
const byYearDesc = (a, b) => (b.year || 0) - (a.year || 0) || byArtist(a, b);
const byYearAsc = (a, b) => (a.year || 9999) - (b.year || 9999) || byArtist(a, b);
const SORTS = {
  nieuw: [['recent', 'Laatst toegevoegd'], ['artiest', 'Artiest A-Z']],
  collectie: [['jaar', 'Per jaar'], ['artiest', 'Artiest A-Z'], ['jaar-desc', 'Jaar, nieuwste eerst'], ['jaar-asc', 'Jaar, oudste eerst'], ['recent', 'Laatst toegevoegd']],
  favorieten: [['genre', 'Per hoofdgenre'], ['artiest', 'Artiest A-Z'], ['jaar-desc', 'Jaar, nieuwste eerst'], ['recent', 'Laatst toegevoegd']],
};
const SORT_FN = { recent: byAdded, artiest: byArtist, 'jaar-desc': byYearDesc, 'jaar-asc': byYearAsc };
const sortLabel = k => Object.values(SORTS).flat().find(([v]) => v === k)?.[1].toLowerCase() || '';

// ───────────────────────── Opstarten
async function boot() {
  const t0 = Date.now();
  const hideSplash = () => setTimeout(() => $('#splash')?.classList.add('out'), Math.max(0, 900 - (Date.now() - t0)));
  try { db = await makeDb(); } catch (e) { hideSplash(); return fatal('Deadwax kan niet starten. Controleer je verbinding en probeer het opnieuw.'); }
  const session = await db.session().catch(() => null);
  hideSplash();
  if (!session) return renderLogin(navigator.onLine ? '' : 'Je bent offline. Inloggen kan pas als je weer verbinding hebt.');
  db.onAuth(event => { if (event === 'SIGNED_OUT') { if (!db.demo) localStorage.removeItem(CACHE_KEY); clearMbState(); location.reload(); } });
  let checking = false;
  setSessionErrorHandler(async () => { if (checking) return; checking = true; const ok = await db.refresh().catch(() => false); checking = false; if (!ok) renderLogin('Je sessie is verlopen. Log opnieuw in.'); });
  start();
}
function fatal(msg) { $('#app').innerHTML = `<div class="login"><img src="img/logo.svg" alt="Deadwax"><p class="err">${esc(msg)}</p><button class="btn" onclick="location.reload()">Opnieuw</button></div>`; }

function renderLogin(error = '') {
  $('#app').innerHTML = `<div class="login">
    <img src="img/logo.svg" alt="Deadwax">
    <form id="loginForm">
      <div class="field"><label for="em">E-mail</label><input class="input" id="em" type="email" autocomplete="username" required></div>
      <div class="field"><label for="pw">Wachtwoord</label><input class="input" id="pw" type="password" autocomplete="current-password" required></div>
      ${error ? `<p class="err">${esc(error)}</p>` : ''}
      <button class="btn red wide" style="margin-top:10px">Inloggen</button>
    </form></div>`;
  $('#loginForm').onsubmit = async e => {
    e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; b.textContent = 'Bezig…';
    try { await db.signIn($('#em').value.trim(), $('#pw').value); location.reload(); }
    catch (err) { renderLogin(/invalid/i.test(err.message) ? 'E-mail of wachtwoord klopt niet.' : 'Inloggen mislukt: ' + errMsg(err)); }
  };
}

async function start() {
  const cache = readCache();
  if (cache) Object.assign(S, cache, { loaded: true });
  S.tab = (location.hash.match(/^#\/(nieuw|collectie|favorieten)/) || [])[1] || 'nieuw';
  history.replaceState(null, '', location.pathname + (db.demo ? '?demo' : '') + '#/' + S.tab + sharedSuffix());
  render();
  await sync(true);
  handleShare();
  addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sync(); render(); } else flushDeletes(); });
  addEventListener('online', () => sync());
  addEventListener('pagehide', flushDeletes);
  onOverlaysClosed(() => { if (pendingSync) sync(); });
}
let sharedQuery = '';
function sharedSuffix() {
  const p = new URLSearchParams(location.search);
  sharedQuery = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join(' ');
  return '';
}
function handleShare() { if (sharedQuery) { const q = sharedQuery; sharedQuery = ''; openAdd(q); } }

// Gegevens ophalen: bij opstarten, bij terugkeren naar de app en als de verbinding terug is.
let syncing = false, pendingSync = false;
async function sync(first = false) {
  if (syncing) return;
  if (!first && S.lastSync && Date.now() - S.lastSync < 15000) return;
  if (!first && overlayCount()) { pendingSync = true; return; }
  syncing = true; pendingSync = false;
  try { await syncInner(first); } finally { syncing = false; }
}
async function syncInner(first) {
  try {
    const data = await db.loadAll();
    Object.assign(S, data, { loaded: true, offline: false, lastSync: Date.now(), loadError: null });
    for (const id of pendingDeletes.keys()) S.albums = S.albums.filter(a => a.id !== id);
    writeCache(); render();
  } catch (e) {
    S.offline = !navigator.onLine || /verbinding/.test(errMsg(e));
    if (first && S.loaded) toast('Offline: je ziet de laatst bewaarde gegevens');
    if (!S.loaded || S.loadError) { S.loaded = true; S.loadError = errMsg(e); render(); }
  }
}

const CACHE_KEY = 'dw-cache-v2';
function readCache() { try { return db.demo ? null : JSON.parse(localStorage.getItem(CACHE_KEY)); } catch { return null; } }
function writeCache() { if (db.demo) return; try { localStorage.setItem(CACHE_KEY, JSON.stringify({ albums: S.albums, subgenres: S.subgenres, mains: S.mains, settings: S.settings, lastSync: S.lastSync })); } catch {} }

// ───────────────────────── Routes
function route() {
  const m = location.hash.match(/^#\/(nieuw|collectie|favorieten)$/);
  if (m && m[1] !== S.tab) { S.tab = m[1]; render(); $('.main')?.scrollTo(0, 0); }
}
function go(tab) { if (S.tab === tab) { $('.main')?.scrollTo({ top: 0, behavior: 'smooth' }); return; } location.hash = '#/' + tab; }

// ───────────────────────── Hoofdweergave
function render() {
  const cn = byTab('nieuw').length, cc = byTab('collectie').length, cf = byTab('favorieten').length;
  const tabs = [['nieuw', 'flame', 'Nieuw', `Nieuw in ${year()}`, cn], ['collectie', 'stack', 'Collectie', 'Mijn collectie', cc], ['favorieten', 'star', 'Favorieten', 'Favorieten', cf]];
  const keepSearch = document.activeElement?.id === 'deskSearch' ? $('#deskSearch').value : null;
  $('#app').innerHTML = `
    <aside class="side">
      <img class="logo" src="img/logo.svg" alt="Deadwax">
      <nav aria-label="Tabs">${tabs.map(([k, i, , long, cnt]) => `<button data-go="${k}" class="${S.tab === k ? 'on' : ''}" ${S.tab === k ? 'aria-current="page"' : ''}>${ic(i, 's')}<span>${long}</span><small>${S.loaded ? cnt : ''}</small></button>`).join('')}</nav>
      <button class="btn red" data-act="add">${ic('plus', 's')} Album toevoegen</button>
      <button class="settings" data-act="settings">${ic('gear', 's')} Instellingen</button>
    </aside>
    <main class="main">${mainHtml()}</main>
    <nav class="tabs" aria-label="Tabs">${tabs.map(([k, i, short]) => `<button data-go="${k}" class="${S.tab === k ? 'on' : ''}" ${S.tab === k ? 'aria-current="page"' : ''}>${ic(i)}<span>${short}</span></button>`).join('')}</nav>
    <button class="fab" data-act="add" aria-label="Album toevoegen">${ic('plus')}</button>`;
  bindMain();
  if (keepSearch !== null) { const ds = $('#deskSearch'); ds.value = keepSearch; ds.focus(); }
}

function banner() {
  if (S.tab !== 'nieuw' || !S.loaded) return '';
  const nieuw = byTab('nieuw'); const later = +localStorage.getItem(DK('dw-later')) || 0;
  const mo = new Date().getMonth();
  if (nieuw.length && S.settings.year_end_reminder && Date.now() > later) {
    const old = nieuw.some(a => new Date(a.added_at).getFullYear() < year());
    if (mo === 11) return `<div class="tip banner"><div class="grow"><b>Het jaar loopt ten einde</b><span>Loop je laatste albums door en sluit Nieuw in ${year()} af. Daarna begin je schoon aan ${year() + 1}.</span></div><div class="bb"><button class="btn small red" data-act="closeList">Lijst afsluiten</button><button class="btn small" data-act="later">Later</button></div></div>`;
    if (mo === 0 && old) return `<div class="tip banner"><div class="grow"><b>Nieuw in ${year() - 1} is nog niet afgesloten</b><span>Loop de albums van vorig jaar door en sluit de lijst af.</span></div><div class="bb"><button class="btn small red" data-act="closeList">Lijst afsluiten</button><button class="btn small" data-act="later">Later</button></div></div>`;
  }
  if (!S.tipSeen && nieuw.length) return `<div class="tip"><span class="grow">Tik op het vinkje om een album naar je collectie te verplaatsen. ${isDesk() ? 'Ga met de muis over een rij om hem te verwijderen.' : 'Veeg naar links om het te verwijderen.'}</span><button class="iconbtn" data-act="tip" aria-label="Sluiten">${ic('close', 's')}</button></div>`;
  return '';
}

function filterPills(f = S.filters) {
  const p = [];
  if (f.from || f.to) p.push(['years', '', f.from && f.to ? (f.from === f.to ? `${f.from}` : `${f.from}–${f.to}`) : f.from ? `vanaf ${f.from}` : `tot ${f.to}`]);
  f.mains.forEach(id => p.push(['mains', id, mainById(id)?.name]));
  f.subs.forEach(id => p.push(['subs', id, subById(id)?.name]));
  f.artists.forEach(v => p.push(['artists', v, v]));
  f.countries.forEach(c => p.push(['countries', c, countryName(c)]));
  f.labels.forEach(v => p.push(['labels', v, v]));
  if (f.favOnly) p.push(['fav', '', 'Alleen favorieten']);
  if (!f.comps) p.push(['comps', '', 'Zonder verzamelalbums']);
  if (f.noCover) p.push(['nocover', '', 'Zonder hoes']);
  return p.map(([k, v, l]) => `<button class="pill on" data-unfilter="${k}:${esc(v)}" aria-label="Filter ${esc(l)} weghalen">${esc(l)}<span class="x">${ic('close', 'xs')}</span></button>`).join('');
}

function mainHtml() {
  const t = S.tab;
  const title = t === 'nieuw' ? `Nieuw in <span class="mute">${year()}</span>` : t === 'collectie' ? 'Mijn collectie' : 'Favorieten';
  const fc = filterCount();
  const head = `<header class="head"><h1>${title}</h1>
    <div class="dsearch desk-only"><label class="searchbox">${ic('search', 'xs')}<input id="deskSearch" placeholder="Zoek op album, artiest of label" autocomplete="off" aria-label="Zoeken"></label><div class="dd hidden" id="dd" role="listbox"></div></div>
    ${t === 'nieuw' ? `<button class="btn small desk-only" data-act="closeList">${ic('flame', 'xs')} Lijst afsluiten</button>` : ''}
    <button class="iconbtn phone-only" data-act="search" aria-label="Zoeken">${ic('search')}</button>
    <button class="iconbtn phone-only" data-act="settings" aria-label="Instellingen">${ic('gear')}</button>
  </header>`;
  const imp = (S.importing && S.importing.hidden ? `<button class="pill on" data-act="import">${ic('upload', 'xs')} Importeren ${Math.round(S.importing.done / Math.max(1, S.importing.total) * 100)}%</button>` : '')
    + (S.mb && S.mb.hidden && S.mb.running ? `<button class="pill on" data-act="mb">${ic('searchcheck', 'xs')} Nakijken ${Math.round(S.mb.done / Math.max(1, S.mb.total) * 100)}%</button>` : '')
    + (S.cv && S.cv.hidden && S.cv.running ? `<button class="pill on" data-act="cv">${ic('image', 'xs')} Hoezen ${Math.round(S.cv.done / Math.max(1, S.cv.total) * 100)}%</button>` : '');
  const toolbar = `<div class="toolbar"><button class="pill" data-act="filter" aria-haspopup="dialog">${ic('filter', 'xs')} Filter${fc ? `<span class="badge">${fc}</span>` : ''}</button>${filterPills()}${imp}
    <span class="spacer"></span><button class="pill desk-only" data-act="view">${ic(S.view[t] === 'grid' ? 'grid' : 'list', 'xs')} Weergave</button>
    <button class="iconbtn phone-only round2" data-act="view" aria-label="Weergave en sortering">${ic('sort', 's')}</button></div>`;
  if (!S.loaded) return head + toolbar + `<div class="count"><div class="bar" style="width:200px;height:10px"></div></div><div class="inner">${S.view[t] === 'grid' ? skelGrid(6) : skeleton(8)}</div>`;

  if (S.loadError && !S.albums.length) return head + `<div class="inner"><div class="empty-state"><div class="spin still"></div><div>Je albums konden niet geladen worden: ${esc(S.loadError)}.</div><button class="btn" data-act="retry">Opnieuw</button></div></div>`;
  const list = applyFilters(byTab(t));
  const sort = S.sort[t];
  const grouped = !fc && (sort === 'jaar' || sort === 'genre');
  const asItems = items => S.view[t] === 'grid' ? `<div class="grid">${items.map(tileHtml).join('')}</div>` : items.map(a => rowHtml(a, t === 'nieuw')).join('');
  let body, count;
  if (!grouped) {
    const fn = SORT_FN[sort] || byArtist; list.sort(fn);
    const label = SORT_FN[sort] ? sortLabel(sort) : 'artiest a-z';
    count = t === 'nieuw' ? `${n(list.length, 'album', 'albums')} te beluisteren · ${label}` : `${n(list.length, 'album', 'albums')} · ${label.replace('a-z', 'A-Z')}`;
    body = asItems(list);
  } else if (sort === 'jaar') {
    const allYears = [...new Set(list.map(a => a.year || 0))];
    const fresh = allYears.filter(y => !S.knownYears.has(y));
    if (fresh.length) { const wasAllOpen = S.knownYears.size > 0 && [...S.knownYears].every(y => S.openYears.has(y));
      for (const y of fresh) { S.knownYears.add(y); if (wasAllOpen || y >= year() - 1) S.openYears.add(y); } saveYears(); }
    const allOpen = allYears.every(y => S.openYears.has(y));
    count = `<span class="grow">${n(list.length, 'album', 'albums')} · per jaar</span>${list.length ? `<button class="pill small" data-act="${allOpen ? 'collapse' : 'expand'}" aria-label="${allOpen ? 'Alle jaren dichtklappen' : 'Alle jaren openklappen'}">${ic(allOpen ? 'right' : 'down', 'xs')} ${allOpen ? 'Alles dicht' : 'Alles open'}</button>` : ''}`;
    S._years = allYears;
    const years = new Map();
    for (const a of list) { const y = a.year || 0; if (!years.has(y)) years.set(y, []); years.get(y).push(a); }
    body = [...years.keys()].sort((a, b) => b - a).map(y => {
      const items = years.get(y).sort(byArtist); const open = S.openYears.has(y);
      return `<div class="group ${open ? '' : 'closed'}" data-year="${y}" role="button" tabindex="0" aria-expanded="${open}"><h2>${y || 'Onbekend jaar'}</h2><span class="n">${n(items.length, 'album', 'albums')}</span><span class="chev">${ic('down', 's')}</span></div>${open ? asItems(items) : ''}`;
    }).join('');
  } else {
    count = `${n(list.length, 'album', 'albums')} · per hoofdgenre`;
    const groups = new Map();
    for (const a of list) { const m = primaryMain(a); if (!groups.has(m)) groups.set(m, []); groups.get(m).push(a); }
    body = [...groups.keys()].sort((a, b) => (mainById(a)?.sort ?? 99) - (mainById(b)?.sort ?? 99)).map(m => {
      const items = groups.get(m).sort(byArtist);
      return `<div class="group static"><h2>${esc(mainById(m)?.name || 'Zonder genre')}</h2><span class="n">${n(items.length, 'album', 'albums')}</span></div>${asItems(items)}`;
    }).join('');
  }
  if (!list.length) body = empty(fc ? 'Geen albums met deze filters.' : t === 'nieuw' ? 'Nog niets nieuws. Voeg een album toe met de plusknop, of deel het vanuit je streamingdienst.' : t === 'collectie' ? 'Je collectie is nog leeg. Albums die je in Nieuw bewaart, komen hier terecht.' : 'Nog geen favorieten. Tik op Favoriet op de pagina van een album.');
  return head + toolbar + banner() + `<div class="count ${count.startsWith('<span') ? 'row2' : ''}">${count}</div><div class="inner">${body}</div>`;
}

const empty = msg => `<div class="empty-state"><div class="spin still"></div><div>${esc(msg)}</div></div>`;
const skeleton = k => Array.from({ length: k }, (_, i) => `<div class="skel-row"><div class="cv"></div><div style="flex:1;display:flex;flex-direction:column;gap:8px"><div class="bar" style="width:${[170, 140, 190, 120][i % 4]}px"></div><div class="bar" style="width:${[110, 90, 120, 80][i % 4]}px;height:10px"></div></div><div class="round bar" style="height:36px"></div></div>`).join('');
const skelGrid = k => `<div class="grid">${Array.from({ length: k }, (_, i) => `<div class="tile"><div class="cv"></div><div style="display:flex;flex-direction:column;gap:6px"><div class="bar" style="width:${[130, 110, 150][i % 3]}px"></div><div class="bar" style="width:${[90, 70, 100][i % 3]}px;height:10px"></div></div></div>`).join('')}</div>`;

function cover(a, size = 250, extra = '') {
  const src = a.cover_url ? (a.musicbrainz_id && a.cover_url.includes('coverartarchive') ? coverUrl(a.musicbrainz_id, size) : a.cover_url) : '';
  const alt = isOwnCover(src) && a.musicbrainz_id ? coverUrl(a.musicbrainz_id, size) : '';
  return `<div class="cv" ${extra}>${src ? `<img loading="lazy" alt="" src="${esc(src)}" onload="this.classList.add('ok')" onerror="${alt ? `if(!this.dataset.f){this.dataset.f=1;this.src='${alt}'}else ` : ''}this.remove()">` : ''}</div>`;
}
function rowHtml(a, nieuw = false, extra = '') {
  const mg = mainById(primaryMain(a))?.name || '';
  const row = `<div class="row" data-open="${a.id}" role="button" tabindex="0" aria-label="${esc(a.title)} van ${esc(a.artist)}">${cover(a)}
    <div class="tx"><div class="t">${esc(a.title)}</div><div class="s">${a.is_favorite ? ic('star', 'star') : ''}${esc(a.artist)}${a.year ? ' · ' + a.year : ''}${extra}</div></div>
    <div class="meta-c">${esc(mg)}</div><div class="meta-d">${nieuw ? esc(ago(a.added_at)) : esc(countryName(a.country))}</div>
    <div class="acts">${nieuw ? `<button class="round ghost del" data-del="${a.id}" title="Verwijderen" aria-label="Verwijderen">${ic('trash')}</button>` : ''}
      <button class="round" data-play="${a.id}" title="Afspelen" aria-label="Afspelen">${ic('play')}</button>
      ${nieuw ? `<button class="round ghost" data-keep="${a.id}" title="Naar collectie" aria-label="Naar collectie">${ic('check')}</button>` : ''}</div></div>`;
  return nieuw ? `<div class="swipe" data-swipe="${a.id}"><button class="swipe-del" data-del="${a.id}" tabindex="-1">${ic('trash', 's')} Verwijderen</button>${row}</div>` : row;
}
const tileHtml = a => `<div class="tile" data-open="${a.id}" role="button" tabindex="0" aria-label="${esc(a.title)} van ${esc(a.artist)}"><div class="cvw">${cover(a, 500)}<button class="round tplay" data-play="${a.id}" aria-label="Afspelen" tabindex="-1">${ic('play')}</button></div><div><div class="t">${esc(a.title)}</div><div class="s">${a.is_favorite ? ic('star', 'star') : ''}${esc(a.artist)}${a.year ? ' · ' + a.year : ''}</div></div></div>`;
function ago(iso) {
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return d <= 0 ? 'vandaag' : d === 1 ? 'gisteren' : d < 7 ? `${d} dagen geleden` : d < 14 ? 'vorige week' : d < 60 ? `${Math.floor(d / 7)} weken geleden` : `${Math.floor(d / 30)} maanden geleden`;
}

function bindMain() {
  const app = $('#app');
  app.onclick = e => {
    if (swipeJustMoved) { swipeJustMoved = false; return; }
    const t = e.target.closest('[data-go],[data-act],[data-open],[data-play],[data-keep],[data-del],[data-year],[data-unfilter]');
    if (!t) return;
    const d = t.dataset;
    if (d.go) return go(d.go);
    if (d.play) { e.stopPropagation(); return play(find(d.play)); }
    if (d.keep) { e.stopPropagation(); return keep(find(d.keep)); }
    if (d.del) { e.stopPropagation(); return deleteWithUndo([find(d.del)]); }
    if (d.open) return openDetail(find(d.open));
    if (d.year) { const y = +d.year; S.openYears.has(y) ? S.openYears.delete(y) : S.openYears.add(y); saveYears(); rerenderMain(); return document.querySelector(`[data-year="${y}"]`)?.focus({ preventScroll: true }); }
    if (d.unfilter) {
      const i = d.unfilter.indexOf(':'); const k = d.unfilter.slice(0, i), v = d.unfilter.slice(i + 1); const f = S.filters;
      if (k === 'years') { f.from = f.to = null; } else if (k === 'fav') f.favOnly = false; else if (k === 'comps') f.comps = true; else if (k === 'nocover') f.noCover = false;
      else f[k].delete(['countries', 'labels', 'artists'].includes(k) ? v : +v);
      return rerenderMain();
    }
    const act = { expand: () => { S._years.forEach(y => S.openYears.add(y)); saveYears(); rerenderMain(); document.querySelector('[data-act=collapse]')?.focus({ preventScroll: true }); }, collapse: () => { S.openYears.clear(); saveYears(); rerenderMain(); document.querySelector('[data-act=expand]')?.focus({ preventScroll: true }); }, retry: () => { S.lastSync = null; sync(true); }, add: () => openAdd(''), settings: openSettings, search: () => openSearch(''), filter: () => openFilter(t), view: () => openView(t), closeList, import: showImport, mb: progressSheet, cv: coverSheet,
      tip: () => { S.tipSeen = true; localStorage.setItem(DK('dw-tip'), '1'); rerenderMain(); },
      later: () => { localStorage.setItem(DK('dw-later'), String(Date.now() + 3 * 86400000)); rerenderMain(); } }[d.act];
    act?.();
  };
  bindDeskSearch();
  bindSwipe();
}
function rerenderMain() { const top = $('.main')?.scrollTop || 0; render(); $('.main').scrollTop = top; }
const find = id => S.albums.find(a => String(a.id) === String(id));

// ───────────────────────── Vegen om weg te halen (telefoon, Nieuw)
let swipeJustMoved = false;
function bindSwipe() {
  if (isDesk()) return;
  document.querySelectorAll('.swipe').forEach(w => {
    const row = w.querySelector('.row'); let x0 = null, y0 = 0, dx = 0, open = false, horiz = null;
    row.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; x0 = e.clientX; y0 = e.clientY; dx = 0; horiz = null; row.style.transition = 'none'; });
    row.addEventListener('pointermove', e => {
      if (x0 === null) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (horiz === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) horiz = Math.abs(mx) > Math.abs(my);
      if (!horiz) return;
      dx = Math.min(0, mx + (open ? -100 : 0)); row.style.transform = `translateX(${dx}px)`;
    });
    const end = () => {
      if (x0 === null) return; row.style.transition = '';
      if (horiz) {
        swipeJustMoved = true; setTimeout(() => swipeJustMoved = false, 50);
        if (dx < -innerWidth * 0.55) { row.style.transform = `translateX(-${innerWidth}px)`; setTimeout(() => deleteWithUndo([find(w.dataset.swipe)]), 180); }
        else { open = dx < -60; row.style.transform = open ? 'translateX(-100px)' : ''; }
      }
      x0 = null;
    };
    row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
  });
}

// ───────────────────────── Zoeken op de Mac: uitklaplijst onder het zoekveld
function searchHits(q) {
  q = q.trim().toLowerCase(); if (!q) return { artists: [], albums: [] };
  const albums = S.albums.filter(a => [a.title, a.artist, a.label].some(x => String(x || '').toLowerCase().includes(q))).sort(byArtist);
  const artists = [...new Set(S.albums.filter(a => a.artist.toLowerCase().includes(q)).map(a => a.artist))].sort(collator.compare);
  return { artists, albums };
}
const where = a => a.status === 'nieuw' ? `Nieuw in ${year()}` : 'Mijn collectie';
function artistRow(name) { const k = S.albums.filter(a => a.artist === name); return `<div class="row" data-artist="${esc(name)}" role="button" tabindex="0"><div class="cv avatar">${ic('stack', 's')}</div><div class="tx"><div class="t">${esc(name)}</div><div class="s">Artiest · ${n(k.length, 'album', 'albums')}${k[0]?.country ? ' · ' + esc(countryName(k[0].country)) : ''}</div></div></div>`; }
function bindDeskSearch() {
  const inp = $('#deskSearch'), dd = $('#dd'); if (!inp) return;
  const draw = () => {
    const { artists, albums } = searchHits(inp.value);
    if (!inp.value.trim()) { dd.classList.add('hidden'); return; }
    dd.innerHTML = (artists.length ? `<p class="sec-title">Artiesten</p>${artists.slice(0, 3).map(artistRow).join('')}` : '')
      + (albums.length ? `<p class="sec-title">Albums</p>${albums.slice(0, 6).map(a => `<div class="row" data-open="${a.id}" role="button" tabindex="0">${cover(a)}<div class="tx"><div class="t">${esc(a.title)}</div><div class="s">${esc(a.artist)}${a.year ? ' · ' + a.year : ''} · ${where(a)}</div></div></div>`).join('')}` : '')
      + (!artists.length && !albums.length ? `<p class="mute" style="padding:10px">Niets gevonden in je albums.</p>` : '')
      + `<div class="ddfoot"><span>Enter toont alle resultaten</span><button class="btn small" data-mb>${ic('plus', 'xs')} Toevoegen via MusicBrainz</button></div>`;
    dd.classList.remove('hidden');
  };
  inp.oninput = draw;
  inp.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); const q = inp.value; if (!q.trim() || overlayCount()) return; inp.value = ''; dd.classList.add('hidden'); openSearch(q); }
    if (e.key === 'Escape') { inp.value = ''; dd.classList.add('hidden'); inp.blur(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); dd.querySelector('[tabindex="0"]')?.focus(); }
  };
  inp.onblur = () => setTimeout(() => { if (!dd.contains(document.activeElement)) dd.classList.add('hidden'); }, 150);
  dd.onmousedown = e => e.preventDefault();
  dd.onclick = e => {
    const r = e.target.closest('[data-open],[data-artist],[data-mb]'); if (!r) return;
    e.stopPropagation(); const q = inp.value; inp.value = ''; dd.classList.add('hidden');
    if (r.dataset.open) openDetail(find(r.dataset.open));
    else if (r.dataset.artist) filterArtist(r.dataset.artist);
    else openAdd(q);
  };
}
function filterArtist(name) {
  const tab = S.albums.some(a => a.artist === name && a.status === 'collectie') ? 'collectie' : 'nieuw';
  const f = S.tabFilters[tab]; f.artists = new Set([name]);
  if (S.tab !== tab) go(tab); else rerenderMain();
}

// ───────────────────────── Acties
// Op de computer opent een qobuzapp://-link de Qobuz-app; lukt dat niet binnen 1,5 s, dan alsnog de gewone link.
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let qobuzPending = false;
function openQobuz(url) {
  const id = (qobuzLink(url) || '').split('/album/')[1];
  if (!id || isMobile()) return window.open(url, '_blank', 'noopener');
  if (qobuzPending) return; qobuzPending = true;
  let left = false; const mark = () => { left = true; };
  window.addEventListener('blur', mark, { once: true }); document.addEventListener('visibilitychange', mark, { once: true });
  // Een verborgen link openen: zo blijft de app zelf staan als het niet lukt
  const a = document.createElement('a'); a.href = `qobuzapp://album/${id}`; a.rel = 'noopener'; a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => {
    window.removeEventListener('blur', mark); document.removeEventListener('visibilitychange', mark); qobuzPending = false;
    // Geen app geopend: een knop tonen (automatisch openen zou door de pop-upblokkering kunnen vallen)
    if (!left) toast('De Qobuz-app ging niet open', 'Openen in browser', () => window.open(url, '_blank', 'noopener'), 8000);
  }, 1500);
}
function play(a) {
  if (!a) return;
  const pref = S.settings.preferred_service || 'qobuz';
  if (pref === 'qobuz' && !a.qobuz_url) return openQobuzLink(a);
  if (pref === 'qobuz') return openQobuz(a.qobuz_url);
  const url = a[SERVICES[pref][1]] || SEARCH_URL[pref](encodeURIComponent(`${a.artist} ${a.title}`));
  window.open(url, '_blank', 'noopener');
}
// Snel aanpassen in de lijst, terugdraaien als opslaan mislukt.
async function optimistic(a, patch, okMsg) {
  const prev = {}; for (const k in patch) prev[k] = a[k];
  Object.assign(a, patch); rerenderMain();
  try { await db.updateAlbum(a.id, patch); writeCache(); if (okMsg) okMsg(prev); return true; }
  catch (e) { Object.assign(a, prev); rerenderMain(); toast('Opslaan mislukt: ' + errMsg(e)); return false; }
}
function keep(a) {
  if (!a) return;
  return optimistic(a, { status: 'collectie' }, prev => toast(`${a.title} staat in je collectie`, 'Ongedaan maken', () => optimistic(a, prev)));
}
// Weghalen met "Ongedaan maken": pas na een paar seconden echt verwijderd (of meteen als de app naar de achtergrond gaat).
const pendingDeletes = new Map(); let deleteTimer;
function deleteWithUndo(albums, msg) {
  albums = albums.filter(Boolean); if (!albums.length) return;
  const snapshot = albums.map(a => ({ a, i: S.albums.indexOf(a) }));
  for (const a of albums) pendingDeletes.set(a.id, a);
  S.albums = S.albums.filter(a => !pendingDeletes.has(a.id)); writeCache(); rerenderMain();
  clearTimeout(deleteTimer); deleteTimer = setTimeout(flushDeletes, 6000);
  toast(msg || (albums.length === 1 ? `${albums[0].title} verwijderd` : `${albums.length} albums verwijderd`), 'Ongedaan maken', () => {
    for (const { a, i } of snapshot.sort((x, y) => x.i - y.i)) { pendingDeletes.delete(a.id); S.albums.splice(Math.max(0, i), 0, a); }
    writeCache(); rerenderMain();
  }, 6000);
}
async function flushDeletes() {
  clearTimeout(deleteTimer); if (!pendingDeletes.size) return;
  document.querySelector('.toast')?.remove(); // ongedaan maken kan niet meer na verwijderen
  const ids = [...pendingDeletes.keys()]; const items = [...pendingDeletes.values()]; pendingDeletes.clear();
  try { await db.deleteAlbums(ids); }
  catch (e) { S.albums.push(...items); writeCache(); rerenderMain(); toast('Verwijderen mislukt: ' + errMsg(e)); }
}

async function closeList() {
  const rest = byTab('nieuw');
  const favs = rest.filter(a => a.is_favorite);
  const moved = byTab('collectie').filter(a => new Date(a.added_at).getFullYear() === year()).length;
  const keepIds = new Set(favs.map(a => a.id));
  const label = () => { const del = rest.length - keepIds.size; return del ? `${n(del, 'album', 'albums')} verwijderen en afsluiten` : 'Lijst afsluiten'; };
  const delText = () => { const del = rest.length - keepIds.size; return del ? `De ${n(del, 'album', 'albums')} die nog op de lijst ${del === 1 ? 'staat, wordt' : 'staan, worden'} verwijderd.` : 'Er wordt niets verwijderd.'; };
  const bind = (el) => {
    el.addEventListener('click', e => {
      const c = e.target.closest('[data-kf]'); if (!c) return;
      const id = c.dataset.kf; keepIds.has(id) ? keepIds.delete(id) : keepIds.add(id);
      c.querySelector('.check').classList.toggle('on', keepIds.has(id)); c.setAttribute('aria-checked', keepIds.has(id)); el.querySelector('[data-ok]').textContent = label(); el.querySelector('#deltext').textContent = delText();
    });
  };
  bind.result = () => true;
  const ok = await dialog(`<h3>Nieuw in ${year()} afsluiten?</h3>
    <p>Je hebt dit jaar ${n(moved, 'album', 'albums')} naar je collectie verplaatst. Die blijven daar. <span id="deltext">${rest.length ? delText() : 'Er staat niets meer op de lijst.'}</span> Daarna begint Nieuw in ${year() + 1}.</p>
    ${favs.length ? `<div><p class="sec-title">Favorieten op de lijst</p><p class="note" style="margin:0 0 10px">Aangevinkt gaat naar je collectie, de rest wordt verwijderd.</p><div class="card">${favs.map(a => `<button class="item" data-kf="${a.id}" role="checkbox" aria-checked="true"><span class="check on">${ic('check', 'xs')}</span><span class="grow">${esc(a.title)}<span class="sub">${esc(a.artist)}</span></span></button>`).join('')}</div></div>` : ''}
    <div class="btns col"><button class="btn red" data-ok>${label()}</button><button class="btn" data-x>Annuleren</button></div>`, bind);
  if (!ok) return;
  const toKeep = rest.filter(a => keepIds.has(a.id)), toDelete = rest.filter(a => !keepIds.has(a.id));
  try {
    for (const a of toKeep) { await db.updateAlbum(a.id, { status: 'collectie' }); a.status = 'collectie'; }
    await db.deleteAlbums(toDelete.map(a => a.id)); S.albums = S.albums.filter(a => !toDelete.includes(a));
    S.tabFilters.nieuw = mkFilters(); localStorage.removeItem(DK('dw-later')); writeCache(); rerenderMain();
    toast(`Nieuw in ${year()} is afgesloten${toKeep.length ? ` · ${n(toKeep.length, 'favoriet', 'favorieten')} naar je collectie` : ''}`);
  } catch (e) { toast('Afsluiten mislukt: ' + errMsg(e)); sync(true); }
}

// ───────────────────────── Filter (concept wordt pas toegepast met "Toon … albums")
function chipGroup(key, title, all, f, labelOf, placeholder) {
  // all: [[value, count]] gesorteerd op aantal; toont gekozen chips + suggesties (top 8, of zoekresultaten)
  return `<div class="fg" data-group="${key}"><p class="sec-title">${title}</p>
    <input class="input" data-q="${key}" placeholder="${placeholder}" autocomplete="off" aria-label="${placeholder}">
    <div class="chips" data-list="${key}">${chipsFor(key, all, f, labelOf, '')}</div></div>`;
}
function chipsFor(key, all, f, labelOf, q) {
  const sel = f[key]; q = q.toLowerCase();
  const chosen = all.filter(([v]) => sel.has(v));
  // Zonder zoekterm alleen wat je koos; met zoekterm de treffers
  const rest = q ? all.filter(([v]) => !sel.has(v) && labelOf(v).toLowerCase().includes(q)).slice(0, 12) : [];
  if (!chosen.length && !rest.length) return q ? '<span class="mute">Niets gevonden</span>' : '';
  return [...chosen, ...rest].map(([v, c]) => `<button class="chip ${sel.has(v) ? 'sel' : ''}" data-f="${key}" data-v="${esc(v)}" aria-pressed="${sel.has(v)}">${sel.has(v) ? '' : '+ '}${esc(labelOf(v))}<span class="cnt">${c}</span></button>`).join('');
}
function openFilter(anchor) {
  const tab = S.tab, base = byTab(tab), f = cloneFilters(S.filters);
  const count = (key, val) => { const m = new Map(); for (const a of base) for (const v of [].concat(val(a)).filter(x => x != null && x !== '')) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const groups = {
    subs: [count('subs', a => (a.subgenres || []).filter(s => !isMarker(subById(s)))), v => subById(v)?.name || '', 'Zoek een subgenre', 'Subgenre'],
    artists: [count('artists', a => a.artist), v => v, 'Zoek een artiest', 'Artiest'],
    countries: [count('countries', a => a.country), countryName, 'Zoek een land', 'Land van herkomst'],
    labels: [count('labels', a => a.label), v => v, 'Zoek een label', 'Label'],
  };
  const years = [...new Set(base.map(a => a.year).filter(Boolean))].sort((a, b) => b - a);
  const mainCounts = new Map(); for (const a of base) for (const m of albumMains(a)) mainCounts.set(m, (mainCounts.get(m) || 0) + 1);
  const yearSel = (k, v) => `<select class="input" data-y="${k}" aria-label="${k === 'from' ? 'Van' : 'Tot'}"><option value="">${k === 'from' ? 'Van' : 'Tot'}</option>${years.map(y => `<option ${v === y ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
  const okText = () => `Toon ${n(applyFilters(base, f).length, 'album', 'albums')}`;
  const body = () => `<div class="sh-head"><h3>Filters</h3><button class="link" data-clear>Alles wissen</button></div>
    <div class="fg"><p class="sec-title">Jaar</p><div class="yr">${yearSel('from', f.from)}<span class="mute">tot</span>${yearSel('to', f.to)}</div></div>
    <div class="fg"><p class="sec-title">Hoofdgenre</p><div class="chips">${S.mains.filter(m => mainCounts.has(m.id) || f.mains.has(m.id)).map(m => `<button class="chip ${f.mains.has(m.id) ? 'sel' : ''}" data-f="mains" data-v="${m.id}" aria-pressed="${f.mains.has(m.id)}">${esc(m.name)}<span class="cnt">${mainCounts.get(m.id) || 0}</span></button>`).join('') || '<span class="mute">Nog geen genres</span>'}</div></div>
    ${Object.entries(groups).map(([k, [all, lab, ph, title]]) => chipGroup(k, title, all, f, lab, ph)).join('')}
    <div class="card">${tab !== 'favorieten' ? `<button class="item" data-tg="favOnly"><span class="grow">Alleen favorieten</span><span class="switch ${f.favOnly ? 'on' : ''}"></span></button>` : ''}
      <button class="item" data-tg="comps"><span class="grow">Verzamelalbums tonen</span><span class="switch ${f.comps ? 'on' : ''}"></span></button>
      ${base.some(a => !a.cover_url) ? `<button class="item" data-tg="noCover"><span class="grow">Alleen albums zonder hoes</span><span class="switch ${f.noCover ? 'on' : ''}"></span></button>` : ''}</div>
    <div class="actionbar"><button class="btn red wide" data-done>${okText()}</button></div>`;
  sheet(body(), (el, entry) => {
    bars(el);
    const upd = () => { el.querySelector('[data-done]').textContent = okText(); };
    el.addEventListener('click', e => {
      const c = e.target.closest('[data-f]');
      if (c) {
        const k = c.dataset.f, v = ['countries', 'labels', 'artists'].includes(k) ? c.dataset.v : +c.dataset.v;
        f[k].has(v) ? f[k].delete(v) : f[k].add(v);
        if (groups[k]) { const q = el.querySelector(`[data-q=${k}]`)?.value || ''; el.querySelector(`[data-list=${k}]`).innerHTML = chipsFor(k, groups[k][0], f, groups[k][1], q); }
        else { c.classList.toggle('sel'); c.setAttribute('aria-pressed', f[k].has(v)); }
        return upd();
      }
      const tg = e.target.closest('[data-tg]'); if (tg) { f[tg.dataset.tg] = !f[tg.dataset.tg]; tg.querySelector('.switch').classList.toggle('on', f[tg.dataset.tg]); return upd(); }
      if (e.target.closest('[data-clear]')) { Object.assign(f, mkFilters()); el.innerHTML = '<div class="grab"></div>' + body(); bars(el); return; }
      if (e.target.closest('[data-done]')) { S.tabFilters[tab] = f; closeTop(); rerenderMain(); }
    });
    el.addEventListener('change', e => {
      const s = e.target.closest('[data-y]'); if (!s) return;
      f[s.dataset.y] = +s.value || null;
      if (f.from && f.to && f.from > f.to) { const o = s.dataset.y === 'from' ? 'to' : 'from'; f[o] = f[s.dataset.y]; el.querySelector(`[data-y=${o}]`).value = f[o]; }
      upd();
    });
    el.addEventListener('input', e => {
      const q = e.target.closest('[data-q]'); if (!q) return; const k = q.dataset.q;
      el.querySelector(`[data-list=${k}]`).innerHTML = chipsFor(k, groups[k][0], f, groups[k][1], q.value);
    });
  }, { anchor, cls: 'filters' });
}
function openView(anchorEvt) {
  const t = S.tab;
  const opt = (k, v, l) => `<button class="item" data-${k}="${v}" role="radio" aria-checked="${(k === 'view' ? S.view[t] : S.sort[t]) === v}"><span class="grow">${l}</span><span class="radio ${(k === 'view' ? S.view[t] : S.sort[t]) === v ? 'on' : ''}"></span></button>`;
  sheet(`<h3>Weergave en sortering</h3><div><p class="sec-title">Weergave</p><div class="card">${opt('view', 'list', 'Lijst')}${opt('view', 'grid', 'Raster')}</div></div>
    <div><p class="sec-title">Sorteren</p><div class="card">${SORTS[t].map(([v, l]) => opt('sort', v, l)).join('')}</div>
    ${t !== 'nieuw' ? '<p class="note">Met een filter aan vervallen de kopjes en zie je één lijst.</p>' : ''}</div>`, el => {
    el.onclick = e => {
      const b = e.target.closest('[data-view],[data-sort]'); if (!b) return;
      if (b.dataset.view) S.view[t] = b.dataset.view; if (b.dataset.sort) S.sort[t] = b.dataset.sort;
      saveViewPrefs(); closeTop(); rerenderMain();
    };
  }, { anchor: anchorEvt?.getBoundingClientRect ? anchorEvt : null, cls: 'viewpop' });
}

// ───────────────────────── Zoeken (telefoon, en "alle resultaten" op de Mac)
function openSearch(initial) {
  const { el } = screen(`<header class="head">${back('close')}<label class="searchbox" style="flex:1">${ic('search', 'xs')}<input id="sq" placeholder="Zoek op album, artiest of label" autocomplete="off" autofocus></label></header><div class="body" style="gap:0" id="sr"></div>`, { label: 'Zoeken' });
  const inp = $('#sq', el); inp.value = initial;
  const run = () => {
    const q = inp.value.trim();
    if (!q) { $('#sr', el).innerHTML = `<p class="mute">Zoekt in Nieuw, je collectie en favorieten op album, artiest en label.</p>`; return; }
    const { artists, albums } = searchHits(q);
    $('#sr', el).innerHTML = (artists.length ? `<p class="sec-title">Artiesten</p>${artists.slice(0, 5).map(artistRow).join('')}<p class="sec-title" style="margin-top:20px">Albums</p>` : '')
      + (albums.map(a => rowHtml(a, false, ` · ${where(a)}`)).join('') || `<p class="mute">Niets gevonden in je albums.</p>`)
      + `<button class="btn wide" style="margin-top:20px" data-mb>${ic('plus', 's')} “${esc(q)}” zoeken om toe te voegen</button>`;
  };
  inp.oninput = run; run(); setTimeout(() => inp.focus(), 60);
  el.addEventListener('click', e => {
    const r = e.target.closest('[data-open],[data-play],[data-artist],[data-mb]'); if (!r) return;
    if (r.dataset.play) { e.stopPropagation(); return play(find(r.dataset.play)); }
    if (r.dataset.open) return openDetail(find(r.dataset.open));
    if (r.dataset.artist) { const name = r.dataset.artist; closeTop(1, () => filterArtist(name)); }
    if (r.dataset.mb !== undefined) { const q = inp.value; closeTop(1, () => openAdd(q)); }
  });
}

// ───────────────────────── Albumdetail
// De plaat schuift even uit de hoes en weer terug, zodra de hoes geladen is (niet bij "Minder beweging").
function startSleeve(el) {
  const sl = el.querySelector('.sleeve'); if (!sl) return;
  const rec = sl.querySelector('.rec'), img = sl.querySelector('img');
  if (!rec || matchMedia('(prefers-reduced-motion: reduce)').matches) { rec?.remove(); return; }
  const go = () => { if (!img || !img.isConnected || !img.classList.contains('ok')) return rec.remove(); sl.classList.add('play'); rec.addEventListener('animationend', () => rec.remove(), { once: true }); };
  if (!img) return rec.remove();
  // Wachten tot de hoes is ingefaded (300 ms), dan 100 ms rust, dan schuiven
  if (img.complete && img.naturalWidth) { img.classList.add('ok'); setTimeout(go, 100); }
  else { img.addEventListener('load', () => setTimeout(go, 400), { once: true }); img.addEventListener('error', () => setTimeout(() => { if (!img.isConnected) rec.remove(); }, 0)); }
}
function openDetail(a) {
  if (!a) return;
  const entry = screen('', { right: true, label: a.title });
  const el = entry.el;
  let first = true;
  const draw = () => {
    const live = el.querySelector('.sleeve.play'); const keepSleeve = live && live.querySelector('.rec') && live.dataset.src === (a.cover_url || '');
    const pm = primaryMain(a, mkFilters()); const mains = [pm, ...albumMains(a).filter(m => m !== pm)].filter(Boolean).map(m => `<span class="chip ${m === pm ? 'mg' : ''}">${esc(mainById(m)?.name)}</span>`).join('');
    const subs = (a.subgenres || []).map(subById).filter(s => s && !isMarker(s)).map(s => `<span class="chip">${esc(s.name)}</span>`).join('');
    const pref = S.settings.preferred_service || 'qobuz';
    const also = Object.entries(SERVICES).filter(([k, [, f]]) => k !== pref && a[f]).map(([, [nm, f]]) => `<a href="${esc(a[f])}" target="_blank" rel="noopener">${nm} ${ic('ext', 'xs')}</a>`).join('');
    el.firstElementChild.innerHTML = `<header class="head">${back('panel')}<span class="spacer"></span><button class="iconbtn filled" data-dm aria-label="Meer" aria-haspopup="menu">${ic('dots')}</button></header>
      <div class="body detail" style="gap:20px">
        ${a.cover_url ? `<div class="sleeve">${first ? '<div class="rec" aria-hidden="true"><span>DEADWAX</span></div>' : ''}${cover(a, 500).replace('class="cv"', 'class="cv cover"')}</div>` : cover(a, 500).replace('class="cv"', 'class="cv cover"')}
        <div><h2>${esc(a.title)}</h2><div class="artist">${esc(a.artist)}</div><div class="meta">${[a.year, a.label, countryName(a.country)].filter(Boolean).map(esc).join(' · ')}${a.is_compilation ? ' · verzamelalbum' : ''}</div></div>
        ${mains || subs ? `<div class="chips">${mains}${subs}</div>` : ''}
        <div class="chips"><button class="chip ${a.is_favorite ? 'on fav' : ''}" data-fav aria-pressed="${a.is_favorite}">${ic('star', 'xs')} Favoriet</button>
          ${a.status === 'nieuw' ? `<button class="chip" data-keepd>${ic('check', 'xs')} Naar collectie</button>` : `<span class="status">${ic('stack', 'xs')} In Mijn collectie</span>`}</div>
        <button class="btn red wide" data-playd>${ic('play', 's')} Afspelen in ${SERVICES[pref][0]}</button>
        ${also ? `<div class="also"><span>Ook op</span>${also}</div>` : ''}
      </div>`;
    if (keepSleeve) el.querySelector('.sleeve')?.replaceWith(live);
    if (first) { first = false; const sl = el.querySelector('.sleeve'); if (sl) sl.dataset.src = a.cover_url || ''; startSleeve(el); }
  };
  draw();
  el.addEventListener('click', async e => {
    if (e.target.closest('[data-playd]')) return play(a);
    if (e.target.closest('[data-fav]')) { const p = optimistic(a, { is_favorite: !a.is_favorite }); draw(); await p; draw(); return; }
    if (e.target.closest('[data-keepd]')) { const p = keep(a); draw(); await p; draw(); return; }
    const dmb = e.target.closest('[data-dm]'); if (dmb) sheet(`<div class="menu"><button class="item" data-e>${ic('edit', 's')}<span class="grow">Bewerken</span></button>
      ${a.status === 'collectie' ? `<button class="item" data-n>${ic('flame', 's')}<span class="grow">Terug naar Nieuw</span></button>` : ''}
      <button class="item danger" data-r>${ic('trash', 's')}<span class="grow">Verwijderen</span></button></div>`, (m, sEntry) => {
      m.querySelector('[data-e]').onclick = () => closeThen(sEntry, () => openEdit(a, { onSaved: draw }));
      m.querySelector('[data-n]')?.addEventListener('click', async () => { closeTop(); await optimistic(a, { status: 'nieuw' }); draw(); });
      m.querySelector('[data-r]').onclick = () => closeTop(2, () => deleteWithUndo([a]));
    }, { anchor: dmb, cls: 'menupop' });
  });
}

// ───────────────────────── Toevoegen
function openAdd(initial = '') {
  const { el } = screen(`<header class="head">${back('close')}<h1>Album toevoegen</h1></header>
    <div class="body" style="gap:20px"><label class="searchbox">${ic('search', 'xs')}<input id="aq" placeholder="Artiest en album, of plak een link" autocomplete="off" autofocus></label>
    <div id="al"></div><div id="ar"></div></div>`, { label: 'Album toevoegen' });
  const inp = $('#aq', el), out = $('#ar', el), linkBox = $('#al', el);
  let link = null, timer, seq = 0, shared = null;
  const hint = canShareTarget ? 'Sneller: deel een album vanuit Qobuz, Spotify, Tidal of Apple Music naar deze app.' : 'Sneller: kopieer de link van een album in Qobuz, Spotify, Tidal of Apple Music en plak hem hier.';
  const foot = `<div class="addfoot"><button class="link" data-manual>Niet gevonden? Handmatig invoeren</button><p class="note">${hint}</p></div>`;
  const drawLink = () => { linkBox.innerHTML = link ? `<div class="linkchip">${ic('check', 'xs')}<span>Link van ${serviceName(link.service) || 'een dienst'} wordt bewaard</span><button data-unlink aria-label="Link weghalen">${ic('close', 'xs')}</button></div>` : ''; };
  const takeText = async raw => {
    const p = parseShared(raw); if (!p) return raw;
    if (p.url) { link = { url: p.url, service: p.service }; drawLink(); }
    if (p.artist || p.title) { shared = { artist: p.artist, title: p.title }; return [p.title, p.artist].filter(Boolean).join(' – '); }
    let q = p.query || '';
    if (!q && p.service === 'spotify_url') { out.innerHTML = loading('Titel ophalen bij Spotify…'); q = await spotifyTitle(p.url); }
    return q;
  };
  const run = async () => {
    const raw = inp.value.trim(); const my = ++seq;
    if (!raw) { out.innerHTML = (link ? `<p class="mute">Typ de artiest en het album erbij om te zoeken.</p>` : `<p class="mute">Zoek op artiest en album, bijvoorbeeld “Gojira Fortitude”.</p>`) + foot; return; }
    out.innerHTML = loading('Zoeken in MusicBrainz…');
    try {
      const res = await searchAlbums(shared && raw === [shared.title, shared.artist].filter(Boolean).join(' – ') ? shared : raw); if (my !== seq) return;
      const have = new Map(S.albums.filter(a => a.musicbrainz_id).map(a => [a.musicbrainz_id, a]));
      out.innerHTML = (res.length ? `<p class="sec-title">Gevonden in MusicBrainz</p>` + res.map((r, i) => `<div class="result" data-i="${i}" role="button" tabindex="0"><div class="cv"><img loading="lazy" alt="" src="${coverUrl(r.mbid, 250)}" onload="this.classList.add('ok')" onerror="this.remove()"></div>
          <div class="tx"><div class="t">${esc(r.title)}</div><div class="s">${esc(r.artist)}${r.year ? ' · ' + r.year : ''}${r.type ? ' · ' + esc(r.type) : ''}</div>
          ${have.has(r.mbid) ? `<div class="have">Staat al in ${where(have.get(r.mbid))}</div>` : ''}</div></div>`).join('') : '<p class="mute">Niets gevonden in MusicBrainz. Probeer andere woorden, of voer het album handmatig in.</p>') + foot;
      out._res = res;
    } catch (er) { if (my === seq) out.innerHTML = `<p class="err">${esc(errMsg(er))}</p>` + foot; }
  };
  el.addEventListener('click', e => {
    if (e.target.closest('[data-unlink]')) { link = null; drawLink(); return; }
    if (e.target.closest('[data-manual]')) {
      const guess = shared || parseShared(inp.value) || {};
      return openConfirm({ artist: guess.artist || '', title: guess.title || '', status: 'nieuw', subgenres: [], ...(link?.service ? { [link.service]: link.url } : {}) }, { manual: true, fromAdd: true });
    }
    const r = e.target.closest('[data-i]'); if (!r) return;
    const hit = out._res[+r.dataset.i]; const dup = S.albums.find(a => a.musicbrainz_id === hit.mbid);
    if (dup) return openDetail(dup);
    openConfirm({ artist: hit.artist, title: hit.title, year: hit.year, is_compilation: hit.is_compilation, status: 'nieuw', is_favorite: false,
      musicbrainz_id: hit.mbid, cover_url: coverUrl(hit.mbid, 500), subgenres: [], ...(link?.service ? { [link.service]: link.url } : {}) }, { hit, fromAdd: true });
  });
  inp.addEventListener('input', () => {
    clearTimeout(timer);
    if (/https?:\/\//.test(inp.value)) { timer = setTimeout(async () => { inp.value = await takeText(inp.value); run(); }, 150); return; }
    shared = null; timer = setTimeout(run, 450);
  });
  (async () => { if (initial) inp.value = await takeText(initial); run(); })();
}
const loading = msg => `<div class="loading"><div class="spin md"></div><span class="mute">${esc(msg)}</span></div>`;
const serviceName = f => Object.values(SERVICES).find(([, k]) => k === f)?.[0] || '';

// ───────────────────────── Bevestigen (compact) en bewerken (volledig)
function openConfirm(draft, opts) { openEdit(draft, { ...opts, isNew: true }); }
function openEdit(a, { isNew = false, manual = false, hit = null, fromAdd = false, onSaved } = {}) {
  const form = { ...a }; const openedCover = a.cover_url || null;
  const tags = (a.subgenres || []).map(subById).filter(Boolean).map(s => ({ ...s }));
  let tagsTouched = false, expanded = !isNew || manual, linksOpen = !isNew, mainsOpen = false, details = hit ? 'loading' : 'done', saving = false, tried = !isNew;
  const pref = S.settings.preferred_service || 'qobuz';
  const firstLink = Object.values(SERVICES).map(([, f]) => f).find(f => form[f]) || SERVICES[pref][1];
  const entry = screen(`<header class="head">${back()}<h1>${isNew ? 'Album toevoegen' : 'Bewerken'}</h1></header><div class="body" id="ef"></div>`, { label: isNew ? 'Album toevoegen' : 'Bewerken' });
  const el = entry.el;
  const dupHtml = dup => dup ? `<p class="warn">${ic('info', 'xs')} Dit album staat al in ${where(dup)}. <button class="link" data-dup="${dup.id}">Bekijken</button></p>` : '';
  const dupOf = () => S.albums.find(x => x.id !== a.id && x.artist.toLowerCase() === String(form.artist || '').toLowerCase() && x.title.toLowerCase() === String(form.title || '').toLowerCase());
  const draw = () => {
    const derived = new Set(tags.filter(t => !isMarker(t)).flatMap(t => t.mains));
    const markers = new Set(tags.filter(isMarker).flatMap(t => t.mains));
    const primary = tags.find(t => t.mains.length)?.mains[0];
    const allMains = [...new Set([...derived, ...markers])].sort((x, y) => (x === primary ? -1 : y === primary ? 1 : mainById(x).sort - mainById(y).sort));
    const dup = dupOf();
    const noMain = details === 'done' && !allMains.length && !tags.some(t => t.mains.length);
    const noYear = !validYear(form.year);
    if (noYear && !expanded) expanded = true;
    if (noMain && !mainsOpen) mainsOpen = true;
    const showErr = tried || !manual; // een leeg handmatig formulier begint niet met rode meldingen
    const meta = [form.year, form.label, countryName(form.country)].filter(Boolean).map(esc).join(' · ');
    $('#ef', el).innerHTML = `
      <div class="ehead">${cover(form, 250).replace('class="cv"', 'class="cv big"')}
        <div style="min-width:0"><div class="et">${esc(form.title || 'Nieuw album')}</div><div class="ea">${esc(form.artist || '')}</div>
        <div class="em">${meta}${details === 'loading' ? `${meta ? ' · ' : ''}<span class="spin sm"></span> label en land ophalen…` : ''}</div>
        ${isNew && !manual ? `<button class="link" data-expand>${expanded ? 'Gegevens verbergen' : 'Gegevens aanpassen'}</button>` : ''}
        ${!isNew ? `<button class="btn small rs" data-research>${ic('search', 'xs')} Opnieuw zoeken</button>` : ''}</div></div>
      <div id="dupw">${dupHtml(dup)}</div>
      ${expanded ? `<div class="fields">
        <div class="field"><label for="f-artist">Artiest</label><input class="input" id="f-artist" name="artist" value="${esc(form.artist)}"></div>
        <div class="field"><label for="f-title">Album</label><input class="input" id="f-title" name="title" value="${esc(form.title)}"></div>
        <div class="two"><div class="field"><label for="f-year">Jaar</label><input class="input ${noYear ? 'bad' : ''}" id="f-year" name="year" inputmode="numeric" maxlength="4" value="${esc(form.year || '')}" aria-invalid="${noYear}"><span class="err small ${noYear && showErr ? '' : 'hidden'}" id="yerr">Vul een geldig jaar in</span></div>
          <div class="field cpick"><label for="f-country">Land van herkomst</label><input class="input" id="f-country" data-country value="${esc(countryName(form.country))}" autocomplete="off" placeholder="Zoek een land"><div class="suggest hidden" id="csug"></div></div></div>
        <div class="field"><label for="f-label">Label</label><input class="input" id="f-label" name="label" value="${esc(form.label || '')}"></div></div>` : ''}
      <div><p class="sec-title">Subgenres</p>
        <div class="taginput">${tags.map((t, i) => isMarker(t) ? '' : `<span class="chip on">${t.mains.length ? esc(t.name) : `<button class="fix" data-fixtag="${i}">${esc(t.name)} <span class="err">· kies hoofdgenre</span></button>`}<button data-untag="${i}" aria-label="${esc(t.name)} weghalen">${ic('close', 'xs')}</button></span>`).join('')}
          ${details === 'loading' && !tagsTouched ? '<span class="mute"><span class="spin sm"></span> genres ophalen…</span>' : ''}</div>
        <input class="input" id="tagq" placeholder="Subgenre toevoegen" style="margin-top:10px" autocomplete="off" aria-label="Subgenre toevoegen"><div id="tags"></div></div>
      <div id="mainsbox"><p class="sec-title">Hoofdgenres${noMain ? ' · kies er minimaal één' : ''}</p>
        ${mainsOpen ? `<p class="note" style="margin:0 0 10px">Tik om een hoofdgenre aan of uit te zetten. Met een slotje: komt van een subgenre, verander je via dat subgenre.</p>
          <div class="chips">${S.mains.map(m => { const on = derived.has(m.id) || markers.has(m.id), lk = derived.has(m.id);
            return `<button class="chip ${on ? 'sel' : ''} ${lk ? 'locked' : ''}" data-main="${m.id}" aria-pressed="${on}"${lk ? ` aria-disabled="true" aria-label="${esc(m.name)}, komt van een subgenre"` : ''}>${esc(m.name)}${lk ? ic('lock', 'xs') : ''}</button>`; }).join('')}</div>`
        : `<div class="chips">${allMains.map(m => { const nm = esc(mainById(m).name), lo = !derived.has(m);
            return `<span class="chip ${m === primary ? 'mg' : ''}">${m === primary ? nm : `<button class="fix" data-primary="${m}" aria-label="${nm} voorop zetten">${nm}</button>`}${lo && derived.size ? `<button class="x" data-unmain="${m}" aria-label="${nm} weghalen">${ic('close', 'xs')}</button>` : ''}</span>`; }).join('') || '<span class="mute">Nog geen</span>'}</div>
          ${(() => { const der = allMains.filter(m => derived.has(m)), lo = allMains.filter(m => !derived.has(m)), nm = m => esc(mainById(m).name);
            const t = [lo.length && der.length ? `${joinNl(der.map(nm))} ${der.length === 1 ? 'komt' : 'komen'} van je subgenres. ${joinNl(lo.map(nm))} ${lo.length === 1 ? 'is' : 'zijn'} los toegevoegd.` : '',
              allMains.length > 1 ? 'Het eerste hoofdgenre bepaalt waar het album in Favorieten staat; tik op een ander om het voorop te zetten.' : ''].filter(Boolean).join(' ');
            return t ? `<p class="note">${t}</p>` : ''; })()}`}
        ${noMain && showErr ? '<p class="err small" style="margin:10px 0 0">Dit album heeft nog geen hoofdgenre. Tik er een aan, of voeg een subgenre toe.</p>' : ''}
        ${noMain ? '' : `<button class="link tg" data-mainsopen aria-expanded="${mainsOpen}" aria-controls="mainsbox" style="margin-top:10px">Hoofdgenres aanpassen${ic(mainsOpen ? 'up' : 'down', 'xs')}</button>`}</div>
      <div><p class="sec-title">Toevoegen aan</p><div class="seg" role="radiogroup"><button class="${form.status === 'nieuw' ? 'on' : ''}" data-st="nieuw" role="radio" aria-checked="${form.status === 'nieuw'}">Nieuw in ${year()}</button><button class="${form.status === 'collectie' ? 'on' : ''}" data-st="collectie" role="radio" aria-checked="${form.status === 'collectie'}">Mijn collectie</button></div></div>
      <div class="card"><button class="item" data-fv><span class="grow">Favoriet</span><span class="switch ${form.is_favorite ? 'on' : ''}"></span></button>
        <button class="item" data-comp><span class="grow">Verzamelalbum<span class="sub">Various Artists</span></span><span class="switch ${form.is_compilation ? 'on' : ''}"></span></button></div>
      <div class="fields"><div class="field"><label for="l-${firstLink}">Link (${serviceName(firstLink)})</label><input class="input" id="l-${firstLink}" name="${firstLink}" value="${esc(form[firstLink] || '')}" placeholder="https://"></div>
        ${linksOpen ? Object.values(SERVICES).filter(([, f]) => f !== firstLink).map(([nm, f]) => `<div class="field"><label for="l-${f}">${nm}</label><input class="input" id="l-${f}" name="${f}" value="${esc(form[f] || '')}" placeholder="https://"></div>`).join('')
          + `<div class="field"><label for="l-cover">Hoes (afbeelding)</label><input class="input" id="l-cover" name="cover_url" value="${esc(form.cover_url || '')}" placeholder="https://"></div>`
          : `<button class="link tg" data-links aria-expanded="false">Andere links: ${Object.values(SERVICES).filter(([, f]) => f !== firstLink).map(([nm]) => nm).join(', ')}${ic('down', 'xs')}</button>`}</div>
      <p class="err hidden" id="eerr" role="alert"></p>
      <div class="actionbar"><div class="btnrow"><button class="btn desk-only" data-close>Annuleren</button><button class="btn red" data-save>${isNew ? 'Opslaan' : 'Wijzigingen opslaan'}</button></div></div>`;
    saveState(); bars(el);
  };
  // Opslaan kan pas met een jaar en minimaal één hoofdgenre
  function saveState() {
    const b = el.querySelector('[data-save]'); if (!b || saving) return;
    const y = validYear(form.year), g = tags.some(t => t.mains.length), named = !!(form.artist && form.title);
    const loadingG = details === 'loading' && !tagsTouched, loose = tags.some(t => !t.mains.length);
    const why = !named ? 'Vul artiest en album in' : !y && !g && !loadingG ? 'Vul eerst jaar en hoofdgenre in' : !y ? 'Vul eerst het jaar in'
      : loadingG ? 'Genres ophalen…' : !g ? 'Kies eerst een hoofdgenre' : loose ? 'Kies bij elk subgenre een hoofdgenre' : '';
    b.disabled = !!why; b.textContent = why || (isNew ? 'Opslaan' : 'Wijzigingen opslaan');
  }
  draw();
  // Label, land en genres op de achtergrond ophalen; wat je zelf al invulde blijft staan.
  if (hit) albumDetails(hit).then(det => {
    if (!el.isConnected) return;
    if (saving) { details = 'done'; return; }
    if (!form.label && det.label) form.label = det.label;
    if (!form.country && det.country) form.country = det.country;
    if (!tagsTouched) for (const g0 of mbGenres(det.genres)) addTag(g0, true);
    details = 'done'; draw();
  }).catch(() => { details = 'done'; if (el.isConnected && !saving) draw(); });
  function addTag(raw, auto = false) {
    const mg = mainFor(raw);
    if (mg) { if (!tags.some(t => t.mains.includes(mg.id))) tags.push(markerFor(mg)); return; }
    const name = genreName(raw); const k = canonKey(name);
    if (tags.some(t => canonKey(t.name) === k)) return;
    const ex = S.subgenres.find(s => canonKey(s.name) === k);
    tags.push(ex ? { ...ex } : { id: null, name, mains: auto ? guessMains(name) : [] });
  }
  const markerFor = mg => { const ex = S.subgenres.find(s => isMarker(s) && mainFor(s.name)?.id === mg.id); return ex ? { ...ex } : { id: null, name: mg.name, mains: [mg.id] }; };
  const sync = () => el.querySelectorAll('input[name]').forEach(i => form[i.name] = i.value.trim());
  const sugBox = () => $('#tags', el);
  function drawSuggest(qRaw) {
    const q = qRaw.trim(); const box = sugBox(); if (!q) { box.innerHTML = ''; return; }
    const ql = q.toLowerCase();
    const used = new Set(tags.map(t => genreKey(t.name)));
    const sim = similar(q, realSubs()).filter(s => !used.has(genreKey(s.name)));
    const contains = realSubs().filter(s => s.name.toLowerCase().includes(ql) && !used.has(genreKey(s.name)) && !sim.includes(s));
    const exact = S.subgenres.some(s => canonKey(s.name) === canonKey(q)) || mainFor(q);
    const mg = mainFor(q);
    box.innerHTML = `<div class="suggest" style="margin-top:10px">${mg ? `<button data-addmain="${mg.id}">Hoofdgenre ${esc(mg.name)}</button>` : ''}
      ${sim.slice(0, 3).map(s => `<button data-addsub="${s.id}">${genreKey(s.name) === genreKey(q) ? '' : 'Bedoel je '}<b>${esc(s.name)}</b><span class="mute"> · ${s.mains.map(m => esc(mainById(m)?.name)).join(', ')}</span></button>`).join('')}
      ${contains.slice(0, 5).map(s => `<button data-addsub="${s.id}">${esc(s.name)}<span class="mute"> · ${s.mains.map(m => esc(mainById(m)?.name)).join(', ')}</span></button>`).join('')}
      ${exact ? '' : `<button data-newsub="${esc(genreName(q))}">Nieuw subgenre: “${esc(genreName(q))}”</button>`}</div>`;
  }
  el.addEventListener('input', e => {
    if (e.target.name) { form[e.target.name] = e.target.value.trim(); if (['artist', 'title'].includes(e.target.name)) $('#dupw', el).innerHTML = dupHtml(dupOf());
      if (e.target.name === 'year') { const ok = validYear(form.year); e.target.classList.toggle('bad', !ok); e.target.setAttribute('aria-invalid', !ok); $('#yerr', el)?.classList.toggle('hidden', ok || !tried); }
      saveState(); }
    if (e.target.id === 'tagq') drawSuggest(e.target.value);
    if (e.target.matches('[data-country]')) {
      const q = e.target.value.trim().toLowerCase(); const box = $('#csug', el);
      const hits = q ? COUNTRIES.filter(([c, nm]) => nm.toLowerCase().startsWith(q) || c.toLowerCase() === q).slice(0, 6) : [];
      box.classList.toggle('hidden', !hits.length);
      box.innerHTML = hits.map(([c, nm]) => `<button data-cc="${c}">${esc(nm)}</button>`).join('');
      if (!q) form.country = null;
    }
  });
  el.addEventListener('keydown', e => {
    if (e.target.id === 'tagq' && e.key === 'Enter') { e.preventDefault(); sugBox().querySelector('button')?.click(); }
    if (e.target.id === 'tagq' && e.key === 'ArrowDown') { e.preventDefault(); sugBox().querySelector('button')?.focus(); }
    if (e.target.closest?.('.suggest') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); (e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling)?.focus(); }
  });
  el.addEventListener('focusout', e => { if (e.target.matches?.('[data-country]')) setTimeout(() => { const b = $('#csug', el); if (b && !b.contains(document.activeElement)) b.classList.add('hidden'); if (form.country) e.target.value = countryName(form.country); }, 150); });
  el.addEventListener('click', e => {
    if (e.target.closest('[data-research]')) { sync(); return openResearch({ ...form, subgenres: tags.map(t => t.id).filter(Boolean) }, (det, hit, o) => {
      form.musicbrainz_id = hit.mbid; form.cover_url = coverUrl(hit.mbid, 500);
      if (det.year || hit.year) form.year = det.year || hit.year;
      if (det.label) form.label = det.label;
      if (det.country) form.country = det.country;
      if (o.name) { form.title = det.title || hit.title || form.title; form.artist = det.artist || hit.artist || form.artist; }
      for (const f of LINK_FIELDS) if (!form[f] && det.links[f]) form[f] = det.links[f];
      if (o.genres && det.genres.length) { tags.length = 0; for (const g0 of mbGenres(det.genres)) addTag(g0, true); tagsTouched = true; }
      expanded = true; linksOpen = true; draw();
      toast('Ingevuld. Controleer en sla op.');
    }); }
    const t = e.target.closest('[data-primary],[data-fixtag],[data-st],[data-fv],[data-comp],[data-main],[data-unmain],[data-untag],[data-addsub],[data-addmain],[data-newsub],[data-save],[data-expand],[data-links],[data-mainsopen],[data-cc],[data-dup]'); if (!t) return;
    sync(); const d = t.dataset;
    if (d.primary) {
      const m = +d.primary; const mk = tags.findIndex(x => isMarker(x) && x.mains.includes(m));
      if (mk >= 0) tags.unshift(tags.splice(mk, 1)[0]);
      else { const i = tags.findIndex(x => x.mains[0] === m); tags.unshift(i >= 0 ? tags.splice(i, 1)[0] : markerFor(mainById(m))); }
      tagsTouched = true; draw(); $('[data-mainsopen]', el)?.focus({ preventScroll: true }); return;
    }
    if (d.fixtag) { const tg = tags[+d.fixtag]; return pickMains(tg.name, [], mains => { tg.mains = mains; draw(); }); }
    if (d.st) form.status = d.st;
    else if ('fv' in d) form.is_favorite = !form.is_favorite;
    else if ('comp' in d) { form.is_compilation = !form.is_compilation; if (form.is_compilation && !form.artist) form.artist = 'Various Artists'; }
    else if ('expand' in d) expanded = !expanded;
    else if ('links' in d) linksOpen = true;
    else if ('mainsopen' in d) mainsOpen = !mainsOpen;
    else if (d.cc) { form.country = d.cc; }
    else if (d.dup) return openDetail(find(d.dup));
    else if (d.main) {
      const m = +d.main;
      if (t.classList.contains('locked')) return toast('Dit hoofdgenre volgt uit een subgenre. Haal dat subgenre weg om het te veranderen.');
      const i = tags.findIndex(x => isMarker(x) && x.mains.includes(m));
      if (i >= 0) tags.splice(i, 1); else tags.push(markerFor(mainById(m)));
      tagsTouched = true;
    }
    else if (d.unmain) { const m = +d.unmain; for (let i = tags.length - 1; i >= 0; i--) if (isMarker(tags[i]) && tags[i].mains.includes(m)) tags.splice(i, 1); tagsTouched = true; }
    else if ('untag' in d) { tags.splice(+d.untag, 1); tagsTouched = true; }
    else if (d.addsub) { tags.push({ ...subById(+d.addsub) }); tagsTouched = true; }
    else if (d.addmain) { addTag(mainById(+d.addmain).name); tagsTouched = true; }
    else if (d.newsub) { tagsTouched = true; return pickMains(d.newsub, guessMains(d.newsub), mains => { tags.push({ id: null, name: d.newsub, mains }); draw(); $('#tagq', el)?.focus(); }); }
    else if ('save' in d) return save();
    const focusTag = ['addsub', 'addmain'].some(k => k in d);
    // Focus terug op dezelfde knop na het opnieuw tekenen (toetsenbord)
    const again = d.main ? `[data-main="${d.main}"]` : ('mainsopen' in d || d.unmain || d.primary) ? '[data-mainsopen]' : d.st ? `[data-st="${d.st}"]` : 'fv' in d ? '[data-fv]' : 'comp' in d ? '[data-comp]' : null;
    draw(); if (focusTag) $('#tagq', el)?.focus(); else if (again) $(again, el)?.focus({ preventScroll: true });
  });
  async function save() {
    if (saving) return;
    sync(); tried = true;
    const fail = m => { const err = $('#eerr', el); if (!err) return toast(m); err.textContent = m; err.classList.remove('hidden'); err.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    if (!form.artist || !form.title) { expanded = true; draw(); return fail('Vul ten minste artiest en album in.'); }
    if (!validYear(form.year)) { expanded = true; draw(); return fail(`Vul een geldig jaar in (1900 tot ${year() + 1}).`); }
    if (!tags.some(t => t.mains.length)) { mainsOpen = true; draw(); return fail('Kies minimaal één hoofdgenre.'); }
    if (tags.some(t => !t.mains.length)) return fail('Kies bij elk subgenre een hoofdgenre. Haal het subgenre weg en voeg het opnieuw toe.');
    const bad = Object.values(SERVICES).map(([, f]) => f).concat('cover_url').find(f => form[f] && !/^https:\/\//i.test(form[f]));
    if (bad) return fail('Links moeten met https:// beginnen.');
    const btn = el.querySelector('[data-save]'); saving = true; btn.disabled = true; btn.innerHTML = `<span class="spin sm"></span> Opslaan…`;
    try {
      const ids = [];
      for (const t of tags) {
        if (t.id) { ids.push(t.id); continue; }
        const ex = S.subgenres.find(s => canonKey(s.name) === canonKey(t.name));
        if (ex) { ids.push(ex.id); continue; }
        const s = await db.createSubgenre(isMarker(t) ? mainFor(t.name).name : genreName(t.name), t.mains); S.subgenres.push(s); ids.push(s.id);
      }
      // Hoes niet aangeraakt: de actuele waarde bewaren (een kopie op de achtergrond kan hem intussen hebben vervangen)
      const live = a.id ? find(a.id) : null;
      if (live && (form.cover_url || null) === openedCover) form.cover_url = live.cover_url;
      const before = live?.cover_url;
      const saved = await db.saveAlbum({ ...form, id: a.id }, [...new Set(ids)]);
      if (isOwnCover(before) && before !== saved.cover_url) db.removeCovers([before]).catch(() => {});
      if (a.id) Object.assign(a, saved); else S.albums.unshift(saved);
      writeCache(); closeTop(fromAdd ? 2 : 1); onSaved?.(); rerenderMain(); queueCover(saved.id);
      toast(isNew ? `${saved.title} staat in ${saved.status === 'nieuw' ? 'Nieuw' : 'je collectie'}` : 'Opgeslagen');
    } catch (er) { saving = false; draw(); fail('Opslaan mislukt: ' + errMsg(er)); const b2 = el.querySelector('[data-save]'); if (b2 && !b2.disabled) b2.textContent = 'Opnieuw proberen'; }
  }
}
function pickMains(name, preset, done) {
  const sel = new Set(preset);
  sheet(`<h3>${esc(name)}</h3><p class="mute" style="margin:0">Onder welk hoofdgenre valt dit subgenre? Meer dan één mag.</p>
    <div class="chips">${S.mains.map(m => `<button class="chip ${sel.has(m.id) ? 'sel' : ''}" data-m="${m.id}" aria-pressed="${sel.has(m.id)}">${esc(m.name)}</button>`).join('')}</div>
    <button class="btn red wide" data-ok>Toevoegen</button>`, el => {
    el.onclick = e => {
      const c = e.target.closest('[data-m]'); if (c) { const m = +c.dataset.m; sel.has(m) ? sel.delete(m) : sel.add(m); c.classList.toggle('sel'); c.setAttribute('aria-pressed', sel.has(m)); }
      if (e.target.closest('[data-ok]')) { if (!sel.size) return toast('Kies minstens één hoofdgenre'); closeTop(); done([...sel]); }
    };
  });
}

// Vaste actiebalk: dunne lijn erboven zodra er inhoud onder doorloopt
function bars(root) {
  const bar = root.querySelector('.actionbar'); if (!bar) return;
  const sc = bar.closest('.sheet') || (isDesk() ? bar.closest('.panel') : bar.closest('.screen')); if (!sc) return;
  bar._upd = () => bar.classList.toggle('lined', sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2);
  if (!sc._dwbars) { sc._dwbars = true; const all = () => sc.querySelectorAll('.actionbar').forEach(b => b._upd?.()); sc.addEventListener('scroll', all, { passive: true }); addEventListener('resize', all, { passive: true }); }
  requestAnimationFrame(() => bar._upd?.());
}
// ───────────────────────── Instellingen
// Op de telefoon overal de terugpijl. Op de Mac: 'close' = kruisje rechts (paneel vanuit het hoofdscherm),
// 'back' = terugpijl links (scherm vanuit een ander paneel), 'panel' = pijltje naar rechts (Albumdetail schuift weg).
const back = (kind = 'back') => !isDesk() || kind === 'back' ? `<button class="iconbtn" data-close aria-label="Terug">${ic('back')}</button>`
  : kind === 'panel' ? `<button class="iconbtn" data-close aria-label="Paneel sluiten">${ic('right')}</button>`
  : `<button class="iconbtn closer" data-close aria-label="Sluiten">${ic('close')}</button>`;
function openSettings() {
  const sEntry = screen(`<header class="head">${back('close')}<h1>Instellingen</h1></header><div class="body" id="sb"></div>`, { label: 'Instellingen' });
  const el = sEntry.el;
  const draw = () => {
    const p = S.settings.preferred_service;
    const old = S.mains.some(m => m.name === 'Elektronisch');
    $('#sb', el).innerHTML = `${old ? `<p class="warn">${ic('info', 'xs')} Draai 02_build5.sql in Supabase om genres en opslaan bij te werken.</p>` : ''}
      <div><p class="sec-title">Afspelen met</p><div class="card" role="radiogroup">${Object.entries(SERVICES).map(([k, [nm]]) => `<button class="item" data-svc="${k}" role="radio" aria-checked="${p === k}"><span class="grow">${nm}</span><span class="radio ${p === k ? 'on' : ''}"></span></button>`).join('')}</div>
        <p class="note">De afspeelknop opent het album in deze dienst. Zonder opgeslagen link vraagt Deadwax je bij Qobuz om de link; bij andere diensten opent de zoekpagina.</p></div>
      <div><p class="sec-title">Genres</p><div class="card"><button class="item" data-mains>${ic('tag', 's')}<span class="grow">Hoofdgenres</span><span class="val">${S.mains.length}</span>${ic('right', 's')}</button>
        <button class="item" data-genres>${ic('tag', 's')}<span class="grow">Subgenres</span><span class="val">${realSubs().length}</span>${ic('right', 's')}</button></div></div>
      <div><p class="sec-title">Nieuw</p><div class="card"><button class="item" data-rem role="switch" aria-checked="${!!S.settings.year_end_reminder}"><span class="grow">Herinnering jaarafsluiting in december<span class="sub">Een melding bovenaan Nieuw, in december en januari</span></span><span class="switch ${S.settings.year_end_reminder ? 'on' : ''}"></span></button>
        <button class="item" data-closelist>${ic('flame', 's')}<span class="grow">Lijst afsluiten<span class="sub">Nieuw in ${year()} afsluiten en Nieuw in ${year() + 1} beginnen</span></span>${ic('right', 's')}</button></div></div>
      <div><p class="sec-title">Je gegevens</p><div class="card">
        <button class="item" data-exp="json">${ic('download', 's')}<span class="grow">Alles exporteren<span class="sub">JSON, om terug te zetten</span></span></button>
        <button class="item" data-exp="csv">${ic('download', 's')}<span class="grow">Exporteren als CSV<span class="sub">Voor Excel of Numbers</span></span></button>
        <button class="item" data-imp>${ic('upload', 's')}<span class="grow">Importeren<span class="sub">JSON of CSV</span></span></button>
        <button class="item" data-mb>${ic('searchcheck', 's')}<span class="grow">${MB_TITLE}<span class="sub">${(() => { const t = roundCounts().total, k = needsEnrich().length; return k ? `${n(k, 'album', 'albums')} nog niet nagekeken` : t ? `${t} om na te lopen` : 'Gegevens ophalen, aanvullen en vergelijken'; })()}</span></span>${ic('right', 's')}</button>
        <button class="item" data-qobuz>${ic('link', 's')}<span class="grow">Linken met Qobuz<span class="sub">${n(S.albums.filter(a => !a.qobuz_url).length, 'album', 'albums')} zonder Qobuz-link</span></span>${ic('right', 's')}</button>
        <button class="item" data-covers>${ic('image', 's')}<span class="grow">Hoezen in eigen opslag<span class="sub">${coverStats().all ? `${coverStats().own} van ${coverStats().all} gekopieerd${S.coverBytes ? ' · ' + mbSize(S.coverBytes) : ''}` : 'Nog geen hoezen'}</span></span>${ic('right', 's')}</button></div></div>
      <div><p class="sec-title">Over</p><div class="card"><button class="item" data-about>${ic('info', 's')}<span class="grow">Over Deadwax</span><span class="val">${VERSION}</span>${ic('right', 's')}</button>
        <button class="item" data-out>${ic('logout', 's')}<span class="grow">Uitloggen</span></button></div></div>`;
  };
  draw(); settingsDraw = draw;
  if (coverStats().own) db.coverBytes().then(b => { S.coverBytes = b; if (settingsDraw === draw) draw(); }).catch(() => {}); onClosed(sEntry, () => { if (settingsDraw === draw) settingsDraw = null; });
  el.addEventListener('click', async e => {
    const t = e.target.closest('[data-svc],[data-genres],[data-mains],[data-rem],[data-closelist],[data-exp],[data-imp],[data-mb],[data-qobuz],[data-covers],[data-about],[data-out]'); if (!t) return;
    const d = t.dataset;
    if (d.svc) { const prev = S.settings.preferred_service; S.settings.preferred_service = d.svc; draw(); try { await db.saveSettings({ preferred_service: d.svc }); writeCache(); } catch (er) { S.settings.preferred_service = prev; draw(); toast('Opslaan mislukt: ' + errMsg(er)); } }
    if ('rem' in d) { S.settings.year_end_reminder = !S.settings.year_end_reminder; draw(); try { await db.saveSettings({ year_end_reminder: S.settings.year_end_reminder }); writeCache(); } catch (er) { S.settings.year_end_reminder = !S.settings.year_end_reminder; draw(); toast('Opslaan mislukt: ' + errMsg(er)); } }
    if ('closelist' in d) return byTab('nieuw').length ? closeList() : toast(`Er staat niets op Nieuw in ${year()}`);
    if ('genres' in d) openGenres(draw);
    if ('mains' in d) openMains();
    if (d.exp) exportData(d.exp);
    if ('imp' in d) importData();
    if ('qobuz' in d) openQobuzLinks();
    if ('covers' in d) { if (S.cv?.running) return coverSheet(); startCovers(); }
    if ('mb' in d) {
      if (S.mb?.running) return progressSheet();
      if (!needsEnrich().length && roundCounts().total) return openRound();
      startMB();
    }
    if ('about' in d) openAbout();
    if ('out' in d && await confirmDialog('Uitloggen?', 'Je collectie blijft bewaard. Log opnieuw in om verder te gaan.', 'Uitloggen')) { if (!db.demo) localStorage.removeItem(CACHE_KEY); clearMbState(); await db.signOut(); location.reload(); }
  });
}
function openMains() {
  const c = m => S.albums.filter(a => albumMains(a).includes(m.id)).length;
  screen(`<header class="head">${back()}<h1>Hoofdgenres</h1></header><div class="body"><div class="card">${S.mains.map(m => `<div class="item"><span class="grow">${esc(m.name)}</span><span class="val">${n(c(m), 'album', 'albums')}</span></div>`).join('')}</div>
    <p class="note" style="margin:0">De 15 hoofdgenres liggen vast. Je eigen indeling maak je met subgenres; die koppel je aan een of meer hoofdgenres.</p></div>`, { label: 'Hoofdgenres' });
}
function openGenres(onChange) {
  const { el } = screen(`<header class="head">${back()}<h1>Subgenres</h1></header><div class="body" id="gb"></div>`, { label: 'Subgenres' });
  const use = id => S.albums.filter(a => (a.subgenres || []).includes(id)).length;
  const draw = () => {
    $('#gb', el).innerHTML = S.mains.map(m => {
      const subs = realSubs().filter(s => s.mains.includes(m.id)).sort((a, b) => collator.compare(a.name, b.name));
      return subs.length ? `<div><p class="sec-title">${esc(m.name)}</p><div class="card">${subs.map(s => `<button class="item" data-sg="${s.id}"><span class="grow">${esc(s.name)}<span class="sub">${s.mains.length > 1 ? 'Ook onder ' + s.mains.filter(x => x !== m.id).map(x => esc(mainById(x)?.name)).join(', ') + ' · ' : ''}${n(use(s.id), 'album', 'albums')}</span></span>${ic('right', 's')}</button>`).join('')}</div></div>` : '';
    }).join('') || '<p class="mute">Nog geen subgenres. Ze ontstaan vanzelf als je albums toevoegt.</p>';
  };
  const changed = () => { writeCache(); draw(); onChange?.(); rerenderMain(); };
  async function merge(from, into) {
    try { await db.mergeSubgenres(from.id, into.id); }
    catch (er) { return toast('Samenvoegen mislukt: ' + errMsg(er)); }
    for (const a of S.albums) if ((a.subgenres || []).includes(from.id)) a.subgenres = [...new Set(a.subgenres.map(x => x === from.id ? into.id : x))];
    into.mains = [...new Set([...into.mains, ...from.mains])]; S.subgenres = S.subgenres.filter(x => x !== from); changed();
    toast(`${from.name} is samengevoegd met ${into.name}`);
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-sg]'); if (!b) return;
    const s = subById(+b.dataset.sg); const sel = new Set(s.mains);
    sheet(`<h3>Subgenre</h3><div class="field"><label for="sgn">Naam</label><input class="input" id="sgn" value="${esc(s.name)}"></div>
      <div><p class="sec-title">Hoofdgenres</p><div class="chips">${S.mains.map(m => `<button class="chip ${sel.has(m.id) ? 'sel' : ''}" data-m="${m.id}" aria-pressed="${sel.has(m.id)}">${esc(m.name)}</button>`).join('')}</div></div>
      <button class="btn red wide" data-ok>Opslaan</button>
      <div class="two"><button class="btn" data-merge>Samenvoegen met…</button><button class="btn danger" data-del>Verwijderen</button></div>`, (sh, entry) => {
      sh.onclick = async ev => {
        const c = ev.target.closest('[data-m]'); if (c) { const m = +c.dataset.m; sel.has(m) ? sel.delete(m) : sel.add(m); c.classList.toggle('sel'); return; }
        if (ev.target.closest('[data-ok]')) {
          if (!sel.size) return toast('Kies minstens één hoofdgenre');
          const name = genreName($('#sgn', sh).value) || s.name;
          const other = S.subgenres.find(x => x !== s && genreKey(x.name) === genreKey(name));
          if (other) { return closeThen(entry, async () => { if (await confirmDialog(`“${other.name}” bestaat al`, `Wil je “${s.name}” samenvoegen met “${other.name}”? Alle albums krijgen dan “${other.name}”.`, 'Samenvoegen', false)) merge(s, other); }); }
          const prev = { name: s.name, mains: s.mains };
          s.name = name; s.mains = [...sel]; closeTop(); changed();
          try { await db.updateSubgenre(s.id, s.name, s.mains); } catch (er) { Object.assign(s, prev); changed(); toast('Opslaan mislukt: ' + errMsg(er)); }
        }
        if (ev.target.closest('[data-merge]')) closeThen(entry, () => pickSubgenre(`${s.name} samenvoegen met…`, s, into => merge(s, into)));
        if (ev.target.closest('[data-del]')) closeThen(entry, async () => {
          if (!await confirmDialog('Subgenre verwijderen?', `“${s.name}” wordt bij ${n(use(s.id), 'album', 'albums')} weggehaald.`, 'Verwijderen')) return;
          try { await db.deleteSubgenre(s.id); } catch (er) { return toast('Verwijderen mislukt: ' + errMsg(er)); }
          S.subgenres = S.subgenres.filter(x => x !== s); for (const a of S.albums) a.subgenres = (a.subgenres || []).filter(x => x !== s.id); changed();
        });
      };
    });
  });
  draw();
}
function pickSubgenre(title, except, done) {
  sheet(`<h3>${esc(title)}</h3><input class="input" id="psq" placeholder="Zoek een subgenre" autocomplete="off" autofocus><div class="card" id="psl" style="max-height:50vh;overflow:auto"></div>`, (el, entry) => {
    const list = () => { const q = $('#psq', el).value.toLowerCase(); const sim = similar(q, realSubs()); $('#psl', el).innerHTML = realSubs().filter(s => s !== except && (!q || s.name.toLowerCase().includes(q) || sim.includes(s))).sort((a, b) => collator.compare(a.name, b.name)).map(s => `<button class="item" data-p="${s.id}"><span class="grow">${esc(s.name)}</span></button>`).join('') || '<div class="item mute">Niets gevonden</div>'; };
    list(); $('#psq', el).oninput = list;
    el.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { const s = subById(+b.dataset.p); closeThen(entry, async () => { if (await confirmDialog('Samenvoegen?', `Alle albums met “${except.name}” krijgen “${s.name}”. “${except.name}” verdwijnt.`, 'Samenvoegen', false)) done(s); }); } });
  });
}

function openAbout() {
  const c = byTab('collectie').length, f = byTab('favorieten').length, lists = new Set(byTab('collectie').map(a => a.year).filter(Boolean)).size;
  const when = S.lastSync ? new Date(S.lastSync).toLocaleTimeString('nl', { hour: '2-digit', minute: '2-digit' }) : null;
  const sync = S.offline ? `Offline${when ? ' · laatst bijgewerkt om ' + when : ''}` : when ? `Opgeslagen bij Supabase · gesynchroniseerd om ${when}` : 'Opgeslagen bij Supabase';
  const { el } = screen(`<header class="head">${back()}<h1>Over Deadwax</h1></header><div class="body">
    <div style="display:flex;flex-direction:column;gap:20px;align-items:center"><div class="about-card" style="width:100%"><div class="record"></div><div class="label"></div><img src="img/logo.svg" alt="Deadwax"></div>
    <div style="text-align:center"><div style="font-weight:600">Versie ${VERSION}</div><div class="mute" style="font-size:13px;margin-top:4px">Build ${BUILD} · ${BUILD_DATE}</div></div></div>
    <div class="stats"><div><b>${c}</b><span>albums</span></div><div><b>${f}</b><span>favorieten</span></div><div><b>${lists}</b><span>jaarlijsten</span></div></div>
    <div><p class="sec-title">Deadwax</p><div class="card"><button class="item" data-new><span class="grow">Wat is nieuw<span class="sub">${esc(CHANGELOG[0].title)}</span></span>${ic('right', 's')}</button>
      <div class="item"><span class="grow">Je gegevens<span class="sub">${esc(sync)}</span></span></div></div></div>
    <div><p class="sec-title">Met dank aan</p><div class="card"><a class="item" href="https://musicbrainz.org" target="_blank" rel="noopener"><span class="grow">MusicBrainz<span class="sub">Albumgegevens</span></span>${ic('ext', 's')}</a>
      <a class="item" href="https://coverartarchive.org" target="_blank" rel="noopener"><span class="grow">Cover Art Archive<span class="sub">Albumhoezen</span></span>${ic('ext', 's')}</a></div></div>
    <p class="mute" style="text-align:center;font-size:13px;margin:0">Gemaakt door Teun. Heavy rotation only.</p></div>`, { label: 'Over Deadwax' });
  el.addEventListener('click', e => {
    if (e.target.closest('[data-new]')) screen(`<header class="head">${back()}<h1>Wat is nieuw</h1></header><div class="body">${CHANGELOG.map(c => `<div><p class="sec-title">${esc(c.title)}</p><div class="card"><div class="item"><ul class="cl">${c.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div></div></div>`).join('')}</div>`, { label: 'Wat is nieuw' });
  });
}

// ───────────────────────── Export en import
const CSV_COLS = ['artist', 'title', 'year', 'label', 'country', 'status', 'is_favorite', 'is_compilation', 'subgenres', 'main_genres', 'spotify_url', 'qobuz_url', 'tidal_url', 'apple_music_url', 'cover_url', 'musicbrainz_id', 'added_at'];
function exportData(kind) {
  const rows = S.albums.map(a => ({ ...a, subgenres: (a.subgenres || []).map(subById).filter(s => s && !isMarker(s)).map(s => s.name), main_genres: albumMains(a).map(m => mainById(m)?.name) }));
  const stamp = new Date().toISOString().slice(0, 10);
  let blob, name;
  if (kind === 'json') {
    blob = new Blob([JSON.stringify({ app: 'deadwax', version: VERSION, exported: new Date().toISOString(), subgenres: realSubs().map(s => ({ name: s.name, main_genres: s.mains.map(m => mainById(m)?.name) })), albums: rows.map(({ id, user_id, updated_at, ...r }) => r) }, null, 2)], { type: 'application/json' });
    name = `deadwax-${stamp}.json`;
  } else {
    const q = v => { const s = Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    blob = new Blob(['﻿' + [CSV_COLS.join(';'), ...rows.map(r => CSV_COLS.map(c => q(r[c])).join(';'))].join('\r\n')], { type: 'text/csv' });
    name = `deadwax-${stamp}.csv`;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${n(S.albums.length, 'album', 'albums')} geëxporteerd`);
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  text = text.replace(/^﻿/, '');
  const first = text.split('\n')[0]; const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift().map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
const truthy = v => v === true || /^(1|true|ja|yes|x)$/i.test(String(v || '').trim());
const albumKey = a => `${String(a.artist).trim().toLowerCase()}|${String(a.title).trim().toLowerCase()}|${Number(a.year) || ''}`;

function importData() {
  // Safari geeft alleen een 'change' als het veld in de pagina staat
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,.csv,.txt,application/json,text/csv,text/plain';
  inp.style.cssText = 'position:fixed;left:-9999px;opacity:0'; document.body.appendChild(inp);
  let handled = false;
  const onPick = async () => {
    if (handled) return; handled = true;
    const file = inp.files[0]; inp.remove(); if (!file) return;
    toast('Bestand inlezen…');
    let text;
    try { text = await file.text(); } catch (e) { return toast('Bestand niet leesbaar: ' + errMsg(e)); }
    let albums, subDefs = [];
    try {
      if (/\.json(\.txt)?$/i.test(file.name) || /^\s*[\[{]/.test(text)) { const j = JSON.parse(text); albums = j.albums || j; subDefs = j.subgenres || []; }
      else albums = parseCsv(text);
      albums = albums.map(r => ({ ...r, subgenres: Array.isArray(r.subgenres) ? r.subgenres : String(r.subgenres || '').split(/[;|,]/).map(s => s.trim()).filter(Boolean),
        main_genres: Array.isArray(r.main_genres) ? r.main_genres : String(r.main_genres || '').split(/[;|,]/).map(s => s.trim()).filter(Boolean) }));
    } catch (e) { return toast('Bestand niet leesbaar: ' + e.message); }
    const have = new Set(S.albums.map(albumKey)); const seen = new Set();
    const fresh = albums.filter(a => { if (!a.artist || !a.title) return false; const k = albumKey(a); if (have.has(k) || seen.has(k)) return false; seen.add(k); return true; });
    const skipped = albums.length - fresh.length;
    if (!fresh.length) return toast(`Niets te importeren${skipped ? `: ${n(skipped, 'album staat', 'albums staan')} er al in of ${skipped === 1 ? 'mist' : 'missen'} artiest of titel` : ''}`);
    if (!await confirmDialog('Importeren?', `${n(fresh.length, 'nieuw album', 'nieuwe albums')} gevonden in ${file.name}${skipped ? `. ${n(skipped, 'album staat', 'albums staan')} er al in of ${skipped === 1 ? 'mist' : 'missen'} artiest of titel` : ''}.`, 'Importeren', false)) return;
    runImport(fresh, subDefs, file.name);
  };
  inp.addEventListener('change', onPick); inp.addEventListener('input', onPick);
  inp.click();
}

// Importeert per jaar, in porties; het blad toont de voortgang en mag naar de achtergrond.
async function runImport(items, subDefs, fileName) {
  const groups = new Map();
  for (const a of items) { const y = Number(a.year) || 0; if (!groups.has(y)) groups.set(y, []); groups.get(y).push(a); }
  const years = [...groups.keys()].sort((a, b) => b - a);
  S.importing = { fileName, total: items.length, done: 0, failed: 0, favs: items.filter(a => truthy(a.is_favorite)).length, noCover: items.filter(a => !a.cover_url).length, skipped: 0, years: years.map(y => ({ y, total: groups.get(y).length, done: 0, state: 'wacht' })), hidden: false, finished: false };
  showImport();
  const mainByName = nm => mainFor(nm)?.id;
  async function subId(name, a) {
    const mg = mainFor(name); const nm = mg ? mg.name : genreName(name);
    let s = S.subgenres.find(x => canonKey(x.name) === canonKey(nm)); if (s) return s.id;
    const def = subDefs.find(x => genreKey(x.name) === genreKey(nm));
    let mains = mg ? [mg.id] : (def?.main_genres || []).map(mainByName).filter(Boolean);
    if (!mains.length) mains = (a.main_genres || []).map(mainByName).filter(Boolean);
    if (!mains.length) mains = guessMains(nm);
    s = await db.createSubgenre(nm, mains); S.subgenres.push(s); return s.id;
  }
  for (const yr of S.importing.years) {
    yr.state = 'bezig'; updateImport();
    const batch = [];
    for (const a of groups.get(yr.y)) {
      try {
        const ids = [];
        for (const nm of a.subgenres || []) ids.push(await subId(nm, a));
        for (const mn of a.main_genres || []) { const m = mainByName(mn); if (m && !ids.some(id => subById(id)?.mains.includes(m))) ids.push(await subId(mainById(m).name, a)); }
        batch.push({ ...pickAlbumFields({ ...a, is_favorite: truthy(a.is_favorite), is_compilation: truthy(a.is_compilation), status: a.status === 'nieuw' ? 'nieuw' : 'collectie', musicbrainz_id: a.musicbrainz_id || null }), added_at: a.added_at || null, subgenre_ids: [...new Set(ids)] });
      } catch (e) { S.importing.failed++; yr.done++; console.warn(e); }
    }
    for (let i = 0; i < batch.length; i += 100) {
      const part = batch.slice(i, i + 100);
      try { const got = await db.importAlbums(part); const k = typeof got === 'number' ? got : part.length; S.importing.done += k; S.importing.skipped += part.length - k; yr.done += part.length; }
      catch (e) { S.importing.failed += part.length; yr.done += part.length; console.warn(e); toast('Import deels mislukt: ' + errMsg(e)); }
      updateImport();
    }
    yr.state = 'klaar'; updateImport();
  }
  S.importing.finished = true;
  await sync(true);
  updateImport(); refreshSettings();
  if (S.importing.hidden) toast(`${n(S.importing.done, 'album', 'albums')} geïmporteerd`, 'Bekijken', showImport, 8000);
}
let importEntry = null;
function showImport() {
  if (!S.importing) return;
  S.importing.hidden = false; rerenderMain();
  importEntry = sheet('<div id="impbody"></div>', (el, entry) => {
    entry.onRemove = () => { importEntry = null; if (S.importing && !S.importing.finished) { S.importing.hidden = true; rerenderMain(); } else if (S.importing?.finished) { S.importing = null; rerenderMain(); } };
    el.addEventListener('click', e => {
      if (e.target.closest('[data-bg]')) closeTop();
      if (e.target.closest('[data-show]')) closeTop(1, () => go('collectie'));
      if (e.target.closest('[data-enrichnow]')) closeTop(1, () => runMB({ check: false }));
      if (e.target.closest('[data-fillnow]')) closeTop(1, () => openFill());
      if (e.target.closest('[data-nocover]')) closeTop(1, () => { S.tabFilters.collectie = { ...mkFilters(), noCover: true }; S.tab === 'collectie' ? rerenderMain() : go('collectie'); });
    });
  }, { cls: 'import' });
  updateImport();
}
function updateImport() {
  const I = S.importing; if (!I) return;
  if (I.hidden) { const p = document.querySelector('[data-act=import]'); if (p) p.innerHTML = `${ic('upload', 'xs')} Importeren ${Math.round(I.done / Math.max(1, I.total) * 100)}%`; return; }
  const box = document.getElementById('impbody'); if (!box) return;
  if (I.finished) {
    const noCov = Math.min(I.noCover, I.done);
    box.innerHTML = `<div class="impdone"><div class="spin still"></div><h3>Alles staat erin</h3><p class="mute">${n(I.done, 'album', 'albums')} geïmporteerd uit ${esc(I.fileName)}${I.skipped ? `, ${I.skipped} overgeslagen (stonden er al in)` : ''}${I.failed ? `, ${I.failed} mislukt` : ''}.</p></div>
      <div class="stats"><div><b>${I.done}</b><span>geïmporteerd</span></div><div><b>${I.favs}</b><span>favorieten</span></div><div><b>${noCov}</b><span>zonder hoes</span></div></div>
      ${!needsEnrich().length && fillIds().length ? `<button class="btn red wide" data-fillnow>${n(fillIds().length, 'album', 'albums')} aanvullen</button>` : ''}
      ${needsEnrich().length ? `<button class="btn red wide" data-enrichnow>Gegevens ophalen voor ${n(needsEnrich().length, 'album', 'albums')}</button><button class="btn wide" data-show>Bekijk je collectie</button>` : `<button class="btn red wide" data-show>Bekijk je collectie</button>`}`;
    return;
  }
  const cur = I.years.find(y => y.state === 'bezig');
  box.innerHTML = `<div class="imphead"><div class="spin"></div><div><h3>Importeren</h3><p class="mute">${cur ? `${cur.y || 'Zonder jaar'} · ${I.years.indexOf(cur) + 1} van ${I.years.length}` : 'Voorbereiden…'}</p></div></div>
    <div class="progress"><span style="width:${Math.round(I.done / Math.max(1, I.total) * 100)}%"></span></div>
    <div class="pnums"><span>${n(I.done, 'album', 'albums')} toegevoegd${I.failed ? ` · ${I.failed} mislukt` : ''}</span><span>${I.total - I.done - I.failed} te gaan</span></div>
    <div class="years">${I.years.slice(0, 40).map(y => `<div class="yrow ${y.state}"><span class="ys">${y.state === 'klaar' ? ic('check', 'xs') : y.state === 'bezig' ? '<span class="spin sm"></span>' : ''}</span><span class="grow">${y.y || 'Zonder jaar'}</span><span class="mute">${y.state === 'wacht' ? 'wacht' : y.state === 'bezig' ? `${y.done} van ${y.total}` : n(y.total, 'album', 'albums')}</span></div>`).join('')}</div>
    <button class="btn wide" data-bg>Verder op de achtergrond</button>`;
}


// ───────────────────────── MusicBrainz: bijwerken, nalopen, opnieuw zoeken, verschillen
// Lijsten per apparaat. De demo krijgt eigen sleutels, zodat hij je echte lijsten niet raakt.
const LS_PFX = new URLSearchParams(location.search).has('demo') ? 'demo-' : '';
const REVIEW_KEY = LS_PFX + 'dw-review-v1', CHECK_KEY = LS_PFX + 'dw-check-v1', IGNORE_KEY = LS_PFX + 'dw-ignore-v1';
const readJ = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const writeJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const clearMbState = () => [REVIEW_KEY, CHECK_KEY, IGNORE_KEY].forEach(k => localStorage.removeItem(k));
const readReview = () => readJ(REVIEW_KEY);
const setReview = (id, v) => { const r = readReview(); if (v) r[id] = v; else delete r[id]; writeJ(REVIEW_KEY, r); };
const readDiffs = () => readJ(CHECK_KEY);
const writeDiffs = d => writeJ(CHECK_KEY, d);
const norm = x => String(x || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/^(the|de) /, '').trim();
const unlinked = id => { const a = find(id); return !!a && !a.musicbrainz_id; };
const reviewIds = () => Object.entries(readReview()).filter(([id, v]) => !v.none && unlinked(id)).map(([id]) => id);
const noneIds = () => Object.entries(readReview()).filter(([id, v]) => v.none && unlinked(id)).map(([id]) => id);
const needsEnrich = () => { const rv = readReview(); return S.albums.filter(a => !a.musicbrainz_id && !rv[a.id]); };
const diffCount = () => Object.keys(readDiffs()).filter(id => find(id)).length;
const isPause = e => /verbinding|reageert niet|fout (503|429)/.test(String(e?.message));
const linkedElsewhere = (mbid, id) => mbid && S.albums.find(x => x.id !== id && x.musicbrainz_id === mbid);
const LINK_FIELDS = ['qobuz_url', 'spotify_url', 'tidal_url', 'apple_music_url'];
const LINK_NAMES = 'Qobuz, Spotify, Tidal of Apple Music';
const MB_TITLE = 'Collectie nakijken';
const FIELD_LABEL = { title: 'Album', artist: 'Artiest', year: 'Jaar', label: 'Label', country: 'Land' };
const showVal = (f, v) => f === 'country' ? countryName(v) : String(v ?? '');
const isName = f => f === 'title' || f === 'artist';
let settingsDraw = null;
const refreshSettings = () => settingsDraw?.();
const onClosed = (entry, fn) => { const r = entry.remove; entry.remove = () => { r(); fn(); }; };

async function genreIds(names) {
  const ids = [];
  for (const g of names) {
    const mg = mainFor(g); const nm = mg ? mg.name : genreName(g);
    let sub = S.subgenres.find(x => canonKey(x.name) === canonKey(nm));
    if (!sub) { const mains = mg ? [mg.id] : guessMains(nm); if (!mains.length) continue; sub = await db.createSubgenre(nm, mains); S.subgenres.push(sub); }
    if (!ids.includes(sub.id)) ids.push(sub.id);
  }
  return ids;
}
// Algemene genres ("rock", "metal") alleen gebruiken als de specifieke genres samen nog geen hoofdgenre opleveren
function mbGenres(names) {
  const specific = names.filter(g => !mainFor(g));
  const mainsOf = g => { const ex = S.subgenres.find(x => canonKey(x.name) === canonKey(genreName(g))); return ex ? ex.mains : guessMains(genreName(g)); };
  return specific.some(g => mainsOf(g).length) ? specific : names;
}
// Losse hoofdgenres (zonder subgenre) naast hoofdgenres die uit subgenres volgen
const derivedMains = a => new Set((a.subgenres || []).map(subById).filter(s => s && !isMarker(s)).flatMap(s => s.mains));
function looseMains(a) {
  const der = derivedMains(a); if (!der.size) return [];
  return [...new Set((a.subgenres || []).map(subById).filter(s => s && isMarker(s)).flatMap(s => s.mains))].filter(m => !der.has(m));
}
// Verschillen tussen jouw gegevens en MusicBrainz; genegeerde waarden tellen niet mee
const ignored = (id, f, v) => { const x = readJ(IGNORE_KEY)[id]; return !!x && f in x && String(x[f]) === String(v); };
function diffsFor(a, det) {
  const out = [];
  for (const f of ['title', 'artist', 'year', 'label', 'country']) {
    const v = det[f]; if (v == null || v === '') continue;
    if (String(v) === String(a[f] ?? '') || ignored(a.id, f, v)) continue;
    out.push({ field: f, old: a[f] ?? null, new: v, pick: !a[f] || f === 'year' || (isName(f) && norm(v) === norm(a[f])) ? 'mb' : 'mine' });
  }
  for (const m of looseMains(a)) if (!ignored(a.id, 'genre' + m, 'keep')) out.push({ field: 'genre', main: m, old: mainById(m)?.name || '', new: null, pick: 'mb' });
  return out;
}
// Koppelt een album aan MusicBrainz. Vult alleen lege velden; wat afwijkt komt in Verschillen.
// name: naam en artiest overnemen (je koos daar zelf voor). Werkt met het album zoals het nu is, en stuurt alleen wat verandert.
async function applyMatch(id, hit, { name = false } = {}) {
  const det = await albumDetails(hit);
  const a = find(id); if (!a) throw new Error('Dit album bestaat niet meer');
  const other = linkedElsewhere(hit.mbid, id);
  if (other) { const e = new Error(`Dit album staat al in je lijst als ${other.artist} – ${other.title}`); e.dup = other; throw e; }
  const patch = { musicbrainz_id: hit.mbid };
  const fill = (f, v) => { if (v != null && v !== '' && (f === 'year' ? !validYear(a[f]) : !a[f])) patch[f] = v; };
  fill('year', det.year || hit.year); fill('label', det.label); fill('country', det.country);
  if (!a.cover_url) patch.cover_url = coverUrl(hit.mbid, 500);
  if (name) { patch.title = det.title || hit.title || a.title; patch.artist = det.artist || hit.artist || a.artist; }
  for (const f of LINK_FIELDS) if (!a[f] && det.links[f]) patch[f] = det.links[f];
  let ids = null;
  if (!(a.subgenres || []).length && det.genres.length) { const g = await genreIds(mbGenres(det.genres)); if (g.length) ids = g; }
  const cur = find(id) || a;
  const saved = ids ? await db.saveAlbum({ ...cur, ...patch, id }, ids) : await db.updateAlbum(id, patch);
  const now = find(id) || cur; Object.assign(now, ids ? saved : patch);
  const ds = diffsFor(now, det).filter(d => name || !isName(d.field));
  const all = readDiffs(); if (ds.length) all[id] = ds; else delete all[id]; writeDiffs(all);
  if (patch.cover_url) queueCover(id);
  return det;
}

// Wat er na te lopen is: albums om te kiezen, albums met verschillen, albums om aan te vullen
const joinNl = arr => arr.length > 1 ? arr.slice(0, -1).join(', ') + ' en ' + arr[arr.length - 1] : (arr[0] || '');
function cleanDiffs() {
  const res = readDiffs();
  for (const id of Object.keys(res)) {
    const a = find(id); if (!a) { delete res[id]; continue; }
    res[id] = res[id].filter(d => d.field === 'genre' ? looseMains(a).includes(d.main) && !ignored(id, 'genre' + d.main, 'keep')
      : String(a[d.field] ?? '') === String(d.old ?? '') && !ignored(id, d.field, d.new));
    if (!res[id].length) delete res[id];
  }
  writeDiffs(res); return res;
}
function roundCounts() {
  const rv = reviewIds(), df = Object.keys(cleanDiffs()), rs = new Set([...rv, ...df]), fi = fillIds().filter(id => !rs.has(id));
  return { rv, df, fi, total: rv.length + df.length + fi.length };
}

// Voortgangsblad
function progressSheet() {
  const M = S.mb; if (!M) return;
  M.hidden = false; rerenderMain();
  sheet(`<div class="pbody" id="pb-mb" aria-live="polite"></div>`, (el, entry) => {
    entry.onRemove = () => { if (S.mb?.running) S.mb.hidden = true; else S.mb = null; rerenderMain(); };
    el.addEventListener('click', e => {
      if (e.target.closest('[data-bg]')) closeTop();
      const st = e.target.closest('[data-stop]'); if (st) { M.running = false; M.stopped = true; st.disabled = true; st.textContent = 'Stoppen…'; }
      if (e.target.closest('[data-round]')) closeTop(1, () => openRound());
    });
  }, { cls: 'import' });
  drawProgress();
}
function drawProgress() {
  const M = S.mb; if (!M) return;
  const pct = Math.round(M.done / Math.max(1, M.total) * 100);
  if (M.hidden) { const pl = document.querySelector('[data-act=mb]'); if (pl) pl.lastChild.textContent = ` Nakijken ${pct}%`; return; }
  const box = document.getElementById('pb-mb'); if (!box) return;
  if (!M.running && M.finished) { box.innerHTML = M.summary(); return; }
  const left = (M.n1 - Math.min(M.done, M.n1)) * 7 + (M.total - Math.max(M.done, M.n1)) * 4;
  box.innerHTML = `<div class="imphead"><div class="spin"></div><div><h3>${MB_TITLE}</h3><p class="mute">${M.phase === 1 ? `Gegevens ophalen · ${Math.min(M.done + 1, M.n1)} van ${M.n1}` : `Vergelijken · ${Math.min(M.done - M.n1 + 1, M.total - M.n1)} van ${M.total - M.n1}`}</p><p class="mute">${esc(M.current)}</p></div></div>
    <div class="progress"><span style="width:${pct}%"></span></div>
    <div class="pnums"><span>${M.line()}</span><span>±${Math.max(1, Math.ceil(left / 60))} min</span></div>
    <p class="note" style="margin:0">MusicBrainz staat ongeveer één vraag per seconde toe, dus dit duurt even. Houd de app open; stoppen en later verdergaan kan.</p>
    <div class="two"><button class="btn" data-stop ${M.running ? '' : 'disabled'}>${M.running ? 'Stoppen' : 'Stoppen…'}</button><button class="btn" data-bg>Op de achtergrond</button></div>`;
}

async function startMB() {
  const k1 = needsEnrich().length, k2 = S.albums.filter(a => a.musicbrainz_id).length;
  if (!k1 && !k2) return toast('Er is niets om na te kijken');
  const what = [k1 ? `van ${n(k1, 'album', 'albums')} worden de gegevens opgehaald` : '', k2 ? `${n(k2, 'album', 'albums')} ${k2 === 1 ? 'wordt' : 'worden'} vergeleken met MusicBrainz` : ''].filter(Boolean).join('; ');
  const lines = [what[0].toUpperCase() + what.slice(1) + '.', 'Wat je zelf moet nalopen, doe je daarna in één ronde.', `Duurt ongeveer ${Math.max(1, Math.ceil((k1 * 7 + k2 * 4) / 60))} minuten. Houd de app open.`];
  if (await confirmDialog(MB_TITLE + '?', lines.join('\n'), 'Starten')) runMB();
}

// Eén ronde: eerst gegevens ophalen voor albums zonder (twijfel → kiezen), daarna albums met gegevens vergelijken (verschillen).
// check:false = alleen ophalen (na een import). retryNone: albums met "Geen van deze" opnieuw proberen.
async function runMB({ check = true, retryNone = false } = {}) {
  if (S.mb?.running) return progressSheet();
  const firstIds = retryNone ? noneIds() : needsEnrich().map(a => a.id);
  const compIds = check ? S.albums.filter(a => a.musicbrainz_id).map(a => a.id) : [];
  if (!firstIds.length && !compIds.length) { toast('Er is niets om na te kijken'); return roundCounts().total && openRound(); }
  const fresh = new Set();
  const M = S.mb = { total: firstIds.length + compIds.length, n1: firstIds.length, done: 0, ok: 0, review: 0, none: 0, diffs: 0, diffAlbums: 0, links: 0, failed: 0,
    check: check && compIds.length > 0, running: true, hidden: false, finished: false, current: '', phase: firstIds.length ? 1 : 2,
    line: () => M.phase === 2 ? `${M.ok} gevonden · ${M.review} om te kiezen · ${n(M.diffs, 'verschil', 'verschillen')}` : `${M.ok} gevonden · ${M.review} om te kiezen`,
    head: () => M.paused ? 'Nakijken gepauzeerd' : M.stopped ? 'Nakijken gestopt' : 'Collectie nagekeken',
    summary: () => { const c = roundCounts();
      const parts = [c.rv.length ? n(c.rv.length, 'album', 'albums') + ' kiezen' : '', c.df.length ? n(c.df.length, 'album', 'albums') + ' met verschillen' : '', c.fi.length ? n(c.fi.length, 'album', 'albums') + ' aanvullen' : ''].filter(Boolean);
      return `<div class="impdone"><div class="spin still"></div><h3>${M.head()}</h3>${M.paused ? `<p class="mute">${esc(M.paused)}. Start later opnieuw; wat klaar is, blijft bewaard.</p>` : ''}</div>
      <div class="stats"><div><b>${M.done}</b><span>nagekeken</span></div><div><b>${Math.max(0, M.done - M.review - M.diffAlbums - M.failed)}</b><span>in orde</span></div><div><b>${c.total}</b><span>na te lopen</span></div></div>
      ${parts.length ? `<p class="mute" style="margin:0;text-align:center">Na te lopen: ${joinNl(parts)}.</p>` : ''}
      ${M.links ? `<p class="note" style="margin:0;text-align:center">${n(M.links, 'link', 'links')} naar ${LINK_NAMES} toegevoegd.</p>` : ''}
      ${M.failed ? `<p class="note" style="margin:0;text-align:center">${n(M.failed, 'album kon', 'albums konden')} niet worden opgehaald. Die komen bij de volgende ronde terug.</p>` : ''}
      ${c.total ? `<button class="btn red wide" data-round>Alles nalopen · ${c.total}</button><button class="btn ghost wide" data-bg>Later</button>` : '<button class="btn red wide" data-bg>Klaar</button>'}`; } };
  const pause = e => { M.paused = errMsg(e); M.stopped = true; M.running = false; };
  progressSheet();
  for (const id of firstIds) {
    if (!M.running) break;
    const a = find(id); if (!a || a.musicbrainz_id) { M.done++; continue; }
    M.current = `${a.artist} – ${a.title}`; drawProgress();
    try {
      const res = await searchAlbums({ artist: a.artist, title: a.title });
      const exact = res.filter(r => norm(r.artist) === norm(a.artist) && norm(r.title) === norm(a.title) && !linkedElsewhere(r.mbid, id))
        .sort((x, y) => (y.type === 'Album') - (x.type === 'Album'));
      if (exact.length) { await applyMatch(id, exact[0]); setReview(id, null); fresh.add(id); M.ok++; }
      else { setReview(id, { cands: res.slice(0, 6) }); M.review++; }
    } catch (e) { if (isPause(e)) { pause(e); break; } M.failed++; }
    M.done++; drawProgress();
  }
  if (check && M.running) {
    M.phase = 2;
    for (const id of compIds) {
      if (!M.running) break;
      const a = find(id); if (!a || !a.musicbrainz_id || fresh.has(id)) { M.done++; continue; }
      M.current = `${a.artist} – ${a.title}`; drawProgress();
      try {
        const det = await albumDetails({ mbid: a.musicbrainz_id });
        const cur = find(id); if (!cur) { M.done++; continue; }
        const patch = {}; for (const f of LINK_FIELDS) if (!cur[f] && det.links[f]) patch[f] = det.links[f];
        const nLinks = Object.keys(patch).length;
        if (!validYear(cur.year) && det.year) patch.year = det.year;
        let gids = null;
        if (!albumMains(cur).length && det.genres.length) { const g = await genreIds(mbGenres(det.genres)); if (g.length) gids = [...new Set([...(cur.subgenres || []), ...g])]; }
        if (gids) { const saved = await db.saveAlbum({ ...(find(id) || cur), ...patch, id }, gids); Object.assign(find(id) || cur, saved); }
        else if (Object.keys(patch).length) { await db.updateAlbum(id, patch); Object.assign(find(id) || cur, patch); }
        M.links += nLinks;
        const ds = diffsFor(find(id) || cur, det); const all = readDiffs();
        if (ds.length) all[id] = ds; else delete all[id]; writeDiffs(all); M.diffs += ds.length; if (ds.length) M.diffAlbums++;
      } catch (e) { if (isPause(e)) { pause(e); break; } M.failed++; }
      M.done++; drawProgress();
    }
  }
  // Opruimen: lijsten van albums die er niet meer zijn
  if (S.loaded && S.albums.length) {
    const rv = readReview(); for (const id of Object.keys(rv)) if (!find(id)) delete rv[id]; writeJ(REVIEW_KEY, rv);
    const df = readDiffs(); for (const id of Object.keys(df)) if (!find(id)) delete df[id]; writeDiffs(df);
  }
  M.running = false; M.finished = true; writeCache(); rerenderMain(); refreshSettings(); drawProgress();
  if (M.hidden) toast(`${M.head()}: ${roundCounts().total} om na te lopen`, 'Bekijken', progressSheet, 10000);
}

// ───────────────────────── Alles nalopen: één ronde in vaste volgorde
// 1 album kiezen (levert vaak al jaar en genre), 2 verschillen, 3 aanvullen wat dan nog ontbreekt. Lege stappen vallen weg.
let R = null;
const STEP_NAMES = ['', 'Album kiezen', 'Verschillen', 'Aanvullen'];
const stepHead = (step, count) => `<div class="stepbar" aria-live="polite"><div class="steprow"><span>Stap ${step} van 3 · ${STEP_NAMES[step]}</span><span>${count}</span></div><div class="progress"><span style="width:${R ? Math.round(R.done / Math.max(1, R.total) * 100) : 0}%"></span></div></div>`;
const roundFill = () => (R?.only ? fillIds().filter(id => R.only.fi.includes(id)) : fillIds()).filter(id => !R?.skipped.rv.includes(id));
function openRound(only = null) {
  const c = roundCounts();
  const rv = only ? c.rv.filter(id => only.rv.includes(id)) : c.rv;
  const df = only && !only.df ? [] : c.df;
  const fi = only ? fillIds().filter(id => only.fi.includes(id)) : c.fi;
  if (!rv.length && !df.length && !fi.length) { refreshSettings(); return toast('Niets meer na te lopen'); }
  R = { only, done: 0, total: rv.length + df.length + (only ? fi.length : fillIds().length), chosen: 0, none: 0, diffs: 0, filled: 0, skipped: { rv: [], df: 0, fi: [] } };
  if (rv.length) return openReview(rv);
  roundStep(null, 2);
}
// Volgende stap met werk; het huidige scherm wordt vervangen (geen extra stap in de terugknop)
function roundStep(entry, step) {
  const go = fn => entry ? closeThen(entry, fn) : fn();
  if (!R) return entry && closeTop();
  if (step <= 2 && !(R.only && !R.only.df)) { const df = Object.keys(cleanDiffs()); if (df.length) { R.total = R.done + df.length + roundFill().length; return go(openCheck); } }
  if (step <= 3) { const fi = roundFill(); if (fi.length) { R.total = R.done + fi.length; return go(() => openFill(fi, true)); } }
  go(roundEnd);
}
function roundEnd() {
  const r = R; if (!r) return;
  const sk = r.skipped; sk.rv = sk.rv.filter(find); sk.fi = sk.fi.filter(find);
  const nsk = new Set([...sk.rv, ...sk.fi]).size + sk.df, nf = noneIds().length;
  const parts = [r.chosen ? n(r.chosen, 'album', 'albums') + ' gekozen' : '', r.diffs ? n(r.diffs, 'album', 'albums') + ' met verschillen verwerkt' : '', r.filled ? n(r.filled, 'album', 'albums') + ' aangevuld' : ''].filter(Boolean);
  const txt = (parts.length ? joinNl(parts) + '.' : '') + (nsk ? ` ${nsk} overgeslagen.` : '');
  const entry = screen(`<header class="head">${back('close')}<h1>Alles nalopen</h1></header><div class="body"><div class="impdone" style="padding-top:60px"><div class="spin still"></div><h3 tabindex="-1" data-focus>${nsk || nf ? 'Ronde klaar' : 'Collectie op orde'}</h3>
      ${txt ? `<p class="mute">${txt.trim()[0].toUpperCase() + txt.trim().slice(1)}</p>` : ''}
      ${nf ? `<p class="note" style="margin:0">${n(nf, 'album is', 'albums zijn')} niet gevonden in MusicBrainz. Die kun je opnieuw laten opzoeken.</p>` : ''}</div>
    ${nsk ? `<button class="btn red wide" data-again>${nsk} overgeslagen nog een keer</button>` : ''}
    ${nf ? `<button class="btn ${nsk ? '' : 'red'} wide" data-retry>Niet gevonden opnieuw opzoeken</button>` : ''}
    <button class="btn ${nsk || nf ? 'ghost' : 'red'} wide" data-close>Klaar</button></div>`, { label: 'Alles nalopen' });
  const el = entry.el; onClosed(entry, () => { if (R === r) R = null; refreshSettings(); });
  el.addEventListener('click', e => {
    if (e.target.closest('[data-again]')) { const o = { rv: [...sk.rv], df: sk.df > 0, fi: [...sk.fi] }; R = null; return closeThen(entry, () => openRound(o)); }
    if (e.target.closest('[data-retry]')) return closeTop(1, () => runMB({ check: false, retryNone: true }));
  });
  setTimeout(() => $('h3', el)?.focus({ preventScroll: true }), 40);
}

// Kandidatenlijst + zoekveld, gedeeld door Album kiezen en Opnieuw zoeken
const candHtml = (list, sel, ownId) => list.length ? `<p class="sec-title">Kies het juiste album</p>` + list.map((c, k) => { const dup = linkedElsewhere(c.mbid, ownId);
  return `<div class="result ${sel === k ? 'picked' : ''}" data-pick="${k}" role="button" tabindex="0" aria-pressed="${sel === k}"><div class="cv"><img loading="lazy" alt="" src="${coverUrl(c.mbid, 250)}" onload="this.classList.add('ok')" onerror="this.remove()"></div><div class="tx"><div class="t">${esc(c.title)}</div><div class="s">${esc(c.artist)}${c.year ? ' · ' + c.year : ''}${c.type ? ' · ' + esc(c.type) : ''}${dup ? ' · <span class="err">al in je lijst</span>' : ''}</div></div></div>`; }).join('') : '';
const searchRow = q => `<div class="srow"><label class="searchbox">${ic('search', 'xs')}<input data-rq value="${esc(q)}" aria-label="Zoeken in MusicBrainz" enterkeyhint="search"></label><button class="btn" data-rsearch>Zoeken</button></div>`;
const switchRow = (key, label, sub, on) => `<button class="item" data-tgl="${key}" role="switch" aria-checked="${on}"><span class="grow">${label}${sub ? `<span class="sub">${sub}</span>` : ''}</span><span class="switch ${on ? 'on' : ''}"></span></button>`;
// "Wordt: …" bij Naam overnemen, als de naam echt verandert
const nameSub = (a, c) => { if (!c) return 'Naam en artiest zoals in MusicBrainz';
  const t = c.title && c.title !== a.title, r = c.artist && c.artist !== a.artist;
  return t && r ? `Wordt: ${esc(c.artist)} – ${esc(c.title)}` : t ? `Wordt: ${esc(c.title)}` : r ? `Wordt: ${esc(c.artist)}` : 'Naam blijft gelijk'; };

// Stap 1 · Album kiezen: album aantikken, dan "Kiezen en verder"
function openReview(ids) {
  const total = ids.length; let i = 0, takeName = true, busy = false, seq = 0, cur = null, list = [], sel = null;
  const entry = screen(`<header class="head">${back('close')}<h1>Alles nalopen</h1></header><div class="body" id="rvb"></div>`, { label: 'Alles nalopen · album kiezen' });
  const el = entry.el; onClosed(entry, refreshSettings); const myR = R, live = () => el.isConnected && R === myR;
  const lock = on => { busy = on; el.querySelectorAll('#rvb button, #rvb input').forEach(b => b.disabled = on); el.querySelectorAll('#rvb [data-pick]').forEach(b => b.setAttribute('aria-disabled', on)); if (!on) drawB(); };
  const drawB = () => { const b = $('[data-choose]', el); if (b) b.disabled = busy || sel == null || !!linkedElsewhere(list[sel]?.mbid, cur?.id); };
  const drawT = () => { const a = cur && find(cur.id); if (a) $('#rvt', el).innerHTML = switchRow('name', 'Naam overnemen', nameSub(a, sel != null ? list[sel] : null), takeName); };
  const drawCands = (msg) => { $('#cands', el).innerHTML = msg || candHtml(list, sel, cur.id) || `<p class="mute">${cur.err ? esc(cur.err) : 'Niets gevonden in MusicBrainz. Pas de zoekterm aan en tik op Zoeken.'}</p>`; };
  const draw = () => {
    seq++; sel = null;
    while (i < ids.length && !unlinked(ids[i])) { i++; R && R.done++; }
    if (i >= ids.length) return roundStep(entry, 2);
    const a = find(ids[i]); cur = { id: a.id }; list = (readReview()[a.id] || {}).cands || [];
    $('#rvb', el).innerHTML = `${stepHead(1, `${i + 1} van ${total}`)}
      <div><div class="et" tabindex="-1" data-focus>${esc(a.title)}</div><div class="ea">${esc(a.artist)}</div><div class="em">${a.year || ''}${a.year ? ' · ' : ''}uit je lijst</div></div>
      ${searchRow(a.artist + ' ' + a.title)}
      <div class="cands"><div id="cands"></div><button class="link" data-none>Geen van deze</button></div>
      <div class="card" id="rvt"></div>
      <div class="actionbar"><div class="two"><button class="btn" data-skip>Overslaan</button><button class="btn red" data-choose disabled>Kiezen en verder</button></div></div>`;
    drawCands(); drawT(); drawB(); bars(el);
    $('.et', el).focus({ preventScroll: true });
  };
  const doSearch = async () => {
    if (busy || !cur) return;
    const q = $('[data-rq]', el).value.trim(); if (!q) return;
    const my = ++seq, id = cur.id; sel = null; drawT(); drawB();
    drawCands(loading('Zoeken in MusicBrainz…'));
    try { const res = (await searchAlbums(q)).slice(0, 6); if (my !== seq || cur?.id !== id) return; setReview(id, { cands: res }); list = res; cur.err = null; drawCands(); }
    catch (er) { if (my !== seq || cur?.id !== id) return; list = []; cur.err = errMsg(er); drawCands(); }
    bars(el);
  };
  el.addEventListener('click', async e => {
    if (busy || !cur) return;
    const pk = e.target.closest('[data-pick]');
    if (pk) { sel = +pk.dataset.pick; const dup = linkedElsewhere(list[sel].mbid, cur.id); if (dup) toast(`Dit album staat al in je lijst als ${dup.title}`); drawCands(); drawT(); drawB(); return $(`[data-pick="${sel}"]`, el)?.focus({ preventScroll: true }); }
    if (!find(cur.id)) { toast('Dit album is intussen verwijderd'); R && R.done++; i++; return draw(); }
    if (e.target.closest('[data-choose]') && sel != null) {
      const id = cur.id, hit = list[sel];
      seq++; lock(true); const b = $('[data-choose]', el); b.innerHTML = '<span class="spin sm"></span> Gegevens ophalen…';
      try { await applyMatch(id, hit, { name: takeName }); setReview(id, null); writeCache(); rerenderMain(); refreshSettings();
        if (!live()) return; R && (R.chosen++, R.done++); i++; toast(`Gegevens van ${find(id)?.title || 'het album'} opgehaald`); lock(false); return draw(); }
      catch (er) { if (!live()) return; if (!find(id)) { toast('Dit album is intussen verwijderd'); R && R.done++; i++; lock(false); return draw(); }
        toast(er.dup ? er.message : 'Gegevens ophalen mislukt: ' + errMsg(er)); lock(false); b.textContent = 'Kiezen en verder'; return; }
    }
    const tg = e.target.closest('[data-tgl]'); if (tg) { takeName = !takeName; drawT(); return $('[data-tgl]', el)?.focus({ preventScroll: true }); }
    if (e.target.closest('[data-rsearch]')) return doSearch();
    if (e.target.closest('[data-skip]')) { R && (R.skipped.rv.push(cur.id), R.done++); i++; return draw(); }
    if (e.target.closest('[data-none]')) { setReview(cur.id, { cands: [], none: true }); R && (R.none++, R.done++); i++; refreshSettings(); return draw(); }
  });
  el.addEventListener('keydown', e => { if (e.target.matches('[data-rq]') && e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  draw();
}

// Opnieuw zoeken vanuit Bewerken: het gekozen album wordt ingevuld in Bewerken; daar controleer je en sla je op.
function openResearch(a, onApply) {
  let sel = null, list = [], takeName = true, takeGenres = false, seq = 0, busy = false, msg = '', gsub = '';
  const dets = {};
  const detFor = hit => (dets[hit.mbid] ||= albumDetails(hit).catch(e => { delete dets[hit.mbid]; throw e; }));
  const genreNow = (a.subgenres || []).map(subById).filter(s => s && !isMarker(s)).map(s => s.name).join(', ');
  const { el } = screen(`<header class="head">${back()}<h1>Opnieuw zoeken</h1></header><div class="body" id="rsb">
    <div><div class="et">${esc(a.title)}</div><div class="ea">${esc(a.artist)}</div><div class="em">${[a.year, a.label, countryName(a.country)].filter(Boolean).map(esc).join(' · ')}${a.musicbrainz_id ? ' · gegevens uit MusicBrainz' : ''}</div></div>
    ${searchRow(a.artist + ' ' + a.title)}<div id="cands" aria-live="polite"></div>
    <div class="card" id="tgls"></div>
    <p class="warn hidden" id="rsw"></p>
    <p class="note" style="margin:0">Hoes, jaar, label, land en ontbrekende links van het gekozen album worden ingevuld in Bewerken. Daar controleer je alles en sla je op.</p>
    <div class="actionbar"><button class="btn red wide" data-apply disabled>Invullen in Bewerken</button></div></div>`, { label: 'Opnieuw zoeken' });
  const drawC = () => { $('#cands', el).innerHTML = msg || candHtml(list, sel, a.id) || '<p class="mute">Niets gevonden. Pas de zoekterm aan en tik op Zoeken.</p>'; };
  const drawT = () => { $('#tgls', el).innerHTML = switchRow('name', 'Naam overnemen', nameSub(a, sel != null ? list[sel] : null), takeName)
    + switchRow('genres', 'Genres overnemen', sel == null ? (genreNow ? 'Nu: ' + esc(genreNow) : 'Nu: geen genres') : gsub, takeGenres); };
  const drawB = () => {
    const dup = sel != null && linkedElsewhere(list[sel].mbid, a.id); const w = $('#rsw', el);
    w.classList.toggle('hidden', !dup); w.innerHTML = dup ? `${ic('info', 'xs')} Dit album staat al in je lijst als ${esc(dup.artist)} – ${esc(dup.title)}. <button class="link" data-dup="${dup.id}">Bekijken</button>` : '';
    $('[data-apply]', el).disabled = sel == null || busy || !!dup;
  };
  // Genres van het gekozen album ophalen, zodat de schakelaar zegt wat het wordt
  const loadGenres = () => {
    if (sel == null) return; const hit = list[sel]; gsub = 'Genres ophalen…'; drawT();
    detFor(hit).then(det => { if (list[sel] !== hit) return; const g = mbGenres(det.genres).map(genreName); gsub = g.length ? 'Wordt: ' + esc(g.join(', ')) : 'MusicBrainz heeft geen genres'; drawT(); })
      .catch(() => { if (list[sel] === hit) { gsub = 'Genres konden niet worden opgehaald'; drawT(); } });
  };
  const doSearch = async q => {
    const my = ++seq; msg = loading('Zoeken in MusicBrainz…'); sel = null; drawC(); drawT(); drawB();
    try { const res = (await searchAlbums(q || { artist: a.artist, title: a.title })).slice(0, 6); if (my !== seq) return; list = res; msg = ''; const k = list.findIndex(c => c.mbid === a.musicbrainz_id); sel = k < 0 ? null : k; }
    catch (er) { if (my !== seq) return; list = []; msg = `<p class="err">${esc(errMsg(er))}</p>`; }
    drawC(); drawT(); drawB(); loadGenres(); bars(el);
  };
  el.addEventListener('click', async e => {
    const dp = e.target.closest('[data-dup]'); if (dp) return openDetail(find(dp.dataset.dup));
    if (busy) return;
    const pk = e.target.closest('[data-pick]'); if (pk) { sel = +pk.dataset.pick; drawC(); drawT(); drawB(); loadGenres(); return; }
    const tg = e.target.closest('[data-tgl]'); if (tg) { if (tg.dataset.tgl === 'name') takeName = !takeName; else takeGenres = !takeGenres; drawT(); return; }
    if (e.target.closest('[data-rsearch]')) return doSearch($('[data-rq]', el).value.trim());
    const b = e.target.closest('[data-apply]');
    if (b && sel != null) {
      busy = true; drawB(); b.innerHTML = '<span class="spin sm"></span> Gegevens ophalen…';
      const hit = list[sel];
      try { const det = await detFor(hit); closeTop(1, () => onApply(det, hit, { name: takeName, genres: takeGenres })); }
      catch (er) { toast('Ophalen mislukt: ' + errMsg(er)); busy = false; b.textContent = 'Invullen in Bewerken'; drawB(); }
    }
  });
  el.addEventListener('keydown', e => { if (e.target.matches('[data-rq]') && e.key === 'Enter') { e.preventDefault(); doSearch(e.target.value.trim()); } });
  drawT(); bars(el); doSearch();
}

// Stap 2 · Verschillen: per verschil kiezen tussen jouw versie en MusicBrainz (of het voorstel). Jouw versie komt daarna niet meer terug.
function openCheck() {
  const res = cleanDiffs(); const ids = Object.keys(res);
  if (!ids.length) return roundStep(null, 3);
  let busy = false;
  const entry = screen(`<header class="head">${back('close')}<h1>Alles nalopen</h1></header><div class="body" id="ckb"></div>`, { label: 'Alles nalopen · verschillen' });
  const el = entry.el; onClosed(entry, refreshSettings); const myR = R, live = () => el.isConnected && R === myR;
  const pickOf = d => d.pick || (d.on ? 'mb' : 'mine');
  const opt = (id, k, side, cap, val, on) => `<button class="opt ${on ? 'on' : ''}" data-ck="${id}:${k}:${side}" aria-pressed="${on}"><span class="cap">${cap}</span><span class="val">${val}</span></button>`;
  const rowOf = (id, d, k) => {
    const p = pickOf(d);
    if (d.field === 'genre') return `<div class="ckrow2" role="group" aria-label="${esc(d.old)}, los hoofdgenre"><p class="ckl">${esc(d.old)} · los hoofdgenre</p><div class="choice">${opt(id, k, 'mine', 'Jouw versie', `${esc(d.old)} houden`, p === 'mine')}${opt(id, k, 'mb', 'Voorstel', 'Weghalen', p === 'mb')}</div></div>`;
    const mine = d.old != null && d.old !== '' ? esc(showVal(d.field, d.old)) : '<span class="mute">leeg</span>';
    return `<div class="ckrow2" role="group" aria-label="${FIELD_LABEL[d.field]}"><p class="ckl">${FIELD_LABEL[d.field]}</p><div class="choice">${opt(id, k, 'mine', 'Jouw versie', mine, p === 'mine')}${opt(id, k, 'mb', 'MusicBrainz', esc(showVal(d.field, d.new)), p === 'mb')}</div></div>`;
  };
  const draw = () => {
    $('#ckb', el).innerHTML = stepHead(2, n(ids.length, 'album', 'albums')).replace('class="stepbar"', 'class="stepbar" tabindex="-1" data-focus') + ids.map(id => { const a = find(id); if (!a) return '';
      return `<div class="card ckcard"><div class="ckhead">${cover(a, 250)}<div class="grow"><b>${esc(a.title)}</b><span class="sub">${esc(a.artist)}</span></div></div>${res[id].map((d, k) => rowOf(id, d, k)).join('')}</div>`; }).join('')
      + `<div class="actionbar"><div class="two"><button class="btn" data-ckskip>Overslaan</button><button class="btn red" data-applyck>Opslaan en verder</button></div></div>`;
    bars(el);
  };
  el.addEventListener('click', async e => {
    if (busy) return;
    const c = e.target.closest('[data-ck]');
    if (c) { const [id, k, side] = c.dataset.ck.split(':'); const d = res[id]?.[+k]; if (!d) return; d.pick = side; delete d.on; writeDiffs(res);
      c.parentElement.querySelectorAll('.opt').forEach(o => { const on = o === c; o.classList.toggle('on', on); o.setAttribute('aria-pressed', on); }); return; }
    if (e.target.closest('[data-ckskip]')) { if (R) { R.skipped.df += ids.length; R.done += ids.length; } return roundStep(entry, 3); }
    const b = e.target.closest('[data-applyck]'); if (!b) return;
    busy = true; b.disabled = true; b.innerHTML = '<span class="spin sm"></span> Opslaan…';
    let done = 0, failed = null; const ign = readJ(IGNORE_KEY);
    for (const id of [...ids]) {
      const a = find(id); const ds = res[id] || [];
      if (!a) { ids.splice(ids.indexOf(id), 1); delete res[id]; continue; }
      const patch = {}, drop = new Set();
      for (const d of ds) if (pickOf(d) === 'mb') { if (d.field === 'genre') drop.add(d.main); else patch[d.field] = d.new; }
      try {
        if (drop.size) {
          const keepIds = (a.subgenres || []).filter(sid => { const s = subById(sid); return !(s && isMarker(s) && s.mains.some(m => drop.has(m))); });
          const saved = await db.saveAlbum({ ...a, ...patch, id }, keepIds); Object.assign(find(id) || a, saved);
        } else if (Object.keys(patch).length) { await db.updateAlbum(id, patch); Object.assign(find(id) || a, patch); }
        for (const d of ds) if (pickOf(d) === 'mine') (ign[id] ||= {})[d.field === 'genre' ? 'genre' + d.main : d.field] = d.field === 'genre' ? 'keep' : d.new;
        delete res[id]; ids.splice(ids.indexOf(id), 1); done++;
      } catch (er) { failed = errMsg(er); break; }
    }
    writeJ(IGNORE_KEY, ign); writeDiffs(res); writeCache(); rerenderMain();
    if (!live()) return refreshSettings();
    if (R) { R.diffs += done; R.done += done; }
    if (failed) { busy = false; toast(`Opslaan mislukt: ${failed}${done ? ` (${n(done, 'album', 'albums')} wel bijgewerkt)` : ''}`); return draw(); }
    toast(`${n(done, 'album', 'albums')} bijgewerkt`);
    roundStep(entry, 3);
  });
  draw();
}

// Linken met Qobuz: zoeken in de Qobuz-speler, link plakken
// Elke Qobuz-albumlink (winkel, speler of deellink) → app-link open.qobuz.com/album/<nummer>
const qobuzLink = u => { const m = String(u || '').match(/https?:\/\/(?:[a-z]+\.)?qobuz\.com\/(?:[a-z]{2}-[a-z]{2}\/)?album\/(?:[^/?#\s]+\/)?([a-z0-9]+)(?=[^a-z0-9_-]|$)/i); return m ? `https://open.qobuz.com/album/${m[1]}` : null; };
const qobuzSearch = a => SEARCH_URL.qobuz(encodeURIComponent(`${a.artist} ${a.title}`));
// Afspelen zonder Qobuz-link: zoeken, link plakken, daarna afspelen in de app
function openQobuzLink(a) {
  sheet(`<div class="qlink"><h3 style="margin:0;text-align:center" id="qlt">Nog geen Qobuz-link</h3><p class="mute" style="margin:0;text-align:center">${esc(a.title)} · ${esc(a.artist)}</p>
    <div id="qlb"><button class="btn red wide" data-qsearch>${ic('search', 's')} Zoek in Qobuz</button>
    <input class="input" data-qpaste placeholder="Plak hier de link van het album" autocomplete="off" inputmode="url" aria-label="Qobuz-link voor ${esc(a.title)}">
    <p class="note" style="margin:0">Zoek het album op, kopieer de link uit de adresbalk (of in de Qobuz-app via Delen › Link kopiëren) en plak hem hier. Daarna speelt de afspeelknop het album direct af in de Qobuz-app.</p></div></div>`, el => {
    el.addEventListener('click', e => {
      if (e.target.closest('[data-qsearch]')) window.open(qobuzSearch(a), '_blank', 'noopener');
      if (e.target.closest('[data-qplay]')) { openQobuz(a.qobuz_url); closeTop(); }
    });
    let last = '';
    const save = async inp => {
      const v = inp.value.trim(); if (!v || v === last) return; last = v;
      const url = qobuzLink(v); if (!url) return toast('Dat is geen Qobuz-albumlink');
      try { await db.updateAlbum(a.id, { qobuz_url: url }); (find(a.id) || a).qobuz_url = url; a.qobuz_url = url; writeCache(); rerenderMain(); refreshSettings();
        $('#qlt', el).textContent = 'Qobuz-link opgeslagen';
        $('#qlb', el).innerHTML = `<p class="note" style="margin:0">Voortaan speelt de afspeelknop dit album direct af in de Qobuz-app.</p><button class="btn red wide" data-qplay>${ic('play', 's')} Afspelen in Qobuz</button>`;
        $('[data-qplay]', el).focus(); }
      catch (er) { last = ''; toast('Opslaan mislukt: ' + errMsg(er)); }
    };
    el.addEventListener('paste', e => { const inp = e.target.closest('[data-qpaste]'); if (inp) setTimeout(() => save(inp), 0); });
    el.addEventListener('change', e => { const inp = e.target.closest('[data-qpaste]'); if (inp) save(inp); });
  });
}
function openQobuzLinks() {
  const ids = S.albums.filter(a => !a.qobuz_url).sort(byArtist).map(a => a.id);
  if (!ids.length) return toast('Alle albums hebben een Qobuz-link');
  const entry = screen(`<header class="head">${back()}<h1>Linken met Qobuz</h1></header><div class="body" id="qbb">
    <div class="counter" id="qbc" aria-live="polite"></div>
    <p class="note" style="margin:0">Tik op “Zoek in Qobuz”, open het album en kopieer de link uit de adresbalk (of in de Qobuz-app via Delen › Link kopiëren). Plak hem hier.</p>
    ${ids.map(id => { const a = find(id); return `<div class="card qbcard"><div class="ckhead">${cover(a, 250)}<div class="grow"><b>${esc(a.title)}</b><span class="sub">${esc(a.artist)}${a.year ? ' · ' + a.year : ''}</span></div><button class="btn small" data-qs="${id}">Zoek in Qobuz</button></div>
      <div class="qbin"><input class="input" data-ql="${id}" placeholder="Plak hier de Qobuz-link" autocomplete="off" inputmode="url" aria-label="Qobuz-link voor ${esc(a.title)}"><span class="ok hidden">${ic('check', 's')}</span></div></div>`; }).join('')}</div>`, { label: 'Linken met Qobuz' });
  const el = entry.el; onClosed(entry, refreshSettings);
  const counter = () => { const linked = S.albums.filter(a => a.qobuz_url).length;
    $('#qbc', el).innerHTML = `<span>${linked} van ${S.albums.length} met link</span><span class="progress small"><span style="width:${Math.round(linked / Math.max(1, S.albums.length) * 100)}%"></span></span>`; };
  el.addEventListener('click', e => { const b = e.target.closest('[data-qs]'); if (!b) return; const a = find(b.dataset.qs); if (a) window.open(qobuzSearch(a), '_blank', 'noopener'); });
  const save = async inp => {
    const a = find(inp.dataset.ql); if (!a || inp.dataset.busy) return;
    const v = inp.value.trim(); if (!v) return;
    const url = qobuzLink(v);
    if (url && url === a.qobuz_url) return;
    if (!url) { if (inp.dataset.bad !== v) toast('Dat is geen Qobuz-albumlink'); inp.dataset.bad = v; return; }
    inp.dataset.busy = 1;
    try { await db.updateAlbum(a.id, { qobuz_url: url }); (find(a.id) || a).qobuz_url = url; inp.value = url; inp.nextElementSibling.classList.remove('hidden'); counter(); writeCache(); toast(`Qobuz-link opgeslagen voor ${a.title}`);
      const all = [...el.querySelectorAll('[data-ql]')]; const next = all.slice(all.indexOf(inp) + 1).find(x => !x.value.trim());
      if (next) { next.closest('.qbcard').scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => next.focus({ preventScroll: true }), 300); } }
    catch (er) { toast('Opslaan mislukt: ' + errMsg(er)); }
    finally { delete inp.dataset.busy; }
  };
  el.addEventListener('paste', e => { const inp = e.target.closest('[data-ql]'); if (inp) setTimeout(() => save(inp), 0); });
  el.addEventListener('change', e => { const inp = e.target.closest('[data-ql]'); if (inp) save(inp); });
  counter();
}

// ───────────────────────── Aanvullen: verplicht jaar en hoofdgenre
const validYear = y => { const s = String(y ?? '').trim(), n = +s; return /^\d{4}$/.test(s) && n >= 1900 && n <= year() + 1; };
const needsFill = a => !validYear(a.year) || !albumMains(a).length;
const fillIds = () => S.albums.filter(needsFill).sort(byArtist).map(a => a.id);
// Hoofdgenres zonder subgenre: via de verborgen "marker"-subgenres met de naam van het hoofdgenre
async function markerIds(mainIds) { return genreIds(mainIds.map(m => mainById(m)?.name).filter(Boolean)); }
function openFill(onlyIds, round = false) {
  const ids = onlyIds || fillIds(); if (!ids.length) return toast('Alle albums hebben een jaar en een hoofdgenre');
  const total = ids.length; let i = 0, done = 0, busy = false, seq = 0, cur = null; const skipped = [];
  const entry = screen(`<header class="head">${back('close')}<h1>${round ? 'Alles nalopen' : 'Aanvullen'}</h1></header><div class="body" id="fib"></div>`, { label: round ? 'Alles nalopen · aanvullen' : 'Aanvullen' });
  const el = entry.el; onClosed(entry, refreshSettings); const myR = R, live = () => el.isConnected && (!round || R === myR);
  const finish = () => { cur = null; $('#fib', el).innerHTML = `<div class="impdone" style="padding-top:40px"><div class="spin still"></div><h3 tabindex="-1">Klaar met aanvullen</h3><p class="mute">${done} aangevuld, ${skipped.length} overgeslagen.</p></div>
      ${skipped.length ? `<button class="btn red wide" data-again>${n(skipped.length, 'overgeslagen album', 'overgeslagen albums')} nog een keer</button>` : ''}<button class="btn wide" data-close>Klaar</button>`;
    $('#fib h3', el).focus({ preventScroll: true }); };
  const ready = () => cur && (!cur.needYear || validYear($('[data-fy]', el)?.value)) && (!cur.needGenre || cur.mains.size > 0);
  const setMain = (m, on) => { on ? cur.mains.add(m) : cur.mains.delete(m); const c = el.querySelector(`[data-fm="${m}"]`); if (c) { c.classList.toggle('sel', on); c.setAttribute('aria-pressed', on); } };
  const drawBtn = () => { const b = $('[data-fsave]', el); if (b) b.disabled = busy || !ready(); };
  const draw = () => {
    seq++;
    while (i < ids.length && !(find(ids[i]) && needsFill(find(ids[i])))) i++;
    if (i >= ids.length) return round ? roundStep(entry, 4) : finish();
    const a = find(ids[i]); cur = { id: a.id, needYear: !validYear(a.year), needGenre: !albumMains(a).length, mains: new Set() };
    const my = seq;
    $('#fib', el).innerHTML = `${round ? stepHead(3, `${i + 1} van ${total}`) : `<div class="counter" aria-live="polite"><span>${i + 1} van ${total}</span><span class="progress small"><span style="width:${Math.round(i / total * 100)}%"></span></span></div>`}
      <div><div class="et" tabindex="-1" data-focus>${esc(a.title)}</div><div class="ea">${esc(a.artist)}</div><div class="em" id="fmeta">${cur.needYear ? 'Jaar onbekend' : a.year}${a.musicbrainz_id ? ' · <span class="spin sm"></span>' : ''}</div></div>
      ${cur.needYear ? `<div class="field"><label for="fy">Jaar</label><input class="input" id="fy" data-fy inputmode="numeric" maxlength="4" placeholder="Bijvoorbeeld 2013" autocomplete="off"></div>` : ''}
      ${cur.needGenre ? `<div><p class="sec-title">Hoofdgenres · kies er minimaal één</p><div class="chips">${S.mains.map(m => `<button class="chip" data-fm="${m.id}" aria-pressed="false">${esc(m.name)}</button>`).join('')}</div></div>` : ''}
      <p class="note" style="margin:0">Alleen wat ontbreekt wordt gevraagd. “Opslaan en verder” kan pas als alles is ingevuld.</p>
      <div class="actionbar"><div class="two"><button class="btn" data-fskip>Overslaan</button><button class="btn red" data-fsave disabled>Opslaan en verder</button></div></div>`;
    bars(el); $('.et', el).focus({ preventScroll: true });
    // Wat MusicBrainz weet als hulp tonen (en een jaar alvast invullen)
    if (a.musicbrainz_id) albumDetails({ mbid: a.musicbrainz_id }).then(det => {
      if (my !== seq) return; const m = $('#fmeta', el); if (!m) return;
      const parts = [cur.needYear ? (det.year ? `MusicBrainz: ${det.year}` : 'Jaar onbekend') : a.year, det.genres.length ? 'MusicBrainz: ' + det.genres.slice(0, 4).map(esc).join(', ') : 'MusicBrainz heeft geen genres'];
      m.innerHTML = parts.join(' · ');
      const fy = $('[data-fy]', el); if (fy && det.year && !fy.value) { fy.value = det.year; drawBtn(); }
      // Hoofdgenres die uit de MusicBrainz-genres volgen alvast aanzetten
      if (cur.needGenre && !cur.mains.size) { for (const g of mbGenres(det.genres)) { const mg = mainFor(g); for (const m of mg ? [mg.id] : guessMains(genreName(g))) setMain(m, true); } drawBtn(); }
    }).catch(() => { if (my === seq) { const m = $('#fmeta', el); if (m) m.textContent = cur.needYear ? 'Jaar onbekend' : a.year; } });
  };
  el.addEventListener('input', e => { if (e.target.matches('[data-fy]')) drawBtn(); });
  el.addEventListener('keydown', e => { if (e.target.matches('[data-fy]') && e.key === 'Enter') { e.preventDefault(); $('[data-fsave]', el)?.click(); } });
  el.addEventListener('click', async e => {
    if (e.target.closest('[data-again]')) { const again = [...skipped]; return closeTop(1, () => openFill(again)); }
    if (busy || !cur) return;
    const c = e.target.closest('[data-fm]');
    if (c) { const m = +c.dataset.fm; setMain(m, !cur.mains.has(m)); return drawBtn(); }
    if (e.target.closest('[data-fskip]')) { skipped.push(cur.id); if (round && R) { R.skipped.fi.push(cur.id); R.done++; } i++; return draw(); }
    if (e.target.closest('[data-fsave]') && ready()) {
      busy = true; drawBtn(); const b = $('[data-fsave]', el); b.innerHTML = '<span class="spin sm"></span> Opslaan…';
      const id = cur.id, a = find(id);
      try {
        if (!a) throw new Error('Dit album bestaat niet meer');
        const patch = cur.needYear ? { year: +String($('[data-fy]', el).value).trim() } : {};
        if (cur.needGenre) {
          const ids2 = [...new Set([...(a.subgenres || []), ...await markerIds([...cur.mains])])];
          const saved = await db.saveAlbum({ ...(find(id) || a), ...patch, id }, ids2); Object.assign(find(id) || a, saved);
        } else { await db.updateAlbum(id, patch); Object.assign(find(id) || a, patch); }
        writeCache(); rerenderMain(); refreshSettings();
        if (!live()) return;
        done++; if (round && R) { R.filled++; R.done++; } i++; toast(`${a.title} aangevuld`);
        busy = false; draw();
      } catch (er) { if (!live()) return; toast('Opslaan mislukt: ' + errMsg(er)); busy = false; b.textContent = 'Opslaan en verder'; drawBtn(); }
    }
  });
  draw();
}

// ───────────────────────── Hoezen in eigen opslag
const isOwnCover = u => !!u && u.includes(COVER_PATH);
const coverSrc = a => a.musicbrainz_id && a.cover_url?.includes('coverartarchive') ? coverUrl(a.musicbrainz_id, 500) : a.cover_url;
const BLOCK_KEY = LS_PFX + 'dw-cover-blocked';
const coverStats = () => { const w = S.albums.filter(a => a.cover_url); return { all: w.length, own: w.filter(a => isOwnCover(a.cover_url)).length }; };
const mbSize = b => b >= 1048576 ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
// Kopieert één hoes naar je eigen opslag. 'ok' | 'none' (Cover Art Archive heeft geen hoes) | 'skip'.
// Gooit een fout; .cors alleen als het Cover Art Archive kopiëren weigert.
const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
async function copyCover(id) {
  const a = find(id); if (!a?.cover_url || isOwnCover(a.cover_url)) return 'skip';
  const from = a.cover_url, src = coverSrc(a), caa = src.includes('coverartarchive');
  const noCover = async () => { const c = find(id); if (c && c.cover_url === from) { await db.updateAlbum(id, { cover_url: null }); c.cover_url = null; } return 'none'; };
  let r;
  try { r = await fetch(src, { mode: 'cors', credentials: 'omit' }); }
  catch { const er = new Error(navigator.onLine === false ? 'Geen verbinding' : 'De bron staat kopiëren niet toe'); er.cors = caa && navigator.onLine !== false; throw er; }
  if (r.status === 404 && caa) return noCover();
  if (!r.ok) throw new Error('Hoes ophalen mislukt (' + r.status + ')');
  const blob = await r.blob(); const type = (blob.type || '').split(';')[0];
  if (blob.size < 500) { if (caa) return noCover(); throw new Error('Hoes is leeg'); }
  if (!COVER_TYPES.includes(type)) throw new Error('Onbekend soort afbeelding');
  const url = await db.uploadCover(id, blob, type);
  const cur = find(id);
  // Intussen een andere hoes gekozen, of het album bestaat niet meer: deze kopie weggooien
  if (!cur || cur.cover_url !== from) { db.removeCovers([url]).catch(() => {}); if (cur?.cover_url) queueCover(id); return 'skip'; }
  try { await db.updateAlbum(id, { cover_url: url }); } catch (e) { db.removeCovers([url]).catch(() => {}); throw e; }
  cur.cover_url = url;
  return 'ok';
}
// Nieuwe of vernieuwde hoezen gaan vanzelf, één voor één op de achtergrond
const coverQueue = []; let coverBusy = false;
function queueCover(id) {
  if (localStorage.getItem(BLOCK_KEY) || coverQueue.includes(id)) return;
  coverQueue.push(id); if (!coverBusy) drainCovers();
}
async function drainCovers() {
  coverBusy = true;
  while (coverQueue.length) {
    const id = coverQueue.shift();
    if (S.cv?.running) continue;
    if (localStorage.getItem(BLOCK_KEY)) { coverQueue.length = 0; break; }
    // Op de achtergrond nooit zelf blokkeren: een mislukte hoes probeert de volgende ronde gewoon opnieuw
    try { if (await copyCover(id) !== 'skip') { writeCache(); rerenderMain(); refreshSettings(); } } catch {}
  }
  coverBusy = false;
}
function coverSheet() {
  const C = S.cv; if (!C) return;
  C.hidden = false; rerenderMain();
  sheet(`<div class="pbody" id="pb-cv" aria-live="polite"></div>`, (el, entry) => {
    entry.onRemove = () => { if (S.cv?.running) S.cv.hidden = true; else S.cv = null; rerenderMain(); };
    el.addEventListener('click', e => {
      if (e.target.closest('[data-bg]')) closeTop();
      const st = e.target.closest('[data-stop]'); if (st) { C.running = false; C.stopped = true; st.disabled = true; st.textContent = 'Stoppen…'; }
    });
  }, { cls: 'import' });
  drawCovers();
}
function drawCovers() {
  const C = S.cv; if (!C) return;
  const pct = Math.round(C.done / Math.max(1, C.total) * 100);
  if (C.hidden) { const pl = document.querySelector('[data-act=cv]'); if (pl) pl.lastChild.textContent = ` Hoezen ${pct}%`; return; }
  const box = document.getElementById('pb-cv'); if (!box) return;
  if (C.finished) {
    box.innerHTML = `<div class="impdone"><div class="spin still"></div><h3>${C.blocked ? 'Kopiëren lukt niet' : C.stopped ? 'Kopiëren gestopt' : 'Hoezen gekopieerd'}</h3>
      <p class="mute">${C.blocked ? 'Het Cover Art Archive staat niet toe dat de app hoezen zelf ophaalt. Je hoezen blijven gewoon werken zoals nu.' : C.bytes != null ? `Je hoezen staan nu in je eigen opslag: ${mbSize(C.bytes)} van de 1 GB.` : 'Je hoezen staan in je eigen opslag.'}</p></div>
      ${C.blocked ? '' : `<div class="stats"><div><b>${C.ok}</b><span>gekopieerd</span></div><div><b>${C.none}</b><span>geen hoes</span></div><div><b>${C.failed}</b><span>niet gelukt</span></div></div>`}
      ${C.failed && !C.blocked ? '<p class="note" style="margin:0">Niet gelukte hoezen houden hun oude link en worden de volgende keer opnieuw geprobeerd.</p>' : ''}
      ${C.none ? `<p class="note" style="margin:0">${n(C.none, 'album heeft', 'albums hebben')} geen hoes in het Cover Art Archive. Die vind je met het filter “Zonder hoes”.</p>` : ''}
      <button class="btn red wide" data-bg>Klaar</button>`;
    return;
  }
  box.innerHTML = `<div class="imphead"><div class="spin"></div><div><h3>Hoezen kopiëren</h3><p class="mute">${Math.min(C.done + 1, C.total)} van ${C.total} · ${esc(C.current)}</p></div></div>
    <div class="progress"><span style="width:${pct}%"></span></div>
    <div class="pnums"><span>${C.ok} gekopieerd${C.failed ? ` · ${C.failed} niet gelukt` : ''}</span><span>±${Math.max(1, Math.ceil((C.total - C.done) * 1.5 / 60))} min</span></div>
    <p class="note" style="margin:0">Elke hoes wordt één keer opgeslagen in je eigen Supabase. Houd de app open; stoppen en later verdergaan kan.</p>
    <div class="two"><button class="btn" data-stop ${C.running ? '' : 'disabled'}>${C.running ? 'Stoppen' : 'Stoppen…'}</button><button class="btn" data-bg>Op de achtergrond</button></div>`;
}
async function startCovers() {
  const ids = S.albums.filter(a => a.cover_url && !isOwnCover(a.cover_url)).map(a => a.id);
  if (!ids.length) return toast(coverStats().all ? 'Alle hoezen staan al in je eigen opslag' : 'Er zijn nog geen hoezen om te kopiëren');
  if (!await confirmDialog('Hoezen kopiëren?', `${n(ids.length, 'hoes wordt', 'hoezen worden')} opgehaald en opgeslagen in je eigen Supabase. Duurt ongeveer ${Math.max(1, Math.ceil(ids.length * 1.5 / 60))} ${ids.length * 1.5 > 90 ? 'minuten' : 'minuut'}; houd de app open.`, 'Kopiëren', false)) return;
  localStorage.removeItem(BLOCK_KEY);
  const C = S.cv = { total: ids.length, done: 0, ok: 0, none: 0, failed: 0, corsFails: 0, running: true, hidden: false, finished: false, current: '', bytes: null };
  coverSheet();
  for (const id of ids) {
    if (!C.running) break;
    const a = find(id); if (!a) { C.done++; continue; }
    C.current = `${a.artist} – ${a.title}`; drawCovers();
    try { const r = await copyCover(id); if (r === 'ok') C.ok++; else if (r === 'none') C.none++; C.corsFails = 0; }
    catch (e) {
      C.failed++;
      if (e.cors) { if (!C.ok && ++C.corsFails >= 3) { C.blocked = true; localStorage.setItem(BLOCK_KEY, '1'); break; } } else C.corsFails = 0;
      if (/verbinding/i.test(e.message)) { C.stopped = true; break; }
    }
    C.done++; drawCovers();
  }
  C.running = false; writeCache(); rerenderMain();
  try { C.bytes = await db.coverBytes(); S.coverBytes = C.bytes; } catch {}
  C.finished = true; refreshSettings(); drawCovers();
  if (C.hidden) toast(C.blocked ? 'Hoezen kopiëren lukt niet' : `${n(C.ok, 'hoes', 'hoezen')} gekopieerd`, 'Bekijken', coverSheet, 8000);
}

// ───────────────────────── Nieuwe versie van de app
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return; reloaded = true;
    if (!overlayCount() && !S.importing && !S.mb?.running && !S.cv?.running) location.reload(); else toast('Nieuwe versie klaar', 'Vernieuwen', () => location.reload(), 15000);
  });
}
boot();
