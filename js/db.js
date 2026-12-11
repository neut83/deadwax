// Deadwax · gegevenslaag. Praat met Supabase, of met een demo-opslag in het geheugen (?demo).
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const ALBUM_FIELDS = ['artist', 'title', 'year', 'label', 'country', 'is_compilation', 'status', 'is_favorite',
  'cover_url', 'musicbrainz_id', 'spotify_url', 'qobuz_url', 'tidal_url', 'apple_music_url'];
const LINKS = ['cover_url', 'spotify_url', 'qobuz_url', 'tidal_url', 'apple_music_url'];

export function pickAlbumFields(a) {
  const o = {};
  for (const k of ALBUM_FIELDS) if (k in a) o[k] = a[k] === '' || a[k] === undefined ? null : a[k];
  for (const k of LINKS) if (o[k] && !/^https:\/\//i.test(o[k])) o[k] = null; // alleen https-links
  if (o.country) o.country = String(o.country).toUpperCase().slice(0, 2);
  if ('year' in o) o.year = Number(o.year) || null;
  if (typeof o.artist === 'string') o.artist = o.artist.trim();
  if (typeof o.title === 'string') o.title = o.title.trim();
  return o;
}

export async function makeDb() {
  if (new URLSearchParams(location.search).has('demo')) return demoDb();
  const { createClient } = await import('./vendor/supabase.js');
  const fetchT = (url, opts = {}) => fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(20000) });
  return supaDb(createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: fetchT } }));
}

export const COVER_PATH = '/storage/v1/object/public/covers/';
function check({ data, error }) { if (error) throw new Error(error.message); return data; }
const missingRpc = e => /could not find the function|PGRST202|does not exist/i.test(e.message);

