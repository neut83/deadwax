// Deadwax · app
import { makeDb } from './db.js';
import { ic } from './icons.js';
import { searchAlbums, albumDetails, parseLink, spotifyTitle, coverUrl, guessMains } from './mb.js';
import { VERSION, BUILD, BUILD_DATE } from './config.js';

const YEAR = new Date().getFullYear();
const SERVICES = { qobuz: ['Qobuz', 'qobuz_url'], spotify: ['Spotify', 'spotify_url'], tidal: ['Tidal', 'tidal_url'], apple_music: ['Apple Music', 'apple_music_url'] };
const SEARCH_URL = {
  qobuz: q => `https://www.qobuz.com/nl-nl/search?q=${q}`, spotify: q => `https://open.spotify.com/search/${q}`,
  tidal: q => `https://listen.tidal.com/search?q=${q}`, apple_music: q => `https://music.apple.com/nl/search?term=${q}`,
};
const regionNames = (() => { try { return new Intl.DisplayNames(['nl'], { type: 'region' }); } catch { return null; } })();
const countryName = c => { if (!c) return ''; try { return regionNames?.of(c) || c; } catch { return c; } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, el = document) => el.querySelector(s);
const isDesk = () => matchMedia('(min-width: 900px)').matches;
const collator = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });
const sortKey = s => String(s || '').replace(/^(the|de|het)\s+/i, '');

let db;
const S = {
  albums: [], subgenres: [], mains: [], settings: { preferred_service: 'qobuz', year_end_reminder: true },
  tab: 'nieuw', loaded: false,
  view: localStorage.getItem('dw-view') || 'list', sort: localStorage.getItem('dw-sort') || 'jaar',
  filters: { mains: new Set(), subs: new Set(), countries: new Set(), years: new Set() },
  openYears: new Set([YEAR, YEAR - 1]), tipSeen: localStorage.getItem('dw-tip') === '1',
};

// ───────────────────────── Afgeleide gegevens
const subById = id => S.subgenres.find(s => s.id === id);
const mainById = id => S.mains.find(m => m.id === id);
const albumMains = a => { const m = new Set(); for (const sid of a.subgenres || []) for (const x of subById(sid)?.mains || []) m.add(x); return [...m].sort((x, y) => (mainById(x)?.sort ?? 99) - (mainById(y)?.sort ?? 99)); };
const byTab = tab => S.albums.filter(a => tab === 'nieuw' ? a.status === 'nieuw' : tab === 'collectie' ? a.status === 'collectie' : a.is_favorite);
const filterCount = () => Object.values(S.filters).reduce((n, s) => n + s.size, 0);
function applyFilters(list) {
  const f = S.filters;
  return list.filter(a => {
    if (f.mains.size && !albumMains(a).some(m => f.mains.has(m))) return false;
    if (f.subs.size && !(a.subgenres || []).some(s => f.subs.has(s))) return false;
    if (f.countries.size && !f.countries.has(a.country)) return false;
    if (f.years.size && !f.years.has(a.year)) return false;
    return true;
  });
}
const byArtist = (a, b) => collator.compare(sortKey(a.artist), sortKey(b.artist)) || (a.year || 0) - (b.year || 0);
const byAdded = (a, b) => String(b.added_at).localeCompare(String(a.added_at));

// ───────────────────────── Opstarten
async function boot() {
  const splashStart = Date.now();
  const hideSplash = () => setTimeout(() => $('#splash')?.classList.add('out'), Math.max(0, 900 - (Date.now() - splashStart)));
  try { db = await makeDb(); } catch (e) { hideSplash(); return fatal('Kan geen verbinding maken. Controleer je internet en probeer opnieuw.'); }
  const session = await db.session().catch(() => null);
  hideSplash();
  if (!session) return renderLogin();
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
    try { await db.signIn($('#em').value.trim(), $('#pw').value); start(); }
    catch (err) { renderLogin(/invalid/i.test(err.message) ? 'E-mail of wachtwoord klopt niet.' : err.message); }
  };
}

