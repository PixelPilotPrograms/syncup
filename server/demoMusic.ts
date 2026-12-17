import fs from 'node:fs';
import path from 'node:path';
import { MUSIC_DIR } from './config';
import { get, getSetting, run, setSetting } from './db';

const SAMPLE_RATE = 22050;

type DemoSpec = {
  filename: string;
  title: string;
  artist: string;
  album: string;
  bpm: number;
  seconds: number;
  seed: number;
  chords: number[][];
  drums: 'four' | 'lofi' | 'ambient' | 'club' | 'sunset';
  lead: 'pluck' | 'bell' | 'soft' | 'arp' | 'horn';
  swing?: number;
};

const DEMO_SPECS: DemoSpec[] = [
  {
    filename: 'demo-neon-skyline.wav',
    title: 'Neon Skyline',
    artist: 'SyncUp Signals',
    album: 'After Hours',
    bpm: 112,
    seconds: 32,
    seed: 11,
    chords: [
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [48, 52, 55, 59],
      [55, 59, 62, 65],
    ],
    drums: 'four',
    lead: 'pluck',
  },
  {
    filename: 'demo-velvet-static.wav',
    title: 'Velvet Static',
    artist: 'Luna Drive',
    album: 'Midnight Tape',
    bpm: 86,
    seconds: 29,
    seed: 23,
    chords: [
      [50, 54, 57, 61],
      [47, 50, 54, 57],
      [43, 47, 50, 54],
      [45, 49, 52, 55],
    ],
    drums: 'lofi',
    lead: 'soft',
    swing: 0.12,
  },
  {
    filename: 'demo-slow-orbit.wav',
    title: 'Slow Orbit',
    artist: 'Mono Bloom',
    album: 'Low Gravity',
    bpm: 72,
    seconds: 34,
    seed: 37,
    chords: [
      [48, 52, 55, 59],
      [45, 48, 52, 55],
      [41, 45, 48, 52],
      [43, 47, 50, 53],
    ],
    drums: 'ambient',
    lead: 'bell',
  },
  {
    filename: 'demo-pulse-theory.wav',
    title: 'Pulse Theory',
    artist: 'Circuit Club',
    album: 'Night Shift',
    bpm: 124,
    seconds: 30,
    seed: 53,
    chords: [
      [52, 55, 59, 62],
      [48, 52, 55, 59],
      [55, 59, 62, 66],
      [50, 54, 57, 60],
    ],
    drums: 'club',
    lead: 'arp',
  },
  {
    filename: 'demo-golden-hour.wav',
    title: 'Golden Hour',
    artist: 'Solene',
    album: 'Warm Waves',
    bpm: 100,
    seconds: 31,
    seed: 71,
    chords: [
      [50, 54, 57, 61],
      [47, 50, 54, 57],
      [43, 47, 50, 54],
      [45, 49, 52, 57],
    ],
    drums: 'sunset',
    lead: 'horn',
  },
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midiToHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

function writeWav(filePath: string, samples: Float32Array): void {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buffer);
}