function supaDb(sb) {
  let hasRpc = true;
  const db = {
    demo: false,
    async session() { return check(await sb.auth.getSession()).session; },
    onAuth(cb) { sb.auth.onAuthStateChange((event, s) => cb(event, s)); },
    async signIn(email, password) { return check(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async refresh() { const { data, error } = await sb.auth.refreshSession(); return !error && !!data.session; },

    async loadAll() {
      const mains = check(await sb.from('main_genres').select('*').order('sort'));
      const subsRaw = check(await sb.from('subgenres').select('id,name,subgenre_main_genres(main_genre_id)').order('name'));
      const subgenres = subsRaw.map(s => ({ id: s.id, name: s.name, mains: s.subgenre_main_genres.map(x => x.main_genre_id) }));
      const albums = [];
      for (let from = 0; ; from += 1000) {
        const page = check(await sb.from('albums').select('*, album_subgenres(*)')
          .order('added_at', { ascending: false }).order('id').range(from, from + 999));
        for (const a of page) { a.subgenres = a.album_subgenres.sort((x, y) => (x.position ?? 0) - (y.position ?? 0)).map(x => x.subgenre_id); delete a.album_subgenres; albums.push(a); }
        if (page.length < 1000) break;
      }
      let settings = check(await sb.from('settings').select('*').maybeSingle());
      if (!settings) settings = check(await sb.from('settings').insert({}).select().single());
      return { mains, subgenres, albums, settings };
    },

    // Album en subgenres in één keer (database-functie save_album). Valt terug op losse stappen als die nog niet bestaat.
    async saveAlbum(album, subgenreIds) {
      const row = pickAlbumFields(album);
      if (hasRpc) {
        try {
          const saved = check(await sb.rpc('save_album', { p_album: { ...row, id: album.id || null }, p_subgenres: subgenreIds }));
          saved.subgenres = [...subgenreIds]; return saved;
        } catch (e) { if (!missingRpc(e)) throw e; hasRpc = false; }
      }
      let saved;
      if (album.id) saved = check(await sb.from('albums').update(row).eq('id', album.id).select().single());
      else saved = check(await sb.from('albums').insert(row).select().single());
      check(await sb.from('album_subgenres').delete().eq('album_id', saved.id));
      if (subgenreIds.length) check(await sb.from('album_subgenres').insert(subgenreIds.map((id, i) => ({ album_id: saved.id, subgenre_id: id, position: i + 1 }))));
      saved.subgenres = [...subgenreIds];
      return saved;
    },
    // items: [{ ...album, subgenre_ids: [] }]
    async importAlbums(items) {
      if (hasRpc) {
        try { return check(await sb.rpc('import_albums', { p_items: items.map(i => ({ ...pickAlbumFields(i), added_at: i.added_at || null, subgenre_ids: i.subgenre_ids })) })); }
        catch (e) { if (!missingRpc(e)) throw e; hasRpc = false; }
      }
      for (const i of items) await db.saveAlbum(i, i.subgenre_ids);
      return items.length;
    },
    async updateAlbum(id, patch) { return check(await sb.from('albums').update(pickAlbumFields(patch)).eq('id', id).select().single()); },
    async deleteAlbums(ids) {
      for (let i = 0; i < ids.length; i += 200) {
        const gone = check(await sb.from('albums').delete().in('id', ids.slice(i, i + 200)).select('cover_url'));
        db.removeCovers(gone.map(r => r.cover_url)).catch(() => {}); // hoezen in eigen opslag mee opruimen
      }
    },

    // Hoezen in eigen opslag (Supabase Storage, map 'covers/<gebruiker>/')
    async uploadCover(albumId, blob, type) {
      const uid = (await db.session())?.user?.id; if (!uid) throw new Error('Niet ingelogd');
      const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : 'jpg';
      const path = `${uid}/${albumId}-${Date.now().toString(36)}.${ext}`;
      check(await sb.storage.from('covers').upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false }));
      return sb.storage.from('covers').getPublicUrl(path).data.publicUrl;
    },
    async removeCovers(urls) {
      const paths = (urls || []).filter(u => u && u.includes(COVER_PATH)).map(u => decodeURIComponent(u.split(COVER_PATH)[1].split('?')[0]));
      if (paths.length) check(await sb.storage.from('covers').remove(paths));
    },
    async coverBytes() {
      const uid = (await db.session())?.user?.id; if (!uid) return 0;
      let total = 0;
      for (let off = 0; ; off += 1000) {
        const page = check(await sb.storage.from('covers').list(uid, { limit: 1000, offset: off }));
        for (const f of page) total += f.metadata?.size || 0;
        if (page.length < 1000) break;
      }
      return total;
    },

    async createSubgenre(name, mains) {
      const s = check(await sb.from('subgenres').insert({ name }).select().single());
      if (mains.length) check(await sb.from('subgenre_main_genres').insert(mains.map(m => ({ subgenre_id: s.id, main_genre_id: m }))));
      return { id: s.id, name: s.name, mains: [...mains] };
    },
    async updateSubgenre(id, name, mains) {
      check(await sb.from('subgenres').update({ name }).eq('id', id));
      check(await sb.from('subgenre_main_genres').delete().eq('subgenre_id', id));
      if (mains.length) check(await sb.from('subgenre_main_genres').insert(mains.map(m => ({ subgenre_id: id, main_genre_id: m }))));
    },
    async mergeSubgenres(from, into) { check(await sb.rpc('merge_subgenres', { p_from: from, p_into: into })); },
    async deleteSubgenre(id) { check(await sb.from('subgenres').delete().eq('id', id)); },
    async saveSettings(patch) { const s = await db.session(); return check(await sb.from('settings').update(patch).eq('user_id', s.user.id).select().single()); },
  };
  return db;
}

