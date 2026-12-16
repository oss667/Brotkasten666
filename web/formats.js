/* Brotkasten – Formatwandler
 * D81 -> D64, P00 -> PRG, SID -> startbares PRG
 * Läuft im Browser und (für Tests) in Node.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- D64/D81 Basis
  const D64_SPT = t => (t <= 17 ? 21 : t <= 24 ? 19 : t <= 30 ? 18 : 17);
  function d64Offset(t, s) {
    let off = 0;
    for (let i = 1; i < t; i++) off += D64_SPT(i);
    return (off + s) * 256;
  }
  const d81Offset = (t, s) => ((t - 1) * 40 + s) * 256;

  function readChain(img, offFn, t, s, maxTracks) {
    const out = [];
    const seen = new Set();
    while (t !== 0) {
      const key = t * 256 + s;
      if (seen.has(key) || t > maxTracks) throw new Error('Defekte Dateikette');
      seen.add(key);
      const o = offFn(t, s);
      if (o + 256 > img.length) throw new Error('Block außerhalb des Images');
      const nt = img[o], ns = img[o + 1];
      if (nt === 0) {
        const last = Math.max(1, ns);
        for (let i = 2; i <= last && i < 256; i++) out.push(img[o + i]);
      } else {
        for (let i = 2; i < 256; i++) out.push(img[o + i]);
      }
      t = nt; s = ns;
    }
    return Uint8Array.from(out);
  }

  /** Dateien aus einem D81-Image lesen */
  function readD81(img) {
    if (img.length < 819200) throw new Error('Kein D81-Image');
    const hdr = d81Offset(40, 0);
    const name = img.slice(hdr + 4, hdr + 20);
    const id = img.slice(hdr + 0x16, hdr + 0x18);
    let t = img[hdr], s = img[hdr + 1];
    if (t !== 40) { t = 40; s = 3; }
    const files = [];
    const seen = new Set();
    while (t !== 0 && !seen.has(t * 256 + s)) {
      seen.add(t * 256 + s);
      const o = d81Offset(t, s);
      for (let i = 0; i < 8; i++) {
        const e = o + i * 32;
        const type = img[e + 2];
        const kind = type & 7;
        if (!(type & 0x80)) continue;            // gelöscht / ungeschlossen
        if (kind < 1 || kind > 3) continue;      // nur SEQ, PRG, USR
        const fname = img.slice(e + 5, e + 21);
        const data = readChain(img, d81Offset, img[e + 3], img[e + 4], 80);
        files.push({ type, name: fname, data });
      }
      t = img[o]; s = img[o + 1];
    }
    return { name, id, files };
  }

  /** Neues D64-Image aus Dateien bauen */
  function buildD64(diskName, diskId, files) {
    const img = new Uint8Array(174848);
    const used = [];
    for (let t = 1; t <= 35; t++) used[t] = new Array(D64_SPT(t)).fill(false);
    // Spur 18 ist für BAM + Verzeichnis reserviert
    const trackOrder = [];
    for (let t = 17; t >= 1; t--) trackOrder.push(t);
    for (let t = 19; t <= 35; t++) trackOrder.push(t);

    const totalBlocks = files.reduce((n, f) => n + Math.max(1, Math.ceil(f.data.length / 254)), 0);
    if (totalBlocks > 664) throw new Error(`Zu groß für eine D64 (${totalBlocks} von 664 Blöcken)`);
    if (files.length > 144) throw new Error('Zu viele Dateien für eine D64');

    let ti = 0, sec = 0;
    function alloc() {
      while (ti < trackOrder.length) {
        const t = trackOrder[ti];
        const spt = D64_SPT(t);
        for (let k = 0; k < spt; k++) {
          const s = (sec + k) % spt;
          if (!used[t][s]) { used[t][s] = true; sec = (s + 10) % spt; return [t, s]; }
        }
        ti++; sec = 0;
      }
      throw new Error('D64 voll');
    }

    const entries = [];
    for (const f of files) {
      const nBlocks = Math.max(1, Math.ceil(f.data.length / 254));
      const blocks = [];
      for (let i = 0; i < nBlocks; i++) blocks.push(alloc());
      for (let i = 0; i < nBlocks; i++) {
        const [t, s] = blocks[i];
        const o = d64Offset(t, s);
        const chunk = f.data.subarray(i * 254, i * 254 + 254);
        if (i < nBlocks - 1) { img[o] = blocks[i + 1][0]; img[o + 1] = blocks[i + 1][1]; }
        else { img[o] = 0; img[o + 1] = chunk.length + 1; }
        img.set(chunk, o + 2);
      }
      entries.push({ type: f.type, name: f.name, t: blocks[0][0], s: blocks[0][1], blocks: nBlocks });
    }

    // Verzeichnis auf Spur 18 (Interleave 3)
    const dirSecs = [];
    const nDir = Math.max(1, Math.ceil(entries.length / 8));
    let ds = 1;
    used[18][0] = true;
    for (let i = 0; i < nDir; i++) {
      while (used[18][ds]) ds = (ds + 1) % 19;
      used[18][ds] = true; dirSecs.push(ds); ds = (ds + 3) % 19;
    }
    for (let i = 0; i < nDir; i++) {
      const o = d64Offset(18, dirSecs[i]);
      if (i < nDir - 1) { img[o] = 18; img[o + 1] = dirSecs[i + 1]; } else { img[o] = 0; img[o + 1] = 0xff; }
      for (let j = 0; j < 8; j++) {
        const en = entries[i * 8 + j];
        if (!en) break;
        const e = o + j * 32;
        img[e + 2] = en.type; img[e + 3] = en.t; img[e + 4] = en.s;
        for (let k = 0; k < 16; k++) img[e + 5 + k] = k < en.name.length ? en.name[k] : 0xa0;
        img[e + 30] = en.blocks & 0xff; img[e + 31] = en.blocks >> 8;
      }
    }

    // BAM
    const b = d64Offset(18, 0);
    img[b] = 18; img[b + 1] = dirSecs[0]; img[b + 2] = 0x41; img[b + 3] = 0;
    for (let t = 1; t <= 35; t++) {
      const spt = D64_SPT(t);
      let free = 0, bits = 0;
      for (let s = 0; s < spt; s++) if (!used[t][s]) { free++; bits |= 1 << s; }
      const o = b + 4 * t;
      img[o] = free; img[o + 1] = bits & 0xff; img[o + 2] = (bits >> 8) & 0xff; img[o + 3] = (bits >> 16) & 0xff;
    }
    for (let k = 0; k < 16; k++) img[b + 0x90 + k] = k < diskName.length ? diskName[k] : 0xa0;
    img[b + 0xa0] = 0xa0; img[b + 0xa1] = 0xa0;
    img[b + 0xa2] = diskId[0] || 0x30; img[b + 0xa3] = diskId[1] || 0x30;
    img[b + 0xa4] = 0xa0; img[b + 0xa5] = 0x32; img[b + 0xa6] = 0x41;
    for (let k = 0xa7; k <= 0xaa; k++) img[b + k] = 0xa0;
    return img;
  }

  /** Erste PRG-Datei einer D64 (die lädt LOAD"*",8,1): Ladeadresse und Länge */
  function d64FirstFile(img) {
    try {
      if (img.length < 174848) return null;
      const bam = d64Offset(18, 0);
      let t = img[bam] || 18, s = img[bam + 1] || 1;
      const seen = new Set();
      while (t !== 0 && t <= 40 && !seen.has(t * 256 + s)) {
        seen.add(t * 256 + s);
        const o = d64Offset(t, s);
        for (let i = 0; i < 8; i++) {
          const e = o + i * 32, type = img[e + 2];
          if (!(type & 0x80) || (type & 7) !== 2) continue;
          const data = readChain(img, d64Offset, img[e + 3], img[e + 4], 40);
          if (data.length < 3) return null;
          return { load: data[0] | (data[1] << 8), len: data.length - 2, blocks: img[e + 30] | (img[e + 31] << 8) };
        }
        t = img[o]; s = img[o + 1];
      }
    } catch (e) {}
    return null;
  }

  function d81ToD64(img) {
    const d = readD81(img);
    if (!d.files.length) throw new Error('Keine Dateien auf der D81 gefunden');
    return buildD64(d.name, d.id, d.files);
  }

  // ---------------------------------------------------------------- P00
  function p00ToPrg(bytes) {
    const magic = String.fromCharCode.apply(null, bytes.subarray(0, 7));
    if (magic !== 'C64File') throw new Error('Keine gültige P00-Datei');
    return bytes.slice(26);
  }

  // ---------------------------------------------------------------- SID -> PRG
  /* Baut aus einer PSID/RSID-Datei ein startbares C64-Programm:
   * BASIC-Zeile "SYS", Infobildschirm (Titel/Autor/Jahr), Kopierroutine,
   * Abspieltreiber im Kassettenpuffer ($0334). Feuerknopf/Leertaste = nächster Song. */
  function parseSid(bytes) {
    const magic = String.fromCharCode.apply(null, bytes.subarray(0, 4));
    if (magic !== 'PSID' && magic !== 'RSID') throw new Error('Keine SID-Datei');
    const w = o => (bytes[o] << 8) | bytes[o + 1];
    const str = (o) => {
      let s = '';
      for (let i = 0; i < 32 && bytes[o + i]; i++) s += String.fromCharCode(bytes[o + i]);
      return s;
    };
    const version = w(4), dataOffset = w(6);
    let load = w(8);
    const init = w(10), play = w(12), songs = w(14) || 1, start = w(16) || 1;
    const speed = ((bytes[18] << 24) | (bytes[19] << 16) | (bytes[20] << 8) | bytes[21]) >>> 0;
    const flags = version >= 2 ? w(0x76) : 0;
    let data = bytes.subarray(dataOffset);
    if (load === 0) { load = data[0] | (data[1] << 8); data = data.subarray(2); }
    return {
      rsid: magic === 'RSID', version, load, init: init || load, play, songs, start, speed, flags,
      basic: !!(flags & 2), name: str(0x16), author: str(0x36).replace('<?>', ''), released: str(0x56).replace('<?>', ''), data
    };
  }

  function petscii(s) {
    const out = [];
    for (const ch of s.normalize('NFKD').replace(/[̀-ͯ]/g, '')) {
      let c = ch.charCodeAt(0);
      if (c >= 97 && c <= 122) c -= 32;          // klein -> groß (Großschrift-Zeichensatz)
      else if (c < 32 || c > 93) c = 0x2e;       // unbekannt -> Punkt
      out.push(c);
    }
    return out;
  }

  /* Mini-Assembler mit Labels (zwei Durchläufe über Fixups) */
  function Asm(base) {
    this.base = base; this.b = []; this.labels = {}; this.fix = [];
  }
  Asm.prototype = {
    pc() { return this.base + this.b.length; },
    label(n) { this.labels[n] = this.pc(); return this; },
    byte(...v) { this.b.push(...v.map(x => x & 0xff)); return this; },
    abs(op, a) { this.b.push(op); this.ref(a, 'w'); return this; },
    imm(op, v) { this.b.push(op); this.ref(v, 'b'); return this; },
    rel(op, n) { this.b.push(op); this.fix.push([this.b.length, n, 'r']); this.b.push(0); return this; },
    ref(a, kind) {
      if (typeof a === 'number') { if (kind === 'w') this.b.push(a & 0xff, (a >> 8) & 0xff); else this.b.push(a & 0xff); }
      else { this.fix.push([this.b.length, a, kind]); if (kind === 'w') this.b.push(0, 0); else this.b.push(0); }
    },
    resolve(ext) {
      const L = Object.assign({}, ext || {}, this.labels);
      for (const [pos, name, kind] of this.fix) {
        let n = name, part = null;
        if (n.startsWith('<') || n.startsWith('>')) { part = n[0]; n = n.slice(1); }
        if (!(n in L)) throw new Error('Label fehlt: ' + n);
        let v = L[n];
        if (kind === 'r') {
          const d = v - (this.base + pos + 1);
          if (d < -128 || d > 127) throw new Error('Sprung zu weit: ' + n);
          this.b[pos] = d & 0xff;
        } else if (kind === 'w') { this.b[pos] = v & 0xff; this.b[pos + 1] = (v >> 8) & 0xff; }
        else { this.b[pos] = part === '>' ? (v >> 8) & 0xff : v & 0xff; }
      }
      return this.b;
    }
  };

  /* Baut aus einer PSID/RSID-Datei ein startbares C64-Programm:
   * BASIC-Zeile "10 SYS2061", Infobildschirm (Titel/Autor/Jahr),
   * kleiner Abspieltreiber im Kassettenpuffer ($0334).
   * Feuerknopf oder Leertaste = nächster Song. */
  function sidToPrg(bytes) {
    const sid = parseSid(bytes);
    if (sid.basic) throw new Error('BASIC-SIDs werden nicht unterstützt');
    const len = sid.data.length;
    const tStart = sid.load, tEnd = sid.load + len;           // Ende exklusiv
    if (tEnd > 0x10000) throw new Error('SID-Daten passen nicht in den Speicher');
    const overlap = (a1, a2, b1, b2) => a1 < b2 && a2 > b1;
    const bankFor = a => (a < 0xa000 ? 0x37 : a < 0xd000 ? 0x36 : a >= 0xe000 ? 0x35 : 0x34);
    const bankInit = bankFor(sid.init);
    const ownIrq = sid.rsid || !sid.play;                     // Tune macht Interrupts selbst
    const bankPlay = sid.play ? bankFor(sid.play) : 0x37;
    const vbi = !sid.rsid && !(sid.speed & 1);                // Rasterinterrupt 50 Hz
    const multi = sid.songs > 1;

    // ---- Text für den Infobildschirm
    const center = s => { s = (s || '').slice(0, 39); return ' '.repeat(Math.max(0, (40 - s.length) >> 1)) + s; };
    const text = [0x93, 0x8e, 0x0d, 0x0d, 0x0d, 0x0d, 0x0d, 0x05];
    text.push(...petscii(center(sid.name || 'UNBEKANNT')), 0x0d, 0x0d, 0x9b);
    text.push(...petscii(center(sid.author)), 0x0d);
    text.push(...petscii(center(sid.released)), 0x0d, 0x0d, 0x0d, 0x97);
    if (multi) text.push(...petscii(center(sid.songs + ' SONGS  -  FEUER = NAECHSTER SONG')), 0x0d);
    text.push(0);
    if (text.length > 255) throw new Error('Infotext zu lang');

    // ---- Resident-Teil (Treiber + Kopierer) für Adresse drv assemblieren
    function buildResident(drv, src, inSitu) {
      const a = new Asm(drv);
      a.label('start');
      a.abs(0x8d, 'song');                       // STA song
      a.imm(0xa9, 0).abs(0x8d, 'fire');          // LDA #0 : STA fire
      a.abs(0x20, 'initsong');                   // JSR initsong
      if (ownIrq) {
        a.byte(0x58);                            // CLI
        a.label('main');
        if (multi) {
          a.abs(0xad, 0xdc00).imm(0x29, 0x10).rel(0xf0, 'pressed');
          a.abs(0xad, 0xdc01).imm(0x29, 0x10).rel(0xf0, 'pressed');
          a.imm(0xa9, 0).abs(0x8d, 'fire').abs(0x4c, 'main');
          a.label('pressed');
          a.abs(0xad, 'fire').rel(0xd0, 'main');
          a.imm(0xa9, 1).abs(0x8d, 'fire');
          a.byte(0x78);
          a.abs(0xee, 'song').abs(0xad, 'song').imm(0xc9, sid.songs & 0xff).rel(0x90, 'songok');
          a.imm(0xa9, 0).abs(0x8d, 'song');
          a.label('songok');
          a.abs(0x20, 'initsong');
          a.byte(0x58);
        }
        a.abs(0x4c, 'main');
      } else {
        a.imm(0xa9, '<irq').abs(0x8d, 0x0314);
        a.imm(0xa9, '>irq').abs(0x8d, 0x0315);
        a.abs(0x20, 'irqsetup');
        a.byte(0x58);                            // CLI
        a.label('main');
        if (multi) {
          a.abs(0xad, 0xdc00).imm(0x29, 0x10).rel(0xf0, 'pressed');   // Port 2 Feuer
          a.abs(0xad, 0xdc01).imm(0x29, 0x10).rel(0xf0, 'pressed');   // Port 1 Feuer / Leertaste
          a.imm(0xa9, 0).abs(0x8d, 'fire').abs(0x4c, 'main');
          a.label('pressed');
          a.abs(0xad, 'fire').rel(0xd0, 'main');                       // noch gedrückt
          a.imm(0xa9, 1).abs(0x8d, 'fire');
          a.byte(0x78);                                                // SEI
          a.abs(0xee, 'song').abs(0xad, 'song').imm(0xc9, sid.songs & 0xff).rel(0x90, 'songok');
          a.imm(0xa9, 0).abs(0x8d, 'song');
          a.label('songok');
          a.abs(0x20, 'initsong').abs(0x20, 'irqsetup');
          a.byte(0x58);                                                // CLI
        }
        a.abs(0x4c, 'main');
        // Interruptroutine
        a.label('irq');
        if (vbi) a.imm(0xa9, 0xff).abs(0x8d, 0xd019);                  // VIC-IRQ quittieren
        if (bankPlay !== 0x37) a.imm(0xa9, bankPlay).byte(0x85, 0x01);
        a.abs(0x20, sid.play);
        if (bankPlay !== 0x37) a.imm(0xa9, 0x37).byte(0x85, 0x01);
        a.abs(0x4c, vbi ? 0xea81 : 0xea31);
        // Interruptquelle einrichten
        a.label('irqsetup');
        if (vbi) {
          a.imm(0xa9, 0x7f).abs(0x8d, 0xdc0d).abs(0xad, 0xdc0d);       // CIA1-IRQs aus
          a.abs(0xad, 0xd011).imm(0x29, 0x7f).abs(0x8d, 0xd011);
          a.imm(0xa9, 0x33).abs(0x8d, 0xd012);
          a.imm(0xa9, 0x01).abs(0x8d, 0xd01a);
          a.imm(0xa9, 0xff).abs(0x8d, 0xd019);
        }
        a.byte(0x60);                                                  // RTS
      }
      // Song initialisieren
      a.label('initsong');
      a.imm(0xa9, 0).imm(0xa2, 0x18);
      a.label('clr').abs(0x9d, 0xd400).byte(0xca).rel(0x10, 'clr');    // SID-Register leeren
      if (bankInit !== 0x37) a.imm(0xa9, bankInit).byte(0x85, 0x01);
      a.abs(0xad, 'song').byte(0xa8, 0xaa);                            // LDA song : TAY : TAX
      a.abs(0x20, sid.init);
      if (bankInit !== 0x37) a.imm(0xa9, 0x37).byte(0x85, 0x01);
      a.byte(0x60);
      // Kopierer: Tune-Daten vorwärts an die Zieladresse kopieren
      a.label('copier');
      if (!inSitu) {
        const pages = len >> 8, rest = len & 0xff;
        a.imm(0xa9, 0x34).byte(0x85, 0x01);                            // nur RAM
        a.imm(0xa9, src & 0xff).byte(0x85, 0xfb).imm(0xa9, src >> 8).byte(0x85, 0xfc);
        a.imm(0xa9, tStart & 0xff).byte(0x85, 0xfd).imm(0xa9, tStart >> 8).byte(0x85, 0xfe);
        a.imm(0xa0, 0);
        if (pages) {
          a.imm(0xa2, pages);
          a.label('cp_pg');
          a.byte(0xb1, 0xfb, 0x91, 0xfd, 0xc8).rel(0xd0, 'cp_pg');     // 256 Bytes
          a.byte(0xe6, 0xfc, 0xe6, 0xfe, 0xca).rel(0xd0, 'cp_pg');
        }
        if (rest) {
          a.label('cp_rest');
          a.byte(0xb1, 0xfb, 0x91, 0xfd, 0xc8).imm(0xc0, rest).rel(0xd0, 'cp_rest');
        }
        a.imm(0xa9, 0x37).byte(0x85, 0x01);
      }
      a.imm(0xa9, (sid.start - 1) & 0xff).abs(0x4c, 'start');
      a.label('song').byte(0).label('fire').byte(0);
      return { bytes: a.resolve(), labels: a.labels };
    }

    // ---- Loader ab $080D
    function buildLoader(textAddr, resSrc, resLen, drv, copierAddr) {
      const a = new Asm(0x080d);
      a.imm(0xa9, 0).abs(0x8d, 0xd020).abs(0x8d, 0xd021);              // schwarz
      a.imm(0xa2, 0);
      a.label('t').abs(0xbd, textAddr).rel(0xf0, 'td').abs(0x20, 0xffd2).byte(0xe8).rel(0xd0, 't');
      a.label('td').byte(0x78);                                         // SEI
      a.imm(0xa2, 0);
      a.label('r').abs(0xbd, resSrc).abs(0x9d, drv).byte(0xe8).imm(0xe0, resLen).rel(0xd0, 'r');
      a.abs(0x4c, copierAddr);
      return a.resolve();
    }

    // Länge der Teile vorab bestimmen (Adressen ändern Längen nicht)
    const probeRes = buildResident(0x0334, 0x1000, false).bytes.length;
    const loaderLen = buildLoader(0x1000, 0x1000, 1, 0x0334, 0x0334).length;
    const textAddr = 0x080d + loaderLen;
    const resSrc = textAddr + text.length;
    const codeEnd = resSrc + probeRes;                                  // erste freie Adresse nach dem Code

    // Tune direkt an Ort und Stelle laden, wenn möglich
    const inSitu = tStart >= codeEnd && tEnd <= 0xd000;
    const tuneSrc = inSitu ? tStart : codeEnd;
    const prgEnd = inSitu ? tEnd : codeEnd + len;
    if (prgEnd > 0xd000) throw new Error('SID zu groß für den Loader');

    // Platz für den Resident-Teil
    const resLen = buildResident(0x0334, tuneSrc, inSitu).bytes.length;
    if (resLen > 255) throw new Error('Treiber zu groß');
    const cands = [0x0334];
    for (let p = 0xc0; p <= 0xcf; p++) cands.push(p << 8);
    for (let p = 0x08; p <= 0x9f; p++) cands.push(p << 8);
    let drv = 0;
    for (const c of cands) {
      const room = c === 0x0334 ? 0x0400 - 0x0334 : 0x100;
      if (resLen > room) continue;
      if (overlap(c, c + resLen, tStart, tEnd)) continue;
      if (overlap(c, c + resLen, 0x0801, prgEnd)) continue;
      drv = c; break;
    }
    if (!drv) throw new Error('Kein freier Platz für den SID-Treiber');

    const res = buildResident(drv, tuneSrc, inSitu);
    const loader = buildLoader(textAddr, resSrc, res.bytes.length, drv, res.labels.copier);
    if (loader.length !== loaderLen || res.bytes.length > probeRes) throw new Error('Interner Layoutfehler');

    const prg = new Uint8Array(2 + (prgEnd - 0x0801));
    prg[0] = 0x01; prg[1] = 0x08;
    const put = (addr, arr) => prg.set(arr, 2 + addr - 0x0801);
    put(0x0801, [0x0b, 0x08, 0x0a, 0x00, 0x9e, 0x32, 0x30, 0x36, 0x31, 0x00, 0x00, 0x00]);
    put(0x080d, loader);
    put(textAddr, text);
    put(resSrc, res.bytes);
    put(tuneSrc, sid.data);
    return { prg, info: sid, drv, inSitu };
  }

  const api = { readD81, buildD64, d81ToD64, d64FirstFile, p00ToPrg, parseSid, sidToPrg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.C64Formats = api;
})(typeof window !== 'undefined' ? window : globalThis);
