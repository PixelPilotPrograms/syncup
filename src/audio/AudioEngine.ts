import type { EffectsState, EqState, RoomState, Track } from '../../shared/types';
import { triggerSound } from './sounds';

export const LOCAL_EQ: EqState = { bands: [0, 0, 0, 0, 0] };
export const LOCAL_EFFECTS: EffectsState = {
  echo: { enabled: false, mix: 0.3, time: 0.28, feedback: 0.35 },
  reverb: { enabled: false, mix: 0.25, decay: 2.2 },
  lowpass: { enabled: false, freq: 12000 },
  highpass: { enabled: false, freq: 30 },
  distortion: { enabled: false, drive: 0.35, mix: 0.35 },
  chorus: { enabled: false, mix: 0.35, rate: 0.8, depth: 0.4 },
};

type EngineEnded = { mode: 'local' | 'room'; queueItemId: number | null; trackId: number | null; url: string };
type EngineErrorInfo = { mode: 'local' | 'room' | 'cue'; message: string; trackId?: number | null };
type EngineEventMap = {
  ended: EngineEnded;
  error: EngineErrorInfo;
  blocked: { mode: 'local' | 'room' | 'cue' };
  unlocked: { running: boolean };
  time: number;
};
type EngineEvent = keyof EngineEventMap;

type Voice = {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  generation: number;
  loadedKey: string | null;
  loadedUrl: string | null;
  origin: 'local' | 'room' | null;
  trackId: number | null;
  queueItemId: number | null;
  lastErrorAt: number;
};

type CueDeck = {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  generation: number;
  loadedKey: string | null;
  lastErrorAt: number;
  pausedAtMs: number | null;
};

type Graph = {
  input: GainNode;
  mixXGain: GainNode;
  cueXGain: GainNode;
  voiceGain: GainNode[];
  eq: BiquadFilterNode[];
  lowpass: BiquadFilterNode;
  highpass: BiquadFilterNode;
  distDry: GainNode;
  distWet: GainNode;
  shaper: WaveShaperNode;
  distDrive: number;
  chorusDry: GainNode;
  chorusWet: GainNode;
  chorusDelay: DelayNode;
  chorusLfo: OscillatorNode;
  chorusLfoGain: GainNode;
  echoDry: GainNode;
  echoWet: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  reverbDry: GainNode;
  reverbWet: GainNode;
  convolver: ConvolverNode;
  reverbBufferDecay: number | null;
  preMaster: GainNode;
  master: GainNode;
  analyser: AnalyserNode;
  sfxBus: GainNode;
};

