/* Brotkasten (Web-Variante) – C64- und Amiga-Spielelauncher
 * Menü mit Covern, Suche, Joystick-Steuerung. Emulator: vc64web (VirtualC64-Kern). */
(function () {
  'use strict';

  // ================================================================ Helfer
  const $ = s => document.querySelector(s);
  const enc = encodeURIComponent;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('bk.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('bk.' + k, JSON.stringify(v)); } catch (e) {} }
  };
  async function waitFor(fn, timeout = 20000, every = 100) {
    const t0 = Date.now();
    for (;;) {
      try { if (fn()) return true; } catch (e) {}
      if (Date.now() - t0 > timeout) throw new Error('Zeitüberschreitung');
      await sleep(every);
    }
  }
  async function fetchBytes(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('Datei nicht gefunden (' + r.status + ')');
    return new Uint8Array(await r.arrayBuffer());
  }
  let toastTimer = 0;
  function toast(msg, type = '', ms = 3200) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast ' + type; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  const splitExt = n => { const i = n.lastIndexOf('.'); return i > 0 ? [n.slice(0, i), n.slice(i + 1).toLowerCase()] : [n, '']; };
  const fold = s => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const norm = s => fold(s).replace(/[^a-z0-9]+/g, '');
  const words = s => { const w = fold(s).split(/[^a-z0-9]+/).filter(Boolean); return w[0] === 'the' ? w.slice(1) : w; };

  // ================================================================ Zustand
  const PLAT = {
    c64: {
      id: 'c64', label: 'C64', games: 'spiele', cover: 'cover', roms: 'roms', frame: '#emu',
      ext: new Set(['d64', 'g64', 'd81', 't64', 'prg', 'p00', 'crt', 'tap', 'zip', 'sid', 'vc64']),
      inZip: /\.(d64|g64|d81|t64|prg|p00|crt|tap|sid)$/i, diskExt: /\.(d64|g64|d81)$/i,
      coverIndex: 'web/cover-index.json',
      accept: '.d64,.g64,.d81,.t64,.prg,.p00,.crt,.tap,.zip,.sid,.vc64',
      formats: '.d64 .g64 .d81 .t64 .prg .p00 .crt .tap .zip und .sid (Musik)'
    },
    amiga: {
      id: 'amiga', label: 'Amiga', games: 'amiga-spiele', cover: 'amiga-cover', roms: 'amiga-roms', frame: '#emuAmiga',
      ext: new Set(['adf', 'adz', 'dms', 'exe', 'hdf', 'hdz', 'img', 'zip']),
      inZip: /\.(adf|adz|dms|exe|hdf|hdz|img)$/i, diskExt: /\.(adf|adz|dms)$/i,
      coverIndex: 'web/cover-index-amiga.json',
      accept: '.adf,.adz,.dms,.exe,.hdf,.hdz,.img,.zip',
      formats: '.adf .adz .dms .hdf .exe und .zip'
    }
  };
  const P = () => PLAT[S.platform];
  const EMU = {
    c64: { w: null, bk: null, ready: false, pending: null, booting: null, warning: '' },
    amiga: { w: null, bk: null, ready: false, pending: null, booting: null, warning: '', kick500: null, kick1200: null }
  };
  const lk = k => S.platform === 'c64' ? k : 'amiga.' + k;
  const LIST_KEYS = ['list', 'listSig', 'games', 'view', 'sel'];
  const PL = {
    c64: { list: { spiele: [], cover: [], roms: [] }, listSig: '', games: [], view: [], sel: 0 },
    amiga: { list: { spiele: [], cover: [], roms: [] }, listSig: '', games: [], view: [], sel: 0 }
  };
  const S = {
    list: { spiele: [], cover: [], roms: [] }, listSig: '',
    games: [], view: [], sel: 0, sort: LS.get('sort', 'az'), platform: LS.get('platform', 'c64') === 'amiga' ? 'amiga' : 'c64', versionWarning: '',
    mode: 'boot', w: null, bk: null, emuReady: false, pending: null,
    cur: null, media: null, port: 2, padSent: [], padCount: 0, escDown: false, escTimer: 0, modal: null, firstInputAt: 0, coverTimer: 0, loadTimer: 0
  };

  for (const k of ['w', 'bk', 'pending']) {
    Object.defineProperty(S, k, { get() { return EMU[S.platform][k]; }, set(v) { EMU[S.platform][k] = v; }, configurable: true });
  }
  Object.defineProperty(S, 'emuReady', { get() { return EMU[S.platform].ready; }, set(v) { EMU[S.platform].ready = v; }, configurable: true });

  function updateBanner() {
    const b = $('#banner');
    if (S.versionWarning) { b.className = 'banner err'; b.innerHTML = S.versionWarning; b.hidden = false; bindOldQuit(); return; }
    const w = EMU[S.platform].warning;
    if (w) { b.className = 'banner err'; b.innerHTML = w; b.hidden = false; }
    else b.hidden = true;
  }
  function bindOldQuit() {
    const btn = $('#btnOldQuit'); if (!btn) return;
    btn.addEventListener('click', () => {
      fetch('api/quit').catch(() => {});
      document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;font-family:sans-serif;color:#cfd0f0;background:#0d0f1e;text-align:center;line-height:1.6">Alter Server beendet.<br>Jetzt dieses Fenster schließen und <b>Start.command</b> doppelklicken.</div>';
    });
  }

  function setMode(m) {
    S.mode = m;
    document.body.className = 'mode-' + m;
    if (m === 'menu') { $('#game').setAttribute('aria-hidden', 'true'); }
    else $('#game').removeAttribute('aria-hidden');
    applyTouch();
  }

  // ================================================================ Bibliothek
  function diskToken(base) {
    let order = '', key = base;
    key = key.replace(/\s*[\(\[]\s*(?:disk|disc|side|seite)\s*([0-9]{1,2}|[a-h])(?:\s*(?:of|von|\/)\s*\d+)?\s*[\)\]]/gi, (m, t) => {
      order += t.toLowerCase().padStart(2, '0'); return '';
    });
    if (!order) {
      // „Disk_1_of_2“, „Disk 2 von 3“ (auch ohne Trenner davor, z. B. „FLTaDisk_1_of_2“)
      let m = key.match(/^(.*?)[\s_\-.]*(?:disk|disc|side|seite)[\s_\-]?([0-9]{1,2}|[a-h])[\s_\-]*(?:of|von)[\s_\-]*[0-9]{1,2}$/i);
      if (!m) m = key.match(/^(.*?)[\s_\-.]+(?:s|side|seite|d|disk|disc)[\s_\-]?([0-9]{1,2}|[ab])$/i);
      if (m) { key = m[1]; order = m[2].toLowerCase().padStart(2, '0'); }
    }
    return order ? { key: key.replace(/[\s_\-.]+$/, ''), order } : null;
  }
  function cleanTitle(base) {
    const meta = [];
    let t = base.replace(/[\(\[]([^\)\]]*)[\)\]]/g, (m, x) => { x = x.trim(); if (x) meta.push(x); return ' '; });
    t = t.replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return { title: t || base, meta };
  }
  function buildGames(files) {
    const groups = new Map();
    for (const f of files) {
      const [base, ext] = splitExt(f.name);
      if (!P().ext.has(ext)) continue;
      const dt = ext !== 'zip' && ext !== 'sid' ? diskToken(base) : null;
      const gk = (dt ? 'M:' + dt.key.toLowerCase() : 'S:' + base.toLowerCase()) + '|' + ext;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push({ name: f.name, base, ext, order: dt ? dt.order : null, key: dt ? dt.key : base, mtime: f.mtime });
    }
    const games = [];
    for (const arr of groups.values()) {
      if (arr.length >= 2 && arr.every(x => x.order != null)) {
        arr.sort((a, b) => a.order.localeCompare(b.order, undefined, { numeric: true }));
        games.push(makeGame(arr[0].key, arr));
      } else {
        for (const x of arr) games.push(makeGame(x.base, [x]));
      }
    }
    return games;
  }
  function makeGame(key, files) {
    const { title, meta } = cleanTitle(key);
    const ext = files[0].ext;
    const sub = [...meta];
    if (files.length > 1) sub.push(files.length + ' Disks');
    if (ext === 'sid') sub.unshift('Musik');
    return {
      key, title, ext, files: files.map(f => f.name),
      fmt: ext === 'sid' ? 'SID' : ext.toUpperCase(),
      sub: sub.join(' · '),
      sortKey: fold(title).replace(/^(the|der|die|das)\s+/, ''),
      n: norm(title), w: words(title), cover: null
    };
  }
  function buildCoverIndex(covers) {
    const exact = new Map();
    for (const c of covers) {
      const [base, ext] = splitExt(c.name);
      if (!/^(png|jpe?g|gif|webp|avif)$/.test(ext)) continue;
      const k = norm(base);
      const prev = exact.get(k);
      if (!prev || c.mtime > prev.mtime) exact.set(k, c);
    }
    const list = [...exact.values()].map(c => ({ c, w: words(splitExt(c.name)[0]) }));
    return { exact, list };
  }
  function findCover(g, idx) {
    for (const cand of [g.key, ...g.files.map(f => splitExt(f)[0]), g.title]) {
      const c = idx.exact.get(norm(cand));
      if (c) return c;
    }
    let best = null;
    for (const e of idx.list) {
      if (e.w.length && e.w.length <= g.w.length && e.w.every((x, i) => g.w[i] === x)) {
        if (!best || e.w.length > best.w.length) best = e;
      }
    }
    return best ? best.c : null;
  }
  const coverUrl = c => c.url || (P().cover + '/' + enc(c.name) + '?v=' + c.mtime);

  async function loadList(force) {
    const plat = S.platform;
    const r = await fetch('api/list?platform=' + plat, { cache: 'no-store' });
    const list = await r.json();
    if (S.platform !== plat) return false;
    const sig = JSON.stringify(list);
    if (!force && sig === S.listSig) return false;
    S.listSig = sig; S.list = list;
    const keep = S.view[S.sel] && S.view[S.sel].key;
    S.games = buildGames(list.spiele);
    const idx = buildCoverIndex(list.cover);
    for (const g of S.games) g.cover = findCover(g, idx);
    applyView(keep);
    return true;
  }

  function applyView(keepKey) {
    const q = $('#q').value.trim();
    let v = S.games;
    if (q) {
      const qn = norm(q), qw = words(q);
      v = v.filter(g => g.n.includes(qn) || qw.every(w => g.w.some(x => x.startsWith(w))) ||
                        norm(g.files.join(' ')).includes(qn));
    }
    const recent = LS.get(lk('recent'), {});
    v = v.slice().sort((a, b) => {
      if (S.sort === 'recent') {
        const d = (recent[b.key] || 0) - (recent[a.key] || 0);
        if (d) return d;
      }
      return a.sortKey.localeCompare(b.sortKey, 'de', { numeric: true }) || a.fmt.localeCompare(b.fmt);
    });
    S.view = v;
    let sel = 0;
    if (keepKey) { const i = v.findIndex(g => g.key === keepKey); if (i >= 0) sel = i; }
    S.sel = sel;
    render();
  }

  function fallbackHtml(g) {
    if (S.platform === 'amiga') {
      return `<div class="fallback amiga"><div class="wb"><div class="wb-bar">Workbench</div><div class="wb-disk"><span></span></div><div class="ttl">${esc(g.title)}</div></div></div>`;
    }
    return `<div class="fallback"><div class="scr"><div>**** C64 ****</div><div class="ttl">${esc(g.title)}</div><div>READY.</div><div><span class="cursor"></span></div></div></div>`;
  }
  function render() {
    const grid = $('#grid');
    grid.innerHTML = '';
    const total = S.games.length;
    const nGames = S.games.filter(g => g.ext !== 'sid').length, nMusic = total - nGames;
    $('#count').textContent = total ? `${nGames} ${P().label}-${nGames === 1 ? 'Spiel' : 'Spiele'}${nMusic ? ` · ${nMusic} Musik` : ''}` : P().label + '-Spiele';
    $('#empty').hidden = S.view.length > 0;
    grid.hidden = S.view.length === 0;
    if (!S.view.length) {
      $('#emptyMsg').textContent = total ? 'KEIN TREFFER FÜR DIESE SUCHE.' : `NOCH KEINE ${P().label.toUpperCase()}-SPIELE.`;
      $('#emptyHelp').hidden = !!total;
    }
    const frag = document.createDocumentFragment();
    S.view.forEach((g, i) => {
      const el = document.createElement('div');
      el.className = 'card'; el.setAttribute('role', 'button'); el.dataset.i = i; el.title = g.files.join(', ');
      let cov;
      if (g.cover) {
        const u = coverUrl(g.cover);
        cov = `<div class="bg" style="background-image:url('${u}')"></div><img alt="" loading="lazy" src="${u}">`;
      } else cov = fallbackHtml(g);
      el.innerHTML = `<div class="cover">${cov}<span class="badge${g.ext === 'sid' ? ' music' : ''}">${esc(g.fmt)}</span><button class="cardmenu" type="button" title="Cover suchen, umbenennen, löschen">⋯</button></div>
        <div><div class="t">${esc(g.title)}</div>${g.sub ? `<div class="s">${esc(g.sub)}</div>` : ''}</div>`;
      el.addEventListener('click', e => { if (e.target.closest('.cardmenu')) return; select(i, false); launch(g); });
      el.querySelector('.cardmenu').addEventListener('click', e => {
        e.stopPropagation(); select(i, false); openCtx(g, e.currentTarget.getBoundingClientRect());
      });
      el.addEventListener('contextmenu', e => {
        e.preventDefault(); select(i, false);
        openCtx(g, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
      });
      el.addEventListener('mousemove', () => { if (S.sel !== i) select(i, false); });
      bindCoverDrop(el, g);
      frag.appendChild(el);
    });
    grid.appendChild(frag);
    select(S.sel, false);
  }
  function select(i, scroll = true) {
    if (!S.view.length) return;
    i = Math.max(0, Math.min(S.view.length - 1, i));
    const grid = $('#grid');
    const old = grid.querySelector('.card.sel');
    if (old) old.classList.remove('sel');
    const el = grid.children[i];
    S.sel = i;
    if (el) { el.classList.add('sel'); if (scroll) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  function gridCols() {
    const cols = getComputedStyle($('#grid')).gridTemplateColumns.split(' ').filter(Boolean).length;
    return Math.max(1, cols);
  }
  function move(dx, dy) {
    if (!S.view.length) return;
    const c = gridCols();
    let i = S.sel + dx + dy * c;
    if (dy && (i < 0 || i >= S.view.length)) i = dy < 0 ? S.sel % c : Math.min(S.view.length - 1, S.sel);
    select(i);
  }

  // ================================================================ Emulator
  function bootEmu(plat) {
    const E = EMU[plat];
    if (E.booting) return E.booting;
    E.booting = (async () => {
      const f = $(PLAT[plat].frame);
      const cfg = plat === 'c64'
        ? { navbar: false, wide: false, border: 0.12, port2: true, dialog_on_missing_roms: false, dark: true }
        : { navbar: false, wide: false, border: 0.1, dialog_on_missing_roms: false, wait_for_kickstart_injection: true, dark: true, mouse: true };
      const loaded = new Promise(r => f.addEventListener('load', r, { once: true }));
      f.src = (plat === 'c64' ? 'emu/index.html#' : 'amiga/index.html#') + enc(JSON.stringify(cfg));
      await loaded;
      const w = f.contentWindow;
      await new Promise((res, rej) => {
        const sc = w.document.createElement('script');
        sc.src = new URL(plat === 'c64' ? 'web/emu-bridge.js' : 'web/emu-bridge-amiga.js', location.href).href;
        sc.onload = res; sc.onerror = () => rej(new Error('Bridge fehlt'));
        w.document.head.appendChild(sc);
      });
      await waitFor(() => w.__bk && w.__bk.ready(), 60000);
      E.w = w; E.bk = w.__bk;
      hookEmu(w);
      await sleep(700);
      if (plat === 'c64') await installRoms(); else await loadKickstarts();
      E.bk.setWarpOnLoad(LS.get('turbo', true));
      E.ready = true;
      await sleep(600);
      const inGame = S.platform === plat && (S.mode === 'game' || S.mode === 'pause');
      if (!inGame && !E.pending) E.bk.pause();
      if (E.pending) { const g = E.pending; E.pending = null; startGame(g); }
    })();
    E.booting.catch(err => {
      console.error(err);
      E.warning = 'Der ' + PLAT[plat].label + '-Emulator konnte nicht gestartet werden: ' + esc(err.message);
      updateBanner();
    });
    return E.booting;
  }

  function identifyRom(name, b) {
    const n = name.toLowerCase(), L = b.length;
    if (L === 4096) return 'charset';
    if (L === 16384 || L === 32768) return 'drive';
    if (L === 8192) {
      if (/1541|325302|901229|1570|1571/.test(n)) return 'drivepart';
      if (/basic/.test(n)) return 'basic';
      if (/kern/.test(n)) return 'kernal';
      if (String.fromCharCode.apply(null, b.subarray(4, 12)) === 'CBMBASIC') return 'basic';
      return 'kernal';
    }
    return null;
  }
  async function installRoms() {
    const E = EMU.c64;
    const found = {}, parts = [];
    const list = await (await fetch('api/list?platform=c64', { cache: 'no-store' })).json();
    for (const r of list.roms || []) {
      if (r.size > 65536) continue;
      try {
        const b = await fetchBytes('roms/' + enc(r.name));
        const t = identifyRom(r.name, b);
        if (t === 'drivepart') parts.push({ n: r.name.toLowerCase(), b });
        else if (t && !found[t]) found[t] = b;
      } catch (e) {}
    }
    if (!found.drive && parts.length === 2) {
      parts.sort((a, b) => (a.n.includes('325302') ? -1 : 0) - (b.n.includes('325302') ? -1 : 0));
      const d = new Uint8Array(16384); d.set(parts[0].b, 0); d.set(parts[1].b, 8192); found.drive = d;
    }
    const msg = { cmd: 'load' };
    if (found.basic) msg.basic_rom = found.basic;
    if (found.kernal) msg.kernal_rom = found.kernal;
    if (found.charset) msg.charset_rom = found.charset;
    if (found.drive) msg.floppy_rom = found.drive;
    if (Object.keys(msg).length > 1) E.w.postMessage(msg, '*');
    try { await waitFor(() => { const h = E.bk.hasRoms(); return h.kernal && h.basic && h.charset && h.drive; }, 5000); } catch (e) {}
    const h = E.bk.hasRoms();
    const miss = [];
    if (!h.kernal) miss.push('KERNAL'); if (!h.basic) miss.push('BASIC'); if (!h.charset) miss.push('Zeichensatz');
    if (!h.drive) miss.push('1541 (Diskettenlaufwerk)');
    E.warning = miss.length ? 'Für den C64 fehlen noch ROM-Dateien: ' + miss.join(', ') + '. Zieh sie einfach ins Fenster oder klick auf ＋ Spiele – sie bleiben in diesem Browser gespeichert.' : '';
    updateBanner();
  }

  // Kickstart-ROMs für den Amiga einsammeln (1.x für A500, 3.x für A1200)
  async function loadKickstarts() {
    const E = EMU.amiga;
    const list = await (await fetch('api/list?platform=amiga', { cache: 'no-store' })).json();
    const kicks = [];
    let encrypted = false;
    for (const r of list.roms || []) {
      if (r.size < 262144 || r.size > 1048576 + 64) continue;
      try {
        const b = await fetchBytes('amiga-roms/' + enc(r.name));
        if (String.fromCharCode.apply(null, b.subarray(0, 11)) === 'AMIROMTYPE1') { encrypted = true; continue; }
        const sig = (b[0] << 8) | b[1];
        if (sig !== 0x1111 && sig !== 0x1114) continue;
        kicks.push({ name: r.name, bytes: b, ver: (b[12] << 8) | b[13] });
      } catch (e) {}
    }
    const pick = (ok, pref) => kicks.filter(k => ok(k.ver)).sort((a, b) => Math.abs(a.ver - pref) - Math.abs(b.ver - pref))[0] || null;
    E.kick500 = pick(v => v <= 37, 34);
    E.kick1200 = pick(v => v >= 39, 40);
    if (!E.kick500 && !E.kick1200) {
      E.warning = encrypted
        ? 'Deine Kickstart-Dateien sind verschlüsselt (Amiga Forever). Bitte unverschlüsselte .rom-Dateien importieren.'
        : 'Für den Amiga fehlt noch eine Kickstart-ROM (z.&nbsp;B. Kickstart 1.3 für den Amiga 500). Zieh die .rom-Datei einfach ins Fenster oder klick auf ＋ Spiele.';
    } else E.warning = '';
    updateBanner();
  }

  function hookEmu(w) {
    w.addEventListener('keydown', e => {
      unlockAudio();
      S.firstInputAt = S.firstInputAt || Date.now();
      if (e.key === 'Escape') {
        // Esc kurz = RUN/STOP, Esc halten = Pause-Menü
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.repeat || S.mode !== 'game') return;
        clearTimeout(S.escTimer); S.escDown = true;
        S.escTimer = setTimeout(() => { if (S.escDown) { S.escDown = false; openPause(); } }, 550);
        return;
      }
      // Ohne Joystick: Leertaste = Feuer (und gleichzeitig Leertaste am C64)
      if (e.code === 'Space' && !e.repeat && !S.padCount && S.mode === 'game') S.bk.joy(S.port, 'PRESS_FIRE');
    }, true);
    w.addEventListener('keyup', e => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (S.escDown) { S.escDown = false; clearTimeout(S.escTimer); S.bk.tapKey(S.platform === 'c64' ? 'runStop' : 'Escape'); }
      }
      if (e.code === 'Space' && !S.padCount) S.bk.joy(S.port, 'RELEASE_FIRE');
    }, true);
    w.addEventListener('mousemove', showGamebar, true);
    w.addEventListener('mousedown', () => { unlockAudio(); showGamebar(); }, true);
    w.addEventListener('touchstart', () => { unlockAudio(); if (!TOUCH_UI) showGamebar(); }, { capture: true, passive: true });
    w.addEventListener('touchend', unlockAudio, { capture: true, passive: true });
    w.addEventListener('dragover', e => e.preventDefault(), true);
    w.addEventListener('drop', e => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
  }
  const toEmu = b => { const a = new S.w.Uint8Array(b.length); a.set(b); return a; };

  function unlockAudio() {
    if (!S.bk) return;
    if (S.bk.audioState() !== 'running') S.bk.audioOn();
    setTimeout(updateSoundHint, 400);
  }
  function updateSoundHint() {
    const show = S.mode === 'game' && S.bk && S.bk.audioState() !== 'running';
    $('#soundhint').hidden = !show;
  }

  // ================================================================ Medien vorbereiten
  function kindOf(ext) {
    return (ext === 'd64' || ext === 'g64') ? 'disk' : (ext === 'prg' || ext === 't64') ? 'prg' :
      ext === 'crt' ? 'crt' : ext === 'tap' ? 'tap' : ext === 'vc64' ? 'snap' : null;
  }
  async function prepareItem(item) {
    let name = item.name.split('/').pop();
    let [base, ext] = splitExt(name);
    let bytes = await item.get();
    if (S.platform === 'amiga') return { name: base + '.' + ext, bytes, kind: 'adisk' };
    const F = window.C64Formats;
    if (ext === 'd81') { bytes = F.d81ToD64(bytes); ext = 'd64'; }
    else if (ext === 'p00') { bytes = F.p00ToPrg(bytes); ext = 'prg'; }
    else if (ext === 'sid') { bytes = F.sidToPrg(bytes).prg; ext = 'prg'; }
    const kind = kindOf(ext);
    if (!kind) throw new Error('Das Format .' + ext + ' kann ich nicht starten');
    return { name: base + '.' + ext, bytes, kind };
  }
  async function loadMedia(g) {
    let items;
    if (g.ext === 'zip') {
      const z = await window.JSZip.loadAsync(await fetchBytes(P().games + '/' + enc(g.files[0])));
      const ents = Object.values(z.files).filter(e => !e.dir && !/(^|\/)(__MACOSX\/|\._)/.test(e.name) && P().inZip.test(e.name));
      if (!ents.length) throw new Error('In der ZIP-Datei ist kein ' + P().label + '-Spiel');
      const disks = ents.filter(e => P().diskExt.test(e.name));
      let list = disks.length ? disks : ents;
      list = list.slice().sort((a, b) => {
        const ta = diskToken(splitExt(a.name.split('/').pop())[0]), tb = diskToken(splitExt(b.name.split('/').pop())[0]);
        const oa = ta ? ta.order : a.name, ob = tb ? tb.order : b.name;
        return String(oa).localeCompare(String(ob), undefined, { numeric: true });
      });
      items = list.map(e => ({ name: e.name, get: () => e.async('uint8array') }));
    } else {
      items = g.files.map(n => ({ name: n, get: () => fetchBytes(P().games + '/' + enc(n)) }));
    }
    const first = await prepareItem(items[0]);
    return { items, index: 0, first };
  }

  // ================================================================ Spiel starten
  function launch(g) {
    if (S.mode === 'game' || S.mode === 'pause') return;
    unlockAudio();
    S.cur = g;
    S.port = LS.get(lk('port.' + g.key), 2);
    if (T) { touchReset(); loadTouch(g); }
    setMode('game');
    showLoader(g, S.emuReady ? 'lädt' : P().label + ' startet');
    if (!S.emuReady) { S.pending = g; bootEmu(S.platform); return; }
    startGame(g);
  }
  async function startGame(g) {
    try {
      clearTimeout(S.coverTimer);
      const media = await loadMedia(g);
      if (S.cur !== g) return;
      S.media = media;
      S.bk.releaseAll();
      S.padSent = [];
      S.bk.setPort(S.port, !S.padCount);
      S.firstInputAt = 0;
      if (S.platform === 'amiga') {
        const E = EMU.amiga;
        let model = amigaModel(g);
        let kick = model === 'A500' ? E.kick500 : E.kick1200;
        if (!kick) { kick = E.kick500 || E.kick1200; model = kick === E.kick500 ? 'A500' : 'A1200'; }
        if (!kick) throw new Error('Keine Kickstart-ROM – bitte zuerst importieren');
        const disks = [media.first];
        if (media.items.length > 1) disks.push(await prepareItem(media.items[1]));
        S.model = model;
        S.bk.boot({ model, kickName: kick.name, kick: toEmu(kick.bytes), disks: disks.map(d => ({ name: d.name, bytes: toEmu(d.bytes) })) });
        watchLoadAmiga();
      } else {
        S.bk.insert(media.first.name, toEmu(media.first.bytes), media.first.kind);
        watchLoad(media.first.kind, media.first);
      }
      updateGamebar();
      focusEmu();
      const recent = LS.get(lk('recent'), {}); recent[g.key] = Date.now(); LS.set(lk('recent'), recent);
      if (!g.cover && g.ext !== 'sid') scheduleAutoCover(g);
      setTimeout(updateSoundHint, 1500);
      const hints = LS.get(lk('hints'), 0);
      const tip = S.platform === 'c64' ? 'Tipp: Esc gedrückt halten = Menü · Esc kurz = RUN/STOP'
                                       : 'Tipp: Für die Maus ins Bild klicken · Esc gedrückt halten = Menü';
      if (hints < 4) { LS.set(lk('hints'), hints + 1); setTimeout(() => { if (S.mode === 'game') toast(tip, '', 5000); }, 1200); }
    } catch (err) {
      console.error(err);
      toast('„' + g.title + '“ konnte nicht gestartet werden: ' + err.message, 'err', 6000);
      backToMenu();
    }
  }
  function focusEmu() {
    try { $(P().frame).focus(); S.bk.focus(); } catch (e) {}
  }

  function showLoader(g, msg) {
    $('#loaderTitle').textContent = g.title;
    $('#loaderMsg').textContent = msg;
    const cov = $('#loaderCover'), bg = $('#loaderBg');
    if (g.cover) { const u = coverUrl(g.cover); cov.innerHTML = `<img alt="" src="${u}">`; bg.style.backgroundImage = `url('${u}')`; }
    else { cov.innerHTML = `<div class="cover" style="height:100%;border-radius:0;box-shadow:none">${fallbackHtml(g)}</div>`; bg.style.backgroundImage = ''; }
    setProgress(0, false);
    const l = $('#loader'); l.hidden = false; l.classList.remove('fade');
  }
  function setProgress(frac, indet) {
    $('#loaderProg').classList.toggle('indet', !!indet);
    if (indet) { $('#loaderPct').textContent = ''; return; }
    const p = Math.max(0, Math.min(1, frac));
    $('#loaderBar').style.width = (p * 100).toFixed(1) + '%';
    $('#loaderPct').textContent = Math.floor(p * 100) + ' %';
  }
  function hideLoader() {
    const l = $('#loader');
    l.classList.add('fade');
    setTimeout(() => { if (l.classList.contains('fade')) l.hidden = true; }, 500);
  }
  /* Ladebalken:
   * Disk: Die erste Datei (LOAD"*",8,1) wird exakt verfolgt – der C64-Kernal zählt beim Laden
   *       den Zeiger $AE/$AF hoch. Das ergibt 0–90 %. Danach lädt/entpackt das Spiel oft noch
   *       weiter; bis der Turbo endet, kriecht der Balken bis 99 %.
   * PRG/CRT: der C64 bootet nur kurz -> Balken läuft über die Startzeit. */
  function watchLoad(kind, first) {
    clearInterval(S.loadTimer);
    const t0 = performance.now();
    const info = kind === 'disk' && /\.d64$/i.test(first.name) ? window.C64Formats.d64FirstFile(first.bytes) : null;
    let sawWarp = false, idleSince = 0, shown = 0, fileDone = false, fileDoneAt = 0, lastPtrMove = t0, lastPtr = -1;
    const peek = a => { try { return S.w.wasm_peek(a); } catch (e) { return 0; } };
    if (kind === 'disk' && !info) setProgress(0, true);
    if (kind === 'tap') setProgress(0, true);
    S.loadTimer = setInterval(() => {
      if (S.mode !== 'game' && S.mode !== 'pause') { clearInterval(S.loadTimer); return; }
      const now = performance.now(), el = now - t0, warp = S.bk.warping();
      if (warp) { sawWarp = true; idleSince = 0; }
      let target = shown, msg = 'lädt', done = false;

      if (kind === 'disk') {
        if (info) {
          const ptr = peek(0xae) | (peek(0xaf) << 8);
          const end = info.load + info.len;
          if (!fileDone && ptr >= info.load && ptr <= end) {
            const f = (ptr - info.load) / Math.max(1, info.len);
            if (ptr !== lastPtr) { lastPtr = ptr; lastPtrMove = now; }
            target = Math.max(shown, f * 0.9);
            msg = warp ? 'lädt im Turbo' : 'lädt';
            if (ptr >= end) { fileDone = true; fileDoneAt = now; }
          } else if (!fileDone && lastPtr >= 0 && now - lastPtrMove > 1500) {
            // Zeiger verlässt den Bereich: die Datei ist durch (oder ein Schnelllader hat übernommen)
            fileDone = true; fileDoneAt = now;
          } else if (!fileDone) {
            msg = el < 2500 ? 'C64 startet' : 'sucht Datei';
          }
          if (fileDone) {
            msg = 'startet das Spiel';
            target = Math.max(shown, 0.9);
            if (warp) target = Math.min(0.99, shown + (0.99 - shown) * 0.04);   // kriecht Richtung 99 %
          }
          if (fileDone && !warp) { idleSince = idleSince || now; if (now - idleSince > 1200 || (!sawWarp && now - fileDoneAt > 900)) done = true; }
        } else {
          msg = warp ? 'lädt im Turbo' : 'lädt';
          if (sawWarp && !warp) { idleSince = idleSince || now; done = now - idleSince > 1200; }
          if (!sawWarp && el > 12000) done = true;
        }
        if (el > 45000) done = true;
      } else {
        msg = kind === 'tap' ? 'Kassette wird geladen' : 'C64 startet';
        target = Math.min(1, el / 3300);
        done = el > 3300;
      }

      if (done) {
        clearInterval(S.loadTimer);
        if (!$('#loaderProg').classList.contains('indet')) setProgress(1);
        $('#loaderMsg').textContent = 'fertig';
        setTimeout(hideLoader, 250);
        return;
      }
      shown = target;
      $('#loaderMsg').textContent = msg;
      if (!$('#loaderProg').classList.contains('indet')) setProgress(shown);
    }, 100);
  }

  function amigaModel(g) {
    const o = LS.get(lk('model.' + g.key), null);
    if (o === 'A500' || o === 'A1200') return o;
    return /(^|[^a-z0-9])(aga|a1200|cd32)([^a-z0-9]|$)/i.test(g.files.join(' ')) ? 'A1200' : 'A500';
  }
  /* Amiga: keine exakte Prozentanzeige möglich – laufender Balken, bis die Diskette zur Ruhe kommt.
   * Gepatchte Kickstarts (z. B. „Guardian“) fragen bei fremden Bootblöcken nach – das bestätigen wir. */
  function watchLoadAmiga() {
    clearInterval(S.loadTimer); clearInterval(S.guardTimer);
    setProgress(0, true);
    const t0 = performance.now();
    let sawWarp = false, lastWarp = 0;
    S.loadTimer = setInterval(() => {
      if (S.mode !== 'game' && S.mode !== 'pause') { clearInterval(S.loadTimer); return; }
      const now = performance.now(), el = now - t0, warp = S.bk.warping();
      if (warp) { sawWarp = true; lastWarp = now; }
      $('#loaderMsg').textContent = el < 2500 ? 'Amiga startet' : warp ? 'lädt im Turbo' : 'lädt';
      const quiet = now - (lastWarp || t0);
      if ((el > 4000 && sawWarp && quiet > 1500) || (!sawWarp && el > 9000) || el > 25000) {
        clearInterval(S.loadTimer); $('#loaderMsg').textContent = 'fertig'; setTimeout(hideLoader, 200);
      }
    }, 150);
    armGuardian();
  }
  function armGuardian() {
    clearInterval(S.guardTimer);
    let info = {}; try { info = S.bk.romInfo(); } catch (e) {}
    if (!/guardian/i.test((info.romVersion || '') + ' ' + (info.romTitle || ''))) return;
    const t0 = performance.now();
    let last = 0, clicks = 0;
    S.guardTimer = setInterval(() => {
      const now = performance.now();
      if (S.mode !== 'game' && S.mode !== 'pause') return;
      if (now - t0 > 60000 || clicks >= 4) { clearInterval(S.guardTimer); return; }
      if (S.mode === 'game' && now - last > 2500 && S.bk.looksLikeBootblockWarning()) {
        S.bk.click('left'); clicks++; last = now;
      }
    }, 500);
  }

  function backToMenu() {
    clearInterval(S.loadTimer); clearTimeout(S.coverTimer); clearInterval(S.guardTimer);
    touchReset();
    if (S.bk) { S.bk.pause(); S.bk.releaseAll(); S.bk.audioOff(); S.bk.cursor(true); }
    $('#pause').hidden = true; $('#loader').hidden = true; $('#soundhint').hidden = true;
    $('#gamebar').classList.remove('show');
    const key = S.cur && S.cur.key;
    S.cur = null; S.media = null; S.pending = null;
    setMode('menu');
    window.focus();
    loadList(false).then(changed => { if (!changed) applyView(key); else applyView(key); }).catch(() => applyView(key));
  }

  // ---------------------------------------------------------------- Spielleiste
  let barTimer = 0;
  function showGamebar() {
    if (S.mode !== 'game') return;
    if (S.bk && S.bk.pointerLocked && S.bk.pointerLocked()) return;
    $('#gamebar').classList.add('show');
    if (S.bk) S.bk.cursor(true);
    clearTimeout(barTimer);
    barTimer = setTimeout(() => {
      if ($('#gamebar').matches(':hover')) return showGamebar();
      $('#gamebar').classList.remove('show');
      if (S.bk && S.mode === 'game') S.bk.cursor(false);
    }, 2600);
  }
  function updateGamebar() {
    if (!S.cur) return;
    $('#gbTitle').textContent = S.cur.title;
    $('#gbPort').textContent = 'Joystick: Port ' + S.port;
    const n = S.media ? S.media.items.length : 1;
    $('#gbDisk').hidden = n < 2;
    if (n > 1) $('#gbDisk').textContent = `Disk ${S.media.index + 1}/${n} ›`;
  }
  $('#gamebar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'menu') backToMenu();
    else if (a === 'port') togglePort();
    else if (a === 'disk') nextDisk();
    else if (a === 'pause') openPause();
    else if (a === 'fullscreen') toggleFull();
    if (a !== 'menu' && a !== 'pause') focusEmu();
  });
  $('#gamebar').addEventListener('mousemove', showGamebar);

  function togglePort() {
    S.port = S.port === 2 ? 1 : 2;
    LS.set(lk('port.' + S.cur.key), S.port);
    S.bk.releaseAll(); S.padSent = [];
    S.bk.setPort(S.port, !S.padCount);
    updateGamebar();
    toast('Joystick jetzt an Port ' + S.port, 'ok', 1800);
  }
  async function nextDisk() {
    const m = S.media; if (!m || m.items.length < 2) return;
    const i = (m.index + 1) % m.items.length;
    try {
      const it = await prepareItem(m.items[i]);
      S.bk.swapDisk(it.name, toEmu(it.bytes), 0);
      m.index = i; updateGamebar();
      if (S.platform === 'amiga') armGuardian();
      toast(`Disk ${i + 1} von ${m.items.length} eingelegt`, 'ok', 2200);
    } catch (e) { toast('Disk-Wechsel fehlgeschlagen: ' + e.message, 'err'); }
  }

  // ---------------------------------------------------------------- Pause-Menü
  let pauseItems = [], pauseSel = 0;
  function openPause() {
    if (S.mode !== 'game') return;
    touchReset();
    S.bk.pause(); S.bk.releaseAll(); S.padSent = [];
    setMode('pause');
    $('#gamebar').classList.remove('show');
    $('#pauseTitle').textContent = S.cur ? S.cur.title : '';
    buildPause(0);
    $('#pause').hidden = false;
    window.focus();
  }
  function buildPause(sel) {
    const n = S.media ? S.media.items.length : 1;
    pauseItems = [
      { id: 'resume', label: 'Weiterspielen', hint: 'Esc' },
      { id: 'port', label: 'Joystick an Port ' + S.port, hint: 'auf Port ' + (S.port === 2 ? 1 : 2) + ' wechseln' },
      n > 1 ? { id: 'disk', label: `Disk ${S.media.index + 1} von ${n}`, hint: 'nächste Disk einlegen' } : null,
      S.platform === 'amiga' ? { id: 'model', label: 'Modell: Amiga ' + (S.model === 'A1200' ? '1200' : '500'), hint: 'auf ' + (S.model === 'A1200' ? 'A500' : 'A1200') + ' wechseln' } : null,
      { id: 'cover', label: 'Aktuelles Bild als Cover', hint: 'speichern' },
      { id: 'restart', label: 'Spiel neu starten', hint: '' },
      { id: 'menu', label: 'Zurück zur Auswahl', hint: '' }
    ].filter(Boolean);
    const list = $('#pauseList');
    list.innerHTML = '';
    pauseItems.forEach((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<span>${esc(it.label)}</span><small>${esc(it.hint)}</small>`;
      b.addEventListener('click', () => pauseAction(it.id));
      b.addEventListener('mousemove', () => pauseSelect(i));
      list.appendChild(b);
    });
    pauseSelect(Math.min(sel, pauseItems.length - 1));
  }
  function pauseSelect(i) {
    pauseSel = (i + pauseItems.length) % pauseItems.length;
    [...$('#pauseList').children].forEach((b, k) => b.classList.toggle('sel', k === pauseSel));
    const b = $('#pauseList').children[pauseSel]; if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' }); }
  }
  function closePause() {
    $('#pause').hidden = true;
    setMode('game');
    S.bk.resume();
    focusEmu();
    unlockAudio();
  }
  async function pauseAction(id) {
    if (id === 'resume') closePause();
    else if (id === 'port') { togglePort(); buildPause(pauseSel); }
    else if (id === 'disk') { await nextDisk(); buildPause(pauseSel); }
    else if (id === 'cover') { await saveCoverNow(); }
    else if (id === 'model') {
      const E = EMU.amiga, nm = S.model === 'A1200' ? 'A500' : 'A1200';
      if (!(nm === 'A500' ? E.kick500 : E.kick1200)) { toast('Dafür fehlt die passende Kickstart-ROM (' + (nm === 'A500' ? '1.3' : '3.1') + ')', 'err', 4000); return; }
      LS.set(lk('model.' + S.cur.key), nm);
      $('#pause').hidden = true; setMode('game'); showLoader(S.cur, 'startet als ' + nm); unlockAudio(); startGame(S.cur);
    }
    else if (id === 'restart') { $('#pause').hidden = true; setMode('game'); showLoader(S.cur, 'startet neu'); unlockAudio(); startGame(S.cur); }
    else if (id === 'menu') backToMenu();
  }

  // ---------------------------------------------------------------- Cover
  function upscale(src, f) {
    const o = document.createElement('canvas');
    o.width = src.width * f; o.height = src.height * f;
    const x = o.getContext('2d'); x.imageSmoothingEnabled = false;
    x.drawImage(src, 0, 0, o.width, o.height);
    return o;
  }
  function captureFrame() {
    const c = S.bk && S.bk.canvas();
    if (!c || !c.width) return null;
    const o = document.createElement('canvas');
    o.width = c.width; o.height = c.height;
    const x = o.getContext('2d');
    x.drawImage(c, 0, 0);
    const d = x.getImageData(0, 0, o.width, o.height).data;
    const hist = new Map(); let n = 0, blue = 0;
    for (let i = 0; i < d.length; i += 4 * 5) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const k = ((r >> 5) << 6) | ((gg >> 5) << 3) | (b >> 5);
      hist.set(k, (hist.get(k) || 0) + 1); n++;
      if ((Math.abs(r - 54) < 30 && Math.abs(gg - 51) < 30 && Math.abs(b - 165) < 40) ||
          (Math.abs(r - 130) < 30 && Math.abs(gg - 126) < 30 && Math.abs(b - 255) < 30)) blue++;
    }
    const counts = [...hist.values()].sort((a, b) => b - a);
    const dom = counts[0] / n, distinct = counts.filter(v => v / n > 0.004).length;
    // Ladestreifen erkennen: viele einfarbige Zeilen in vielen verschiedenen Farben
    const W = o.width, H = o.height;
    let rows = 0, uni = 0; const rowCols = new Set();
    for (let y = 0; y < H; y += 2) {
      rows++;
      const p0 = (y * W) * 4; let same = true;
      for (let xx = 8; xx < W; xx += 8) {
        const p = (y * W + xx) * 4;
        if (Math.abs(d[p] - d[p0]) > 12 || Math.abs(d[p + 1] - d[p0 + 1]) > 12 || Math.abs(d[p + 2] - d[p0 + 2]) > 12) { same = false; break; }
      }
      if (same) { uni++; rowCols.add(((d[p0] >> 5) << 6) | ((d[p0 + 1] >> 5) << 3) | (d[p0 + 2] >> 5)); }
    }
    const stripes = uni / rows > 0.7 && rowCols.size >= 4;
    return { canvas: o, good: dom < 0.96 && distinct >= 3 && blue / n < 0.45 && !stripes };
  }
  function setAutoCover(key, on) {
    const m = LS.get(lk('autoCovers'), {});
    if (on) m[norm(key)] = 1; else delete m[norm(key)];
    LS.set(lk('autoCovers'), m);
  }
  async function uploadCover(g, blobOrBytes, opts = {}) {
    if (!opts.auto) setAutoCover(g.key, false);
    const qs = 'name=' + enc(g.key) + '&dir=' + P().cover + (opts.auto ? '&auto=1' : '') + (opts.url ? '&url=' + enc(opts.url) : '');
    const r = await fetch('api/cover?' + qs, { method: 'POST', body: blobOrBytes || '' });
    const t = await r.text();
    if (!r.ok) throw new Error(t || ('Fehler ' + r.status));
    return t;
  }
  function scheduleAutoCover(g) {
    clearTimeout(S.coverTimer);
    const started = Date.now();
    let tries = 0;
    const step = async () => {
      if (S.cur !== g) return;
      if (S.mode !== 'game') { S.coverTimer = setTimeout(step, 3000); return; }
      const since = S.firstInputAt ? Date.now() - S.firstInputAt : 0;
      const waited = Date.now() - started;
      if (((S.firstInputAt && since > 6000) || waited > 45000) && !S.bk.warping()) {
        const f = captureFrame();
        if (f && f.good) {
          const blob = await new Promise(r => upscale(f.canvas, 2).toBlob(r, 'image/png'));
          try { const r = await uploadCover(g, blob, { auto: true }); if (r === 'gespeichert') setAutoCover(g.key, true); } catch (e) {}
          return;
        }
        if (++tries > 10) return;
      }
      S.coverTimer = setTimeout(step, 4000);
    };
    S.coverTimer = setTimeout(step, 8000);
  }
  async function saveCoverNow() {
    const g = S.cur; if (!g) return;
    const f = captureFrame();
    if (!f) { toast('Kein Bild verfügbar', 'err'); return; }
    const blob = await new Promise(r => upscale(f.canvas, 2).toBlob(r, 'image/png'));
    try { await uploadCover(g, blob); toast('Cover gespeichert', 'ok'); }
    catch (e) { toast('Cover konnte nicht gespeichert werden: ' + e.message, 'err'); }
  }

  // Drag & Drop von Bildern auf Kacheln
  function extractImageUrl(dt) {
    const html = dt.getData('text/html');
    if (html) { const m = html.match(/<img[^>]+src=["']([^"']+)["']/i); if (m) return m[1].replace(/&amp;/g, '&'); }
    const uri = (dt.getData('text/uri-list') || '').split(/\r?\n/).find(l => l && !l.startsWith('#'));
    if (uri) return uri.trim();
    const t = dt.getData('text/plain'); if (/^(https?:|data:image)/.test(t || '')) return t.trim();
    return '';
  }
  async function dropCover(g, dt) {
    try {
      const file = [...(dt.files || [])].find(f => /^image\//.test(f.type) || /\.(png|jpe?g|gif|webp)$/i.test(f.name));
      if (file) await uploadCover(g, file);
      else {
        const url = extractImageUrl(dt);
        if (!url) throw new Error('Kein Bild erkannt');
        if (url.startsWith('data:')) await uploadCover(g, await (await fetch(url)).blob());
        else await uploadCover(g, null, { url });
      }
      toast('Neues Cover für „' + g.title + '“', 'ok');
      await loadList(true);
    } catch (e) { toast('Das hat nicht geklappt: ' + e.message, 'err', 5000); }
  }
  function bindCoverDrop(el, g) {
    el.addEventListener('dragenter', e => { e.preventDefault(); el.classList.add('drop'); });
    el.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); $('#drophint').hidden = true;
      const gameFiles = [...(e.dataTransfer.files || [])].filter(isImportable);
      if (gameFiles.length) return importAny(gameFiles);
      dropCover(g, e.dataTransfer);
    });
  }
  // Spieldateien ins Fenster ziehen = in den Ordner "Spiele" kopieren
  async function uploadGames(files) {
    let ok = 0, dup = 0, i = 0;
    for (const f of files) {
      i++;
      if (files.length > 3) toast(`Importiere … ${i} von ${files.length}`, '', 60000);
      try {
        const r = await fetch('api/upload?dir=' + P().games + '&name=' + enc(f.name), { method: 'POST', body: f });
        const t = await r.text();
        if (!r.ok) toast(f.name + ': ' + t, 'err', 5000);
        else if (t === 'vorhanden') dup++; else ok++;
      } catch (e) {}
    }
    await loadList(true);
    if (ok || dup) {
      let msg = ok ? `${ok} ${ok === 1 ? 'Spiel' : 'Spiele'} importiert` : 'Nichts Neues';
      if (dup) msg += ` · ${dup} schon vorhanden`;
      toast(msg, 'ok', 4000);
      if (ok && S.games.some(g => !g.cover)) setTimeout(() => toastAction('Fehlende Cover gleich aus dem Internet holen?', 'Cover finden', findMissingCovers, 9000), 1800);
    }
  }
  // ================================================================ Web: ROMs, Sicherung, Import von überall
  const ROM_EXT = /^(|bin|rom|roms|kick|kickstart|raw|chr|a500|a600|a1000|a1200|a3000|a4000|cd32|cdtv|\d[\d-]*)$/;
  function isGameFile(f) { const x = splitExt(f.name)[1]; return PLAT.c64.ext.has(x) || PLAT.amiga.ext.has(x); }
  function romArea(f) {
    if (isGameFile(f) || !ROM_EXT.test(splitExt(f.name)[1])) return null;
    const s = f.size;
    if (s === 4096 || s === 8192 || s === 16384 || s === 32768) return 'roms';
    if (s >= 262144 && s <= 1048576 + 64) return 'amiga-roms';
    return null;
  }
  function isImportable(f) { return isGameFile(f) || !!romArea(f); }
  const AREA_DIRS = { spiele: 'Spiele', cover: 'Cover', roms: 'ROMs', 'amiga-spiele': 'Amiga/Spiele', 'amiga-cover': 'Amiga/Cover', 'amiga-roms': 'Amiga/Kickstart' };
  const BACKUP_RE = /(?:^|\/)(Amiga\/Spiele|Amiga\/Cover|Amiga\/Kickstart|Spiele|Cover|ROMs)\/([^\/]+)$/;
  const IMG_RE = /\.(png|jpe?g|gif|webp|avif)$/i;
  const IMG_TYPE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
  // Eine ZIP mit den Brotkasten-Ordnern (Sicherung oder der ganze Mac-Ordner) = Sammlung wiederherstellen
  async function backupEntries(f) {
    if (splitExt(f.name)[1] !== 'zip' || !window.JSZip) return null;
    try {
      const z = await window.JSZip.loadAsync(f);
      const back = {};
      for (const k in AREA_DIRS) back[AREA_DIRS[k]] = k;
      const out = [];
      z.forEach((p, e) => {
        if (e.dir || /(^|\/)(__MACOSX|\.)/.test(p)) return;
        const m = p.match(BACKUP_RE);
        if (!m) return;
        const area = back[m[1]], name = m[2];
        if (area === 'spiele' && !PLAT.c64.ext.has(splitExt(name)[1])) return;
        if (area === 'amiga-spiele' && !PLAT.amiga.ext.has(splitExt(name)[1])) return;
        if ((area === 'cover' || area === 'amiga-cover') && !IMG_RE.test(name)) return;
        out.push({ area, name, e });
      });
      return out.length ? out : null;
    } catch (e) { return null; }
  }
  async function restoreEntries(entries, acc) {
    let i = 0;
    for (const x of entries) {
      i++;
      if (entries.length > 5) toast(`Stelle Sammlung wieder her … ${i} von ${entries.length}`, '', 60000);
      try {
        let blob = await x.e.async('blob');
        const t = IMG_TYPE[splitExt(x.name)[1]];
        if (t) blob = new Blob([blob], { type: t });
        const r = await window.BKStore.put(x.area, x.name, blob);
        if (r === 'gespeichert') { acc.n++; acc.areas.add(x.area); } else if (r === 'vorhanden') acc.dup++;
      } catch (e) { acc.err = (acc.err || 0) + 1; }
    }
  }
  async function refreshRoms(c64, amiga) {
    try {
      if (c64 && EMU.c64.ready) { await installRoms(); if (!(S.platform === 'c64' && S.mode !== 'menu')) EMU.c64.bk.pause(); }
      if (amiga && EMU.amiga.ready) await loadKickstarts();
    } catch (e) { console.error(e); }
  }
  async function importAny(files) {
    files = [...files];
    const roms = [], here = [], other = [], skipped = [];
    const otherPlat = S.platform === 'c64' ? 'amiga' : 'c64';
    let restored = null;
    for (const f of files) {
      const x = splitExt(f.name)[1];
      if (x === 'zip') {
        const entries = await backupEntries(f);
        if (entries) { restored = restored || { n: 0, dup: 0, areas: new Set() }; await restoreEntries(entries, restored); continue; }
      }
      const ra = romArea(f);
      if (ra) roms.push({ f, area: ra });
      else if (P().ext.has(x)) here.push(f);
      else if (PLAT[otherPlat].ext.has(x)) other.push(f);
      else skipped.push(f);
    }
    const romNew = { c64: 0, amiga: 0 };
    for (const { f, area } of roms) {
      try {
        const r = await fetch('api/upload?dir=' + area + '&name=' + enc(f.name), { method: 'POST', body: f });
        const t = await r.text();
        if (r.ok && t === 'gespeichert') romNew[area === 'roms' ? 'c64' : 'amiga']++;
        else if (!r.ok) toast(f.name + ': ' + t, 'err', 5000);
      } catch (e) {}
    }
    let otherOk = 0, otherDup = 0;
    for (const f of other) {
      try {
        const r = await fetch('api/upload?dir=' + PLAT[otherPlat].games + '&name=' + enc(f.name), { method: 'POST', body: f });
        const t = await r.text();
        if (r.ok && t === 'gespeichert') otherOk++; else if (t === 'vorhanden') otherDup++;
      } catch (e) {}
    }
    window.BKStore.persist();
    const newC64Roms = !!(romNew.c64 || (restored && restored.areas.has('roms')));
    await refreshRoms(false, romNew.amiga || (restored && restored.areas.has('amiga-roms')));
    const parts = [];
    if (restored) parts.push(`Sammlung wiederhergestellt: ${restored.n} Dateien` + (restored.dup ? ` · ${restored.dup} schon da` : ''));
    if (romNew.c64) parts.push(`${romNew.c64} C64-ROM${romNew.c64 > 1 ? 's' : ''} gespeichert`);
    if (romNew.amiga) parts.push(`${romNew.amiga} Kickstart${romNew.amiga > 1 ? 's' : ''} gespeichert`);
    if (roms.length && !romNew.c64 && !romNew.amiga) parts.push('ROMs sind schon da');
    if (otherOk) parts.push(`${otherOk} ${PLAT[otherPlat].label}-Spiel${otherOk > 1 ? 'e' : ''} importiert – oben auf ${PLAT[otherPlat].label} umschalten`);
    else if (otherDup) parts.push(`${PLAT[otherPlat].label}: ${otherDup} schon vorhanden`);
    if (skipped.length) parts.push(`${skipped.length} Datei${skipped.length > 1 ? 'en' : ''} übersprungen – unbekanntes Format`);
    const onlyErr = skipped.length && parts.length === 1;
    // Neue C64-ROMs: Emulator sauber neu starten (im laufenden Betrieb getauschte ROMs laden sehr langsam)
    if (newC64Roms) {
      let ok = 0;
      for (const f of here) {
        try {
          const r = await fetch('api/upload?dir=' + P().games + '&name=' + enc(f.name), { method: 'POST', body: f });
          if (r.ok && (await r.text()) === 'gespeichert') ok++;
        } catch (e) {}
      }
      if (ok) parts.unshift(`${ok} ${ok === 1 ? 'Spiel' : 'Spiele'} importiert`);
      try { sessionStorage.setItem('bk.afterReload', parts.join(' · ') || 'ROMs gespeichert'); } catch (e) {}
      toast('ROMs gespeichert – der C64 startet neu …', 'ok', 10000);
      setTimeout(() => location.reload(), 900);
      return;
    }
    if (here.length) {
      await uploadGames(here);
      if (parts.length) setTimeout(() => toast(parts.join(' · '), onlyErr ? 'err' : 'ok', 6000), 4300);
    } else {
      await loadList(true);
      if (parts.length) toast(parts.join(' · '), onlyErr ? 'err' : 'ok', 6500);
    }
  }
  async function exportCollection() {
    const all = await window.BKStore.all();
    if (!all.length) return toast('Noch nichts zum Sichern da', 'err');
    toast('Packe die Sammlung …', '', 120000);
    const z = new window.JSZip();
    for (const m of all) {
      const b = await window.BKStore.getBlob(m.area, m.name);
      if (b) z.file('Brotkasten/' + AREA_DIRS[m.area] + '/' + m.name, b, { date: new Date(m.mtime * 1000) });
    }
    const out = await z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(out);
    const dt = new Date(), p2 = n => String(n).padStart(2, '0');
    a.download = `Brotkasten-Sammlung-${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    toast(`Sammlung gesichert: ${all.length} Dateien, ${(out.size / 1048576).toFixed(1)} MB`, 'ok', 5000);
  }
  async function updateStoreInfo() {
    const el = $('#storeInfo'); if (!el) return;
    try {
      const all = await window.BKStore.all();
      const bytes = all.reduce((s, m) => s + m.size, 0);
      const cnt = a => all.filter(m => m.area === a).length;
      const est = await window.BKStore.estimate();
      el.textContent = `In diesem Browser: ${cnt('spiele')} C64-Dateien, ${cnt('amiga-spiele')} Amiga-Dateien, ${cnt('cover') + cnt('amiga-cover')} Cover, ` +
        `${cnt('roms') + cnt('amiga-roms')} ROMs – zusammen ${(bytes / 1048576).toFixed(1)} MB` +
        (est && est.quota ? ` (Platz: ca. ${(est.quota / 1073741824).toFixed(1)} GB)` : '') + '.';
    } catch (e) { el.textContent = ''; }
  }
  try {
    const msg = sessionStorage.getItem('bk.afterReload');
    if (msg) { sessionStorage.removeItem('bk.afterReload'); setTimeout(() => toast(msg, 'ok', 7000), 1500); }
  } catch (e) {}
  $('#btnHelp').addEventListener('click', updateStoreInfo);
  $('#btnBackup').addEventListener('click', () => exportCollection().catch(e => toast('Sichern fehlgeschlagen: ' + e.message, 'err', 6000)));
  $('#btnRestore').addEventListener('click', () => { $('#help').hidden = true; $('#fileImport').click(); });

  let dragDepth = 0;
  window.addEventListener('dragenter', e => { if (S.mode !== 'menu') return; dragDepth++; $('#drophint').hidden = false; updateDropHint(e); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drophint').hidden = true; } });
  window.addEventListener('dragover', e => { e.preventDefault(); });
  window.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; $('#drophint').hidden = true;
    if (S.mode !== 'menu') return;
    const gameFiles = [...(e.dataTransfer.files || [])].filter(isImportable);
    if (gameFiles.length) importAny(gameFiles);
    else if (S.view[S.sel] && (e.dataTransfer.files.length || extractImageUrl(e.dataTransfer))) dropCover(S.view[S.sel], e.dataTransfer);
  });
  function updateDropHint(e) {
    const types = [...(e.dataTransfer.types || [])];
    $('#drophint').textContent = types.includes('Files')
      ? 'Spiele hier loslassen – oder ein Bild auf eine Kachel ziehen'
      : 'Bild auf eine Kachel ziehen = neues Cover';
  }
  // Bild aus der Zwischenablage einfügen = Cover für das gewählte Spiel
  document.addEventListener('paste', e => {
    if (S.mode !== 'menu' || (S.modal && S.modal !== 'cover')) return;
    const g = S.modal === 'cover' ? cp.g : S.view[S.sel];
    if (!g) return;
    const item = [...(e.clipboardData.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    if (S.modal === 'cover') closeCoverPicker();
    uploadCover(g, item.getAsFile()).then(() => { toast('Neues Cover für „' + g.title + '“', 'ok'); loadList(true); })
      .catch(err => toast('Cover-Fehler: ' + err.message, 'err'));
  });

  // ================================================================ Verwalten: Kontextmenü, Import, Löschen, Umbenennen
  let ctxGame = null;
  function openCtx(g, r) {
    ctxGame = g;
    const m = $('#ctx');
    m.hidden = false;
    const w = m.offsetWidth, h = m.offsetHeight;
    let x = r.left, y = r.bottom + 6;
    if (x + w > innerWidth - 8) x = innerWidth - w - 8;
    if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
    m.style.left = x + 'px'; m.style.top = y + 'px';
    S.modal = 'ctx';
  }
  function closeCtx() { $('#ctx').hidden = true; if (S.modal === 'ctx') S.modal = null; }
  document.addEventListener('mousedown', e => {
    if (!$('#ctx').hidden && !e.target.closest('#ctx') && !e.target.closest('.cardmenu')) closeCtx();
  }, true);
  $('#grid').addEventListener('scroll', closeCtx);
  $('#ctx').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const g = ctxGame; closeCtx();
    const a = b.dataset.act;
    if (a === 'cover') openCoverPicker(g);
    else if (a === 'rename') renameGame(g);
    else if (a === 'reveal') fetch('api/reveal?dir=' + P().games + '&name=' + enc(g.files[0])).catch(() => {});
    else if (a === 'delete') deleteGame(g);
  });

  function dialog({ title, text = '', input = null, ok = 'OK', cancel = 'Abbrechen', danger = false }) {
    return new Promise(res => {
      const d = $('#dialog'), inp = $('#dlgInput'), bOk = $('#dlgOk'), bCancel = $('#dlgCancel');
      $('#dlgTitle').textContent = title;
      $('#dlgText').textContent = text; $('#dlgText').hidden = !text;
      inp.hidden = input == null; if (input != null) inp.value = input;
      bOk.textContent = ok; bOk.classList.toggle('danger', danger); bOk.classList.toggle('primary', !danger);
      bCancel.textContent = cancel;
      const prev = S.modal;
      d.hidden = false; S.modal = 'dialog';
      const done = v => { d.hidden = true; S.modal = prev === 'dialog' ? null : prev; cleanup(); res(v); };
      const onOk = () => done(input != null ? inp.value : true);
      const onCancel = () => done(null);
      const onKey = e => {
        if (e.key === 'Enter') { e.preventDefault(); onOk(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
      };
      const onBg = e => { if (e.target === d) onCancel(); };
      function cleanup() {
        bOk.removeEventListener('click', onOk); bCancel.removeEventListener('click', onCancel);
        d.removeEventListener('keydown', onKey); d.removeEventListener('click', onBg);
      }
      bOk.addEventListener('click', onOk); bCancel.addEventListener('click', onCancel);
      d.addEventListener('keydown', onKey); d.addEventListener('click', onBg);
      setTimeout(() => { if (input != null) { inp.focus(); inp.select(); } else bOk.focus(); }, 30);
    });
  }
  function toastAction(msg, label, fn, ms = 8000) {
    const t = $('#toast');
    t.className = 'toast ok'; t.textContent = msg; t.hidden = false;
    const b = document.createElement('button'); b.textContent = label;
    b.addEventListener('click', () => { t.hidden = true; fn(); });
    t.appendChild(b);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  const ownCoverFiles = g => (S.list.cover || []).filter(c => norm(splitExt(c.name)[0]) === norm(g.key));
  const keyShared = g => S.games.some(x => x !== g && norm(x.key) === norm(g.key));

  async function deleteGame(g) {
    const n = g.files.length;
    const ok = await dialog({
      title: '„' + g.title + '“ löschen?',
      text: (n > 1 ? `Die ${n} Disk-Dateien werden` : 'Die Datei wird') + ' endgültig aus diesem Browser gelöscht.',
      ok: 'Löschen', danger: true
    });
    if (!ok) return;
    const moved = [];
    try {
      for (const f of g.files) {
        const r = await fetch('api/trash?dir=' + P().games + '&name=' + enc(f), { method: 'POST' });
        if (!r.ok) throw new Error(await r.text());
        moved.push({ dir: P().games, name: await r.text(), orig: f });
      }
      if (!keyShared(g)) for (const c of ownCoverFiles(g)) {
        const r = await fetch('api/trash?dir=' + P().cover + '&name=' + enc(c.name), { method: 'POST' });
        if (r.ok) moved.push({ dir: P().cover, name: await r.text(), orig: c.name });
      }
    } catch (e) { toast('Löschen fehlgeschlagen: ' + e.message, 'err', 6000); }
    await loadList(true);
    if (!moved.length) return;
    // Kurz „Rückgängig“ anbieten, danach endgültig weg
    const purge = setTimeout(() => {
      for (const m of moved) fetch(`api/purge?dir=${m.dir}&name=${enc(m.name)}`, { method: 'POST' }).catch(() => {});
    }, 9000);
    toastAction('„' + g.title + '“ gelöscht', 'Rückgängig', async () => {
      clearTimeout(purge);
      for (const m of moved) await fetch(`api/untrash?dir=${m.dir}&name=${enc(m.name)}&to=${enc(m.orig)}`, { method: 'POST' });
      await loadList(true);
      toast('„' + g.title + '“ ist wieder da', 'ok');
    }, 8500);
  }

  async function renameGame(g) {
    const nv = await dialog({ title: 'Umbenennen', text: 'Neuer Name – wird auch als Dateiname verwendet:', input: g.key.replace(/_/g, ' '), ok: 'Umbenennen' });
    if (nv == null) return;
    const newKey = nv.trim().replace(/[\/\\:]/g, '-').replace(/^\.+/, '');
    if (!newKey || newKey === g.key) return;
    try {
      for (const f of g.files) {
        const [base, ext] = splitExt(f);
        const rest = base.startsWith(g.key) ? base.slice(g.key.length) : '';
        const to = newKey + rest + '.' + ext;
        const r = await fetch(`api/rename?dir=${P().games}&from=${enc(f)}&to=${enc(to)}`, { method: 'POST' });
        if (!r.ok) throw new Error(await r.text());
      }
      if (!keyShared(g)) for (const c of ownCoverFiles(g)) {
        await fetch(`api/rename?dir=${P().cover}&from=${enc(c.name)}&to=${enc(newKey + '.' + splitExt(c.name)[1])}`, { method: 'POST' });
      }
      const port = LS.get(lk('port.' + g.key), null); if (port) LS.set(lk('port.' + newKey), port);
      const mdl = LS.get(lk('model.' + g.key), null); if (mdl) LS.set(lk('model.' + newKey), mdl);
      const rec = LS.get(lk('recent'), {}); if (rec[g.key]) { rec[newKey] = rec[g.key]; LS.set(lk('recent'), rec); }
      const ac = LS.get(lk('autoCovers'), {}); if (ac[norm(g.key)]) { ac[norm(newKey)] = 1; LS.set(lk('autoCovers'), ac); }
      await loadList(true);
      const i = S.view.findIndex(x => x.key === newKey); if (i >= 0) select(i);
      toast('Umbenannt in „' + cleanTitle(newKey).title + '“', 'ok');
    } catch (e) { toast('Umbenennen fehlgeschlagen: ' + e.message, 'err', 6000); await loadList(true); }
  }

  // Import per Dateiauswahl
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#btnImportEmpty').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) importAny(files);
  });

  // ================================================================ Cover-Suche im Internet (libretro-thumbnails)
  const coverIdxs = {};
  let coverIdx = null;
  const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'der', 'die', 'das', 'und', 'c64', 'cbm', 'amiga']);
  const ROMAN = { ii: '2', iii: '3', iv: '4' };
  const tokens = s => fold(s).replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean).map(w => ROMAN[w] || w).filter(w => !STOP.has(w));
  async function loadCoverIndex() {
    if (coverIdxs[S.platform]) return (coverIdx = coverIdxs[S.platform]);
    const plat = S.platform;
    const j = await (await fetch(P().coverIndex)).json();
    const prep = (names, dir) => names.map(n => {
      let main = n.replace(/\s*[\(\[].*$/, '');
      const tags = (n.slice(main.length).match(/[\(\[][^\)\]]*[\)\]]/g) || []).map(x => x.slice(1, -1));
      const m = main.match(/^(.*),\s*(The|A|An|Der|Die|Das)$/i); if (m) main = m[2] + ' ' + m[1];
      const bad = tags.some(t => /^b-|compilation|demo|beta|proto/i.test(t));
      const eu = tags.some(t => /usa, europe/i.test(t)) ? 0 : tags.some(t => /europe/i.test(t)) ? 1 : 2;
      return { name: n, main, w: tokens(main), tags, bad, eu, url: j.base + dir + encodeURIComponent(n) + '.png' };
    });
    coverIdxs[plat] = { box: prep(j.box, 'Named_Boxarts/'), title: prep(j.title, 'Named_Titles/') };
    if (S.platform === plat) coverIdx = coverIdxs[plat];
    return coverIdxs[plat];
  }
  function scoreEntry(q, e) {
    if (!q.length || !e.w.length) return 0;
    const cs = new Set(e.w);
    let hitC = 0; for (const w of cs) if (q.includes(w)) hitC++;
    let hitQ = 0; for (const w of q) if (cs.has(w) || (w.length >= 3 && e.w.some(c => c.startsWith(w)))) hitQ++;
    const fc = hitC / cs.size, fq = hitQ / q.length;
    let sc = fc * 0.6 + fq * 0.4;
    if (fc === 1 && fq === 1) sc += 0.5;
    return { sc: sc - (e.bad ? 0.04 : 0) - e.eu * 0.01 - e.tags.length * 0.005, fc, fq, n: cs.size };
  }
  function searchCovers(query, kind, limit = 36) {
    const q = tokens(query);
    const out = [];
    for (const e of coverIdx[kind]) { const r = scoreEntry(q, e); if (r && r.sc > 0.35) out.push({ e, r }); }
    out.sort((a, b) => b.r.sc - a.r.sc);
    return out.slice(0, limit);
  }
  function bestCover(g) {
    const q = tokens(g.title);
    for (const kind of ['box', 'title']) {
      const top = searchCovers(g.title, kind, 1)[0];
      if (top && top.r.fc === 1 && top.r.fq >= 0.5 && (top.r.n >= 2 || q.length === 1)) return top.e;
    }
    return null;
  }

  const cp = { g: null, kind: 'box' };
  async function openCoverPicker(g) {
    cp.g = g;
    $('#cpTitle').textContent = 'Cover für „' + g.title + '“';
    $('#cpQ').value = g.title;
    $('#cpRemove').hidden = !g.cover;
    $('#coverpick').hidden = false; S.modal = 'cover';
    $('#cpGrid').innerHTML = '<div class="cp-empty">Lade Cover-Verzeichnis …</div>';
    try { await loadCoverIndex(); } catch (e) { $('#cpGrid').innerHTML = '<div class="cp-empty">Das Cover-Verzeichnis fehlt.</div>'; return; }
    renderCoverResults();
    setTimeout(() => $('#cpQ').focus(), 30);
  }
  function closeCoverPicker() { $('#coverpick').hidden = true; if (S.modal === 'cover') S.modal = null; }
  function renderCoverResults() {
    const res = searchCovers($('#cpQ').value, cp.kind);
    const grid = $('#cpGrid');
    grid.innerHTML = '';
    if (!res.length) {
      grid.innerHTML = '<div class="cp-empty">Nichts gefunden. Versuch einen kürzeren Namen (z.&nbsp;B. ohne Cracker-Kürzel) –<br>oder „Im Web suchen“ und das Bild hier hineinziehen.</div>';
      return;
    }
    for (const { e } of res) {
      const b = document.createElement('button');
      b.className = 'cp-item'; b.type = 'button'; b.title = e.name;
      b.innerHTML = `<div class="cp-thumb"><span class="ph">lädt …</span><img loading="lazy" alt="" src="${esc(e.url)}"></div><div class="cp-name">${esc(e.name)}</div>`;
      const img = b.querySelector('img');
      img.addEventListener('load', () => { b.querySelector('.ph').remove(); });
      img.addEventListener('error', () => { b.querySelector('.ph').textContent = 'kein Bild'; img.remove(); });
      b.addEventListener('click', async () => {
        b.querySelector('.cp-thumb').style.opacity = .5;
        try {
          await uploadCover(cp.g, null, { url: e.url });
          closeCoverPicker();
          toast('Neues Cover für „' + cp.g.title + '“', 'ok');
          await loadList(true);
        } catch (err) { b.querySelector('.cp-thumb').style.opacity = 1; toast('Download fehlgeschlagen: ' + err.message, 'err', 6000); }
      });
      grid.appendChild(b);
    }
  }
  let cpTimer = 0;
  $('#cpQ').addEventListener('input', () => { clearTimeout(cpTimer); cpTimer = setTimeout(renderCoverResults, 150); });
  $('#cpQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); renderCoverResults(); } });
  for (const b of document.querySelectorAll('#coverpick [data-kind]')) {
    b.addEventListener('click', () => {
      cp.kind = b.dataset.kind;
      document.querySelectorAll('#coverpick [data-kind]').forEach(x => x.classList.toggle('on', x === b));
      renderCoverResults();
    });
  }
  $('#coverpick').addEventListener('click', e => { if (e.target.id === 'coverpick' || e.target.closest('[data-close]')) closeCoverPicker(); });
  $('#cpWeb').addEventListener('click', () => window.open('https://www.google.com/search?tbm=isch&q=' + enc($('#cpQ').value + ' ' + P().label + ' cover'), '_blank'));
  $('#cpFile').addEventListener('click', () => $('#cpFileInput').click());
  $('#cpFileInput').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { await uploadCover(cp.g, f); closeCoverPicker(); toast('Neues Cover für „' + cp.g.title + '“', 'ok'); await loadList(true); }
    catch (err) { toast('Cover-Fehler: ' + err.message, 'err'); }
  });
  $('#cpRemove').addEventListener('click', async () => {
    const g = cp.g; if (!g || !g.cover) return;
    const users = S.games.filter(x => x.cover && x.cover.name === g.cover.name).length;
    const ok = await dialog({ title: 'Cover entfernen?', text: users > 1 ? `Dieses Bild nutzen ${users} Spiele – es verschwindet bei allen.` : 'Das Bild wird gelöscht. Danach kannst du ein neues suchen.', ok: 'Entfernen', danger: true });
    if (!ok) return;
    await fetch('api/delete?dir=' + P().cover + '&name=' + enc(g.cover.name), { method: 'POST' });
    setAutoCover(g.key, false);
    closeCoverPicker(); await loadList(true); toast('Cover entfernt', 'ok');
  });
  const cpBox = $('#cpBox');
  cpBox.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); cpBox.classList.add('drop'); });
  cpBox.addEventListener('dragleave', () => cpBox.classList.remove('drop'));
  cpBox.addEventListener('drop', async e => {
    e.preventDefault(); e.stopPropagation(); cpBox.classList.remove('drop'); $('#drophint').hidden = true;
    const g = cp.g; closeCoverPicker(); await dropCover(g, e.dataTransfer);
  });

  // Alle fehlenden Cover automatisch holen
  let findingCovers = false;
  async function findMissingCovers() {
    if (findingCovers) return;
    findingCovers = true;
    try {
      await loadCoverIndex();
      const auto = LS.get(lk('autoCovers'), {});
      const todo = [], seen = new Set();
      for (const g of S.games) {
        const k = norm(g.key);
        const missing = !g.cover || (auto[norm(splitExt(g.cover.name)[0])] && norm(splitExt(g.cover.name)[0]) === k);
        if (missing && !seen.has(k)) { seen.add(k); todo.push(g); }
      }
      if (!todo.length) { toast('Alle Spiele haben schon ein Cover', 'ok'); return; }
      // Kurze Namen zuerst: ein Cover für „Winter Games“ passt dann auch zu „Winter Games TAC“
      todo.sort((a, b) => a.w.length - b.w.length);
      const have = (S.list.cover || []).filter(c => !auto[norm(splitExt(c.name)[0])]).map(c => ({ name: c.name, mtime: c.mtime }));
      let ok = 0, none = 0, fail = 0, i = 0;
      for (const g of todo) {
        i++;
        if (findCover(g, buildCoverIndex(have))) continue;
        toast(`Suche Cover … ${i} von ${todo.length}`, '', 60000);
        const best = bestCover(g);
        if (!best) { none++; continue; }
        try { await uploadCover(g, null, { url: best.url }); ok++; have.push({ name: g.key + '.png', mtime: Date.now() }); }
        catch (e) { fail++; }
      }
      await loadList(true);
      let msg = ok ? `${ok} Cover gefunden` : 'Keine passenden Cover gefunden';
      if (none) msg += ` · ${none} ohne sicheren Treffer – dort über ⋯ → „Cover suchen“`;
      if (fail) msg += ` · ${fail} Download-Fehler (Internet?)`;
      toast(msg, ok ? 'ok' : '', 8000);
    } catch (e) { toast('Cover-Suche fehlgeschlagen: ' + e.message, 'err'); }
    finally { findingCovers = false; }
  }
  $('#btnCovers').addEventListener('click', findMissingCovers);

  // ================================================================ Tastatur
  document.addEventListener('keydown', e => {
    if (S.modal) {
      if (e.key === 'Escape') {
        if (S.modal === 'ctx') { e.preventDefault(); closeCtx(); }
        else if (S.modal === 'cover') { e.preventDefault(); closeCoverPicker(); }
      }
      return;
    }
    if (!$('#help').hidden) {
      if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); $('#help').hidden = true; }
      return;
    }
    unlockAudio();
    if (S.mode === 'menu' || S.mode === 'boot') menuKey(e);
    else if (S.mode === 'pause') pauseKey(e);
    else if (S.mode === 'game' && e.key === 'Escape') { e.preventDefault(); openPause(); }
  });
  function menuKey(e) {
    const q = $('#q');
    const k = e.key;
    if (k === 'ArrowLeft') { e.preventDefault(); move(-1, 0); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(1, 0); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(0, -1); }
    else if (k === 'ArrowDown') { e.preventDefault(); move(0, 1); }
    else if (k === 'PageDown') { e.preventDefault(); move(0, 3); }
    else if (k === 'PageUp') { e.preventDefault(); move(0, -3); }
    else if (k === 'Home' && document.activeElement !== q) { e.preventDefault(); select(0); }
    else if (k === 'End' && document.activeElement !== q) { e.preventDefault(); select(S.view.length - 1); }
    else if (k === 'Enter') { e.preventDefault(); if (S.view[S.sel]) launch(S.view[S.sel]); }
    else if (k === 'Escape') { if (q.value) { q.value = ''; applyView(); } q.blur(); }
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && (k.length === 1 || k === 'Backspace') && document.activeElement !== q) {
      q.focus();
    }
  }
  function pauseKey(e) {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); if (!e.repeat) closePause(); }
    else if (k === 'ArrowUp') { e.preventDefault(); pauseSelect(pauseSel - 1); }
    else if (k === 'ArrowDown') { e.preventDefault(); pauseSelect(pauseSel + 1); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); pauseAction(pauseItems[pauseSel].id); }
  }
  $('#q').addEventListener('input', () => applyView());

  // ================================================================ Joystick
  const HAT = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
  function readPads() {
    if (!navigator.getGamepads) return [];
    const out = [];
    for (const p of navigator.getGamepads()) {
      if (!p || !p.connected) continue;
      const ax = p.axes || [], bt = p.buttons || [];
      const down = i => bt[i] && (bt[i].pressed || bt[i].value > 0.5);
      let x = 0, y = 0;
      if (ax.length >= 2) {
        if (ax[0] < -0.5) x = -1; else if (ax[0] > 0.5) x = 1;
        if (ax[1] < -0.5) y = -1; else if (ax[1] > 0.5) y = 1;
      }
      const std = p.mapping === 'standard';
      if (std) { if (down(12)) y = -1; if (down(13)) y = 1; if (down(14)) x = -1; if (down(15)) x = 1; }
      else if (ax.length >= 10 && x === 0 && y === 0) {
        const v = ax[9];
        for (let k = 0; k < 8; k++) if (Math.abs(v - (-1 + k * 2 / 7)) < 0.05) { [x, y] = HAT[k]; break; }
      }
      let fire = false, keys = null, menu = false;
      if (std) {
        // A/B und Schultertasten = Feuer, X = Leertaste, Y = F1, Select = RUN/STOP, Start = Menü
        fire = [0, 1, 4, 5, 6, 7].some(down);
        keys = { space: down(2), f1: down(3), stop: down(8) };
        menu = down(9) || down(16);
      } else {
        for (let i = 0; i < Math.min(8, bt.length); i++) if (down(i)) fire = true;
      }
      out.push({ idx: p.index, id: p.id, x, y, fire, menu, keys });
    }
    return out;
  }
  const nav = { dir: '', next: 0, fire: false, menuPrev: false, keysPrev: {} };
  const PAD_KEYS = { space: 'Space', f1: 'F1' };
  function padLoop(now) {
    const pads = readPads();
    // Status-Anzeige
    const chip = $('#padChip');
    if (pads.length) {
      const name = pads[0].id.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Joystick';
      const txt = '🕹 ' + name + (pads.length > 1 ? ' +' + (pads.length - 1) : '');
      if (chip.textContent !== txt) { chip.textContent = txt; chip.classList.add('ok'); }
    } else if (chip.classList.contains('ok')) { chip.textContent = '🕹 kein Joystick'; chip.classList.remove('ok'); }

    if (pads.length !== S.padCount) {
      S.padCount = pads.length;
      if (S.bk && (S.mode === 'game' || S.mode === 'pause')) { S.bk.releaseAll(); S.padSent = []; S.bk.setPort(S.port, !S.padCount); }
    }
    const p = pads[0];
    const menuEdge = !!(p && p.menu) && !nav.menuPrev;
    nav.menuPrev = !!(p && p.menu);
    if (S.mode === 'game') {
      pads.slice(0, 2).forEach((st, i) => forwardPad(i, st, i === 0 ? S.port : (S.port === 2 ? 1 : 2)));
      if (pads.some(q => q.fire)) S.firstInputAt = S.firstInputAt || Date.now();
      if (menuEdge) openPause();
      const k = (p && p.keys) || {};
      if (S.bk) {
        for (const n in PAD_KEYS) if (k[n] && !nav.keysPrev[n]) S.bk.tapKey(PAD_KEYS[n], 160);
        if (k.stop && !nav.keysPrev.stop) S.bk.tapKey(S.platform === 'c64' ? 'runStop' : 'Escape', 160);
      }
      nav.keysPrev = { ...k };
      nav.fire = !!(p && p.fire);
    } else if (p && !S.modal && (S.mode === 'menu' || S.mode === 'pause')) {
      const dir = p.y < 0 ? 'u' : p.y > 0 ? 'd' : p.x < 0 ? 'l' : p.x > 0 ? 'r' : '';
      if (dir && (dir !== nav.dir || now >= nav.next)) {
        nav.next = now + (dir !== nav.dir ? 320 : 110);
        if (S.mode === 'menu') { if (dir === 'u') move(0, -1); if (dir === 'd') move(0, 1); if (dir === 'l') move(-1, 0); if (dir === 'r') move(1, 0); }
        else { if (dir === 'u' || dir === 'l') pauseSelect(pauseSel - 1); else pauseSelect(pauseSel + 1); }
      }
      nav.dir = dir;
      if (p.fire && !nav.fire) {
        if (S.mode === 'menu' && $('#help').hidden && S.view[S.sel]) launch(S.view[S.sel]);
        else if (S.mode === 'pause') pauseAction(pauseItems[pauseSel].id);
      }
      nav.fire = p.fire;
      if (menuEdge && S.mode === 'pause') closePause();
    } else { nav.dir = ''; nav.fire = !!(p && p.fire); }
    requestAnimationFrame(padLoop);
  }
  function forwardPad(i, st, port) {
    const prev = S.padSent[i];
    if (prev && prev.port !== port) { S.bk.joy(prev.port, 'RELEASE_XY'); S.bk.joy(prev.port, 'RELEASE_FIRE'); }
    const p = prev && prev.port === port ? prev : { x: 0, y: 0, fire: false };
    if (p.x !== st.x) S.bk.joy(port, st.x < 0 ? 'PULL_LEFT' : st.x > 0 ? 'PULL_RIGHT' : 'RELEASE_X');
    if (p.y !== st.y) S.bk.joy(port, st.y < 0 ? 'PULL_UP' : st.y > 0 ? 'PULL_DOWN' : 'RELEASE_Y');
    if (p.fire !== st.fire) S.bk.joy(port, st.fire ? 'PRESS_FIRE' : 'RELEASE_FIRE');
    S.padSent[i] = { x: st.x, y: st.y, fire: st.fire, port };
  }

  // ================================================================ Touch-Steuerung (iPad/iPhone)
  // Steuerkreuz oder Joystick, frei verschiebbare Knöpfe, Bildschirm-Tastatur (C64/Amiga)
  // und Maus per Wischen (Amiga). Auswahl pro Spiel, Anordnung/Größe/Sichtbarkeit für alle.
  var T = null;
  const TOUCH_UI = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  const KB = {
    c64: [
      [['←', 0], ['1', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['7', 7], ['8', 8], ['9', 9], ['0', 10], ['+', 11], ['−', 12], ['DEL', 15, 1.3, 'fn']],
      [['CTRL', 17, 1.3, 'mod'], ['Q', 18], ['W', 19], ['E', 20], ['R', 21], ['T', 22], ['Y', 23], ['U', 24], ['I', 25], ['O', 26], ['P', 27], ['@', 28], ['*', 29], ['↑', 30]],
      [['STOP', 33, 1.3, 'fn'], ['A', 35], ['S', 36], ['D', 37], ['F', 38], ['G', 39], ['H', 40], ['J', 41], ['K', 42], ['L', 43], [':', 44], [';', 45], ['=', 46], ['RETURN', 47, 1.9, 'fn']],
      [['SHIFT', 50, 1.7, 'mod'], ['Z', 51], ['X', 52], ['C', 53], ['V', 54], ['B', 55], ['N', 56], ['M', 57], [',', 58], ['.', 59], ['/', 60], ['£', 13], ['HOME', 14, 1.3, 'fn']],
      [['C=', 49, 1.3, 'mod'], ['SPACE', 65, 4.6], ['◀', [50, 63], 1, 'fn'], ['▲', [50, 62], 1, 'fn'], ['▼', 62, 1, 'fn'], ['▶', 63, 1, 'fn'], ['F1', 16, 1, 'fn'], ['F3', 32, 1, 'fn'], ['F5', 48, 1, 'fn'], ['F7', 64, 1, 'fn']]
    ],
    amiga: [
      [['Esc', 'Escape', 1.2, 'fn'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => ['F' + n, 'F' + n, 1, 'fn']), ['Del', 'Delete', 1.1, 'fn'], ['Help', 'Help', 1.2, 'fn']],
      [...'1234567890'.split('').map(d => [d, 'Digit' + d]), ['-', 'Minus'], ['=', 'Equal'], ['⌫', 'Backspace', 1.5, 'fn']],
      [['Tab', 'Tab', 1.4, 'fn'], ...'QWERTYUIOP'.split('').map(c => [c, 'Key' + c]), ['[', 'BracketLeft'], [']', 'BracketRight']],
      [['Ctrl', 'ControlLeft', 1.5, 'mod'], ...'ASDFGHJKL'.split('').map(c => [c, 'Key' + c]), [';', 'Semicolon'], ["'", 'Quote'], ['Return', 'Enter', 1.9, 'fn']],
      [['Shift', 'ShiftLeft', 2, 'mod'], ...'ZXCVBNM'.split('').map(c => [c, 'Key' + c]), [',', 'Comma'], ['.', 'Period'], ['/', 'Slash'], ['▲', 'ArrowUp', 1, 'fn'], ['Shift', 'ShiftRight', 1.3, 'mod']],
      [['Alt', 'AltLeft', 1.3, 'mod'], ['A', 'leftAmiga', 1.3, 'mod amiga'], ['SPACE', 'Space', 6], ['A', 'rightAmiga', 1.3, 'mod amiga'], ['◀', 'ArrowLeft', 1, 'fn'], ['▼', 'ArrowDown', 1, 'fn'], ['▶', 'ArrowRight', 1, 'fn']]
    ]
  };
  const BTN_IDS = ['fire', 'space', 'ret', 'f1', 'stop'];
  const BTN_KEY = { space: { c64: 65, amiga: 'Space' }, ret: { c64: 47, amiga: 'Enter' }, f1: { c64: 16, amiga: 'F1' }, stop: { c64: 33, amiga: 'Escape' } };
  const DEF_POS = { dir: { x: .15, y: .68 }, fire: { x: .9, y: .74 }, space: { x: .76, y: .82 }, ret: { x: .9, y: .46 }, f1: { x: .76, y: .56 }, stop: { x: .62, y: .82 } };
  function loadLayout() {
    const l = LS.get('touchLayout', null) || {};
    return { pos: Object.assign({}, l.pos || {}), size: +l.size || 1, op: +l.op || 0.85 };
  }
  T = {
    pad: true, keys: false, mouse: false, dir: 'dpad', btns: ['fire', 'space'],
    st: { x: 0, y: 0 }, fire: false, latched: new Set(), down: new Map(),
    arrange: false, settings: false, paused: false, lay: loadLayout()
  };
  const isMouse = () => T.mouse && S.platform === 'amiga';
  const saveLayout = () => LS.set('touchLayout', T.lay);

  function loadTouch(g) {
    const p = (LS.get(lk('touch'), {}) || {})[g.key];
    const d = LS.get('touchDefault', null) || {};
    T.keys = p ? !!p.keys : false;
    T.mouse = p ? !!p.mouse && S.platform === 'amiga' : false;
    T.pad = p && 'pad' in p ? !!p.pad : !S.padCount;
    T.dir = (p && p.dir) || d.dir || 'dpad';
    T.btns = ((p && p.btns) || d.btns || ['fire', 'space']).filter(b => BTN_IDS.includes(b));
    T.latched.clear();
  }
  function saveTouch() {
    if (!S.cur) return;
    const all = LS.get(lk('touch'), {}) || {};
    all[S.cur.key] = { keys: T.keys, pad: T.pad, mouse: T.mouse, dir: T.dir, btns: T.btns };
    LS.set(lk('touch'), all);
    LS.set('touchDefault', { dir: T.dir, btns: T.btns });
  }
  function touchPause(on) {
    if (!S.bk) return;
    if (on && !T.paused) { T.paused = true; S.bk.pause(); }
    else if (!on && T.paused) { T.paused = false; if (S.mode === 'game') S.bk.resume(); }
  }
  function touchReset() {
    if (!T) return;
    T.st = { x: 0, y: 0 }; T.fire = false;
    const k = $('#tCtl .tknob'); if (k) k.style.transform = '';
    if (S.bk) {
      for (const d of T.down.values()) { d.ks.forEach(x => S.bk.key(x, false)); d.mods.forEach(m => S.bk.key(m, false)); }
      for (const m of T.latched) S.bk.key(m, false);
      try { S.bk.mouseButton(1, false); S.bk.mouseButton(3, false); } catch (e) {}
      for (const id in BTN_KEY) try { S.bk.key(BTN_KEY[id][S.platform], false); } catch (e) {}
    }
    T.down.clear(); T.latched.clear();
    document.querySelectorAll('#touchUI .down, #tKeys .on, #tCtl .arm.on').forEach(el => el.classList.remove('down', 'on'));
    if (S.padSent && S.padSent.touch) {
      if (S.bk) forwardPad('touch', { x: 0, y: 0, fire: false }, S.padSent.touch.port);
      delete S.padSent.touch;
    }
  }
  function buildKeyboard() {
    const el = $('#tKeys');
    el.innerHTML = '';
    el.dataset.plat = S.platform;
    const rows = KB[S.platform];
    el.style.setProperty('--rows', rows.length);
    for (const row of rows) {
      const r = document.createElement('div'); r.className = 'krow';
      for (const [label, k, w, cls] of row) {
        const b = document.createElement('button');
        b.className = 'key' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.style.flexGrow = w || 1;
        b._k = k; b._mod = !!cls && cls.includes('mod');
        r.appendChild(b);
      }
      el.appendChild(r);
    }
  }
  // Steuerelemente an ihre Plätze setzen (Mittelpunkt als Anteil der Bildschirmgröße)
  function placeControls() {
    const ui = $('#touchUI');
    ui.style.setProperty('--tc-s', T.lay.size);
    ui.style.setProperty('--tc-op', T.lay.op);
    const W = ui.clientWidth || innerWidth, H = ui.clientHeight || innerHeight;
    document.querySelectorAll('#tCtl .ctl').forEach(el => {
      if (el.hidden) return;
      const id = el.dataset.c, p = T.lay.pos[id] || DEF_POS[id];
      const w = el.offsetWidth, h = el.offsetHeight, m = 8;
      const cx = Math.min(W - w / 2 - m, Math.max(w / 2 + m, p.x * W));
      const cy = Math.min(H - h / 2 - m, Math.max(h / 2 + m, p.y * H));
      el.style.left = Math.round(cx - w / 2) + 'px'; el.style.top = Math.round(cy - h / 2) + 'px';
    });
  }
  function applyTouch() {
    if (!T) return;
    const ui = $('#touchUI');
    const on = TOUCH_UI && S.mode === 'game';
    ui.hidden = !on;
    const keys = on && T.keys && !T.arrange;
    $('#game').classList.toggle('kbd', keys);
    if (!on) { T.arrange = false; T.settings = false; $('#tSettings').hidden = true; return; }
    const amiga = S.platform === 'amiga', mouse = isMouse();
    if (keys && $('#tKeys').dataset.plat !== S.platform) buildKeyboard();
    $('#tKeys').hidden = !keys;
    $('#tCtl').hidden = keys || !(T.pad || mouse || T.arrange);
    const dir = $('#tCtl [data-c="dir"]');
    dir.hidden = mouse || !(T.pad || T.arrange);
    dir.classList.toggle('dpad', T.dir !== 'stick');
    dir.classList.toggle('stick', T.dir === 'stick');
    for (const id of BTN_IDS) {
      const b = $('#tCtl [data-c="' + id + '"]');
      b.hidden = !(T.btns.includes(id) || (mouse && (id === 'fire' || id === 'space')));
      b.textContent = mouse && id === 'fire' ? 'L' : mouse && id === 'space' ? 'R'
        : { fire: 'FEUER', space: 'LEER', ret: 'RETURN', f1: 'F1', stop: amiga ? 'ESC' : 'STOP' }[id];
    }
    $('#tMouse').hidden = !mouse || keys || T.arrange;
    ui.classList.toggle('mouse', mouse);
    ui.classList.toggle('arrange', T.arrange);
    $('#tArrange').hidden = !T.arrange;
    $('#tSettings').hidden = !T.settings;
    const tb = s => $('#tTools [data-t="' + s + '"]');
    tb('mouse').hidden = !amiga;
    tb('keys').classList.toggle('on', T.keys);
    tb('pad').classList.toggle('on', T.pad && !mouse);
    tb('mouse').classList.toggle('on', mouse);
    if (keys) requestAnimationFrame(() => $('#game').style.setProperty('--kbh', $('#tKeys').offsetHeight + 'px'));
    requestAnimationFrame(placeControls);
  }
  window.addEventListener('resize', () => { if (T && S.mode === 'game' && TOUCH_UI) applyTouch(); });
  function sendTouchJoy() {
    if (!S.bk || S.mode !== 'game') return;
    forwardPad('touch', { x: T.st.x, y: T.st.y, fire: T.fire }, S.port);
    S.firstInputAt = S.firstInputAt || Date.now();
  }
  // iOS: Gesten (Scrollen, Lupe, Doppeltipp-Zoom) über den Steuerelementen unterdrücken
  $('#touchUI').addEventListener('touchstart', e => {
    if (e.target.closest('.ctl, #tShield, #tMouse, .tkeys')) e.preventDefault();
  }, { passive: false });
  $('#touchUI').addEventListener('contextmenu', e => e.preventDefault());
  $('#tShield').addEventListener('pointerdown', () => unlockAudio());

  // Richtung: Steuerkreuz (Achsen bevorzugt) oder Joystick
  (() => {
    const el = $('#tCtl [data-c="dir"]'), knob = el.querySelector('.tknob');
    let pid = null;
    const set = (x, y) => {
      if (x === T.st.x && y === T.st.y) return;
      T.st = { x, y };
      el.querySelectorAll('.arm').forEach(a => {
        const d = a.dataset.a;
        a.classList.toggle('on', (d === 'u' && y < 0) || (d === 'd' && y > 0) || (d === 'l' && x < 0) || (d === 'r' && x > 0));
      });
      sendTouchJoy();
    };
    const move = e => {
      const r = el.getBoundingClientRect(), R = r.width / 2;
      const dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
      const dist = Math.hypot(dx, dy), stick = T.dir === 'stick';
      if (stick) {
        const f = dist > R * 0.5 ? R * 0.5 / dist : 1;
        knob.style.transform = `translate(calc(-50% + ${dx * f}px), calc(-50% + ${dy * f}px))`;
      }
      if (dist < R * (stick ? 0.2 : 0.14)) return set(0, 0);
      // Achsen bekommen beim Steuerkreuz 60°, Diagonalen 30° – so rutscht man nicht versehentlich schräg
      const deg = Math.atan2(dy, dx) * 180 / Math.PI;
      const axis = Math.round(deg / 90) * 90;
      if (Math.abs(deg - axis) <= (stick ? 22.5 : 30)) {
        const n = ((axis % 360) + 360) % 360;
        set(n === 0 ? 1 : n === 180 ? -1 : 0, n === 90 ? 1 : n === 270 ? -1 : 0);
      } else set(dx > 0 ? 1 : -1, dy > 0 ? 1 : -1);
    };
    el.addEventListener('pointerdown', e => {
      if (T.arrange) return;
      e.preventDefault(); unlockAudio();
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      pid = e.pointerId; el.classList.add('down'); move(e);
    });
    el.addEventListener('pointermove', e => { if (e.pointerId === pid) move(e); });
    const end = e => {
      if (e.pointerId !== pid) return;
      pid = null; el.classList.remove('down'); knob.style.transform = '';
      set(0, 0);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  })();
  // Knöpfe: Feuer, Leertaste, Return, F1, Stop/Esc (im Maus-Modus: Feuer = L, Leertaste = R)
  document.querySelectorAll('#tCtl .tbtn').forEach(b => {
    const id = b.dataset.c;
    let pid = null, t0 = 0, mouseHeld = false;
    const act = down => {
      if (!S.bk) return;
      if (id === 'fire' && (mouseHeld || (down && isMouse()))) { mouseHeld = down; S.bk.mouseButton(1, down); return; }
      if (id === 'space' && (mouseHeld || (down && isMouse()))) { mouseHeld = down; S.bk.mouseButton(3, down); return; }
      if (id === 'fire') { T.fire = down; sendTouchJoy(); return; }
      S.bk.key(BTN_KEY[id][S.platform], down);
    };
    b.addEventListener('pointerdown', e => {
      if (T.arrange) return;
      e.preventDefault(); unlockAudio();
      try { b.setPointerCapture(e.pointerId); } catch (_) {}
      pid = e.pointerId; t0 = performance.now(); b.classList.add('down'); act(true);
    });
    const end = e => {
      if (e.pointerId !== pid) return;
      pid = null; b.classList.remove('down');
      const held = performance.now() - t0;
      if (held < 70) setTimeout(() => act(false), 70 - held); else act(false);
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
  });
  // Anordnen: Steuerelemente mit dem Finger verschieben
  (() => {
    let drag = null;
    const ctl = $('#tCtl');
    ctl.addEventListener('pointerdown', e => {
      if (!T.arrange) return;
      const el = e.target.closest('.ctl'); if (!el) return;
      e.preventDefault(); e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      const r = el.getBoundingClientRect();
      drag = { el, id: el.dataset.c, pid: e.pointerId, ox: e.clientX - (r.left + r.width / 2), oy: e.clientY - (r.top + r.height / 2) };
      el.classList.add('dragging');
    }, true);
    ctl.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.pid) return;
      const ui = $('#touchUI'), W = ui.clientWidth || innerWidth, H = ui.clientHeight || innerHeight;
      T.lay.pos[drag.id] = { x: (e.clientX - drag.ox) / W, y: (e.clientY - drag.oy) / H };
      placeControls();
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.pid) return;
      drag.el.classList.remove('dragging'); drag = null; saveLayout();
    };
    ctl.addEventListener('pointerup', end);
    ctl.addEventListener('pointercancel', end);
    $('#tArrDone').addEventListener('click', () => { T.arrange = false; touchPause(false); applyTouch(); });
    $('#tArrReset').addEventListener('click', () => { T.lay.pos = {}; saveLayout(); placeControls(); });
  })();
  // Einstellungen
  function syncSettings() {
    document.querySelectorAll('#tSetDir button').forEach(b => b.classList.toggle('on', b.dataset.v === (T.dir === 'stick' ? 'stick' : 'dpad')));
    document.querySelectorAll('#tSetBtns button').forEach(b => b.classList.toggle('on', T.btns.includes(b.dataset.v)));
    $('#tSetBtns [data-v="stop"]').textContent = S.platform === 'c64' ? 'Stop' : 'Esc';
    $('#tSetSize').value = T.lay.size;
    $('#tSetOp').value = T.lay.op;
  }
  function openTouchSettings() {
    touchReset(); touchPause(true);
    T.settings = true; syncSettings(); applyTouch();
  }
  $('#tSetDir').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    T.dir = b.dataset.v; if (!T.pad) T.pad = true;
    saveTouch(); syncSettings(); applyTouch();
  });
  $('#tSetBtns').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const v = b.dataset.v;
    T.btns = T.btns.includes(v) ? T.btns.filter(x => x !== v) : BTN_IDS.filter(x => x === v || T.btns.includes(x));
    saveTouch(); syncSettings(); applyTouch();
  });
  $('#tSetSize').addEventListener('input', e => { T.lay.size = +e.target.value; saveLayout(); placeControls(); });
  $('#tSetOp').addEventListener('input', e => { T.lay.op = +e.target.value; saveLayout(); placeControls(); });
  $('#tSetArrange').addEventListener('click', () => { T.settings = false; T.arrange = true; applyTouch(); });
  $('#tSetDone').addEventListener('click', () => { T.settings = false; touchPause(false); applyTouch(); });
  $('#tSettings').addEventListener('click', e => { if (e.target === $('#tSettings')) $('#tSetDone').click(); });
  // Maus: wischen = bewegen, tippen = Klick, zwei Finger = rechte Taste, halten = ziehen
  (() => {
    const ml = $('#tMouse'), pts = new Map();
    let timer = null, moved = false, multi = false, holding = false, t0 = 0;
    ml.addEventListener('pointerdown', e => {
      e.preventDefault(); unlockAudio();
      try { ml.setPointerCapture(e.pointerId); } catch (_) {}
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, path: 0 });
      if (pts.size === 1) {
        moved = false; multi = false; holding = false; t0 = performance.now();
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!moved && pts.size === 1 && S.bk) { holding = true; S.bk.mouseButton(1, true); ml.classList.add('drag'); }
        }, 450);
      } else multi = true;
    });
    ml.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY; p.path += Math.abs(dx) + Math.abs(dy);
      if (p.path > 8) moved = true;
      if (pts.size === 1 && S.bk && (dx || dy)) S.bk.mouseMove(Math.round(dx * 2), Math.round(dy * 2));
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size) return;
      clearTimeout(timer);
      if (!S.bk) return;
      if (holding) { S.bk.mouseButton(1, false); ml.classList.remove('drag'); }
      else if (!moved && performance.now() - t0 < 350) {
        const b = multi ? 3 : 1;
        S.bk.mouseButton(b, true); setTimeout(() => S.bk && S.bk.mouseButton(b, false), 90);
      }
    };
    ml.addEventListener('pointerup', end);
    ml.addEventListener('pointercancel', end);
  })();
  // Bildschirm-Tastatur
  (() => {
    const kb = $('#tKeys');
    const markMods = () => kb.querySelectorAll('.key.mod').forEach(b => b.classList.toggle('on', T.latched.has(b._k)));
    kb.addEventListener('pointerdown', e => {
      const b = e.target.closest('.key'); if (!b || !S.bk) return;
      e.preventDefault(); unlockAudio();
      if (b._mod) {
        if (T.latched.has(b._k)) T.latched.delete(b._k); else T.latched.add(b._k);
        markMods(); return;
      }
      try { b.setPointerCapture(e.pointerId); } catch (_) {}
      const ks = [].concat(b._k), mods = [...T.latched];
      mods.forEach(m => S.bk.key(m, true));
      ks.forEach(k => S.bk.key(k, true));
      b.classList.add('down');
      T.down.set(e.pointerId, { b, ks, mods, t: performance.now() });
    });
    const end = e => {
      const d = T.down.get(e.pointerId); if (!d) return;
      T.down.delete(e.pointerId);
      const release = () => {
        if (S.bk) { d.ks.slice().reverse().forEach(k => S.bk.key(k, false)); d.mods.forEach(m => S.bk.key(m, false)); }
        d.b.classList.remove('down');
      };
      const held = performance.now() - d.t;
      if (held < 80) setTimeout(release, 80 - held); else release();
      if (d.mods.length) { d.mods.forEach(m => T.latched.delete(m)); markMods(); }
    };
    kb.addEventListener('pointerup', end);
    kb.addEventListener('pointercancel', end);
  })();
  $('#tTools').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const t = b.dataset.t;
    if (t === 'menu') { openPause(); return; }
    if (t === 'set') { openTouchSettings(); return; }
    touchReset();
    if (t === 'keys') T.keys = !T.keys;
    if (t === 'pad') { T.pad = !(T.pad && !isMouse()); if (T.pad) T.mouse = false; }
    if (t === 'mouse') { T.mouse = !T.mouse; if (T.mouse) T.pad = false; }
    saveTouch(); applyTouch();
  });

  // ================================================================ Sonstiges
  function toggleFull() {
    const d = document, el = d.documentElement;
    if (!(d.fullscreenElement || d.webkitFullscreenElement)) {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) Promise.resolve(req.call(el)).then(() => {
        try { navigator.keyboard && navigator.keyboard.lock && navigator.keyboard.lock(['Escape']); } catch (e) {}
      }).catch(() => {});
    } else {
      const ex = d.exitFullscreen || d.webkitExitFullscreen; if (ex) ex.call(d);
    }
  }
  $('#btnFull').addEventListener('click', toggleFull);
  $('#btnHelp').addEventListener('click', () => { $('#help').hidden = false; });
  $('#helpClose').addEventListener('click', () => { $('#help').hidden = true; });
  ($('#btnQuit') || document.createElement('i')).addEventListener('click', () => {
    fetch('api/quit').catch(() => {});
    document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;font-family:sans-serif;color:#9a9fd0;background:#0d0f1e">Brotkasten ist beendet. Du kannst das Fenster schließen.</div>';
  });
  $('#help').addEventListener('click', e => { if (e.target.id === 'help') $('#help').hidden = true; });
  function setSort(s) {
    S.sort = s; LS.set('sort', s);
    $('#sortAz').classList.toggle('on', s === 'az'); $('#sortRecent').classList.toggle('on', s === 'recent');
    applyView(S.view[S.sel] && S.view[S.sel].key);
  }
  $('#sortAz').addEventListener('click', () => setSort('az'));
  $('#sortRecent').addEventListener('click', () => setSort('recent'));
  document.addEventListener('mousedown', unlockAudio);
  document.addEventListener('touchend', unlockAudio, { passive: true });
  // iPhone kann kein Vollbild für Webseiten – dann den Knopf weglassen
  if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
    $('#btnFull').hidden = true;
    const gf = document.querySelector('#gamebar [data-act="fullscreen"]'); if (gf) gf.hidden = true;
  }
  window.addEventListener('focus', () => { if (S.mode === 'menu') loadList(false).catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.mode === 'menu') loadList(false).catch(() => {}); });

  // Für Tests und Fehlersuche
  window.Brotkasten = { S, EMU, switchPlatform, launch, backToMenu, openPause, closePause, captureFrame, loadList, nextDisk, togglePort, openCoverPicker, findMissingCovers, deleteGame, renameGame, loadCoverIndex, searchCovers, bestCover };

  // ================================================================ Plattform wechseln (C64 / Amiga)
  function updatePlatformUI() {
    document.body.dataset.platform = S.platform;
    document.querySelectorAll('#platSeg [data-plat]').forEach(b => b.classList.toggle('on', b.dataset.plat === S.platform));
    $('#emptyFormats').textContent = P().formats;
    $('#q').placeholder = P().label + '-Spiel suchen …';
  }
  async function switchPlatform(np) {
    if (np === S.platform || !PLAT[np] || (S.mode !== 'menu' && S.mode !== 'boot')) return;
    for (const k of LIST_KEYS) PL[S.platform][k] = S[k];
    S.platform = np; LS.set('platform', np);
    for (const k of LIST_KEYS) S[k] = PL[np][k];
    coverIdx = coverIdxs[np] || null;
    $('#q').value = '';
    updatePlatformUI();
    applyView();
    updateBanner();
    try { await loadList(true); } catch (e) {}
    bootEmu(np);
  }
  document.querySelectorAll('#platSeg [data-plat]').forEach(b => b.addEventListener('click', () => switchPlatform(b.dataset.plat)));

  // ================================================================ Start
  (async function init() {
    setSort(S.sort);
    updatePlatformUI();
    // Läuft der passende Server? (Nach einem Update kann noch der alte laufen.)
    try {
      const v = await (await fetch('api/ping', { cache: 'no-store' })).text();
      if (v.trim() !== 'c64-launcher 4') {
        S.versionWarning = 'Hier läuft noch der Server einer älteren Version – manches geht damit nicht. ' +
          '<button class="linkbtn" id="btnOldQuit">Alten Server beenden</button> und danach <b>Start.command</b> noch einmal doppelklicken.';
        updateBanner();
      }
    } catch (e) {}
    try { await loadList(true); }
    catch (e) {
      const b = $('#banner'); b.className = 'banner err'; b.hidden = false;
      b.textContent = 'Der Speicher dieses Browsers lässt sich nicht öffnen. In einem privaten Fenster klappt das oft nicht – bitte ein normales Fenster nehmen.';
    }
    setMode('menu');
    requestAnimationFrame(padLoop);
    bootEmu(S.platform);
  })();
})();
