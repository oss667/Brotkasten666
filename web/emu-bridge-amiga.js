/* Brotkasten – Brücke zum Amiga-Emulator (vAmigaWeb).
 * Läuft im globalen Kontext des Emulator-iframes und bietet dieselbe Schnittstelle
 * wie die C64-Brücke, plus boot() für Kickstart, Modell und Disks. */
(function () {
  'use strict';

  const css = document.createElement('style');
  css.textContent = `
    #button_show_menu, #navbar, .navbar, #drop_zone, #div_drive_select, #alert_wait { display: none !important; }
    html, body, #div_canvas { background: #000 !important; background-color: #000 !important; }
    body { overflow: hidden !important; }
    body.bk-nocursor, body.bk-nocursor * { cursor: none !important; }
    .modal-backdrop { display: none !important; }
  `;
  document.head.appendChild(css);

  // Leertaste bleibt eine echte Amiga-Taste – Feuer per Leertaste regelt der Launcher
  try { for (const k of Object.keys(joystick_keydown_map)) delete joystick_keydown_map[k]['Space']; } catch (e) {}

  const MODELS = {
    // klassischer Amiga 500: OCS, 512 KB Chip + 512 KB Slow, 68000
    A500: ['AGNUS_REVISION=OCS', 'DENISE_REVISION=OCS', 'CHIP_RAM=512', 'SLOW_RAM=512', 'FAST_RAM=0',
           'CPU_REVISION=0', 'CPU_OVERCLOCKING=0', 'MEM_BANKMAP=A500'],
    // Amiga 1200: AGA, 2 MB Chip, 68020
    A1200: ['AGNUS_REVISION=AGA', 'DENISE_REVISION=AGA', 'CHIP_RAM=2048', 'SLOW_RAM=0', 'FAST_RAM=0',
            'CPU_REVISION=2', 'CPU_OVERCLOCKING=2', 'MEM_BANKMAP=A1200']
  };

  window.__bk = {
    platform: 'amiga',
    turbo: true,
    curModel: null,
    curKick: null,
    ready() {
      return typeof wasm_loadfile === 'function' && typeof wasm_configure_multi === 'function' &&
             typeof wasm_rom_info === 'function' && typeof wasm_reset === 'function';
    },
    romInfo() { try { return JSON.parse(wasm_rom_info()); } catch (e) { return {}; } },

    /** Amiga einschalten: Modell, Kickstart, Disks (df0, df1), Reset */
    boot({ model, kickName, kick, disks }) {
      try { wasm_halt(); } catch (e) {}
      running = false;
      if (this.curModel !== model) {
        const err = wasm_configure_multi(MODELS[model].join('\n'));
        if (err) console.warn('Modell:', err);
        this.curModel = model;
      }
      if (this.curKick !== kickName) {
        wasm_loadfile('kick.rom_file', kick);
        this.curKick = kickName;
      }
      for (let d = 0; d < 4; d++) { try { if (wasm_has_disk('df' + d)) wasm_eject_disk('df' + d); } catch (e) {} }
      disks.slice(0, 2).forEach((dk, i) => wasm_loadfile(dk.name, dk.bytes, i));
      try { wasm_set_warp(this.turbo ? 1 : 0); } catch (e) {}
      try { Module._wasm_keyboard_reset && Module._wasm_keyboard_reset(); } catch (e) {}
      wasm_reset();
      this.resume();
    },
    swapDisk(name, bytes, drive) {
      drive = drive || 0;
      try { if (wasm_has_disk('df' + drive)) wasm_eject_disk('df' + drive); } catch (e) {}
      setTimeout(() => { try { wasm_loadfile(name, bytes, drive); } catch (e) {} }, 300);
    },
    running() { return !!running; },
    warping() { try { return !!Module._wasm_is_warping(); } catch (e) { return false; } },
    pause() {
      if (running) { try { wasm_halt(); } catch (e) {} try { audioContext.suspend(); } catch (e) {} running = false; }
      try { document.exitPointerLock && document.exitPointerLock(); } catch (e) {}
    },
    resume() {
      if (!running) {
        try { wasm_run(); } catch (e) {}
        try { connect_audio_processor(); } catch (e) {}
        running = true;
      }
    },
    reset() { wasm_reset(); },
    setWarpOnLoad(on) { this.turbo = !!on; try { wasm_set_warp(on ? 1 : 0); } catch (e) {} },
    // Port 1 ist am Amiga normalerweise die Maus, Port 2 der Joystick
    setPort(p, keysJoy) {
      const m = keysJoy === false ? 'none' : 'keys';
      port1 = p === 1 ? m : 'mouse';
      port2 = p === 2 ? m : 'none';
      try { $('#port1').val(port1); $('#port2').val(port2); } catch (e) {}
    },
    joy(port, cmd) { emit_joystick_cmd(String(port) + cmd); },
    releaseAll() {
      for (const p of ['1', '2']) { emit_joystick_cmd(p + 'RELEASE_XY'); emit_joystick_cmd(p + 'RELEASE_FIRE'); }
    },
    tapKey(code, ms) {
      try {
        const kc = key_translation_map[code];
        if (kc === undefined) return;
        wasm_key(kc, 1);
        setTimeout(() => { try { wasm_key(kc, 0); } catch (e) {} }, ms || 120);
      } catch (e) {}
    },
    /** Taste direkt drücken/loslassen (Tastencode wie KeyboardEvent.code) */
    key(code, down) {
      try { const kc = key_translation_map[code]; if (kc !== undefined) wasm_key(kc, down ? 1 : 0); } catch (e) {}
    },
    mouseMove(dx, dy) { try { Module._wasm_mouse(1, dx, dy); } catch (e) {} },
    mouseButton(b, down) { try { Module._wasm_mouse_button(1, b, down ? 1 : 0); } catch (e) {} },
    audioOn() {
      try { if (typeof click_unlock_WebAudio === 'function') click_unlock_WebAudio(); else audioContext.resume(); } catch (e) {}
    },
    audioOff() { try { audioContext.suspend(); } catch (e) {} },
    audioState() { try { return audioContext.state; } catch (e) { return 'unknown'; } },
    pointerLocked() { return !!document.pointerLockElement; },
    click(button, ms) {
      const b = button === 'right' ? 3 : 1;
      try { Module._wasm_mouse_button(1, b, 1); setTimeout(() => { try { Module._wasm_mouse_button(1, b, 0); } catch (e) {} }, ms || 150); } catch (e) {}
    },
    /** Bootblock-Warnung gepatchter Kickstarts (rote Schrift auf Schwarz) erkennen */
    looksLikeBootblockWarning() {
      const c = this.canvas(); if (!c) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let red = 0, black = 0, n = 0;
      for (let i = 0; i < d.length; i += 4 * 7) {
        n++;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r > 140 && g < 90 && b < 90) red++;
        else if (r < 30 && g < 30 && b < 30) black++;
      }
      return red / n > 0.015 && black / n > 0.6;
    },
    /** Aktuelles Bild als 2D-Canvas (das Emulator-Canvas ist WebGL und lässt sich nicht direkt kopieren) */
    canvas() {
      try {
        const W = HPIXELS, H = VPIXELS;
        const ptr = Module._wasm_pixel_buffer();
        const all = new Uint8ClampedArray(Module.HEAPU8.buffer, ptr, W * H * 4);
        const x0 = Math.max(0, xOff), y0 = Math.max(0, yOff);
        const cw = Math.min(clipped_width, W - x0), ch = Math.min(clipped_height, H - y0);
        const raw = document.createElement('canvas');
        raw.width = cw; raw.height = ch;
        const ctx = raw.getContext('2d');
        const img = ctx.createImageData(cw, ch);
        for (let y = 0; y < ch; y++) {
          const src = ((y0 + y) * W + x0) * 4;
          img.data.set(all.subarray(src, src + cw * 4), y * cw * 4);
        }
        for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
        ctx.putImageData(img, 0, 0);
        // Seitenverhältnis wie am Monitor: Breite halbieren, Zeilen verdoppeln
        const out = document.createElement('canvas');
        out.width = Math.round(cw / 2); out.height = ch * 2;
        const o = out.getContext('2d');
        o.imageSmoothingEnabled = true;
        o.drawImage(raw, 0, 0, out.width, out.height);
        return out;
      } catch (e) { return null; }
    },
    cursor(show) { document.body.classList.toggle('bk-nocursor', !show); },
    focus() {
      try { window.focus(); const c = document.getElementById('canvas'); if (c) { c.setAttribute('tabindex', '0'); c.focus(); } } catch (e) {}
    }
  };
})();