const EQ_FREQS = [80, 250, 1000, 4000, 12000];
const EQ_TYPES: BiquadFilterType[] = ['lowshelf', 'peaking', 'peaking', 'peaking', 'highshelf'];
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function makeDistortionCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(samples);
  const k = Math.max(0, drive) * 90;
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = k <= 0.01 ? x : ((3 + k) * x * 20 * Math.PI / 180) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/**
 * Local audio engine. One Web Audio graph, two reusable player voices for local playback and
 * crossfades, plus a cue deck (Deck B) for DJ mixing on the host device.
 * Nothing in this class talks to a network.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private voices: Voice[];
  private cue: CueDeck;
  private active = 0;
  private mode: 'idle' | 'local' | 'room' = 'idle';
  private listeners: { [K in EngineEvent]: Set<(payload: EngineEventMap[K]) => void> } = {
    ended: new Set(),
    error: new Set(),
    blocked: new Set(),
    unlocked: new Set(),
    time: new Set(),
  };
  private serial: Promise<void> = Promise.resolve();

  // Local transport state.
  private localVolume = 0.85;
  private localMuted = false;
  private localWantsPlay = false;
  private localTrackKey: string | null = null;
  private localCrossfadeTimer: number | null = null;

  // Room transport state.
  private roomCurrent: { queueKey: string; queueItemId: number; trackId: number } | null = null;
  private roomAppliedRev = -1;
  private roomWantsPlay = false;
  private lastRoomVolume: number | null = null;
  private lastRoomMuted: boolean | null = null;

  // Cue deck state.
  private lastCueTrackId: number | null = null;
  private lastCueRev = -1;
  private lastCuePlaying = false;
  private lastCueAction = '';
  private cueWantsPlay = false;

  private targetMaster = 0.85;
  private impulseCache = new Map<number, AudioBuffer>();

  constructor() {
    this.voices = [0, 1].map((index) => this.makeVoice(index));
    this.cue = {
      audio: this.makeAudio(),
      source: null,
      gain: null,
      generation: 0,
      loadedKey: null,
      lastErrorAt: 0,
      pausedAtMs: null,
    };
    this.cue.audio.addEventListener('error', () => {
      if (!this.cue.loadedKey) return;
      const now = Date.now();
      if (now - this.cue.lastErrorAt < 1500) return;
      this.cue.lastErrorAt = now;
      this.emit('error', { mode: 'cue', message: 'The cue deck could not load that audio file.' });
    });
    this.cue.audio.addEventListener('ended', () => {
      this.cue.pausedAtMs = 0;
      try {
        this.cue.audio.currentTime = 0;
      } catch {
        // ignore
      }
    });
  }

  private makeAudio(): HTMLAudioElement {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.setAttribute('playsinline', 'true');
    return audio;
  }

  private makeVoice(index: number): Voice {
    const voice: Voice = {
      audio: this.makeAudio(),
      source: null,
      gain: null,
      generation: 0,
      loadedKey: null,
      loadedUrl: null,
      origin: null,
      trackId: null,
      queueItemId: null,
      lastErrorAt: 0,
    };
    voice.audio.addEventListener('ended', () => this.handleVoiceEnded(index));
    voice.audio.addEventListener('error', () => this.handleVoiceError(index));
    voice.audio.addEventListener('timeupdate', () => {
      if (index === this.active && this.mode === 'local') {
        this.emit('time', voice.audio.currentTime * 1000);
      }
    });
    return voice;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  on<K extends EngineEvent>(event: K, handler: (payload: EngineEventMap[K]) => void): () => void {
    this.listeners[event].add(handler);
    return () => {
      this.listeners[event].delete(handler);
    };
  }

  private emit<K extends EngineEvent>(event: K, payload: EngineEventMap[K]): void {
    for (const handler of this.listeners[event]) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[audio] listener for ${event} failed`, error);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Context and graph
  // -------------------------------------------------------------------------

  isUnlocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  getContextState(): string {
    return this.ctx?.state || 'uninitialized';
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate || 0;
  }

  /** Create the audio graph. Always safe to call; unlock() is needed to resume a suspended context. */
  private ensureGraph(): void {
    if (this.graph) return;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('This browser does not support the Web Audio API.');
    const ctx = new Ctor({ latencyHint: 'playback' });
    this.ctx = ctx;

    const input = ctx.createGain();
    const mixXGain = ctx.createGain();
    const cueXGain = ctx.createGain();
    mixXGain.gain.value = 1;
    cueXGain.gain.value = 0;
    mixXGain.connect(input);
    cueXGain.connect(input);

    const voiceGain: GainNode[] = [];
    for (const voice of this.voices) {
      voice.source = ctx.createMediaElementSource(voice.audio);
      voice.gain = ctx.createGain();
      voice.gain.gain.value = 0;
      voice.source.connect(voice.gain);
      voice.gain.connect(mixXGain);
      voiceGain.push(voice.gain);
    }
    this.cue.source = ctx.createMediaElementSource(this.cue.audio);
    this.cue.gain = ctx.createGain();
    this.cue.gain.gain.value = 1;
    this.cue.source.connect(this.cue.gain);
    this.cue.gain.connect(cueXGain);

    // EQ bank.
    const eq: BiquadFilterNode[] = [];
    let previous: AudioNode = input;
    for (let i = 0; i < 5; i += 1) {
      const band = ctx.createBiquadFilter();
      band.type = EQ_TYPES[i];
      band.frequency.value = EQ_FREQS[i];
      band.Q.value = i === 0 || i === 4 ? 0.7 : 0.9;
      band.gain.value = 0;
      previous.connect(band);
      previous = band;
      eq.push(band);
    }
    const preFx = ctx.createGain();

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 20000;
    lowpass.Q.value = 0.7;
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 20;
    highpass.Q.value = 0.7;
    previous.connect(lowpass);
    lowpass.connect(highpass);

    // Distortion (parallel wet/dry).
    const distDry = ctx.createGain();
    const distWet = ctx.createGain();
    distDry.gain.value = 1;
    distWet.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    shaper.curve = makeDistortionCurve(0);
    const postDist = ctx.createGain();
    highpass.connect(distDry);
    distDry.connect(postDist);
    highpass.connect(shaper);
    shaper.connect(distWet);
    distWet.connect(postDist);

    // Chorus (modulated delay, parallel).
    const chorusDry = ctx.createGain();
    const chorusWet = ctx.createGain();
    chorusDry.gain.value = 1;
    chorusWet.gain.value = 0;
    const chorusDelay = ctx.createDelay(0.08);
    chorusDelay.delayTime.value = 0.022;
    const chorusLfo = ctx.createOscillator();
    chorusLfo.type = 'sine';
    chorusLfo.frequency.value = 0.8;
    const chorusLfoGain = ctx.createGain();
    chorusLfoGain.gain.value = 0;
    chorusLfo.connect(chorusLfoGain);
    chorusLfoGain.connect(chorusDelay.delayTime);
    chorusLfo.start();
    const postChorus = ctx.createGain();
    postDist.connect(chorusDry);
    chorusDry.connect(postChorus);
    postDist.connect(chorusDelay);
    chorusDelay.connect(chorusWet);
    chorusWet.connect(postChorus);

    // Echo (feedback delay, parallel).
    const echoDry = ctx.createGain();
    const echoWet = ctx.createGain();
    const echoFeedback = ctx.createGain();
    echoDry.gain.value = 1;
    echoWet.gain.value = 0;
    echoFeedback.gain.value = 0;
    const echoDelay = ctx.createDelay(1.5);
    echoDelay.delayTime.value = 0.28;
    const postEcho = ctx.createGain();
    postChorus.connect(echoDry);
    echoDry.connect(postEcho);
    postChorus.connect(echoDelay);
    echoDelay.connect(echoWet);
    echoWet.connect(postEcho);
    echoDelay.connect(echoFeedback);
    echoFeedback.connect(echoDelay);

    // Reverb (convolution, parallel).
    const reverbDry = ctx.createGain();
    const reverbWet = ctx.createGain();
    reverbDry.gain.value = 1;
    reverbWet.gain.value = 0;
    const convolver = ctx.createConvolver();
    convolver.normalize = true;
    const preMaster = ctx.createGain();
    postEcho.connect(reverbDry);
    reverbDry.connect(preMaster);
    postEcho.connect(convolver);
    convolver.connect(reverbWet);
    reverbWet.connect(preMaster);

    const master = ctx.createGain();
    master.gain.value = 0.85;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;
    const sfxBus = ctx.createGain();
    sfxBus.connect(master);
    preMaster.connect(master);
    master.connect(analyser);
    analyser.connect(ctx.destination);

    this.graph = {
      input,
      mixXGain,
      cueXGain,
      voiceGain,
      eq,
      lowpass,
      highpass,
      distDry,
      distWet,
      shaper,
      distDrive: 0,
      chorusDry,
      chorusWet,
      chorusDelay,
      chorusLfo,
      chorusLfoGain,
      echoDry,
      echoWet,
      echoDelay,
      echoFeedback,
      reverbDry,
      reverbWet,
      convolver,
      reverbBufferDecay: null,
      preMaster,
      master,
      analyser,
      sfxBus,
    };
  }

  /** Must be called from a user gesture at least once so the browser lets audio play. */
  async unlock(): Promise<boolean> {
    try {
      this.ensureGraph();
      const ctx = this.ctx;
      if (!ctx) return false;
      if (ctx.state === 'suspended') await ctx.resume();
      const running = ctx.state === 'running';
      this.emit('unlocked', { running });
      if (running) {
        if (this.mode === 'room' && this.roomWantsPlay) {
          const voice = this.voices[this.active];
          if (voice.loadedKey && voice.audio.paused) void this.playVoice(this.active, 'room');
        }
        if (this.mode === 'room' && this.cueWantsPlay && this.cue.loadedKey && this.cue.audio.paused) {
          void this.playCue();
        }
        if (this.mode === 'local' && this.localWantsPlay) {
          const voice = this.voices[this.active];
          if (voice.loadedKey && voice.audio.paused) void this.playVoice(this.active, 'local');
        }
      }
      return running;
    } catch (error) {
      console.warn('[audio] unlock failed', error);
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // DSP helpers
  // -------------------------------------------------------------------------

  private setParam(param: AudioParam, value: number, seconds = 0.02): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const safe = Number.isFinite(value) ? value : 0;
    try {
      param.setTargetAtTime(safe, t, seconds);
    } catch {
      param.value = safe;
    }
  }

  private makeImpulse(seconds: number): AudioBuffer {
    if (!this.ctx) throw new Error('No audio context');
    const key = Math.round(clamp(seconds, 0.3, 4) * 10);
    const cached = this.impulseCache.get(key);
    if (cached) return cached;
    const rate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * clamp(seconds, 0.3, 4)));
    const buffer = this.ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i += 1) {
        const envelope = Math.pow(1 - i / length, 2.4);
        data[i] = (Math.random() * 2 - 1) * envelope * (channel === 0 ? 0.85 : 0.8);
      }
    }
    this.impulseCache.set(key, buffer);
    return buffer;
  }

  private applyEq(eq: EqState): void {
    if (!this.graph) return;
    for (let i = 0; i < 5; i += 1) {
      const value = Array.isArray(eq?.bands) ? eq.bands[i] : 0;
      this.setParam(this.graph.eq[i].gain, clamp(Number(value) || 0, -12, 12));
    }
  }

  private applyEffects(effects: EffectsState): void {
    const g = this.graph;
    if (!g) return;
    this.setParam(g.lowpass.frequency, effects.lowpass.enabled ? clamp(effects.lowpass.freq, 150, 16000) : 20000);
    this.setParam(g.highpass.frequency, effects.highpass.enabled ? clamp(effects.highpass.freq, 20, 6000) : 20);

    const dist = effects.distortion;
    this.setParam(g.distDry.gain, dist.enabled ? Math.max(0.1, 1 - dist.mix * 0.65) : 1);
    this.setParam(g.distWet.gain, dist.enabled ? clamp(dist.mix, 0, 0.8) : 0);
    if (Math.abs(g.distDrive - dist.drive) > 0.001) {
      g.shaper.curve = makeDistortionCurve(dist.drive);
      g.distDrive = dist.drive;
    }

    const chorus = effects.chorus;
    this.setParam(g.chorusDry.gain, 1);
    this.setParam(g.chorusWet.gain, chorus.enabled ? clamp(chorus.mix, 0, 0.8) : 0);
    this.setParam(g.chorusLfo.frequency, clamp(chorus.rate, 0.1, 5));
    this.setParam(g.chorusLfoGain.gain, chorus.enabled ? clamp(chorus.depth, 0, 1) * 0.007 : 0);
    this.setParam(g.chorusDelay.delayTime, 0.022);

    const echo = effects.echo;
    this.setParam(g.echoDry.gain, 1);
    this.setParam(g.echoWet.gain, echo.enabled ? clamp(echo.mix, 0, 0.8) : 0);
    this.setParam(g.echoDelay.delayTime, clamp(echo.time, 0.05, 0.75));
    this.setParam(g.echoFeedback.gain, echo.enabled ? clamp(echo.feedback, 0, 0.75) : 0);

    const reverb = effects.reverb;
    this.setParam(g.reverbDry.gain, 1);
    this.setParam(g.reverbWet.gain, reverb.enabled ? clamp(reverb.mix, 0, 0.8) : 0);
    const decayKey = Math.round(clamp(reverb.decay, 0.3, 4) * 10);
    if (reverb.enabled || g.reverbBufferDecay === null) {
      if (g.reverbBufferDecay !== decayKey) {
        g.convolver.buffer = this.makeImpulse(decayKey / 10);
        g.reverbBufferDecay = decayKey;
      }
    }
  }

  private applyXfader(value: number): void {
    const g = this.graph;
    if (!g) return;
    const x = clamp(Number.isFinite(value) ? value : 0, 0, 1);
    const angle = x * (Math.PI / 2);
    this.setParam(g.mixXGain.gain, Math.cos(angle));
    this.setParam(g.cueXGain.gain, Math.sin(angle));
  }

  private applyMaster(volume: number, muted: boolean): void {
    const g = this.graph;
    if (!g || !this.ctx) return;
    const target = muted ? 0 : clamp(volume, 0, 1);
    this.targetMaster = target;
    const now = this.ctx.currentTime;
    try {
      g.master.gain.cancelScheduledValues(now);
      g.master.gain.setValueAtTime(g.master.gain.value, now);
      g.master.gain.linearRampToValueAtTime(target, now + 0.05);
    } catch {
      g.master.gain.value = target;
    }
  }

  private applyNeutralChain(): void {
    this.applyEq({ bands: [0, 0, 0, 0, 0] });
    this.applyEffects(LOCAL_EFFECTS);
    this.applyXfader(0);
  }

  // -------------------------------------------------------------------------
  // Voice helpers
  // -------------------------------------------------------------------------

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.serial.then(task, task);
    this.serial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private waitForLoad(audio: HTMLAudioElement, generation: () => number, expected: number): Promise<boolean> {
    if (audio.error) return Promise.resolve(false);
    if (audio.readyState >= 1) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.removeEventListener('loadedmetadata', onReady);
        audio.removeEventListener('canplay', onReady);
        audio.removeEventListener('error', onError);
        resolve(ok && generation() === expected);
      };
      const onReady = () => finish(!audio.error);
      const onError = () => finish(false);
      const timer = window.setTimeout(() => finish(false), 9000);
      audio.addEventListener('loadedmetadata', onReady, { once: true });
      audio.addEventListener('canplay', onReady, { once: true });
      audio.addEventListener('error', onError, { once: true });
    });
  }

  private setRate(audio: HTMLAudioElement, rate: number, preservePitch: boolean): void {
    const value = clamp(Number(rate) || 1, 0.5, 2);
    audio.defaultPlaybackRate = value;
    audio.playbackRate = value;
    const media = audio as unknown as { preservesPitch?: boolean; webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean };
    if ('preservesPitch' in audio) audio.preservesPitch = preservePitch;
    if ('webkitPreservesPitch' in media) media.webkitPreservesPitch = preservePitch;
    if ('mozPreservesPitch' in media) media.mozPreservesPitch = preservePitch;
  }

  private seekAudio(audio: HTMLAudioElement, positionMs: number): void {
    const durationMs = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
    const target = Math.max(0, durationMs > 0 ? Math.min(positionMs, durationMs - 40) : positionMs);
    try {
      audio.currentTime = target / 1000;
    } catch {
      // Metadata may still be loading. The next transport update will try again.
    }
  }

  private async loadVoice(
    index: number,
    url: string,
    key: string,
    options: { startAtMs: number; rate: number; preservePitch: boolean; origin: 'local' | 'room'; trackId: number; queueItemId?: number | null },
  ): Promise<boolean> {
    try {
      this.ensureGraph();
    } catch (error) {
      this.emit('error', { mode: options.origin, message: error instanceof Error ? error.message : 'Audio is not supported in this browser.' });
      return false;
    }
    const voice = this.voices[index];
    const generation = ++voice.generation;
    voice.loadedKey = key;
    voice.origin = options.origin;
    voice.trackId = options.trackId;
    voice.queueItemId = options.queueItemId ?? null;
    voice.lastErrorAt = 0;
    const audio = voice.audio;
    const absolute = new URL(url, window.location.href).href;
    const currentSrc = audio.currentSrc || audio.src;
    if (currentSrc !== absolute) {
      audio.pause();
      audio.src = absolute;
      audio.load();
    } else if (audio.ended) {
      this.seekAudio(audio, 0);
    }
    voice.loadedUrl = url;
    const ok = await this.waitForLoad(audio, () => voice.generation, generation);
    if (!ok) {
      if (voice.generation === generation) {
        if (voice.loadedKey === key) voice.loadedKey = null;
        if (!audio.error) {
          this.emit('error', { mode: options.origin, message: 'The audio file took too long to load.', trackId: options.trackId });
        }
      }
      return false;
    }
    if (voice.generation !== generation) return false;
    this.setRate(audio, options.rate, options.preservePitch);
    this.seekAudio(audio, options.startAtMs);
    return true;
  }

  private async playVoice(index: number, origin: 'local' | 'room'): Promise<boolean> {
    try {
      this.ensureGraph();
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
    } catch {
      // The error path below reports blocked playback.
    }
    const voice = this.voices[index];
    if (!voice.loadedKey) return false;
    if (!this.ctx || this.ctx.state !== 'running') {
      this.emit('blocked', { mode: origin });
      return false;
    }
    try {
      await voice.audio.play();
    } catch (error) {
      const name = (error as DOMException)?.name || '';
      if (name === 'NotAllowedError') {
        this.emit('blocked', { mode: origin });
      } else if (name !== 'AbortError') {
        const now = Date.now();
        if (now - voice.lastErrorAt > 1500) {
          voice.lastErrorAt = now;
          this.emit('error', { mode: origin, message: 'Playback was interrupted. Press play to try again.', trackId: voice.trackId });
        }
      }
      return false;
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      this.emit('blocked', { mode: origin });
      return false;
    }
    return true;
  }

  private setVoiceGain(index: number, value: number, rampSeconds = 0): void {
    const gain = this.graph?.voiceGain[index];
    if (!gain || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      if (rampSeconds > 0) {
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(value, now + rampSeconds);
      } else {
        gain.gain.setValueAtTime(value, now);
      }
    } catch {
      gain.gain.value = value;
    }
  }

  private stopVoice(index: number): void {
    const voice = this.voices[index];
    voice.generation += 1;
    voice.loadedKey = null;
    voice.loadedUrl = null;
    voice.origin = null;
    voice.trackId = null;
    voice.queueItemId = null;
    try {
      voice.audio.pause();
      voice.audio.currentTime = 0;
    } catch {
      // ignore
    }
    if (this.graph && this.ctx) {
      const gain = this.graph.voiceGain[index].gain;
      gain.cancelScheduledValues(this.ctx.currentTime);
      gain.setValueAtTime(0, this.ctx.currentTime);
    }
  }

  private stopAllVoices(): void {
    this.stopVoice(0);
    this.stopVoice(1);
    this.roomCurrent = null;
    this.roomAppliedRev = -1;
    this.roomWantsPlay = false;
    this.localTrackKey = null;
    this.localWantsPlay = false;
    if (this.localCrossfadeTimer !== null) {
      window.clearTimeout(this.localCrossfadeTimer);
      this.localCrossfadeTimer = null;
    }
  }

  private handleVoiceEnded(index: number): void {
    const voice = this.voices[index];
    if (index !== this.active || !voice.loadedKey) return;
    if (voice.origin === 'room' && this.roomCurrent?.queueKey === voice.loadedKey) {
      this.emit('ended', { mode: 'room', queueItemId: voice.queueItemId, trackId: voice.trackId, url: voice.loadedUrl || '' });
    } else if (voice.origin === 'local' && this.mode === 'local') {
      this.localWantsPlay = false;
      this.emit('ended', { mode: 'local', queueItemId: null, trackId: voice.trackId, url: voice.loadedUrl || '' });
    }
  }

  private handleVoiceError(index: number): void {
    const voice = this.voices[index];
    if (!voice.loadedKey) return;
    const now = Date.now();
    if (now - voice.lastErrorAt < 1500) return;
    voice.lastErrorAt = now;
    const code = voice.audio.error?.code;
    const message =
      code === 4
        ? 'This audio file is missing or uses a format this browser cannot play.'
        : code === 3
          ? 'The audio file could not be decoded.'
          : code === 2
            ? 'The audio file could not be loaded from the host.'
            : 'The audio file could not be played.';
    this.emit('error', { mode: voice.origin || (this.mode === 'room' ? 'room' : 'local'), message, trackId: voice.trackId });
  }

  // -------------------------------------------------------------------------
  // Local playback
  // -------------------------------------------------------------------------

  async localLoad(track: Track, options: { autoplay?: boolean; crossfadeSec?: number; startAtMs?: number } = {}): Promise<boolean> {
    const autoplay = options.autoplay !== false;
    const crossfadeSec = clamp(Number(options.crossfadeSec) || 0, 0, 12);
    const startAtMs = Math.max(0, options.startAtMs || 0);
    return this.enqueue(async () => {
      try {
        this.ensureGraph();
      } catch (error) {
        this.emit('error', { mode: 'local', message: error instanceof Error ? error.message : 'Audio is not supported.' });
        return false;
      }
      if (this.mode !== 'local') {
        this.stopAllVoices();
        this.stopCueDeck();
        this.mode = 'local';
        this.localTrackKey = null;
        this.applyNeutralChain();
        this.applyMaster(this.localVolume, this.localMuted);
      }
      const key = `local:${track.id}:${track.url}`;
      const previousActive = this.active;
      const oldVoice = this.voices[previousActive];
      const wasAudible = Boolean(oldVoice.loadedKey) && oldVoice.origin === 'local' && !oldVoice.audio.paused && oldVoice.loadedKey === this.localTrackKey;
      const shouldCrossfade = autoplay && wasAudible && crossfadeSec > 0 && oldVoice.loadedKey !== key;
      const shouldFadeIn = autoplay && !shouldCrossfade && crossfadeSec > 0;
      let targetIndex: number;
      if (shouldCrossfade) {
        targetIndex = 1 - previousActive;
      } else {
        this.stopVoice(0);
        this.stopVoice(1);
        targetIndex = 0;
      }
      const ok = await this.loadVoice(targetIndex, track.url, key, {
        startAtMs,
        rate: 1,
        preservePitch: true,
        origin: 'local',
        trackId: track.id,
      });
      if (!ok) {
        this.localTrackKey = null;
        this.localWantsPlay = false;
        return false;
      }
      this.active = targetIndex;
      this.localTrackKey = key;
      this.localWantsPlay = autoplay;
      if (shouldCrossfade) {
        const duration = Math.min(12, crossfadeSec);
        this.setVoiceGain(previousActive, 1, 0);
        this.setVoiceGain(targetIndex, 0, 0);
        const played = await this.playVoice(targetIndex, 'local');
        if (played) {
          this.setVoiceGain(previousActive, 0, duration);
          this.setVoiceGain(targetIndex, 1, duration);
          if (this.localCrossfadeTimer !== null) window.clearTimeout(this.localCrossfadeTimer);
          this.localCrossfadeTimer = window.setTimeout(() => {
            if (this.active === targetIndex) {
              const old = this.voices[previousActive];
              old.audio.pause();
              old.loadedKey = null;
              old.origin = null;
            }
            this.localCrossfadeTimer = null;
          }, duration * 1000 + 80);
        }
        return played;
      }
      if (autoplay) {
        this.setVoiceGain(targetIndex, shouldFadeIn ? 0 : 1, 0);
        const played = await this.playVoice(targetIndex, 'local');
        if (played && shouldFadeIn) this.setVoiceGain(targetIndex, 1, Math.min(2, crossfadeSec));
        return played;
      }
      this.setVoiceGain(targetIndex, 1, 0);
      this.voices[targetIndex].audio.pause();
      return true;
    });
  }

  async localPlay(): Promise<boolean> {
    if (this.mode !== 'local') return false;
    const voice = this.voices[this.active];
    if (!voice.loadedKey) return false;
    this.localWantsPlay = true;
    return this.playVoice(this.active, 'local');
  }

  localPause(): void {
    this.localWantsPlay = false;
    if (this.mode !== 'local') return;
    this.voices[this.active].audio.pause();
  }

  localSeek(positionMs: number): void {
    if (this.mode !== 'local') return;
    const voice = this.voices[this.active];
    if (voice.loadedKey) this.seekAudio(voice.audio, Math.max(0, positionMs));
  }

  localSetVolume(volume: number, muted = this.localMuted): void {
    this.localVolume = clamp(volume, 0, 1);
    this.localMuted = muted;
    if (this.mode !== 'room') {
      this.applyMaster(this.localVolume, this.localMuted);
    }
  }

  localSetRate(rate: number): void {
    if (this.mode !== 'local') return;
    const voice = this.voices[this.active];
    if (voice.loadedKey) this.setRate(voice.audio, rate, true);
  }

  localStop(): void {
    if (this.mode === 'room') return;
    this.stopAllVoices();
    this.mode = 'idle';
  }

  getLocalPositionMs(): number {
    if (this.mode !== 'local') return 0;
    const audio = this.voices[this.active].audio;
    return Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : 0;
  }

  getLocalDurationMs(): number {
    if (this.mode !== 'local') return 0;
    const audio = this.voices[this.active].audio;
    return Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
  }

  isLocalPlaying(): boolean {
    if (this.mode !== 'local') return false;
    const audio = this.voices[this.active].audio;
    return Boolean(this.voices[this.active].loadedKey) && !audio.paused && !audio.ended;
  }

  // -------------------------------------------------------------------------
  // Room playback (host device only)
  // -------------------------------------------------------------------------

  private estimateRoomPosition(playback: RoomState['playback'], serverNow: number): number {
    if (!playback.isPlaying) return Math.max(0, playback.positionMs);
    return Math.max(0, playback.positionMs + Math.max(0, serverNow - playback.startedAt) * playback.rate);
  }

  /** Applies authoritative room state to the host audio output. Safe to call on every state update. */
  applyRoom(room: RoomState, serverNow: number): Promise<void> {
    return this.enqueue(async () => {
      try {
        this.ensureGraph();
      } catch (error) {
        this.emit('error', { mode: 'room', message: error instanceof Error ? error.message : 'Audio is not supported.' });
        return;
      }
      if (!this.graph || !this.ctx) return;
      if (this.mode !== 'room') {
        this.stopAllVoices();
        this.stopCueDeck();
        this.mode = 'room';
        this.lastRoomVolume = null;
        this.lastRoomMuted = null;
        this.lastCueTrackId = null;
        this.lastCueRev = -1;
        this.lastCuePlaying = false;
        this.lastCueAction = '';
        this.applyNeutralChain();
      }
      this.applyEq(room.dj.eq);
      this.applyEffects(room.dj.effects);
      this.applyXfader(room.dj.xfader);
      const targetVolume = room.playback.muted ? 0 : clamp(room.playback.volume, 0, 1);
      this.targetMaster = targetVolume;
      if (this.lastRoomVolume !== room.playback.volume || this.lastRoomMuted !== room.playback.muted) {
        this.lastRoomVolume = room.playback.volume;
        this.lastRoomMuted = room.playback.muted;
        this.applyMaster(room.playback.volume, room.playback.muted);
      }
      await this.applyRoomPlayback(room, serverNow);
      await this.applyRoomCue(room, serverNow);
    });
  }

  private async applyRoomPlayback(room: RoomState, serverNow: number): Promise<void> {
    const pb = room.playback;
    const item = room.nowPlaying;
    if (!item || !pb.queueItemId) {
      if (this.roomCurrent) {
        this.stopAllVoices();
      }
      this.roomWantsPlay = false;
      return;
    }
    const key = `${item.id}:${item.track.id}`;
    const targetPos = this.estimateRoomPosition(pb, serverNow);
    this.roomWantsPlay = pb.isPlaying;

    if (this.roomCurrent?.queueKey === key) {
      const voice = this.voices[this.active];
      if (voice.loadedKey === key) {
        const audio = voice.audio;
        if (pb.rev !== this.roomAppliedRev) {
          if (Math.abs(audio.currentTime * 1000 - targetPos) > 280 || !pb.isPlaying) {
            this.seekAudio(audio, targetPos);
          }
          this.setRate(audio, pb.rate, false);
          this.roomAppliedRev = pb.rev;
        }
        if (pb.isPlaying) {
          if (audio.paused) await this.playVoice(this.active, 'room');
        } else if (!audio.paused) {
          audio.pause();
        }
        return;
      }
      // Unexpected state (for example, a failed earlier load) — fall through and load again.
      this.roomCurrent = null;
      this.roomAppliedRev = -1;
    }

    const previousActive = this.active;
    const oldVoice = this.voices[previousActive];
    const wasAudible = Boolean(this.roomCurrent) && Boolean(oldVoice.loadedKey) && !oldVoice.audio.paused;
    const shouldCrossfade = pb.isPlaying && wasAudible && pb.crossfadeSec > 0;
    const fadeIn = pb.isPlaying && pb.crossfadeSec > 0 ? Math.min(2, pb.crossfadeSec) : 0;

    this.roomCurrent = { queueKey: key, queueItemId: item.id, trackId: item.track.id };
    this.roomAppliedRev = pb.rev;

    let targetIndex: number;
    if (shouldCrossfade) {
      targetIndex = 1 - previousActive;
    } else {
      this.stopAllVoices();
      this.roomCurrent = { queueKey: key, queueItemId: item.id, trackId: item.track.id };
      this.roomAppliedRev = pb.rev;
      targetIndex = 0;
    }

    const ok = await this.loadVoice(targetIndex, item.track.url, key, {
      startAtMs: targetPos,
      rate: pb.rate,
      preservePitch: false,
      origin: 'room',
      trackId: item.track.id,
      queueItemId: item.id,
    });
    if (!ok) {
      this.stopAllVoices();
      this.roomWantsPlay = false;
      this.roomCurrent = null;
      this.roomAppliedRev = -1;
      return;
    }
    this.active = targetIndex;
    if (shouldCrossfade) {
      const duration = Math.min(12, Math.max(0.1, pb.crossfadeSec));
      this.setVoiceGain(previousActive, 1, 0);
      this.setVoiceGain(targetIndex, 0, 0);
      const played = await this.playVoice(targetIndex, 'room');
      if (played) {
        this.setVoiceGain(previousActive, 0, duration);
        this.setVoiceGain(targetIndex, 1, duration);
        window.setTimeout(() => {
          if (this.active === targetIndex) {
            const old = this.voices[previousActive];
            if (!old.audio.paused) old.audio.pause();
            old.loadedKey = null;
            old.origin = null;
          }
        }, duration * 1000 + 100);
      }
      return;
    }
    if (pb.isPlaying) {
      this.setVoiceGain(targetIndex, fadeIn > 0 ? 0 : 1, 0);
      const played = await this.playVoice(targetIndex, 'room');
      if (played && fadeIn > 0) this.setVoiceGain(targetIndex, 1, fadeIn);
    } else {
      this.setVoiceGain(targetIndex, 1, 0);
      this.voices[targetIndex].audio.pause();
    }
  }

  // -------------------------------------------------------------------------
  // Cue deck (Deck B) and DJ tools
  // -------------------------------------------------------------------------

  private stopCueDeck(): void {
    this.cue.generation += 1;
    this.cue.loadedKey = null;
    this.cue.pausedAtMs = null;
    this.cueWantsPlay = false;
    try {
      this.cue.audio.pause();
      this.cue.audio.removeAttribute('src');
      this.cue.audio.load();
    } catch {
      // ignore
    }
  }

  private async loadCueTrack(track: Track | null): Promise<boolean> {
    try {
      this.ensureGraph();
    } catch {
      return false;
    }
    const cue = this.cue;
    const generation = ++cue.generation;
    cue.loadedKey = null;
    cue.pausedAtMs = null;
    this.cueWantsPlay = false;
    cue.lastErrorAt = 0;
    if (!track) {
      try {
        cue.audio.pause();
        cue.audio.removeAttribute('src');
        cue.audio.load();
      } catch {
        // ignore
      }
      return true;
    }
    const audio = cue.audio;
    const absolute = new URL(track.url, window.location.href).href;
    const currentSrc = audio.currentSrc || audio.src;
    if (currentSrc !== absolute) {
      audio.pause();
      audio.src = absolute;
      audio.load();
    }
    const ok = await this.waitForLoad(audio, () => cue.generation, generation);
    if (!ok || cue.generation !== generation) return false;
    cue.loadedKey = `cue:${track.id}`;
    this.setRate(audio, 1, false);
    return true;
  }

  private seekCue(positionMs: number): void {
    this.seekAudio(this.cue.audio, Math.max(0, positionMs));
  }

  private async playCue(): Promise<boolean> {
    try {
      this.ensureGraph();
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
    } catch {
      // The error path below reports blocked playback.
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      this.emit('blocked', { mode: 'cue' });
      return false;
    }
    if (!this.cue.loadedKey) return false;
    try {
      await this.cue.audio.play();
      return true;
    } catch (error) {
      const name = (error as DOMException)?.name || '';
      if (name === 'NotAllowedError') this.emit('blocked', { mode: 'cue' });
      else if (name !== 'AbortError') {
        const now = Date.now();
        if (now - this.cue.lastErrorAt > 1500) {
          this.cue.lastErrorAt = now;
          this.emit('error', { mode: 'cue', message: 'The cue deck could not play that audio file.' });
        }
      }
      return false;
    }
  }

  private async applyRoomCue(room: RoomState, _serverNow: number): Promise<void> {
    const cueTrack = room.cueTrack;
    const dj = room.dj;
    const cueId = cueTrack?.id ?? null;
    if (cueId !== this.lastCueTrackId) {
      this.lastCueTrackId = cueId;
      this.lastCueRev = dj.cueRev;
      this.lastCuePlaying = dj.cuePlaying;
      this.lastCueAction = dj.cueAction;
      const ok = await this.loadCueTrack(cueTrack);
      if (ok && cueTrack) {
        this.seekCue(dj.cuePositionMs);
        this.cue.pausedAtMs = dj.cuePositionMs;
        if (dj.cuePlaying) {
          this.cueWantsPlay = true;
          this.cue.pausedAtMs = null;
          await this.playCue();
        }
      }
      return;
    }
    if (dj.cueRev !== this.lastCueRev) {
      const action = dj.cueAction;
      this.lastCueRev = dj.cueRev;
      this.lastCuePlaying = dj.cuePlaying;
      this.lastCueAction = action;
      if (!cueTrack || !this.cue.loadedKey) return;
      if (action === 'pause') {
        this.cueWantsPlay = false;
        this.cue.audio.pause();
        this.cue.pausedAtMs = this.cue.audio.currentTime * 1000;
        return;
      }
      if (action === 'play') {
        if (this.cue.pausedAtMs !== null) this.seekCue(this.cue.pausedAtMs);
        this.cue.pausedAtMs = null;
        this.cueWantsPlay = true;
        await this.playCue();
        return;
      }
      if (action === 'restart') {
        this.seekCue(0);
        this.cue.pausedAtMs = null;
        this.cueWantsPlay = true;
        await this.playCue();
        return;
      }
      if (action === 'seek') {
        this.seekCue(dj.cuePositionMs);
        if (dj.cuePlaying) {
          this.cue.pausedAtMs = null;
          this.cueWantsPlay = true;
          await this.playCue();
        } else {
          this.cueWantsPlay = false;
          this.cue.audio.pause();
          this.cue.pausedAtMs = dj.cuePositionMs;
        }
        return;
      }
      if (dj.cuePlaying) {
        this.cueWantsPlay = true;
        await this.playCue();
      } else {
        this.cueWantsPlay = false;
        this.cue.audio.pause();
        this.cue.pausedAtMs = this.cue.audio.currentTime * 1000;
      }
    }
  }

  /** Real master fade used by the DJ Studio "Fade in" / "Fade out" controls on the host. */
  fadeMaster(direction: 'in' | 'out', seconds: number): void {
    try {
      this.ensureGraph();
    } catch {
      return;
    }
    if (!this.graph || !this.ctx) return;
    const now = this.ctx.currentTime;
    const duration = clamp(seconds, 0.2, 15);
    const param = this.graph.master.gain;
    const target = direction === 'out' ? 0 : this.targetMaster;
    try {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + duration);
    } catch {
      param.value = target;
    }
  }

  /** Play a procedural soundboard effect through the local master output. */
  async playSound(id: string): Promise<void> {
    try {
      await this.unlock();
      this.ensureGraph();
    } catch {
      return;
    }
    if (!this.ctx || !this.graph) return;
    if (this.ctx.state !== 'running') return;
    try {
      triggerSound(this.ctx, this.graph.sfxBus, id);
    } catch (error) {
      console.warn('[soundboard] failed', error);
    }
  }

  getRoomActualPositionMs(): number | null {
    if (this.mode !== 'room') return null;
    const voice = this.voices[this.active];
    if (!voice.loadedKey || !this.roomCurrent) return null;
    const audio = voice.audio;
    return Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : null;
  }

  getRoomLoadedQueueItemId(): number | null {
    if (this.mode !== 'room' || !this.roomCurrent) return null;
    const voice = this.voices[this.active];
    return voice.loadedKey === this.roomCurrent.queueKey ? this.roomCurrent.queueItemId : null;
  }

  isRoomPlayingAudibly(): boolean {
    if (this.mode !== 'room') return false;
    const voice = this.voices[this.active];
    return Boolean(voice.loadedKey) && !voice.audio.paused && !voice.audio.ended;
  }

  hasRoomAudio(): boolean {
    return Boolean(this.roomCurrent) && this.mode === 'room';
  }

  async stopRoom(): Promise<void> {
    await this.enqueue(async () => {
      if (this.mode !== 'room') return;
      this.stopAllVoices();
      this.stopCueDeck();
      this.mode = 'idle';
      this.lastCueTrackId = null;
      this.lastCueRev = -1;
      this.applyNeutralChain();
      this.targetMaster = 0.85;
      this.applyMaster(this.localVolume, this.localMuted);
    });
  }

  /** Route audio elements to a specific output device when the browser supports setSinkId. */
  async setOutputDevice(deviceId: string): Promise<boolean> {
    const elements = [...this.voices.map((v) => v.audio), this.cue.audio];
    const target = !deviceId || deviceId === 'default' ? '' : deviceId;
    let supported = false;
    let allOk = true;
    for (const audio of elements) {
      const sinkable = audio as unknown as { setSinkId?: (id: string) => Promise<void> };
      if (typeof sinkable.setSinkId === 'function') {
        supported = true;
        try {
          await sinkable.setSinkId(target);
        } catch {
          allOk = false;
        }
      }
    }
    if (!supported) {
      this.emit('error', { mode: 'local', message: 'This browser cannot switch audio outputs. Use your system sound settings instead.' });
      return false;
    }
    if (!allOk) {
      this.emit('error', { mode: 'local', message: 'The selected output device could not be opened.' });
    }
    return allOk;
  }

  /** Fill a target array with live frequency data. Returns false before the first unlock. */
  readSpectrum(target: Uint8Array): boolean {
    if (!this.graph || !this.ctx || this.ctx.state !== 'running') return false;
    try {
      (this.graph.analyser.getByteFrequencyData as (array: Uint8Array) => void)(target);
      return true;
    } catch {
      return false;
    }
  }

  getSpectrumSize(): number {
    return 128;
  }

  /** Fill a target array with live time-domain samples for waveform views. */
  readWaveform(target: Uint8Array): boolean {
    if (!this.graph || !this.ctx || this.ctx.state !== 'running') return false;
    try {
      (this.graph.analyser.getByteTimeDomainData as (array: Uint8Array) => void)(target);
      return true;
    } catch {
      return false;
    }
  }

  getWaveformSize(): number {
    return this.graph?.analyser.fftSize ?? 256;
  }

  modeNow(): 'idle' | 'local' | 'room' {
    return this.mode;
  }
}

export const audioEngine = new AudioEngine();
