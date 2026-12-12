// Deadwax · lagen (schermen, bladen, dialogen) met de terugknop van de browser/Android, en meldingen.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (s, el = document) => el.querySelector(s);
export const isDesk = () => matchMedia('(min-width: 900px)').matches;

// Elke open laag krijgt een stap in de geschiedenis. Terug (knop, gebaar, Escape) sluit de bovenste laag.
const stack = [];
let replaceNext = false;
const listeners = new Set();
export const overlayCount = () => stack.length;
export const onOverlaysClosed = fn => listeners.add(fn);

function push(entry) {
  stack.push(entry);
  const st = { dwov: stack.length };
  if (replaceNext) { replaceNext = false; history.replaceState(st, ''); } else history.pushState(st, '');
}
let after = [];
// Sluit n lagen; 'then' draait pas als ze echt dicht zijn (na de terugstap).
export function closeTop(n = 1, then) { if (!stack.length) { then?.(); return; } if (then) after.push(then); history.go(-Math.min(n, stack.length)); }
// Sluit een laag zonder terugstap en open direct iets anders op zijn plek (voorkomt een lege stap in de geschiedenis).
export function closeThen(entry, fn) {
  const i = stack.lastIndexOf(entry); if (i < 0) return fn();
  stack.splice(i, 1); entry.remove();
  replaceNext = true; fn();
  if (replaceNext) { replaceNext = false; history.back(); }
}
addEventListener('popstate', e => {
  const t = e.state?.dwov || 0;
  while (stack.length > t) stack.pop().remove();
  if (!stack.length) listeners.forEach(fn => fn());
  const run = after; after = []; run.forEach(fn => fn());
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && stack.length) { e.preventDefault(); closeTop(); }
  // Rijen, tegels en kopjes werken ook met Enter en spatie
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role=button]:not(button)')) { e.preventDefault(); e.target.click(); }
});

function focusFirst(el) { setTimeout(() => (el.querySelector('[autofocus]') || el.querySelector('[data-focus]') || el.querySelector('h1,h3,[data-close]'))?.focus?.({ preventScroll: true }), 30); }

export function screen(html, { right = false, label = '' } = {}) {
  const el = document.createElement('div'); el.className = 'screen' + (right ? ' right' : '');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); if (label) el.setAttribute('aria-label', label);
  el.innerHTML = `<div class="panel">${html}</div>`;
  document.body.appendChild(el);
  const opener = document.activeElement;
  const entry = { el, remove: () => { el.remove(); if (opener?.isConnected) opener.focus({ preventScroll: true }); } };
  push(entry);
  el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-close]')) closeTop(); });
  focusFirst(el);
  return entry;
}

export function sheet(html, bind, { anchor, cls = '' } = {}) {
  const v = document.createElement('div'); v.className = 'veil' + (anchor && isDesk() ? ' pop' : '');
  v.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  document.body.appendChild(v);
  const sh = v.firstElementChild;
  if (anchor && isDesk()) { const r = anchor.getBoundingClientRect(); sh.style.left = Math.min(r.left, innerWidth - 500) + 'px'; sh.style.top = (r.bottom + 10) + 'px'; }
  const entry = { el: v, remove: () => { v.remove(); entry.onRemove?.(); } };
  push(entry);
  v.addEventListener('click', e => { if (e.target === v) closeTop(); });
  bind?.(sh, entry);
  focusFirst(sh);
  return entry;
}

export function dialog(html, bind) {
  return new Promise(res => {
    const v = document.createElement('div'); v.className = 'veil';
    v.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(v);
    let result = false;
    const entry = { el: v, remove: () => { v.remove(); res(result); } };
    push(entry);
    const done = r => { result = r; closeTop(); };
    v.addEventListener('click', e => { if (e.target === v || e.target.closest('[data-x]')) done(false); else if (e.target.closest('[data-ok]')) done(bind?.result ? bind.result() : true); });
    bind?.(v.firstElementChild, done);
    focusFirst(v);
  });
}
export const confirmDialog = (title, text, okLabel, danger = true) =>
  dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="btns"><button class="btn" data-x>Annuleren</button><button class="btn ${danger ? 'red' : ''}" data-ok>${esc(okLabel)}</button></div>`);

let toastTimer;
export function toast(msg, actionLabel, action, ms = 4500) {
  document.querySelector('.toast')?.remove(); clearTimeout(toastTimer);
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
  if (actionLabel) t.querySelector('button').onclick = () => { t.remove(); action(); };
  document.body.appendChild(t); toastTimer = setTimeout(() => t.remove(), ms);
}

export let onSessionError = () => {};
export const setSessionErrorHandler = fn => { onSessionError = fn; };
export function errMsg(e) {
  const m = String(e?.message || e);
  if (/jwt|expired|not authenticated|invalid claim|401/i.test(m)) setTimeout(() => onSessionError(), 0);
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return 'geen verbinding';
  if (/jwt|expired|not authenticated|invalid claim/i.test(m)) return 'je sessie is verlopen, log opnieuw in';
  if (/save_album|import_albums|merge_subgenres|could not find the function/i.test(m)) return 'de database is nog niet bijgewerkt (draai 02_build5.sql)';
  if (/albums_links_https|check constraint/i.test(m)) return 'een link moet met https:// beginnen';
  if (/duplicate key|unique/i.test(m)) return 'dit bestaat al';
  if (/aborted|timeout/i.test(m)) return 'de server reageert niet';
  if (/[A-Za-z]{4,}\s[a-z]+\s[a-z]+/.test(m) && !/[ëéïöü]|\b(de|het|een|niet|geen|met|gaf|fout|van|is|dit|dat)\b/i.test(m)) return 'er ging iets mis (' + m.slice(0, 80) + ')';
  return m;
}
