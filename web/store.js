/* Brotkasten Web – Speicher im Browser
 * Ersetzt den kleinen Mac-Server: Spiele, Cover und ROMs liegen in der IndexedDB
 * dieses Browsers. Anfragen an api/… und an die Bereiche spiele/, cover/, roms/ usw.
 * werden hier beantwortet, bevor sie das Netz erreichen. */
(function () {
  'use strict';
  const VERSION = 'c64-launcher 4';
  const AREAS = ['spiele', 'cover', 'roms', 'amiga-spiele', 'amiga-cover', 'amiga-roms'];
  const GAMEDIRS = /^(spiele|cover|amiga-spiele|amiga-cover)$/;
  const GAMEEXT = {
    spiele: /\.(d64|g64|d81|t64|prg|p00|crt|tap|zip|sid|vc64)$/i,
    'amiga-spiele': /\.(adf|adz|dms|exe|hdf|hdz|img|zip)$/i
  };
  const IMG = /\.(png|jpe?g|gif|webp|avif)$/i;
  const origFetch = window.fetch.bind(window);
  const BASE = new URL('./', location.href).pathname;

  // ------------------------------------------------------------ IndexedDB
  // files:  Metadaten {k, area, name, size, mtime}   (k = "bereich/name")
  // blobs:  Dateiinhalt, gleicher Schlüssel
  // trash:  kurz Gelöschtes (für „Rückgängig“), Inhalt in blobs unter "#trash/…"
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('brotkasten', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('trash')) d.createObjectStore('trash', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('Speicher blockiert – bitte andere Brotkasten-Tabs schließen'));
    });
    return dbp;
  }
  const done = t => new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error && t.error.name === 'QuotaExceededError'
      ? new Error('Der Browser-Speicher ist voll') : (t.error || new Error('Speichern abgebrochen')));
  });
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function getMeta(store, k) { return reqP((await db()).transaction(store).objectStore(store).get(k)); }
  async function getBlob(k) { return reqP((await db()).transaction('blobs').objectStore('blobs').get(k)); }
  async function allMeta(store) { return reqP((await db()).transaction(store).objectStore(store).getAll()); }
  async function write(store, meta, blobKey, blob) {
    const t = (await db()).transaction([store, 'blobs'], 'readwrite');
    t.objectStore('blobs').put(blob, blobKey);
    t.objectStore(store).put(meta);
    return done(t);
  }
  async function remove(store, k, blobKey) {
    const t = (await db()).transaction([store, 'blobs'], 'readwrite');
    t.objectStore(store).delete(k);
    t.objectStore('blobs').delete(blobKey);
    return done(t);
  }
  const now = () => Math.floor(Date.now() / 1000);
  const key = (area, name) => area + '/' + name;
  const tkey = k => '#trash/' + k;
  async function exists(area, name) { return !!(await getMeta('files', key(area, name))); }
  async function namesIn(area) { return (await allMeta('files')).filter(m => m.area === area); }

  async function putFile(area, name, blob) {
    const k = key(area, name);
    await write('files', { k, area, name, size: blob.size, mtime: now() }, k, blob);
  }

  // ------------------------------------------------------------ Hilfen wie im Server
  function cleanName(n) {
    n = String(n == null ? '' : n).replace(/[\/\\:\x00-\x1f]/g, '_').replace(/^\.+/, '');
    return n.slice(0, 200);
  }
  const safeName = n => !!n && !/[\/\\]/.test(n) && !/^\./.test(n) && !/\x00/.test(n);
  function imageExt(b) {
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
    return null;
  }
  const splitName = n => { const m = n.match(/^(.*?)(\.[^.]*)?$/); return [m[1], m[2] || '']; };
  function toBlob(body) {
    if (body == null || body === '') return null;
    if (body instanceof Blob) return body;
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new Blob([body]);
    return new Blob([String(body)]);
  }
  // Große Cover verkleinern (wie „sips -Z 720“ in der Mac-Version)
  async function shrink(blob, ext) {
    try {
      if (ext === 'gif' || blob.size <= 300000 || !window.createImageBitmap) return { blob, ext };
      const bmp = await createImageBitmap(blob);
      const s = 720 / Math.max(bmp.width, bmp.height);
      if (s >= 1) return { blob, ext };
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const type = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
      const out = await new Promise(r => c.toBlob(r, type, 0.9));
      if (!out || out.size >= blob.size) return { blob, ext };
      const oext = out.type === 'image/jpeg' ? 'jpg' : out.type === 'image/webp' ? 'webp' : 'png';
      return { blob: out, ext: oext };
    } catch (e) { return { blob, ext }; }
  }

  // Blob-Adressen für Cover-Bilder (bleiben stabil, solange sich das Bild nicht ändert)
  const urls = new Map();
  async function coverUrl(m) {
    const c = urls.get(m.k);
    if (c && c.mtime === m.mtime && c.size === m.size) return c.url;
    const b = await getBlob(m.k);
    if (!b) return '';
    if (c) URL.revokeObjectURL(c.url);
    const url = URL.createObjectURL(b);
    urls.set(m.k, { mtime: m.mtime, size: m.size, url });
    return url;
  }

  // ------------------------------------------------------------ API
  const txt = (code, body) => new Response(body, { status: code, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const json = obj => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

  async function list(platform) {
    const p = platform === 'amiga' ? 'amiga-' : '';
    const all = await allMeta('files');
    const pick = a => all.filter(m => m.area === a).sort(byName);
    const out = { spiele: [], cover: [], roms: [] };
    for (const m of pick(p + 'spiele')) out.spiele.push({ name: m.name, size: m.size, mtime: m.mtime });
    for (const m of pick(p + 'roms')) out.roms.push({ name: m.name, size: m.size, mtime: m.mtime });
    for (const m of pick(p + 'cover')) out.cover.push({ name: m.name, size: m.size, mtime: m.mtime, url: await coverUrl(m) });
    return out;
  }

  async function api(op, q, init) {
    const method = (init.method || 'GET').toUpperCase();
    const post = () => method === 'POST';
    switch (op) {
      case 'ping': return txt(200, VERSION);
      case 'list': return json(await list(q.get('platform')));
      case 'reveal': return txt(200, 'ok');
      case 'quit': return txt(200, 'bye');

      case 'cover': {
        if (!post()) return txt(405, 'POST erwartet');
        const cdir = q.get('dir') === 'amiga-cover' ? 'amiga-cover' : 'cover';
        const name = cleanName(q.get('name'));
        if (!safeName(name)) return txt(400, 'Name fehlt');
        let blob = null;
        const url = q.get('url');
        if (url) {
          if (!/^https?:\/\//i.test(url)) return txt(400, 'Nur http(s)-Adressen');
          try {
            const r = await origFetch(url, { mode: 'cors', credentials: 'omit' });
            if (!r.ok) throw new Error(String(r.status));
            blob = await r.blob();
          } catch (e) {
            return txt(400, 'Bild konnte nicht geladen werden – die Seite erlaubt keinen direkten Zugriff. Bild speichern und auf die Kachel ziehen.');
          }
        } else blob = toBlob(init.body);
        if (!blob || !blob.size) return txt(400, 'Keine Bilddaten');
        if (blob.size > 15000000) return txt(400, 'Bild ist zu groß');
        let ext = imageExt(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
        if (!ext) return txt(400, 'Das ist kein Bild (PNG/JPG/GIF/WebP)');
        const re = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(png|jpe?g|gif|webp|avif)$', 'i');
        const have = (await namesIn(cdir)).filter(m => re.test(m.name));
        if (q.get('auto') && have.length) return txt(200, 'vorhanden');
        for (const m of have) await remove('files', m.k, m.k);
        ({ blob, ext } = await shrink(blob, ext));
        await putFile(cdir, name + '.' + ext, blob);
        return txt(200, 'gespeichert');
      }

      case 'upload': {
        if (!post()) return txt(405, 'POST erwartet');
        const name = cleanName(q.get('name'));
        if (!safeName(name)) return txt(400, 'Ungültiger Dateiname');
        const d = q.get('dir') || 'spiele';
        const udir = ['spiele', 'amiga-spiele', 'roms', 'amiga-roms'].includes(d) ? d : 'spiele';
        if (GAMEEXT[udir] && !GAMEEXT[udir].test(name)) return txt(400, 'Format wird nicht unterstützt');
        const blob = toBlob(init.body);
        if (!blob || !blob.size) return txt(400, 'Leere Datei');
        if (blob.size > 400000000) return txt(400, 'Datei ist zu groß');
        const old = await getMeta('files', key(udir, name));
        if (old && old.size === blob.size) return txt(200, 'vorhanden');
        let final = name;
        if (old) {
          const [b, e] = splitName(name);
          let n = 2;
          do { final = `${b} (${n})${e}`; n++; } while (await exists(udir, final));
        }
        await putFile(udir, final, blob);
        return txt(200, 'gespeichert');
      }

      case 'trash':
      case 'untrash': {
        if (!post()) return txt(405, 'POST erwartet');
        const dir = q.get('dir') || '', name = q.get('name');
        if (!GAMEDIRS.test(dir) || !safeName(name)) return txt(400, 'Ungültig');
        const toTrash = op === 'trash';
        const fromStore = toTrash ? 'files' : 'trash', toStore = toTrash ? 'trash' : 'files';
        const m = await getMeta(fromStore, key(dir, name));
        if (!m) return txt(404, 'Datei nicht gefunden');
        let final = name;
        const to = q.get('to');
        if (!toTrash && to != null && safeName(cleanName(to))) final = cleanName(to);
        if (await getMeta(toStore, key(dir, final))) {
          if (!toTrash) return txt(409, 'Es gibt schon eine Datei mit diesem Namen');
          const [b, e] = splitName(name);
          let n = 2; final = `${b} (${n})${e}`;
          while (await getMeta(toStore, key(dir, final))) { n++; final = `${b} (${n})${e}`; }
        }
        const fromBlob = toTrash ? m.k : tkey(m.k);
        const blob = await getBlob(fromBlob);
        const nk = key(dir, final);
        const t = (await db()).transaction(['files', 'trash', 'blobs'], 'readwrite');
        t.objectStore(fromStore).delete(m.k);
        t.objectStore('blobs').delete(fromBlob);
        t.objectStore(toStore).put({ k: nk, area: dir, name: final, size: m.size, mtime: m.mtime });
        if (blob) t.objectStore('blobs').put(blob, toTrash ? tkey(nk) : nk);
        await done(t);
        return txt(200, final);
      }

      case 'purge':
      case 'delete': {
        if (!post()) return txt(405, 'POST erwartet');
        const dir = q.get('dir') || '', name = q.get('name');
        if (!GAMEDIRS.test(dir) || !safeName(name)) return txt(400, 'Ungültig');
        const k = key(dir, name);
        const store = op === 'purge' ? 'trash' : 'files';
        if (!(await getMeta(store, k))) return txt(200, 'weg');
        await remove(store, k, op === 'purge' ? tkey(k) : k);
        return txt(200, 'gelöscht');
      }

      case 'rename': {
        if (!post()) return txt(405, 'POST erwartet');
        const dir = q.get('dir') || '', from = q.get('from'), to = cleanName(q.get('to'));
        if (!GAMEDIRS.test(dir) || !safeName(from) || !safeName(to)) return txt(400, 'Ungültig');
        const m = await getMeta('files', key(dir, from));
        if (!m) return txt(404, 'Datei nicht gefunden');
        if (to === from) return txt(200, to);
        if (await exists(dir, to) && to.toLowerCase() !== from.toLowerCase()) return txt(409, `„${to}“ gibt es schon`);
        const blob = await getBlob(m.k);
        const nk = key(dir, to);
        const t = (await db()).transaction(['files', 'blobs'], 'readwrite');
        t.objectStore('files').delete(m.k);
        t.objectStore('blobs').delete(m.k);
        t.objectStore('files').put({ k: nk, area: dir, name: to, size: m.size, mtime: m.mtime });
        t.objectStore('blobs').put(blob, nk);
        await done(t);
        return txt(200, to);
      }
    }
    return txt(404, 'Nicht gefunden');
  }

  async function serveFile(area, name) {
    const b = await getBlob(key(area, name));
    if (!b) return txt(404, 'Nicht gefunden');
    return new Response(b, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
  }

  // ------------------------------------------------------------ fetch umleiten
  const AREA_RE = new RegExp('^(' + AREAS.join('|') + ')/([^/]+)$');
  window.fetch = function (input, init) {
    let url;
    try { url = new URL(typeof input === 'string' ? input : input.url, location.href); }
    catch (e) { return origFetch(input, init); }
    if (url.origin === location.origin && url.pathname.startsWith(BASE)) {
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice(BASE.length)); } catch (e) { rel = ''; }
      if (rel.startsWith('api/')) {
        return api(rel.slice(4), url.searchParams, init || {})
          .catch(e => txt(500, (e && e.message) || 'Speicherfehler'));
      }
      const m = rel.match(AREA_RE);
      if (m) return serveFile(m[1], m[2]).catch(e => txt(500, (e && e.message) || 'Speicherfehler'));
    }
    return origFetch(input, init);
  };

  // ------------------------------------------------------------ Für Import, Sicherung und Hilfe
  window.BKStore = {
    AREAS,
    putFile,
    exists,
    async put(area, name, blob) {
      name = cleanName(name);
      if (!AREAS.includes(area) || !safeName(name) || !blob || !blob.size) return 'ungültig';
      const old = await getMeta('files', key(area, name));
      if (old && old.size === blob.size) return 'vorhanden';
      await putFile(area, name, blob);
      return 'gespeichert';
    },
    async all() { return (await allMeta('files')).sort((a, b) => a.k < b.k ? -1 : 1); },
    getBlob: (area, name) => getBlob(key(area, name)),
    async clearTrash() {
      const t = (await db()).transaction(['trash', 'blobs'], 'readwrite');
      const bs = t.objectStore('blobs');
      t.objectStore('trash').openCursor().onsuccess = e => {
        const c = e.target.result; if (!c) return;
        bs.delete(tkey(c.value.k)); c.delete(); c.continue();
      };
      return done(t);
    },
    async persist() {
      try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) {}
      return false;
    },
    async estimate() {
      try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch (e) {}
      return null;
    }
  };
  // Reste vom letzten Mal (gelöscht, aber nicht mehr rückgängig gemacht) aufräumen
  window.BKStore.clearTrash().catch(() => {});
})();
