/* SwapDraws — voice.js : voiceover studio (v3).
   Cartesia: the user's own API key + voice ID (kept ONLY in this browser's localStorage, never in a project file,
   never exported). Text → Cartesia /tts/sse with word timestamps → one WAV voiceover + karaoke caption words.
   "One paragraph per scene" generates each paragraph separately and stretches every scene so it lasts as long
   as its own narration (the drawing never runs ahead of the voice).
   Fallbacks: upload any audio (+ optional words JSON / SRT), or the free Edge voice via tools/tts_edge.py. */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util;
  const LS = { key: 'sd.cartesia.key', voice: 'sd.cartesia.voice', model: 'sd.cartesia.model', lang: 'sd.cartesia.lang' };
  const API = 'https://api.cartesia.ai/tts/sse', VERSION = '2024-11-13', SR = 44100, LEAD = 0.35, TAIL = 0.6;
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k) || ''; if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { return ''; } return v; };

  /** one Cartesia request → { pcm: Int16Array, words: [{word,start,end}] } */
  async function cartesiaTTS(text, o) {
    const body = { model_id: o.model || 'sonic-latest', transcript: text, voice: { mode: 'id', id: o.voice }, language: o.lang || 'en',
      output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: SR }, add_timestamps: true };
    const headers = { 'Cartesia-Version': VERSION, 'Content-Type': 'application/json' };
    if (o.key) headers['X-API-Key'] = o.key;
    const r = await fetch(API, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) { let m = ''; try { m = (await r.text()).slice(0, 200); } catch (e) {} throw new Error(`Cartesia ${r.status}${m ? ': ' + m : ''}`); }
    const chunks = [], words = []; let buf = '', bytes = 0;
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { return; }
      if (ev.type === 'error' || ev.error) throw new Error('Cartesia: ' + (ev.error || ev.message || 'error'));
      if (ev.type === 'chunk' && ev.data) { const bin = atob(ev.data); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); chunks.push(u8); bytes += u8.length; }
      const wt = ev.word_timestamps; if (wt && wt.words) wt.words.forEach((w, i) => words.push({ word: w, start: +wt.start[i], end: +wt.end[i] }));
    };
    const rd = r.body.getReader(), dec = new TextDecoder();
    for (;;) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let k; while ((k = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, k).trim()); buf = buf.slice(k + 1); } }
    if (buf.trim()) handle(buf.trim());
    const all = new Uint8Array(bytes); let off = 0; for (const c of chunks) { all.set(c, off); off += c.length; }
    if (!bytes) throw new Error('Cartesia returned no audio');
    return { pcm: new Int16Array(all.buffer, 0, all.length >> 1), words: punctuate(words, text) };
  }
  /** TTS word boundaries drop punctuation: restore it from the script so captions break at sentence ends */
  function punctuate(ws, text) {
    const toks = text.split(/\s+/).filter(Boolean), norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); let j = 0;
    return ws.map((w) => { for (let k = j; k < Math.min(j + 3, toks.length); k++) if (norm(toks[k]) === norm(w.word)) { j = k + 1; return { ...w, word: toks[k] }; } return w; });
  }
  function wavBlob(pcm) {
    const b = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(b), wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); wr(8, 'WAVE'); wr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); wr(36, 'data'); v.setUint32(40, pcm.length * 2, true);
    new Int16Array(b, 44).set(pcm); return new Blob([b], { type: 'audio/wav' });
  }

  /** generate + attach. paragraphs: string[]; perScene: fit scene i to paragraph i */
  async function generate(paragraphs, o, perScene, makeCaptions, progress) {
    const S = SD.state, E = SD.engine, p = S.project;
    const clips = [];
    for (let i = 0; i < paragraphs.length; i++) { progress && progress(`Voicing ${i + 1} / ${paragraphs.length}…`); clips.push(await cartesiaTTS(paragraphs[i], o)); }
    const durOf = (c) => c.pcm.length / SR;
    const starts = [];
    if (perScene) {
      S.mutate('fit scenes to voice', () => {
        clips.forEach((c, i) => {
          const sc = p.scenes[i]; if (!sc) return;
          const ce = E.contentEnd(sc), want = Math.max(ce + 0.6, LEAD + durOf(c) + TAIL);
          sc.holdAfter = Math.round((want - ce) * 100) / 100;
        });
      }, { structure: true });
      const st = E.sceneStarts(p); let prevEnd = 0;
      clips.forEach((c, i) => { const s0 = i < st.length ? st[i] + LEAD : prevEnd + 0.3; starts.push(s0); prevEnd = s0 + durOf(c); });
    } else { let t = 0; clips.forEach((c) => { starts.push(t); t += durOf(c) + 0.35; }); }
    const total = Math.max(...clips.map((c, i) => starts[i] + durOf(c))) + 0.2;
    const mix = new Int16Array(Math.ceil(total * SR)), words = [];
    clips.forEach((c, i) => { mix.set(c.pcm.subarray(0, Math.min(c.pcm.length, mix.length - Math.round(starts[i] * SR))), Math.round(starts[i] * SR)); for (const w of c.words) words.push({ word: w.word, start: +(w.start + starts[i]).toFixed(3), end: +(w.end + starts[i]).toFixed(3) }); });
    progress && progress('Attaching voiceover…');
    await attach(wavBlob(mix), 'Voiceover (Cartesia)', makeCaptions ? words : null);
    return { duration: total, words: words.length, clips: clips.length };
  }

  async function attach(blob, name, words) {
    const S = SD.state, p = S.project;
    const reg = await SD.assets.registerAudio(blob, { name });
    S.mutate('voiceover', () => {
      p.voiceover = { assetId: reg.id, volume: 1, start: 0, name, mediaDuration: Math.round(reg.duration * 100) / 100 };
      if (words && words.length) {
        const pr = p.preset && SD.presets ? SD.presets.get(p.preset) : null;
        const style = p.captions && p.captions.style ? p.captions.style : (SD.jsonio ? SD.jsonio.captionStyleFor(pr || SD.presets.get('studio-whiteboard')) : 'pro');
        p.captions = { enabled: true, words, srt: null, opts: {}, style };
      }
    }, { structure: true });
    S.saveNow();
  }

  /* ── modal ── */
  function open() {
    const m = U.$('#voiceModal'); if (!m) return;
    const p = SD.state.project, pv = (p && p.voice) || {}; // the script's "voice" block fills what this browser has not saved
    U.$('#vcKey').value = ls(LS.key); U.$('#vcVoice').value = ls(LS.voice) || pv.voiceId || ''; U.$('#vcModel').value = ls(LS.model) || pv.model || 'sonic-latest'; U.$('#vcLang').value = ls(LS.lang) || pv.lang || 'en';
    if (!U.$('#vcLang').value) U.$('#vcLang').value = 'en';
    if (pv.perScene != null) U.$('#vcPerScene').checked = !!pv.perScene;
    if (pv.captions != null) U.$('#vcCaptions').checked = !!pv.captions;
    if (!U.$('#vcScript').value.trim() && p) U.$('#vcScript').value = p.scenes.map((s) => s.notes || '').filter(Boolean).join('\n\n');
    syncPara(); m.hidden = false;
  }
  function syncPara() {
    const n = paras().length, sc = SD.state.project ? SD.state.project.scenes.length : 0;
    U.$('#vcParaInfo').textContent = n ? `${n} paragraph${n > 1 ? 's' : ''} · ${sc} scene${sc > 1 ? 's' : ''}` : 'Write the narration. Leave a blank line between paragraphs.';
  }
  const paras = () => U.$('#vcScript').value.split(/\n\s*\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  function init() {
    const m = U.$('#voiceModal'); if (!m) return;
    U.$('#btnVoice').addEventListener('click', open);
    U.$$('#voiceModal [data-vtab]').forEach((b) => b.addEventListener('click', () => {
      U.$$('#voiceModal [data-vtab]').forEach((x) => x.classList.toggle('active', x === b));
      U.$$('#voiceModal [data-vpane]').forEach((x) => { x.hidden = x.dataset.vpane !== b.dataset.vtab; });
    }));
    U.$('#vcScript').addEventListener('input', syncPara);
    U.$('#vcForget').addEventListener('click', () => { ls(LS.key, ''); U.$('#vcKey').value = ''; U.toast('Cartesia key removed from this browser', 'ok'); });
    U.$('#vcGo').addEventListener('click', async () => {
      const o = { key: U.$('#vcKey').value.trim(), voice: U.$('#vcVoice').value.trim(), model: U.$('#vcModel').value.trim() || 'sonic-latest', lang: U.$('#vcLang').value };
      const ps = paras();
      if (!o.voice) { U.toast('Add a Cartesia voice ID', 'bad'); return; }
      if (!ps.length) { U.toast('Write the narration first', 'bad'); return; }
      if (U.$('#vcRemember').checked) { ls(LS.key, o.key); ls(LS.voice, o.voice); ls(LS.model, o.model); ls(LS.lang, o.lang); }
      const btn = U.$('#vcGo'), st = U.$('#vcStatus'); btn.disabled = true;
      try {
        const per = U.$('#vcPerScene').checked;
        const r = await generate(per ? ps : [ps.join(' ')], o, per, U.$('#vcCaptions').checked, (t) => { st.textContent = t; });
        st.textContent = `Done · ${r.duration.toFixed(1)} s of voice, ${r.words} timed words`;
        U.toast('Voiceover added' + (U.$('#vcCaptions').checked ? ' with captions' : ''), 'ok');
      } catch (e) { st.textContent = String(e.message || e); U.toast('Voiceover failed: ' + (e.message || e), 'bad', 5000); }
      finally { btn.disabled = false; }
    });
    // upload fallback (any audio + optional words JSON / SRT)
    U.$('#vcUpGo').addEventListener('click', async () => {
      const a = U.$('#vcUpAudio').files[0], wf = U.$('#vcUpWords').files[0];
      if (!a) { U.toast('Choose an audio file', 'bad'); return; }
      try {
        let words = null;
        if (wf) { const txt = await wf.text(); words = SD.captions.normalize(txt); }
        await attach(a, a.name.replace(/\.[^.]+$/, '') || 'Voiceover', words);
        U.toast('Voiceover added', 'ok'); m.hidden = true;
      } catch (e) { U.toast('Could not add that audio: ' + (e.message || e), 'bad'); }
    });
  }
  SD.voice = { init, open, cartesiaTTS, generate, attach, wavBlob };
})();