// ───────────────── Demo: zelfde interface, alles in het geheugen
function demoDb() {
  const mains = ['Pop', 'Rock', 'Metal', 'Punk', 'Hip hop', 'R&B', 'Electronic', 'Jazz', 'Blues', 'Country', 'Folk', 'Reggae', 'World', 'Classical', 'Soundtrack']
    .map((name, i) => ({ id: i + 1, name, sort: i + 1 }));
  let sid = 1;
  const subgenres = [['Progressive metal', [3]], ['Groove metal', [3]], ['Hardcore', [3]], ['Indie rock', [2]], ['Post-punk', [4, 2]],
    ['Ambient', [7]], ['Soul', [6]], ['Americana', [10, 11]], ['Spiritual jazz', [8]], ['Stoner rock', [2, 3]]]
    .map(([name, m]) => ({ id: sid++, name, mains: m }));
  const names = [['Cinder Crown', 'Vessel of Ash'], ['Late Bloom', 'Nadia Ross'], ['Old Roads', 'Kestrel Field'], ['Static Bloom', 'Teeth of June'],
    ['Low Light', 'Marrow'], ['Nightglass', 'Aurum Drift'], ['Saltwater Hymns', 'Hollow Tide'], ['Weight of Salt', 'Grey Harbour'],
    ['Pale Engines', 'North Atlas'], ['Glass Orchard', 'Mira Vale'], ['Iron Psalms', 'Black Meridian'], ['Soft Machinery', 'Lumen'],
    ['Copper Sky', 'The Wayfarers'], ['Undertow', 'Sable'], ['Ember Season', 'Vessel of Ash'], ['Night Swimmers', 'Coral'],
    ['Quiet Engines', 'Arlo Kade'], ['Hearth', 'Juniper Lane']];
  const countries = ['NL', 'FR', 'US', 'GB', 'SE', 'BE', 'DE', 'NO', 'CA', 'AU'];
  let albums = names.map(([title, artist], i) => ({
    id: 'demo-' + i, artist, title, year: 2026 - (i % 6), label: ['Roadrunner', 'Sub Pop', 'Relapse', 'Warp', 'Nonesuch', '4AD'][i % 6],
    country: countries[i % countries.length], is_compilation: i === 13, status: i < 6 ? 'nieuw' : 'collectie', is_favorite: i % 4 === 1,
    cover_url: null, musicbrainz_id: null, spotify_url: null, qobuz_url: 'https://open.qobuz.com/album/demo', tidal_url: null, apple_music_url: null,
    added_at: new Date(Date.now() - i * 86400000 * 3).toISOString(), subgenres: [(i % 10) + 1, ((i + 3) % 10) + 1],
  }));
  let settings = { preferred_service: 'qobuz', year_end_reminder: true };
  const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
  let n = 100, bytes = 0;
  const db = {
    demo: true,
    async session() { return { user: { email: 'demo@deadwax' } }; },
    onAuth() {}, async signIn() {}, async signOut() { location.search = ''; }, async refresh() { return true; },
    async loadAll() { await wait(600); return structuredClone({ mains, subgenres, albums, settings }); },
    async saveAlbum(album, ids) {
      await wait(); const row = { ...pickAlbumFields(album), subgenres: [...ids] }; if (String(album.cover_url).startsWith('blob:')) row.cover_url = album.cover_url;
      if (album.id) { const a = albums.find(x => x.id === album.id); Object.assign(a, row); return structuredClone(a); }
      const a = { id: 'demo-' + (n++), added_at: album.added_at || new Date().toISOString(), ...row }; albums.unshift(a); return structuredClone(a);
    },
    async importAlbums(items) { for (const i of items) await db.saveAlbum(i, i.subgenre_ids); return items.length; },
    async updateAlbum(id, patch) { await wait(80); const a = albums.find(x => x.id === id); Object.assign(a, pickAlbumFields(patch)); if (String(patch.cover_url).startsWith('blob:')) a.cover_url = patch.cover_url; return structuredClone(a); },
    async deleteAlbums(ids) { await wait(); albums = albums.filter(a => !ids.includes(a.id)); },
    async uploadCover(id, blob) { await wait(100); bytes += blob.size; return URL.createObjectURL(blob) + '#' + COVER_PATH; },
    async removeCovers() {},
    async coverBytes() { return bytes; },
    async createSubgenre(name, m) { await wait(60); if (subgenres.some(s => s.name.toLowerCase() === name.toLowerCase())) throw new Error('duplicate key value violates unique constraint'); const s = { id: sid++, name, mains: [...m] }; subgenres.push(s); return structuredClone(s); },
    async updateSubgenre(id, name, m) { const s = subgenres.find(x => x.id === id); s.name = name; s.mains = [...m]; },
    async mergeSubgenres(from, into) { for (const a of albums) { if (a.subgenres.includes(from)) a.subgenres = [...new Set(a.subgenres.map(x => x === from ? into : x))]; } subgenres.splice(subgenres.findIndex(s => s.id === from), 1); },
    async deleteSubgenre(id) { subgenres.splice(subgenres.findIndex(s => s.id === id), 1); for (const a of albums) a.subgenres = a.subgenres.filter(x => x !== id); },
    async saveSettings(p) { settings = { ...settings, ...p }; return structuredClone(settings); },
  };
  return db;
}
