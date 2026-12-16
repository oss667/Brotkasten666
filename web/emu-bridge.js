/* Brotkasten – Brücke zum Emulator.
 * Wird in das Emulator-iframe geladen und läuft dort im globalen Kontext,
 * damit der Launcher die internen Funktionen von vc64web sicher aufrufen kann. */
(function () {
  'use strict';

  // Reste der Emulator-Oberfläche ausblenden
  const css = document.createElement('style');
  css.textContent = `
    #button_show_menu, #navbar, .navbar, #drop_zone { display: none !important; }
    html, body, #div_canvas, .emscripten_border { background: #000 !important; background-color: #000 !important; }
    body { overflow: hidden !important; }
    body.bk-nocursor, body.bk-nocursor * { cursor: none !important; }
    .modal-backdrop { display: none !important; }
  `;
  document.head.appendChild(css);

  // Leertaste bleibt eine echte C64-Taste (Crack-Intros!). Feuer per Leertaste regelt der Launcher.
  try { delete joystick_keydown_map['Space']; delete joystick_keyup_map['Space']; } catch (e) {}

  // Fehlende C64-Tasten: linke Wahltaste = C=, Bild-auf = RESTORE
  try { key_translation_map['AltLeft'] = 49; key_translation_map['PageUp'] = 31; } catch (e) {}

  function kindToDrive(kind) { return kind === 'disk' ? 8 : 0; }

  window.__bk = {
    ready() {
      return typeof wasm_loadfile === 'function' && typeof insert_file === 'function' &&
             typeof wasm_rom_info === 'function';
    },
    romInfo() { try { return JSON.parse(wasm_rom_info()); } catch (e) { return {}; } },
    hasRoms() {
      const r = this.romInfo();
      const ok = v => v && !String(v).startsWith('(null)');
      return { kernal: ok(r.kernal), basic: ok(r.basic), charset: ok(r.charset), drive: ok(r.drive_rom), info: r };
    },

    turbo: true,
    insert(name, bytes, kind) {
      try { wasm_set_warp(this.turbo ? 1 : 0); $('#warp_switch').prop('checked', this.turbo); } catch (e) {}
      file_slot_file_name = name;
      file_slot_file = bytes;
      try { last_zip_archive_name = null; last_zip_archive = null; current_side = 0; } catch (e) {}
      $('#auto_load').prop('checked', kind === 'disk' || kind === 'tap');
      $('#auto_run').prop('checked', kind === 'disk' || kind === 'prg');
      $('#auto_press_play').prop('checked', kind === 'tap');
      $('#auto_reset').prop('checked', kind !== 'snap');
      $('#div_zip_content').hide();
      call_param_dialog_on_disk = null;
      try { $('.modal').modal('hide'); } catch (e) {}
      try { Module._wasm_detach_cartridge(); } catch (e) {}
      insert_file(kindToDrive(kind));
    },
    swapDisk(name, bytes) {
      try { wasm_set_warp(this.turbo ? 1 : 0); } catch (e) {}
      wasm_loadfile(name, bytes, bytes.byteLength, 8);
    },
    running() { try { return is_running(); } catch (e) { return false; } },
    warping() { try { return !!Module._wasm_is_warping(); } catch (e) { return false; } },
    pause() {
      if (this.running()) app.button_run_click();
      try { Module._wasm_keyboard_reset(); } catch (e) {}
    },
    resume() {
      if (!this.running()) app.button_run_click();
      try { Module._wasm_keyboard_reset(); } catch (e) {}
    },
    reset() { try { Module._wasm_detach_cartridge(); } catch (e) {} wasm_reset(); },
    setWarpOnLoad(on) { this.turbo = !!on; try { wasm_set_warp(on ? 1 : 0); save_setting('use_warp', !!on); } catch (e) {} },
    setPort(p, keysJoy) {
      const m = keysJoy === false ? 'none' : 'keys';
      port1 = p === 1 ? m : 'none';
      port2 = p === 2 ? m : 'none';
      try { $('#port1').val(port1); $('#port2').val(port2); } catch (e) {}
    },
    joy(port, cmd) { emit_joystick_cmd(String(port) + cmd); },
    tapKey(code, ms) {
      try {
        const rc = c64keymap[key_translation_map[code]];
        if (!rc) return;
        wasm_key(rc[0], rc[1], 1);
        setTimeout(() => { try { wasm_key(rc[0], rc[1], 0); } catch (e) {} }, ms || 120);
      } catch (e) {}
    },
    /** Taste direkt drücken/loslassen (Index der C64-Tastatur wie in vc64web) */
    key(idx, down) {
      try { const rc = c64keymap[idx]; if (rc && rc[0] < 8) wasm_key(rc[0], rc[1], down ? 1 : 0); } catch (e) {}
    },
    mouseMove() {},
    mouseButton() {},
    releaseAll() {
      for (const p of ['1', '2']) { emit_joystick_cmd(p + 'RELEASE_XY'); emit_joystick_cmd(p + 'RELEASE_FIRE'); }
    },
    audioOn() {
      try { if (typeof unlock_WebAudio === 'function') unlock_WebAudio(); else audioContext.resume(); } catch (e) {}
    },
    audioOff() { try { audioContext.suspend(); } catch (e) {} },
    audioState() { try { return audioContext.state; } catch (e) { return 'unknown'; } },
    canvas() { return document.getElementById('canvas'); },
    cursor(show) { document.body.classList.toggle('bk-nocursor', !show); },
    focus() {
      try { window.focus(); const c = document.getElementById('canvas'); if (c) { c.setAttribute('tabindex', '0'); c.focus(); } } catch (e) {}
    }
  };
})();