async function start() {
  const cache = readCache();
  if (cache) Object.assign(S, cache, { loaded: true });
  S.tab = (location.hash.match(/^#\/(nieuw|collectie|favorieten)/) || [])[1] || 'nieuw';
  render();
  try {
    const data = await db.loadAll();
    Object.assign(S, data, { loaded: true }); writeCache(); render();
  } catch (e) { toast('Laden mislukt: ' + e.message); }
  handleShare();
  addEventListener('hashchange', route); route();
}

const CACHE_KEY = 'dw-cache-v1';
function readCache() { try { return db.demo ? null : JSON.parse(localStorage.getItem(CACHE_KEY)); } catch { return null; } }
function writeCache() { if (db.demo) return; try { localStorage.setItem(CACHE_KEY, JSON.stringify({ albums: S.albums, subgenres: S.subgenres, mains: S.mains, settings: S.settings })); } catch {} }

// Gedeeld vanuit een andere app (Android): ?url=…&text=…&title=…
function handleShare() {
  const p = new URLSearchParams(location.search);
  const shared = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join(' ');
  if (!shared) return;
  history.replaceState(null, '', location.pathname + (db.demo ? '?demo' : '') + '#/' + S.tab);
  openAdd(shared);
}

// ───────────────────────── Routes: tabs in de hash, schermen als laag erover
function route() {
  const h = location.hash;
  const m = h.match(/^#\/(nieuw|collectie|favorieten)$/);
  if (m && m[1] !== S.tab) { S.tab = m[1]; render(); $('.main')?.scrollTo(0, 0); }
}
function go(tab) { if (S.tab === tab) { $('.main')?.scrollTo({ top: 0, behavior: 'smooth' }); return; } location.hash = '#/' + tab; }

// ───────────────────────── Hoofdweergave
function render() {
  const n = byTab('nieuw').length, c = byTab('collectie').length, f = byTab('favorieten').length;
  const tabs = [['nieuw', 'flame', 'Nieuw', `Nieuw in ${YEAR}`, n], ['collectie', 'stack', 'Collectie', 'Mijn collectie', c], ['favorieten', 'star', 'Favorieten', 'Favorieten', f]];
  $('#app').innerHTML = `
    <aside class="side">
      <img class="logo" src="img/logo.svg" alt="Deadwax">
      <nav>${tabs.map(([k, i, , long, cnt]) => `<button data-go="${k}" class="${S.tab === k ? 'on' : ''}">${ic(i, 's')}<span>${long}</span><small>${S.loaded ? cnt : ''}</small></button>`).join('')}</nav>
      <button class="btn red" data-act="add">${ic('plus', 's')} Album toevoegen</button>
      <button class="settings" data-act="settings">${ic('gear', 's')} Instellingen</button>
    </aside>
    <main class="main">${mainHtml()}</main>
    <nav class="tabs">${tabs.map(([k, i, short]) => `<button data-go="${k}" class="${S.tab === k ? 'on' : ''}">${ic(i)}<span>${short}</span></button>`).join('')}</nav>
    <button class="fab" data-act="add" aria-label="Album toevoegen">${ic('plus')}</button>`;
  bindMain();
}

function mainHtml() {
  const t = S.tab;
  const title = t === 'nieuw' ? `Nieuw in <span class="mute">${YEAR}</span>` : t === 'collectie' ? 'Mijn collectie' : 'Favorieten';
  const fc = filterCount();
  const head = `<header class="head"><h1>${title}</h1>
    <label class="searchbox desk-only">${ic('search', 'xs')}<input id="deskSearch" placeholder="Zoek op album, artiest of label"></label>
    ${t === 'nieuw' ? `<button class="btn small desk-only" data-act="closeList">${ic('flame', 'xs')} Lijst afsluiten</button>` : ''}
    <button class="iconbtn phone-only" data-act="search" aria-label="Zoeken">${ic('search')}</button>
    ${t === 'nieuw' ? `<button class="iconbtn phone-only" data-act="menu" aria-label="Meer">${ic('dots')}</button>` : `<button class="iconbtn phone-only" data-act="settings" aria-label="Instellingen">${ic('gear')}</button>`}
  </header>`;
  const chips = [...[...S.filters.mains].map(id => ['mains', id, mainById(id)?.name]), ...[...S.filters.subs].map(id => ['subs', id, subById(id)?.name]),
    ...[...S.filters.countries].map(c => ['countries', c, countryName(c)]), ...[...S.filters.years].sort().map(y => ['years', y, y])]
    .map(([k, v, l]) => `<button class="pill on" data-unfilter="${k}:${v}">${esc(l)}<span class="x">${ic('close', 'xs')}</span></button>`).join('');
  const toolbar = `<div class="toolbar"><button class="pill" data-act="filter">${ic('filter', 'xs')} Filter${fc ? `<span class="badge">${fc}</span>` : ''}</button>${chips}
    <span class="spacer"></span>${t !== 'nieuw' ? `<button class="pill" data-act="view">${ic(S.view === 'grid' ? 'grid' : 'list', 'xs')} Weergave</button>` : ''}</div>`;
  if (!S.loaded) return head + toolbar + `<div class="count"><div class="bar" style="width:200px;height:10px"></div></div><div class="inner">${skeleton(8)}</div>`;

  let list = applyFilters(byTab(t));
  let body, count;
  if (t === 'nieuw') {
    list.sort(byAdded);
    count = `${list.length} ${list.length === 1 ? 'album' : 'albums'} te beluisteren · laatst toegevoegd`;
    body = list.map(a => rowHtml(a, true)).join('');
    if (!list.length) body = empty(fc ? 'Geen albums met deze filters.' : 'Nog niets nieuws. Voeg een album toe met de plusknop, of deel het vanuit je streamingdienst.');
  } else if (t === 'collectie') {
    const flat = fc || S.sort !== 'jaar';
    if (flat) {
      list.sort(S.sort === 'recent' ? byAdded : byArtist);
      count = `${list.length} albums · ${S.sort === 'recent' ? 'laatst toegevoegd' : 'artiest A-Z'}`;
      body = S.view === 'grid' ? `<div class="grid">${list.map(tileHtml).join('')}</div>` : list.map(a => rowHtml(a)).join('');
    } else {
      count = `${list.length} albums · per jaar`;
      const years = new Map();
      for (const a of list) { const y = a.year || 0; if (!years.has(y)) years.set(y, []); years.get(y).push(a); }
      body = [...years.keys()].sort((a, b) => b - a).map(y => {
        const items = years.get(y).sort(byArtist); const open = S.openYears.has(y);
        return `<div class="group ${open ? '' : 'closed'}" data-year="${y}"><h2>${y || 'Onbekend jaar'}</h2><span class="n">${items.length} ${items.length === 1 ? 'album' : 'albums'}</span><span class="chev">${ic('down', 's')}</span></div>
          ${open ? (S.view === 'grid' ? `<div class="grid">${items.map(tileHtml).join('')}</div>` : items.map(a => rowHtml(a)).join('')) : ''}`;
      }).join('');
    }
    if (!list.length) body = empty(fc ? 'Geen albums met deze filters.' : 'Je collectie is nog leeg. Albums die je in Nieuw bewaart, komen hier terecht.');
  } else {
    count = `${list.length} albums · per hoofdgenre`;
    const groups = new Map();
    for (const a of list) { const ms = albumMains(a); for (const m of ms.length ? ms : [0]) { if (!groups.has(m)) groups.set(m, []); groups.get(m).push(a); } }
    const order = [...groups.keys()].sort((a, b) => (mainById(a)?.sort ?? 99) - (mainById(b)?.sort ?? 99));
    body = order.map(m => { const items = groups.get(m).sort(byArtist); return `<div class="group" style="cursor:default"><h2>${esc(mainById(m)?.name || 'Zonder genre')}</h2><span class="n">${items.length}</span></div>
      ${S.view === 'grid' ? `<div class="grid">${items.map(tileHtml).join('')}</div>` : items.map(a => rowHtml(a)).join('')}`; }).join('');
    if (!list.length) body = empty(fc ? 'Geen favorieten met deze filters.' : 'Nog geen favorieten. Tik op Favoriet op de pagina van een album.');
  }
  const dec = t === 'nieuw' && new Date().getMonth() === 11 && S.settings.year_end_reminder && byTab('nieuw').length && sessionStorage.getItem('dw-dec') !== '1'
    ? `<div class="tip"><span style="flex:1"><b>Het is december.</b> Loop Nieuw nog één keer door en sluit de lijst af.</span><button class="btn small" data-act="closeList">Afsluiten</button><button class="iconbtn" data-act="dec">${ic('close', 's')}</button></div>` : '';
  const tip = t === 'nieuw' && !S.tipSeen && list.length ? `<div class="tip"><span style="flex:1">Tik op ${ic('check', 'xs')} als je een album wilt <b>bewaren</b>. Het gaat dan naar je collectie.</span><button class="iconbtn" data-act="tip">${ic('close', 's')}</button></div>` : '';
  return head + toolbar + dec + tip + `<div class="count">${count}</div><div class="inner">${body}</div>`;
}

const empty = msg => `<div class="empty-state"><div class="spin still"></div><div>${esc(msg)}</div></div>`;
const skeleton = n => Array.from({ length: n }, (_, i) => `<div class="skel-row"><div class="cv empty"></div><div style="flex:1;display:flex;flex-direction:column;gap:8px"><div class="bar" style="width:${[170, 140, 190, 120][i % 4]}px"></div><div class="bar" style="width:${[110, 90, 120, 80][i % 4]}px;height:10px"></div></div><div class="round bar" style="height:36px"></div></div>`).join('');

function cover(a, size = 250) {
  const src = a.cover_url ? (a.musicbrainz_id && a.cover_url.includes('coverartarchive') ? coverUrl(a.musicbrainz_id, size) : a.cover_url) : '';
  return `<div class="cv">${src ? `<img loading="lazy" alt="" src="${esc(src)}" onload="this.classList.add('ok')" onerror="this.remove()">` : ''}</div>`;
}
function rowHtml(a, nieuw = false) {
  const mains = albumMains(a).map(m => mainById(m)?.name).join(', ');
  return `<div class="row" data-open="${a.id}">${cover(a)}
    <div class="tx"><div class="t">${esc(a.title)}</div><div class="s">${a.is_favorite ? ic('star', 'star') : ''}${esc(a.artist)}${a.year ? ' · ' + a.year : ''}</div></div>
    <div class="meta-c">${esc(mains)}</div><div class="meta-d">${nieuw ? esc(ago(a.added_at)) : esc(countryName(a.country))}</div>
    <div class="acts">${nieuw ? `<button class="round ghost del" data-del="${a.id}" title="Weghalen">${ic('trash')}</button>` : ''}
      <button class="round" data-play="${a.id}" title="Afspelen">${ic('play')}</button>
      ${nieuw ? `<button class="round ghost" data-keep="${a.id}" title="Bewaren in collectie">${ic('check')}</button>` : ''}</div></div>`;
}
const tileHtml = a => `<div class="tile" data-open="${a.id}">${cover(a, 500)}<div><div class="t">${esc(a.title)}</div><div class="s">${esc(a.artist)}${a.year ? ' · ' + a.year : ''}</div></div></div>`;
function ago(iso) {
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return d <= 0 ? 'vandaag' : d === 1 ? 'gisteren' : d < 7 ? `${d} dagen geleden` : d < 14 ? 'vorige week' : d < 60 ? `${Math.floor(d / 7)} weken geleden` : `${Math.floor(d / 30)} maanden geleden`;
}

function bindMain() {
  const app = $('#app');
  app.onclick = e => {
    const t = e.target.closest('[data-go],[data-act],[data-open],[data-play],[data-keep],[data-del],[data-year],[data-unfilter]');
    if (!t) return;
    const d = t.dataset;
    if (d.go) return go(d.go);
    if (d.play) { e.stopPropagation(); return play(find(d.play)); }
    if (d.keep) { e.stopPropagation(); return keep(find(d.keep)); }
    if (d.del) { e.stopPropagation(); return removeAlbum(find(d.del)); }
    if (d.open) return openDetail(find(d.open));
    if (d.year) { const y = +d.year; S.openYears.has(y) ? S.openYears.delete(y) : S.openYears.add(y); return rerenderMain(); }
    if (d.unfilter) { const [k, v] = d.unfilter.split(':'); S.filters[k].delete(k === 'countries' ? v : +v); return rerenderMain(); }
    const act = { add: () => openAdd(''), settings: openSettings, search: () => openSearch(''), menu: nieuwMenu, filter: openFilter, view: openView, closeList, dec: () => { sessionStorage.setItem('dw-dec', '1'); rerenderMain(); }, tip: () => { S.tipSeen = true; localStorage.setItem('dw-tip', '1'); rerenderMain(); } }[d.act];
    act?.();
  };
  const ds = $('#deskSearch'); if (ds) ds.onkeydown = e => { if (e.key === 'Enter' || e.key.length === 1) { e.preventDefault(); openSearch(e.key.length === 1 ? e.key : ds.value); } };
}
function rerenderMain() { const m = $('.main'); const top = m?.scrollTop || 0; render(); $('.main').scrollTop = top; }
const find = id => S.albums.find(a => String(a.id) === String(id));

// ───────────────────────── Acties
function play(a) {
  if (!a) return;
  const pref = S.settings.preferred_service || 'qobuz';
  const url = a[SERVICES[pref][1]] || SEARCH_URL[pref](encodeURIComponent(`${a.artist} ${a.title}`));
  window.open(url, '_blank', 'noopener');
}
async function keep(a) {
  const prev = a.status; a.status = 'collectie'; rerenderMain();
  toast(`${a.title} staat in je collectie`, 'Ongedaan', async () => { a.status = prev; rerenderMain(); await db.updateAlbum(a.id, { status: prev }); writeCache(); });
  try { await db.updateAlbum(a.id, { status: 'collectie' }); writeCache(); } catch (e) { a.status = prev; rerenderMain(); toast('Opslaan mislukt: ' + e.message); }
}
async function removeAlbum(a, after) {
  if (!a) return;
  if (!await confirmDialog('Album weghalen?', `${a.title} van ${a.artist} wordt uit Deadwax verwijderd.`, 'Weghalen')) return;
  try { await db.deleteAlbums([a.id]); S.albums = S.albums.filter(x => x !== a); writeCache(); after?.(); rerenderMain(); toast('Weggehaald'); }
  catch (e) { toast('Weghalen mislukt: ' + e.message); }
}
async function closeList() {
  const rest = byTab('nieuw');
  const ok = await confirmDialog(`Nieuw in ${YEAR} afsluiten?`, rest.length
    ? `${rest.length} ${rest.length === 1 ? 'album dat' : 'albums die'} nog in Nieuw ${rest.length === 1 ? 'staat' : 'staan'}, ${rest.length === 1 ? 'wordt' : 'worden'} verwijderd. Albums die je hebt bewaard, staan al in je collectie.`
    : 'Nieuw is leeg. Albums die je hebt bewaard, staan al in je collectie.', 'Lijst afsluiten');
  if (!ok) return;
  try { await db.deleteAlbums(rest.map(a => a.id)); S.albums = S.albums.filter(a => a.status !== 'nieuw'); writeCache(); rerenderMain(); toast(`Nieuw in ${YEAR} is afgesloten`); }
  catch (e) { toast('Afsluiten mislukt: ' + e.message); }
}
function nieuwMenu() {
  sheet(`<div class="menu"><button class="item" data-m="close">${ic('flame', 's')}<span class="grow">Lijst afsluiten<span class="sub">Aan het einde van het jaar</span></span></button>
    <button class="item" data-m="settings">${ic('gear', 's')}<span class="grow">Instellingen</span></button></div>`, (el, close) => {
    el.querySelector('[data-m=close]').onclick = () => { close(); closeList(); };
    el.querySelector('[data-m=settings]').onclick = () => { close(); openSettings(); };
  });
}

// ───────────────────────── Lagen: bladen, dialogen, schermen, meldingen
function sheet(html, bind) {
  const v = document.createElement('div'); v.className = 'veil';
  v.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  document.body.appendChild(v);
  const close = () => v.remove();
  v.addEventListener('click', e => { if (e.target === v) close(); });
  bind?.(v.firstElementChild, close);
  return close;
}
function confirmDialog(title, text, okLabel, danger = true) {
  return new Promise(res => {
    const v = document.createElement('div'); v.className = 'veil';
    v.innerHTML = `<div class="dialog"><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="btns"><button class="btn" data-x>Annuleren</button><button class="btn ${danger ? 'red' : ''}" data-ok>${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(v);
    const done = r => { v.remove(); res(r); };
    v.onclick = e => { if (e.target === v || e.target.closest('[data-x]')) done(false); if (e.target.closest('[data-ok]')) done(true); };
  });
}
let toastTimer;
function toast(msg, actionLabel, action) {
  document.querySelector('.toast')?.remove(); clearTimeout(toastTimer);
  const t = document.createElement('div'); t.className = 'toast';
  t.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
  if (actionLabel) t.querySelector('button').onclick = () => { t.remove(); action(); };
  document.body.appendChild(t); toastTimer = setTimeout(() => t.remove(), 4000);
}
const screens = [];
function screen(html, { right = false, onClose } = {}) {
  const el = document.createElement('div'); el.className = 'screen' + (right ? ' right' : '');
  el.innerHTML = `<div class="panel">${html}</div>`;
  document.body.appendChild(el);
  const close = () => { el.remove(); const i = screens.indexOf(close); if (i >= 0) screens.splice(i, 1); onClose?.(); };
  screens.push(close);
  el.addEventListener('click', e => { if (e.target === el) close(); if (e.target.closest('[data-close]')) close(); });
  return { el, close };
}
addEventListener('keydown', e => { if (e.key === 'Escape') { const v = document.querySelector('.veil'); if (v) v.remove(); else screens[screens.length - 1]?.(); } });
const back = () => `<button class="iconbtn" data-close aria-label="Terug">${ic(isDesk() ? 'close' : 'back')}</button>`;

// ───────────────────────── Filter en weergave
function openFilter() {
  const f = S.filters, list = byTab(S.tab);
  const countries = [...new Set(list.map(a => a.country).filter(Boolean))].sort((a, b) => collator.compare(countryName(a), countryName(b)));
  const years = [...new Set(list.map(a => a.year).filter(Boolean))].sort((a, b) => b - a);
  const usedSubs = new Set(list.flatMap(a => a.subgenres || []));
  const subs = S.subgenres.filter(s => usedSubs.has(s.id)).sort((a, b) => collator.compare(a.name, b.name));
  const chip = (k, v, l) => `<button class="chip ${f[k].has(v) ? 'sel' : ''}" data-f="${k}" data-v="${esc(v)}">${esc(l)}</button>`;
  sheet(`<h3>Filter</h3>
    <div><p class="sec-title">Hoofdgenre</p><div class="chips">${S.mains.map(m => chip('mains', m.id, m.name)).join('')}</div></div>
    <div><p class="sec-title">Subgenre</p><input class="input" data-q="subs" placeholder="Zoek een subgenre"><div class="chips" data-list="subs" style="margin-top:10px">${subs.map(s => chip('subs', s.id, s.name)).join('') || '<span class="mute">Nog geen subgenres</span>'}</div></div>
    <div><p class="sec-title">Land</p><input class="input" data-q="countries" placeholder="Zoek een land"><div class="chips" data-list="countries" style="margin-top:10px">${countries.map(c => chip('countries', c, countryName(c))).join('') || '<span class="mute">Nog geen landen</span>'}</div></div>
    <div><p class="sec-title">Jaar</p><div class="chips">${years.map(y => chip('years', y, y)).join('')}</div></div>
    <div class="two"><button class="btn" data-clear>Wissen</button><button class="btn red" data-done>Toon albums</button></div>`, (el, close) => {
    el.onclick = e => {
      const c = e.target.closest('[data-f]');
      if (c) { const k = c.dataset.f, v = k === 'countries' ? c.dataset.v : +c.dataset.v; f[k].has(v) ? f[k].delete(v) : f[k].add(v); c.classList.toggle('sel'); return; }
      if (e.target.closest('[data-clear]')) { Object.values(f).forEach(s => s.clear()); el.querySelectorAll('.chip.sel').forEach(x => x.classList.remove('sel')); return; }
      if (e.target.closest('[data-done]')) { close(); rerenderMain(); }
    };
    el.querySelectorAll('[data-q]').forEach(inp => inp.oninput = () => {
      const q = inp.value.toLowerCase();
      el.querySelectorAll(`[data-list=${inp.dataset.q}] .chip`).forEach(ch => ch.classList.toggle('hidden', !ch.textContent.toLowerCase().includes(q)));
    });
    el.parentElement.addEventListener('click', e => { if (e.target === el.parentElement) rerenderMain(); });
  });
}
function openView() {
  const opt = (k, v, l) => `<button class="item" data-${k}="${v}"><span class="grow">${l}</span><span class="radio ${(k === 'view' ? S.view : S.sort) === v ? 'on' : ''}"></span></button>`;
  sheet(`<h3>Weergave</h3><div><p class="sec-title">Tonen als</p><div class="card">${opt('view', 'list', 'Lijst')}${opt('view', 'grid', 'Hoezen')}</div></div>
    ${S.tab === 'collectie' ? `<div><p class="sec-title">Sorteren</p><div class="card">${opt('sort', 'jaar', 'Per jaar')}${opt('sort', 'artiest', 'Artiest A-Z')}${opt('sort', 'recent', 'Laatst toegevoegd')}</div></div>` : ''}`, (el, close) => {
    el.onclick = e => {
      const b = e.target.closest('[data-view],[data-sort]'); if (!b) return;
      if (b.dataset.view) { S.view = b.dataset.view; localStorage.setItem('dw-view', S.view); }
      if (b.dataset.sort) { S.sort = b.dataset.sort; localStorage.setItem('dw-sort', S.sort); }
      close(); rerenderMain();
    };
  });
}

// ───────────────────────── Zoeken in eigen albums
function openSearch(initial) {
  const { el, close } = screen(`<header class="head">${back()}<label class="searchbox" style="flex:1">${ic('search', 'xs')}<input id="sq" placeholder="Zoek op album, artiest of label" autocomplete="off"></label></header><div class="body" style="gap:0" id="sr"></div>`);
  const inp = $('#sq', el); inp.value = initial; setTimeout(() => inp.focus(), 50);
  const run = () => {
    const q = inp.value.trim().toLowerCase();
    if (!q) { $('#sr', el).innerHTML = `<p class="mute">Zoek in je ${S.albums.length} albums.</p>`; return; }
    const hits = S.albums.filter(a => [a.title, a.artist, a.label].some(x => String(x || '').toLowerCase().includes(q))).sort(byArtist);
    const artists = [...new Set(hits.filter(a => a.artist.toLowerCase().includes(q)).map(a => a.artist))];
    $('#sr', el).innerHTML = (artists.length ? `<p class="sec-title">Artiest</p>${artists.slice(0, 5).map(n => { const k = S.albums.filter(a => a.artist === n); return `<div class="row" data-artist="${esc(n)}"><div class="cv" style="border-radius:50%"></div><div class="tx"><div class="t">${esc(n)}</div><div class="s">Artiest · ${k.length} ${k.length === 1 ? 'album' : 'albums'}${k[0].country ? ' · ' + esc(countryName(k[0].country)) : ''}</div></div></div>`; }).join('')}<p class="sec-title" style="margin-top:20px">Albums</p>` : '')
      + (hits.map(a => rowHtml(a, false)).join('') || `<p class="mute">Niets gevonden in je albums.</p>`)
      + `<button class="btn wide" style="margin-top:20px" data-mb>${ic('plus', 's')} Zoek “${esc(inp.value.trim())}” om toe te voegen</button>`;
  };
  inp.oninput = run; run();
  el.onclick = e => {
    const r = e.target.closest('[data-open],[data-play],[data-artist],[data-mb]'); if (!r) return;
    if (r.dataset.play) { e.stopPropagation(); return play(find(r.dataset.play)); }
    if (r.dataset.open) return openDetail(find(r.dataset.open));
    if (r.dataset.artist) { inp.value = r.dataset.artist; run(); }
    if (r.dataset.mb !== undefined) { close(); openAdd(inp.value); }
  };
}

// ───────────────────────── Albumdetail
function openDetail(a) {
  if (!a) return;
  const { el, close } = screen('', { right: true });
  const draw = () => {
    const mains = albumMains(a).map(m => `<span class="chip mg">${esc(mainById(m)?.name)}</span>`).join('');
    const subs = (a.subgenres || []).map(s => subById(s)).filter(Boolean).map(s => `<span class="chip">${esc(s.name)}</span>`).join('');
    const pref = S.settings.preferred_service || 'qobuz';
    const also = Object.entries(SERVICES).filter(([k, [, f]]) => k !== pref && a[f]).map(([, [n, f]]) => `<a href="${esc(a[f])}" target="_blank" rel="noopener">${n} ${ic('ext', 'xs')}</a>`).join('');
    el.firstElementChild.innerHTML = `<header class="head">${back()}<span class="spacer"></span><button class="iconbtn" data-dm aria-label="Meer">${ic('dots')}</button></header>
      <div class="body detail" style="gap:20px">
        ${cover(a, 500).replace('class="cv"', 'class="cv cover"')}
        <div><h2>${esc(a.title)}</h2><div class="artist">${esc(a.artist)}</div><div class="meta">${[a.year, a.label, countryName(a.country)].filter(Boolean).map(esc).join(' · ')}${a.is_compilation ? ' · verzamelalbum' : ''}</div></div>
        ${mains || subs ? `<div class="chips">${mains}${subs}</div>` : ''}
        <div class="chips"><button class="chip ${a.is_favorite ? 'on fav' : ''}" data-fav>${ic('star', 'xs')} Favoriet</button>
          ${a.status === 'nieuw' ? `<button class="chip" data-keepd>${ic('check', 'xs')} Bewaren in collectie</button>` : `<span class="chip">In collectie</span>`}</div>
        <button class="btn red wide" data-playd>${ic('play', 's')} Afspelen in ${SERVICES[pref][0]}</button>
        ${also ? `<div class="also"><span>Ook op</span>${also}</div>` : ''}
      </div>`;
  };
  draw();
  el.addEventListener('click', async e => {
    if (e.target.closest('[data-playd]')) return play(a);
    if (e.target.closest('[data-fav]')) { a.is_favorite = !a.is_favorite; draw(); rerenderMain(); try { await db.updateAlbum(a.id, { is_favorite: a.is_favorite }); writeCache(); } catch (er) { toast('Opslaan mislukt'); } return; }
    if (e.target.closest('[data-keepd]')) { await keep(a); draw(); return; }
    if (e.target.closest('[data-dm]')) sheet(`<div class="menu"><button class="item" data-e>${ic('edit', 's')}<span class="grow">Bewerken</span></button>
      ${a.status === 'collectie' ? `<button class="item" data-n>${ic('flame', 's')}<span class="grow">Terug naar Nieuw</span></button>` : ''}
      <button class="item" data-r style="color:#FF8A7A">${ic('trash', 's')}<span class="grow">Weghalen</span></button></div>`, (m, c) => {
      m.querySelector('[data-e]').onclick = () => { c(); openEdit(a, { onSaved: draw }); };
      m.querySelector('[data-n]')?.addEventListener('click', async () => { c(); a.status = 'nieuw'; draw(); rerenderMain(); await db.updateAlbum(a.id, { status: 'nieuw' }); writeCache(); });
      m.querySelector('[data-r]').onclick = () => { c(); removeAlbum(a, close); };
    });
  });
}

// ───────────────────────── Toevoegen
function openAdd(initial = '') {
  const { el, close } = screen(`<header class="head">${back()}<h1>Album toevoegen</h1></header>
    <div class="body" style="gap:20px"><label class="searchbox">${ic('search', 'xs')}<input id="aq" placeholder="Artiest en album, of plak een link" autocomplete="off"></label>
    <div id="ar"></div></div>`);
  const inp = $('#aq', el), out = $('#ar', el);
  let link = null, timer, seq = 0;
  const run = async () => {
    const raw = inp.value.trim(); const my = ++seq;
    if (!raw) { link = null; out.innerHTML = `<p class="mute">Zoek op artiest en album, bijvoorbeeld “Gojira Fortitude”. Of plak een link uit Qobuz, Spotify, Tidal of Apple Music.</p><button class="btn wide" data-manual style="margin-top:20px">Handmatig invoeren</button>`; return; }
    link = parseLink(raw);
    let q = link ? link.query : raw;
    out.innerHTML = `<div style="display:flex;gap:14px;align-items:center;padding:10px 0"><div class="spin md"></div><span class="mute">Zoeken in MusicBrainz…</span></div>`;
    if (link && !q && link.service === 'spotify_url') q = await spotifyTitle(link.url);
    if (my !== seq) return;
    if (link && !q) { out.innerHTML = `<p class="mute">Link herkend${link.service ? ' (' + serviceName(link.service) + ')' : ''}, maar zonder albumnaam. Typ de artiest en het album erbij.</p>`; inp.value = ''; inp.placeholder = 'Artiest en album'; inp.focus(); return; }
    try {
      const res = await searchAlbums(q); if (my !== seq) return;
      const have = new Set(S.albums.map(a => a.musicbrainz_id).filter(Boolean));
      out.innerHTML = (link ? `<p class="note" style="margin:0 0 10px">${ic('check', 'xs')} Link van ${serviceName(link.service) || 'een dienst'} wordt bewaard bij het album.</p>` : '')
        + (res.length ? res.map((r, i) => `<div class="result" data-i="${i}"><div class="cv"><img loading="lazy" alt="" src="${coverUrl(r.mbid, 250)}" onload="this.classList.add('ok')" onerror="this.remove()"></div>
          <div class="tx" style="flex:1;min-width:0"><div class="t" style="font-weight:600">${esc(r.title)}</div><div class="s mute" style="font-size:14px">${esc(r.artist)}${r.year ? ' · ' + r.year : ''}${r.type ? ' · ' + esc(r.type) : ''}</div>
          ${have.has(r.mbid) ? '<div class="have">Staat al in Deadwax</div>' : ''}</div></div>`).join('') : '<p class="mute">Niets gevonden. Probeer andere woorden, of voer het album handmatig in.</p>')
        + `<button class="btn wide" data-manual style="margin-top:20px">Handmatig invoeren</button>`;
      out.onclick = e => {
        if (e.target.closest('[data-manual]')) return openEdit({ artist: '', title: '', status: 'nieuw', subgenres: [], ...(link?.service ? { [link.service]: link.url } : {}) }, { isNew: true, onSaved: close });
        const r = e.target.closest('[data-i]'); if (!r) return;
        const hit = res[+r.dataset.i]; const dup = S.albums.find(a => a.musicbrainz_id === hit.mbid);
        if (dup) { openDetail(dup); return; }
        confirmAdd(hit, link, close);
      };
    } catch (er) { out.innerHTML = `<p class="err">${esc(er.message)}</p><button class="btn wide" data-manual style="margin-top:20px">Handmatig invoeren</button>`; out.onclick = e => { if (e.target.closest('[data-manual]')) openEdit({ artist: '', title: '', status: 'nieuw', subgenres: [] }, { isNew: true, onSaved: close }); }; }
  };
  inp.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 500); };
  inp.onpaste = () => setTimeout(run, 0);
  out.onclick = e => { if (e.target.closest('[data-manual]')) openEdit({ artist: '', title: '', status: 'nieuw', subgenres: [] }, { isNew: true, onSaved: close }); };
  inp.value = initial; run(); setTimeout(() => inp.focus(), 50);
}
const serviceName = f => Object.values(SERVICES).find(([, k]) => k === f)?.[0] || '';

async function confirmAdd(hit, link, closeAdd) {
  const v = document.createElement('div'); v.className = 'veil';
  v.innerHTML = `<div class="dialog" style="align-items:center;text-align:center"><div class="spin"></div><p>Gegevens ophalen: label, land en genres…</p></div>`;
  document.body.appendChild(v);
  const det = await albumDetails(hit); v.remove();
  const subIds = [];
  for (const g of det.genres) { const ex = S.subgenres.find(s => s.name.toLowerCase() === g.toLowerCase()); subIds.push(ex ? ex.id : { name: g, mains: guessMains(g) }); }
  const album = { artist: hit.artist, title: hit.title, year: hit.year, label: det.label, country: det.country, is_compilation: hit.is_compilation,
    status: 'nieuw', is_favorite: false, musicbrainz_id: hit.mbid, cover_url: coverUrl(hit.mbid, 500), subgenres: subIds };
  if (link?.service) album[link.service] = link.url;
  openEdit(album, { isNew: true, onSaved: closeAdd });
}

// ───────────────────────── Bewerken en bevestigen
function openEdit(a, { isNew = false, onSaved } = {}) {
  const tags = (a.subgenres || []).map(x => typeof x === 'object' ? { ...x, id: null } : { ...subById(x) }).filter(t => t && t.name);
  const form = { ...a };
  const { el, close } = screen(`<header class="head">${back()}<h1>${isNew ? 'Album toevoegen' : 'Bewerken'}</h1></header><div class="body" id="ef"></div>`);
  const draw = () => {
    const mainsUsed = new Set(tags.flatMap(t => t.mains));
    $('#ef', el).innerHTML = `
      <div style="display:flex;gap:20px;align-items:center">${cover(form, 250).replace('class="cv"', 'class="cv" style="width:96px;height:96px;border-radius:10px;flex:none"')}
        <div style="min-width:0"><div style="font-weight:800;font-size:22px">${esc(form.title || 'Nieuw album')}</div><div style="color:var(--accent);font-weight:600">${esc(form.artist || '')}</div></div></div>
      ${isNew ? `<div><p class="sec-title">Waar komt het in?</p><div class="chips"><button class="chip ${form.status === 'nieuw' ? 'sel' : ''}" data-st="nieuw">${ic('flame', 'xs')} Nieuw in ${YEAR}</button><button class="chip ${form.status === 'collectie' ? 'sel' : ''}" data-st="collectie">${ic('stack', 'xs')} Mijn collectie</button><button class="chip ${form.is_favorite ? 'on fav' : ''}" data-fv>${ic('star', 'xs')} Favoriet</button></div></div>` : ''}
      <div style="display:flex;flex-direction:column;gap:10px">
        <div class="field"><label>Artiest</label><input class="input" name="artist" value="${esc(form.artist)}"></div>
        <div class="field"><label>Album</label><input class="input" name="title" value="${esc(form.title)}"></div>
        <div class="two"><div class="field"><label>Jaar</label><input class="input" name="year" inputmode="numeric" value="${esc(form.year || '')}"></div>
          <div class="field"><label>Land (code, bv. NL)</label><input class="input" name="country" maxlength="2" value="${esc(form.country || '')}"></div></div>
        <div class="field"><label>Label</label><input class="input" name="label" value="${esc(form.label || '')}"></div>
        <label class="item" style="padding:10px 0"><span class="grow">Verzamelalbum (Various Artists)</span><span class="switch ${form.is_compilation ? 'on' : ''}" data-comp></span></label>
      </div>
      <div><p class="sec-title">Genres</p>
        <div class="chips" style="margin-bottom:10px">${S.mains.map(m => `<button class="chip ${mainsUsed.has(m.id) ? 'sel' : ''}" data-main="${m.id}">${esc(m.name)}</button>`).join('')}</div>
        <div class="taginput">${tags.map((t, i) => `<span class="chip on">${esc(t.name)}${t.mains.length ? ` <span class="mute">· ${t.mains.map(m => esc(mainById(m)?.name)).join(', ')}</span>` : ' <span class="err">· kies hoofdgenre</span>'}<button data-untag="${i}">${ic('close', 'xs')}</button></span>`).join('')}</div>
        <input class="input" id="tagq" placeholder="Subgenre toevoegen, bv. groove metal" style="margin-top:10px" autocomplete="off"><div id="tags"></div>
        <p class="note">Hoofdgenres volgen uit de subgenres. Tik een hoofdgenre aan om het zonder subgenre toe te voegen.</p></div>
      <div style="display:flex;flex-direction:column;gap:10px"><p class="sec-title" style="margin:0">Links</p>
        ${Object.values(SERVICES).map(([n, f]) => `<div class="field"><label>${n}</label><input class="input" name="${f}" value="${esc(form[f] || '')}" placeholder="https://"></div>`).join('')}
        <div class="field"><label>Hoes (afbeelding-URL)</label><input class="input" name="cover_url" value="${esc(form.cover_url || '')}" placeholder="https://"></div></div>
      <p class="err hidden" id="eerr"></p>
      <button class="btn red wide" data-save>${isNew ? 'Opslaan' : 'Wijzigingen opslaan'}</button>`;
  };
  draw();
  const sync = () => el.querySelectorAll('input[name]').forEach(i => form[i.name] = i.value.trim());
  el.addEventListener('input', e => {
    if (e.target.name) form[e.target.name] = e.target.value.trim();
    if (e.target.id === 'tagq') {
      const q = e.target.value.trim().toLowerCase(); const box = $('#tags', el);
      if (!q) { box.innerHTML = ''; return; }
      const hits = S.subgenres.filter(s => s.name.toLowerCase().includes(q) && !tags.some(t => t.name.toLowerCase() === s.name.toLowerCase())).slice(0, 6);
      const exact = S.subgenres.some(s => s.name.toLowerCase() === q);
      box.innerHTML = `<div class="suggest" style="margin-top:10px">${hits.map(s => `<button data-addsub="${s.id}">${esc(s.name)} <span class="mute">· ${s.mains.map(m => esc(mainById(m)?.name)).join(', ')}</span></button>`).join('')}${exact ? '' : `<button data-newsub="${esc(e.target.value.trim())}">Nieuw subgenre: “${esc(e.target.value.trim())}”</button>`}</div>`;
    }
  });
  el.addEventListener('click', async e => {
    const t = e.target.closest('[data-st],[data-fv],[data-comp],[data-main],[data-untag],[data-addsub],[data-newsub],[data-save]'); if (!t) return;
    sync(); const d = t.dataset;
    if (d.st) form.status = d.st;
    else if (d.fv !== undefined) form.is_favorite = !form.is_favorite;
    else if (d.comp !== undefined) { form.is_compilation = !form.is_compilation; if (form.is_compilation && !form.artist) form.artist = 'Various Artists'; }
    else if (d.main) { const m = +d.main; const used = tags.some(x => x.mains.includes(m)); if (used) { for (let i = tags.length - 1; i >= 0; i--) if (tags[i].mains.includes(m)) tags.splice(i, 1); } else { const name = mainById(m).name; const ex = S.subgenres.find(s => s.name.toLowerCase() === name.toLowerCase()); tags.push(ex ? { ...ex } : { id: null, name, mains: [m] }); } }
    else if ('untag' in d) tags.splice(+d.untag, 1);
    else if (d.addsub) tags.push({ ...subById(+d.addsub) });
    else if (d.newsub) { const g = guessMains(d.newsub); return pickMains(d.newsub, g, mains => { tags.push({ id: null, name: d.newsub, mains }); draw(); }); }
    else if ('save' in d) return save();
    draw();
  });
  async function save() {
    sync(); const err = $('#eerr', el);
    if (!form.artist || !form.title) { err.textContent = 'Vul ten minste artiest en album in.'; err.classList.remove('hidden'); return; }
    if (tags.some(t => !t.mains.length)) { err.textContent = 'Kies bij elk subgenre een hoofdgenre (tik op het subgenre weg en voeg het opnieuw toe).'; err.classList.remove('hidden'); return; }
    const btn = el.querySelector('[data-save]'); btn.disabled = true; btn.innerHTML = `<span class="spin sm"></span> Opslaan…`;
    try {
      const ids = [];
      for (const t of tags) {
        if (t.id) { ids.push(t.id); continue; }
        const ex = S.subgenres.find(s => s.name.toLowerCase() === t.name.toLowerCase());
        if (ex) { ids.push(ex.id); continue; }
        const s = await db.createSubgenre(t.name, t.mains); S.subgenres.push(s); ids.push(s.id);
      }
      const saved = await db.saveAlbum({ ...form, id: a.id }, ids);
      if (a.id) Object.assign(a, saved); else S.albums.unshift(saved);
      writeCache(); close(); onSaved?.(); rerenderMain();
      toast(isNew ? `${saved.title} staat in ${saved.status === 'nieuw' ? 'Nieuw' : 'je collectie'}` : 'Opgeslagen');
    } catch (er) { err.textContent = 'Opslaan mislukt: ' + er.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Opnieuw proberen'; }
  }
}
function pickMains(name, preset, done) {
  const sel = new Set(preset);
  sheet(`<h3>${esc(name)}</h3><p class="mute" style="margin:0">Onder welk hoofdgenre valt dit subgenre? Meer dan één mag.</p>
    <div class="chips">${S.mains.map(m => `<button class="chip ${sel.has(m.id) ? 'sel' : ''}" data-m="${m.id}">${esc(m.name)}</button>`).join('')}</div>
    <button class="btn red wide" data-ok>Toevoegen</button>`, (el, close) => {
    el.onclick = e => {
      const c = e.target.closest('[data-m]'); if (c) { const m = +c.dataset.m; sel.has(m) ? sel.delete(m) : sel.add(m); c.classList.toggle('sel'); }
      if (e.target.closest('[data-ok]') && sel.size) { close(); done([...sel]); }
    };
  });
}

// ───────────────────────── Instellingen
function openSettings() {
  const { el } = screen(`<header class="head">${back()}<h1>Instellingen</h1></header><div class="body" id="sb"></div>`);
  const draw = () => {
    const p = S.settings.preferred_service;
    $('#sb', el).innerHTML = `
      <div><p class="sec-title">Afspelen met</p><div class="card">${Object.entries(SERVICES).map(([k, [n]]) => `<button class="item" data-svc="${k}"><span class="grow">${n}</span><span class="radio ${p === k ? 'on' : ''}"></span></button>`).join('')}</div>
        <p class="note">De afspeelknop opent het album in deze dienst. Zonder opgeslagen link opent de zoekpagina.</p></div>
      <div><p class="sec-title">Genres</p><div class="card"><button class="item" data-genres>${ic('tag', 's')}<span class="grow">Subgenres en koppelingen</span><span class="val">${S.subgenres.length}</span>${ic('right', 's')}</button></div></div>
      <div><p class="sec-title">Nieuw</p><div class="card"><button class="item" data-rem><span class="grow">Herinnering jaarafsluiting in december<span class="sub">Toont in december een melding bovenaan Nieuw</span></span><span class="switch ${S.settings.year_end_reminder ? 'on' : ''}"></span></button></div></div>
      <div><p class="sec-title">Je gegevens</p><div class="card">
        <button class="item" data-exp="json">${ic('download', 's')}<span class="grow">Alles exporteren<span class="sub">JSON, om terug te zetten</span></span></button>
        <button class="item" data-exp="csv">${ic('download', 's')}<span class="grow">Exporteren als CSV<span class="sub">Voor Excel of Numbers</span></span></button>
        <button class="item" data-imp>${ic('upload', 's')}<span class="grow">Importeren<span class="sub">JSON of CSV</span></span></button></div></div>
      <div><p class="sec-title">Over</p><div class="card"><button class="item" data-about>${ic('info', 's')}<span class="grow">Over Deadwax</span><span class="val">${VERSION}</span>${ic('right', 's')}</button>
        <button class="item" data-out>${ic('logout', 's')}<span class="grow">Uitloggen</span></button></div></div>`;
  };
  draw();
  el.addEventListener('click', async e => {
    const t = e.target.closest('[data-svc],[data-genres],[data-rem],[data-exp],[data-imp],[data-about],[data-out]'); if (!t) return;
    const d = t.dataset;
    if (d.svc) { S.settings.preferred_service = d.svc; draw(); await db.saveSettings({ preferred_service: d.svc }).catch(() => toast('Opslaan mislukt')); writeCache(); }
    if (d.rem !== undefined) { S.settings.year_end_reminder = !S.settings.year_end_reminder; draw(); await db.saveSettings({ year_end_reminder: S.settings.year_end_reminder }).catch(() => {}); writeCache(); rerenderMain(); }
    if (d.genres !== undefined) openGenres(draw);
    if (d.exp) exportData(d.exp);
    if (d.imp !== undefined) importData();
    if (d.about !== undefined) openAbout();
    if (d.out !== undefined && await confirmDialog('Uitloggen?', 'Je collectie blijft bewaard. Log opnieuw in om verder te gaan.', 'Uitloggen', false)) { localStorage.removeItem(CACHE_KEY); await db.signOut(); location.reload(); }
  });
}

function openGenres(onChange) {
  const { el } = screen(`<header class="head">${back()}<h1>Subgenres</h1></header><div class="body" id="gb"></div>`);
  const draw = () => {
    const use = id => S.albums.filter(a => (a.subgenres || []).includes(id)).length;
    $('#gb', el).innerHTML = S.mains.map(m => {
      const subs = S.subgenres.filter(s => s.mains.includes(m.id)).sort((a, b) => collator.compare(a.name, b.name));
      return subs.length ? `<div><p class="sec-title">${esc(m.name)}</p><div class="card">${subs.map(s => `<button class="item" data-sg="${s.id}"><span class="grow">${esc(s.name)}<span class="sub">${s.mains.length > 1 ? 'Ook onder ' + s.mains.filter(x => x !== m.id).map(x => esc(mainById(x)?.name)).join(', ') + ' · ' : ''}${use(s.id)} albums</span></span>${ic('right', 's')}</button>`).join('')}</div></div>` : '';
    }).join('') || '<p class="mute">Nog geen subgenres. Ze ontstaan vanzelf als je albums toevoegt.</p>';
  };
  draw();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-sg]'); if (!b) return;
    const s = subById(+b.dataset.sg); const sel = new Set(s.mains);
    sheet(`<h3>Subgenre</h3><div class="field"><label>Naam</label><input class="input" id="sgn" value="${esc(s.name)}"></div>
      <div><p class="sec-title">Hoofdgenres</p><div class="chips">${S.mains.map(m => `<button class="chip ${sel.has(m.id) ? 'sel' : ''}" data-m="${m.id}">${esc(m.name)}</button>`).join('')}</div></div>
      <div class="two"><button class="btn" data-del style="color:#FF8A7A">Verwijderen</button><button class="btn red" data-ok>Opslaan</button></div>`, (sh, close) => {
      sh.onclick = async ev => {
        const c = ev.target.closest('[data-m]'); if (c) { const m = +c.dataset.m; sel.has(m) ? sel.delete(m) : sel.add(m); c.classList.toggle('sel'); return; }
        if (ev.target.closest('[data-ok]')) { if (!sel.size) return toast('Kies minstens één hoofdgenre'); s.name = $('#sgn', sh).value.trim() || s.name; s.mains = [...sel]; close(); draw(); onChange?.(); rerenderMain(); await db.updateSubgenre(s.id, s.name, s.mains).catch(er => toast('Opslaan mislukt: ' + er.message)); writeCache(); }
        if (ev.target.closest('[data-del]')) { close(); if (await confirmDialog('Subgenre verwijderen?', `“${s.name}” wordt bij alle albums weggehaald.`, 'Verwijderen')) { await db.deleteSubgenre(s.id); S.subgenres = S.subgenres.filter(x => x !== s); for (const a of S.albums) a.subgenres = (a.subgenres || []).filter(x => x !== s.id); writeCache(); draw(); onChange?.(); rerenderMain(); } }
      };
    });
  });
}

function openAbout() {
  const c = byTab('collectie').length, f = byTab('favorieten').length, years = new Set(byTab('collectie').map(a => a.year).filter(Boolean)).size;
  screen(`<header class="head">${back()}<h1>Over Deadwax</h1></header><div class="body">
    <div style="display:flex;flex-direction:column;gap:20px;align-items:center"><div class="about-card" style="width:100%"><div class="record"></div><div class="label"></div><img src="img/logo.svg" alt="Deadwax"></div>
    <div style="text-align:center"><div style="font-weight:600">Versie ${VERSION}</div><div class="mute" style="font-size:13px;margin-top:4px">Build ${BUILD} · ${BUILD_DATE}</div></div></div>
    <div class="stats"><div><b>${c}</b><span>albums</span></div><div><b>${f}</b><span>favorieten</span></div><div><b>${years}</b><span>jaren</span></div></div>
    <div><p class="sec-title">Deadwax</p><div class="card"><div class="item"><span class="grow">Je gegevens<span class="sub">Opgeslagen bij Supabase · ${navigator.onLine ? 'online' : 'offline'}</span></span></div></div></div>
    <div><p class="sec-title">Met dank aan</p><div class="card"><a class="item" href="https://musicbrainz.org" target="_blank" rel="noopener"><span class="grow">MusicBrainz<span class="sub">Albumgegevens</span></span>${ic('ext', 's')}</a>
      <a class="item" href="https://coverartarchive.org" target="_blank" rel="noopener"><span class="grow">Cover Art Archive<span class="sub">Albumhoezen</span></span>${ic('ext', 's')}</a></div></div>
    <p class="mute" style="text-align:center;font-size:13px;margin:0">Gemaakt door Teun. Heavy rotation only.</p></div>`);
}

// ───────────────────────── Export en import
const CSV_COLS = ['artist', 'title', 'year', 'label', 'country', 'status', 'is_favorite', 'is_compilation', 'subgenres', 'main_genres', 'spotify_url', 'qobuz_url', 'tidal_url', 'apple_music_url', 'cover_url', 'musicbrainz_id', 'added_at'];
function exportData(kind) {
  const rows = S.albums.map(a => ({ ...a, subgenres: (a.subgenres || []).map(id => subById(id)?.name).filter(Boolean), main_genres: albumMains(a).map(m => mainById(m)?.name) }));
  const stamp = new Date().toISOString().slice(0, 10);
  let blob, name;
  if (kind === 'json') {
    blob = new Blob([JSON.stringify({ app: 'deadwax', version: VERSION, exported: new Date().toISOString(), subgenres: S.subgenres.map(s => ({ name: s.name, main_genres: s.mains.map(m => mainById(m)?.name) })), albums: rows.map(({ id, user_id, updated_at, ...r }) => r) }, null, 2)], { type: 'application/json' });
    name = `deadwax-${stamp}.json`;
  } else {
    const q = v => { const s = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    blob = new Blob(['﻿' + [CSV_COLS.join(','), ...rows.map(r => CSV_COLS.map(c => q(r[c])).join(','))].join('\n')], { type: 'text/csv' });
    name = `deadwax-${stamp}.csv`;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${S.albums.length} albums geëxporteerd`);
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  text = text.replace(/^﻿/, '');
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift().map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
function importData() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,.csv,application/json,text/csv';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    const text = await file.text();
    let albums, subDefs = [];
    try {
      if (file.name.endsWith('.json')) { const j = JSON.parse(text); albums = j.albums || j; subDefs = j.subgenres || []; }
      else albums = parseCsv(text).map(r => ({ ...r, subgenres: (r.subgenres || '').split(/[;|]/).map(s => s.trim()).filter(Boolean), main_genres: (r.main_genres || '').split(/[;|]/).map(s => s.trim()).filter(Boolean) }));
    } catch (e) { return toast('Bestand niet leesbaar: ' + e.message); }
    const key = a => `${String(a.artist).toLowerCase()}|${String(a.title).toLowerCase()}`;
    const have = new Set(S.albums.map(key));
    const fresh = albums.filter(a => a.artist && a.title && !have.has(key(a)));
    if (!await confirmDialog('Importeren?', `${fresh.length} nieuwe albums gevonden${albums.length - fresh.length ? `, ${albums.length - fresh.length} staan er al in of missen artiest of titel` : ''}.`, 'Importeren', false)) return;
    const v = document.createElement('div'); v.className = 'veil';
    v.innerHTML = `<div class="dialog" style="align-items:center;text-align:center"><div class="spin"></div><h3>Importeren</h3><p id="ip">0 van ${fresh.length}</p></div>`; document.body.appendChild(v);
    const mainByName = n => S.mains.find(m => m.name.toLowerCase() === String(n).toLowerCase())?.id;
    let done = 0, failed = 0;
    for (const a of fresh) {
      try {
        const ids = [];
        for (const name of a.subgenres || []) {
          let s = S.subgenres.find(x => x.name.toLowerCase() === name.toLowerCase());
          if (!s) {
            const def = subDefs.find(x => x.name.toLowerCase() === name.toLowerCase());
            let mains = (def?.main_genres || []).map(mainByName).filter(Boolean);
            if (!mains.length) mains = (a.main_genres || []).map(mainByName).filter(Boolean);
            if (!mains.length) mains = guessMains(name);
            if (!mains.length && mainByName(name)) mains = [mainByName(name)];
            s = await db.createSubgenre(name, mains); S.subgenres.push(s);
          }
          ids.push(s.id);
        }
        for (const mn of a.main_genres || []) { const m = mainByName(mn); if (m && !ids.some(id => subById(id)?.mains.includes(m))) { let s = S.subgenres.find(x => x.name.toLowerCase() === mn.toLowerCase()); if (!s) { s = await db.createSubgenre(mainById(m).name, [m]); S.subgenres.push(s); } ids.push(s.id); } }
        const row = { ...a, is_favorite: a.is_favorite === true || /^(1|true|ja|yes|x)$/i.test(a.is_favorite || ''), is_compilation: a.is_compilation === true || /^(1|true|ja|yes|x)$/i.test(a.is_compilation || ''), status: a.status === 'nieuw' ? 'nieuw' : 'collectie' };
        if (!row.musicbrainz_id) delete row.musicbrainz_id;
        const saved = await db.saveAlbum(row, [...new Set(ids)]); S.albums.push(saved); done++;
      } catch (e) { failed++; console.warn(e); }
      $('#ip', v).textContent = `${done} van ${fresh.length}${failed ? ` · ${failed} mislukt` : ''}`;
    }
    v.remove(); writeCache(); rerenderMain();
    toast(`${done} albums geïmporteerd${failed ? `, ${failed} mislukt` : ''}`);
  };
  inp.click();
}

// ───────────────────────── Service worker
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
