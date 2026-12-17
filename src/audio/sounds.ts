// Procedural soundboard effects generated locally with the Web Audio API.
// No audio files are downloaded and no sound leaves the host device.

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function envelopeGain(ctx: AudioContext, destination: AudioNode, value = 0.0001): GainNode {
  const gain = ctx.createGain();
  gain.gain.value = value;
  gain.connect(destination);
  return gain;
}

export function triggerSound(ctx: AudioContext, destination: AudioNode, sounId: string): void {
  const now = ctx.currentTime;
  const master = envelopeGain(ctx, destination, 0.22);

  switch (sounId) {
    case 'airhorn': {
      master.gain.setValueAtTime(0.18, now);
      for (const freq of [392, 523, 659]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq * 0.94, now);
        osc.frequency.linearRampToValueAtTime(freq * 1.06, now + 0.12);
        osc.frequency.setValueAtTime(freq, now + 0.16);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2600, now);
        const g = envelopeGain(ctx, master, 0.0001);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.25, now + 0.03);
        g.gain.setValueAtTime(0.25, now + 0.75);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
        osc.connect(filter);
        filter.connect(g);
        osc.start(now);
        osc.stop(now + 1.2);
        // Second short blast.
        const osc2 = ctx.createOscillator();
        osc2.type = 'sawtooth';
        osc2.frequency.setValueAtTime(freq, now + 1.25);
        const g2 = envelopeGain(ctx, master, 0.0001);
        g2.gain.setValueAtTime(0.0001, now + 1.25);
        g2.gain.exponentialRampToValueAtTime(0.22, now + 1.28);
        g2.gain.exponentialRampToValueAtTime(0.0001, now + 1.85);
        osc2.connect(filter);
        filter.connect(g2);
        osc2.start(now + 1.25);
        osc2.stop(now + 1.9);
      }
      return;
    }
    case 'applause': {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx, 1.8);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1700;
      band.Q.value = 0.5;
      const g = envelopeGain(ctx, master, 0.0001);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.8, now + 0.12);
      // Irregular clap swells.
      for (let t = 0.2; t < 1.5; t += 0.13) {
        g.gain.linearRampToValueAtTime(0.45 + Math.random() * 0.4, now + t);
      }
      g.gain.linearRampToValueAtTime(0.0001, now + 1.8);
      src.connect(band);
      band.connect(g);
      src.start(now);
      src.stop(now + 1.85);
      return;
    }
    case 'rimshot': {
      const hit = (offset: number, freq: number, length: number, level: number) => {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer(ctx, 0.3);
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = freq;
        band.Q.value = 4;
        const g = envelopeGain(ctx, master, 0.0001);
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.exponentialRampToValueAtTime(level, now + offset + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + length);
        src.connect(band);
        band.connect(g);
        src.start(now + offset);
        src.stop(now + offset + length + 0.02);
      };
      hit(0, 900, 0.07, 0.9);
      hit(0.16, 1250, 0.07, 0.9);
      hit(0.32, 1900, 0.35, 1.0);
      return;
    }
    case 'laser': {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2200, now);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.42);
      const g = envelopeGain(ctx, master, 0.0001);
      g.gain.setValueAtTime(0.8, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(g);
      osc.start(now);
      osc.stop(now + 0.48);
      return;
    }
    case 'ding': {
      for (const [freq, level] of [[1320, 0.7], [1980, 0.35], [2640, 0.18]] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = envelopeGain(ctx, master, 0.0001);
        g.gain.setValueAtTime(level, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 1.4);
        osc.connect(g);
        osc.start(now);
        osc.stop(now + 1.45);
      }
      return;
    }
    case 'drumroll': {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx, 2);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1900;
      band.Q.value = 0.9;
      const g = envelopeGain(ctx, master, 0.0001);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.5, now + 0.15);
      for (let i = 0; i < 26; i += 1) {
        const t = 0.15 + i * 0.06;
        g.gain.linearRampToValueAtTime(i % 2 === 0 ? 0.95 : 0.25, now + t);
      }
      g.gain.linearRampToValueAtTime(0.0001, now + 1.95);
      src.connect(band);
      band.connect(g);
      src.start(now);
      src.stop(now + 2);
      // Crash accent.
      const crash = ctx.createBufferSource();
      crash.buffer = noiseBuffer(ctx, 0.8);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 5000;
      const cg = envelopeGain(ctx, master, 0.0001);
      cg.gain.setValueAtTime(0.0001, now + 1.75);
      cg.gain.linearRampToValueAtTime(0.75, now + 1.78);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 2.5);
      crash.connect(hp);
      hp.connect(cg);
      crash.start(now + 1.75);
      crash.stop(now + 2.55);
      return;
    }
    case 'drop': {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.7);
      const g = envelopeGain(ctx, master, 0.0001);
      g.gain.setValueAtTime(1.1, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
      osc.connect(g);
      osc.start(now);
      osc.stop(now + 0.85);
      const burst = ctx.createBufferSource();
      burst.buffer = noiseBuffer(ctx, 0.3);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 800;
      const bg = envelopeGain(ctx, master, 0.0001);
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.linearRampToValueAtTime(0.6, now + 0.01);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      burst.connect(lp);
      lp.connect(bg);
      burst.start(now);
      burst.stop(now + 0.3);
      return;
    }
    case 'boo': {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(170, now);
      osc.frequency.linearRampToValueAtTime(105, now + 0.9);
      const vibrato = ctx.createOscillator();
      vibrato.frequency.value = 6;
      const vibGain = ctx.createGain();
      vibGain.gain.value = 5;
      vibrato.connect(vibGain);
      vibGain.connect(osc.frequency);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      const g = envelopeGain(ctx, master, 0.0001);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.55, now + 0.1);
      g.gain.setValueAtTime(0.55, now + 0.65);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
      osc.connect(lp);
      lp.connect(g);
      osc.start(now);
      vibrato.start(now);
      osc.stop(now + 1.1);
      vibrato.stop(now + 1.1);
      return;
    }
    default:
      master.disconnect();
  }
}
