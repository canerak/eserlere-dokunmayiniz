// Plays the wall's sound: notes, a clip's own sound dragged by the finger, the stand-in tone and pop for clips
// without sound, all through one limiter with a little room echo. The recording hears exactly what the speaker does.

import { noteFor, renderVoice, impulseResponse } from './sound.js';

const reversed = (ctx, buf) => {
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).slice().reverse());
  return out;
};

export function createAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ }
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const sr = ctx.sampleRate;

  // voices → bus → (dry master + echo send) → limiter → speaker and recording
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
  const master = ctx.createGain(); master.gain.value = 0.9;
  const send = ctx.createGain(); send.gain.value = 0.22;
  const echo = ctx.createConvolver();
  const [L, R] = impulseResponse(sr, 1.6), ir = ctx.createBuffer(2, L.length, sr);
  ir.getChannelData(0).set(L); ir.getChannelData(1).set(R); echo.buffer = ir;
  const bus = ctx.createGain();
  bus.connect(master); bus.connect(send);
  master.connect(limiter); send.connect(echo).connect(limiter);
  // the limiter adds its own make-up gain (about +4.6 dB at these settings) and lets the first milliseconds of a
  // sharp pop through, so the output is trimmed back to keep peaks clear of full scale in the speaker and the recording
  const trim = ctx.createGain(); trim.gain.value = 0.6;
  limiter.connect(trim);
  trim.connect(ctx.destination);
  const rec = ctx.createMediaStreamDestination();
  trim.connect(rec);

  const notes = new Map();
  const stats = { plucks: [], grains: 0, clipPlays: 0, pops: 0, toneMax: 0 };

  const decode = (data) => new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject);
    if (p && p.then) p.then(resolve, reject);
  });

  return {
    ctx, stream: rec.stream, stats,

    /** Decode a frame's sound file, if it has one, into fr.sound (and fr.soundBack, the same played backwards). */
    async load(fr) {
      fr.sound = null; fr.soundBack = null;
      if (!fr.aud) return;
      try {
        fr.sound = await decode(await fr.aud.arrayBuffer());
        fr.soundBack = reversed(ctx, fr.sound);
      } catch (e) { console.warn('sound', fr.name, e); }
    },

    /** A note from the wall's scale, on the frame's own instrument; `delay` seconds from now (an answer on the beat). */
    pluck(index, cell, voice, gain = 0.45, delay = 0) {
      const freq = noteFor(index, cell), key = voice + freq.toFixed(2);
      let buf = notes.get(key);
      if (!buf) {
        const x = renderVoice(voice, freq, sr);
        buf = ctx.createBuffer(1, x.length, sr); buf.getChannelData(0).set(x);
        notes.set(key, buf);
      }
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buf; g.gain.value = gain;
      src.connect(g).connect(bus); src.start(ctx.currentTime + Math.max(0, delay));
      stats.plucks.push(freq);
    },

    /** One grain of the clip's own sound (see scrubStep), faded in and out so grains blend. */
    grain(fr, gr) {
      if (!fr.sound) return;
      const buf = gr.reverse ? fr.soundBack : fr.sound;
      const offset = gr.reverse ? buf.duration - gr.offset - gr.duration : gr.offset;
      const src = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime, len = gr.duration / gr.rate;
      src.buffer = buf; src.playbackRate.value = gr.rate;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gr.gain * 0.8, t + len * 0.4);
      g.gain.linearRampToValueAtTime(0, t + len);
      src.connect(g).connect(bus);
      src.start(t, Math.max(0, offset), gr.duration);
      stats.grains++;
    },

    /** The clip's own sound from `at` seconds to its end, in step with the clip as it plays out. */
    playClip(fr, at) {
      if (!fr.sound) return;
      this.stopClip(fr);
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = fr.sound; g.gain.value = 0.9;
      src.connect(g).connect(bus); src.start(ctx.currentTime, Math.min(Math.max(0, at), fr.sound.duration));
      fr.playing = { src, g };
      stats.clipPlays++;
    },

    stopClip(fr) {
      if (!fr.playing) return;
      const { src, g } = fr.playing, t = ctx.currentTime;
      g.gain.setTargetAtTime(0, t, 0.03);
      try { src.stop(t + 0.15); } catch { /* already stopped */ }
      fr.playing = null;
    },

    /** The stretched tone for a clip without sound; gain 0 silences it. Made on first use. */
    tone(fr, freq, gain) {
      if (!fr.tone) {
        if (gain <= 0) return;
        const o = ctx.createOscillator(), wob = ctx.createOscillator(), depth = ctx.createGain(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
        o.type = 'sawtooth'; wob.frequency.value = 7; depth.gain.value = 9;
        bp.type = 'bandpass'; bp.Q.value = 5; g.gain.value = 0;
        wob.connect(depth).connect(o.frequency);
        o.connect(bp).connect(g).connect(bus); o.start(); wob.start();
        fr.tone = { o, bp, g };
      }
      const t = ctx.currentTime;
      if (freq) { fr.tone.o.frequency.setTargetAtTime(freq, t, 0.04); fr.tone.bp.frequency.setTargetAtTime(freq * 2, t, 0.04); }
      fr.tone.g.gain.setTargetAtTime(0.18 * gain, t, 0.05);
      stats.toneMax = Math.max(stats.toneMax, gain);
    },

    /** A pop for a clip without its own sound: a short burst of filtered noise over a falling thump. */
    pop() {
      const t = ctx.currentTime, n = Math.floor(sr * 0.12), buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
      const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.8; g.gain.value = 0.9;
      src.connect(bp).connect(g).connect(bus); src.start(t);
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.12);
      og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(og).connect(bus); o.start(t); o.stop(t + 0.2);
      stats.pops++;
    },
  };
}