function renderSong(spec: DemoSpec): Float32Array {
  const total = Math.floor(spec.seconds * SAMPLE_RATE);
  const out = new Float32Array(total);
  const rng = mulberry32(spec.seed);
  const secPerBeat = 60 / spec.bpm;
  const barLen = secPerBeat * 4;
  const chordLen = barLen * spec.chords.length;
  const swing = spec.swing ?? 0;

  // Precompute random noise for the whole song.
  const noise = new Float32Array(total);
  for (let i = 0; i < total; i += 1) noise[i] = rng() * 2 - 1;

  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    const progress = t / spec.seconds;
    const chordIndex = Math.floor(t / chordLen) % spec.chords.length;
    const chord = spec.chords[chordIndex];
    const bar = Math.floor(t / barLen);
    const beat = t / secPerBeat;
    const beatFrac = beat - Math.floor(beat);
    const beatIndex = Math.floor(beat);
    let sample = 0;

    // Warm pad: slow attack, low level.
    const padEnv = Math.min(1, (t % chordLen) / 1.6) * Math.min(1, (chordLen - (t % chordLen)) / 1.2);
    for (let c = 0; c < chord.length; c += 1) {
      const f = midiToHz(chord[c] - 12);
      sample += Math.sin(2 * Math.PI * f * t + c * 0.3) * 0.055 * padEnv;
      sample += Math.sin(2 * Math.PI * f * 1.004 * t + c) * 0.035 * padEnv;
    }

    // Bass: root movement on 8th notes.
    const bassStep = Math.floor(beat * 2 + swing * (Math.floor(beat * 2) % 2));
    const bassPhase = (beat * 2 + swing * (Math.floor(beat * 2) % 2)) % 1;
    const bassNote = chord[0] - 24 + (bassStep % 4 === 3 ? 7 : 0);
    const bassEnv = Math.exp(-bassPhase * 3.4) * (0.75 + 0.25 * Math.sin(2 * Math.PI * (t / (chordLen * 2))));
    const bassFreq = midiToHz(bassNote);
    const bassWave = Math.sin(2 * Math.PI * bassFreq * t) + 0.25 * Math.sin(2 * Math.PI * bassFreq * 2 * t);
    sample += bassWave * 0.22 * bassEnv * (progress < 0.06 ? progress / 0.06 : 1);

    // Lead / arpeggio.
    const sixteenth = Math.floor(beat * 4);
    const stepFrac = (beat * 4) % 1;
    const chordTone = chord[(sixteenth * 3 + bar) % chord.length] + (sixteenth % 5 === 4 ? 12 : 0);
    const leadEnv = Math.exp(-stepFrac * (spec.lead === 'soft' ? 2.2 : 4.5));
    const leadGate = progress > 0.16 || spec.drums === 'ambient';
    if (leadGate) {
      const lf = midiToHz(chordTone + 12);
      const phase = 2 * Math.PI * lf * t;
      let wave: number;
      if (spec.lead === 'bell') wave = Math.sin(phase) + 0.35 * Math.sin(phase * 2.01) + 0.15 * Math.sin(phase * 3.99);
      else if (spec.lead === 'pluck') wave = Math.sin(phase) + 0.3 * Math.sin(phase * 2) + 0.12 * Math.sin(phase * 3);
      else if (spec.lead === 'arp') wave = Math.sin(phase) + 0.4 * Math.sin(phase * 2) + 0.2 * Math.sin(phase * 3);
      else if (spec.lead === 'horn') wave = Math.sin(phase) * 0.8 + Math.sin(phase * 2) * 0.18;
      else wave = Math.sin(phase) * 0.9 + Math.sin(phase * 2) * 0.1;
      const accent = sixteenth % 4 === 0 ? 1 : 0.62;
      const arpGate = spec.lead === 'arp' ? 1 : stepFrac < 0.7 ? 1 : 0.25;
      sample += wave * 0.105 * leadEnv * accent * arpGate;
    }

    // Drums.
    const kickPattern =
      spec.drums === 'four'
        ? [0, 1, 2, 3]
        : spec.drums === 'club'
          ? [0, 1, 2, 3]
          : spec.drums === 'lofi'
            ? [0, 2, 2.5]
            : spec.drums === 'sunset'
              ? [0, 2, 3.5]
              : [0];
    const inKick = kickPattern.some((k) => Math.abs(beat - (beatIndex + k)) < secPerBeat * 0.001 + 0.001 || (beat >= beatIndex + k && beat < beatIndex + k + 0.16));
    if (inKick && progress > 0.05) {
      const nearest = kickPattern.reduce((best, k) => {
        const d = Math.abs(beat - (beatIndex + k));
        return d < best.d ? { k, d } : best;
      }, { k: 0, d: Infinity });
      const kb = beat - (beatIndex + nearest.k);
      if (kb >= 0 && kb < 0.3) {
        const kickFreq = 42 + 85 * Math.exp(-kb * 18);
        sample += Math.sin(2 * Math.PI * (kickFreq * kb * secPerBeat + 0.02)) * Math.exp(-kb * 11) * (spec.drums === 'ambient' ? 0.18 : 0.48);
      }
    }
    const snareActive = spec.drums === 'ambient' ? false : beatIndex % 2 === 1;
    if (snareActive && beatFrac < 0.22) {
      const n = noise[i] - noise[Math.max(0, i - 1)] * 0.6;
      sample += n * Math.exp(-beatFrac * 22) * (spec.drums === 'lofi' ? 0.12 : 0.19);
    }
    if (beatFrac < 0.14 && spec.drums !== 'ambient') {
      const hatStrength = beatIndex % 4 === 2 ? 0.7 : 1;
      const hp = noise[i] - noise[Math.max(0, i - 1)];
      sample += hp * Math.exp(-beatFrac * 45) * 0.075 * hatStrength;
    }

    // Gentle arrangement dynamics: fade in and out, add lift in the middle.
    const fadeIn = Math.min(1, t / 0.8);
    const fadeOut = Math.min(1, (spec.seconds - t) / 2.2);
    const lift = progress > 0.45 && progress < 0.88 ? 1.08 : 1;
    out[i] = Math.tanh(sample * 1.5 * lift) * fadeIn * fadeOut * 0.82;
  }
  return out;
}

/** Generates real local audio (five short original instrumentals) so a fresh library can play immediately. */
export function seedDemoLibrary(): number {
  if (getSetting('demo_music_seeded') === '1') return 0;
  const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM tracks')?.c ?? 0;
  if (count > 0) {
    setSetting('demo_music_seeded', '1');
    return 0;
  }
  let added = 0;
  for (const spec of DEMO_SPECS) {
    const filePath = path.join(MUSIC_DIR, spec.filename);
    try {
      if (!fs.existsSync(filePath)) writeWav(filePath, renderSong(spec));
      const stat = fs.statSync(filePath);
      const exists = get<{ id: number }>('SELECT id FROM tracks WHERE filename = ?', spec.filename);
      if (!exists) {
        run(
          `INSERT INTO tracks (title, artist, album, duration_ms, filename, original_name, folder, format, bitrate, sample_rate, size, artwork_path, added_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'wav', ?, ?, ?, NULL, NULL, ?)`,
          spec.title,
          spec.artist,
          spec.album,
          spec.seconds * 1000,
          spec.filename,
          spec.filename,
          'SyncUp Starter Sessions',
          352800,
          SAMPLE_RATE,
          stat.size,
          Date.now(),
        );
        added += 1;
      }
    } catch (error) {
      console.error(`[demo] Could not create ${spec.filename}:`, error);
    }
  }
  setSetting('demo_music_seeded', '1');
  return added;
}
