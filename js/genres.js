// Deadwax · genres: één schrijfwijze, herkennen van hoofdgenres en "bedoel je…?" bij subgenres.
const ACRONYMS = new Set(['R&B', 'IDM', 'EBM', 'EDM', 'UK', 'US', 'DIY', 'AOR', 'NWOBHM', 'NWOAHM', 'DSBM', 'ASMR', 'OST']);

// "PROGRESSIVE metal" → "Progressive metal", "uk garage" → "UK garage"
export function genreName(raw) {
  const words = String(raw || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean)
    .map(w => w.split('-').map(p => ACRONYMS.has(p.toUpperCase()) ? p.toUpperCase() : p.toLowerCase()).join('-'));
  const s = words.join(' ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}
// Vergelijkingssleutel: zonder hoofdletters, spaties en streepjes ("Post punk" = "post-punk")
export const genreKey = s => String(s || '').toLowerCase().replace(/[\s\-_]+/g, '');

// Andere namen voor hoofdgenres (o.a. de oude Nederlandse)
const MAIN_SYN = { hiphop: 'hiphop', 'hip-hop': 'hiphop', elektronisch: 'electronic', electronica: 'electronic', wereldmuziek: 'world', worldmusic: 'world',
  klassiek: 'classical', klassiekemuziek: 'classical', rnb: 'r&b', rhythmandblues: 'r&b', filmmuziek: 'soundtrack', score: 'soundtrack' };
export function mainFor(mains, name) {
  const k = genreKey(name); const t = MAIN_SYN[k] || k;
  return mains.find(m => genreKey(m.name) === t) || null;
}

const PREFIX = [[/^prog(?=\s|-|$)/, 'progressive'], [/^alt(?=\s|-|$)/, 'alternative'], [/^trad(?=\s|-|$)/, 'traditional'], [/^psych(?=\s|-|$)/, 'psychedelic'], [/^experimenteel/, 'experimental'], [/^elektronische?/, 'electronic']];
export const expand = s => { let x = s.toLowerCase().trim(); for (const [re, to] of PREFIX) x = x.replace(re, to); return x; };

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

// Sleutel na uitschrijven van afkortingen: "prog metal" = "Progressive metal"
export const canonKey = s => genreKey(expand(String(s || '')));

// Bestaande subgenres die op de invoer lijken: zelfde sleutel, afkorting uitgeschreven, of 1–2 tikfouten.
export function similar(input, subgenres) {
  const k = genreKey(expand(input)); if (k.length < 3) return [];
  return subgenres.map(s => {
    const sk = genreKey(s.name);
    const d = sk === k ? 0 : lev(k, sk);
    return { s, d: sk === k ? 0 : (d <= (k.length >= 9 ? 2 : 1) ? d : 99) };
  }).filter(x => x.d < 99).sort((a, b) => a.d - b.d).map(x => x.s);
}

// Koppelt een genre-naam aan een of meer hoofdgenres (id's 1–15)
const RULES = [
  [/uk garage|uk-garage|2-step|speed garage|garage house|future garage/, [7]],
  [/hardcore punk|post-hardcore|d-beat/, [4]],
  [/metal|hardcore|grindcore|djent|sludge|doom|deathcore|metalcore/, [3]], [/punk|emo|screamo/, [4]],
  [/hip ?hop|rap|trap|grime/, [5]], [/r&b|rnb|soul|funk|motown/, [6]],
  [/electro|techno|house|ambient|idm|trance|drum and bass|dubstep|synth|downtempo|trip hop|edm|breakbeat|jungle/, [7]],
  [/jazz|bebop|swing/, [8]], [/blues/, [9]], [/country|americana|bluegrass/, [10]],
  [/folk|singer-songwriter|acoustic/, [11]], [/reggae|dub|ska|dancehall/, [12]],
  [/afro|latin|world|bossa|flamenco|fado|k-pop|j-pop|cumbia|highlife/, [13]],
  [/classical|baroque|opera|orchestral|chamber|minimalism/, [14]], [/soundtrack|score|film/, [15]],
  [/rock|grunge|shoegaze|post-rock|stoner|psychedelic|garage/, [2]], [/pop/, [1]],
];
export function guessMains(name) {
  const n = String(name).toLowerCase();
  for (const [re, m] of RULES) if (re.test(n)) return m;
  return [];
}
