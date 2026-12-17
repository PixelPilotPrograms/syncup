import { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { cn } from '../lib/format';

export function EqualizerBars({ playing = true, bars = 5, className, barClassName }: { playing?: boolean; bars?: number; className?: string; barClassName?: string }) {
  const heights = [0.45, 0.85, 0.62, 1, 0.52, 0.78, 0.4];
  return (
    <span className={cn('inline-flex h-5 items-end gap-[3px]', className)} aria-hidden="true">
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          className={cn('animate-eq-bar block w-[3px] rounded-full bg-current', barClassName)}
          style={{ height: `${Math.round(heights[i % heights.length] * 100)}%`, animationDelay: `${(i * 0.13).toFixed(2)}s`, animationPlayState: playing ? 'running' : 'paused', opacity: playing ? 1 : 0.45 }}
        />
      ))}
    </span>
  );
}

function setupCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; width: number; height: number } | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const pixelWidth = Math.floor(width * dpr);
  const pixelHeight = Math.floor(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/**
 * Mirrored spectrum bars. On the host (or local playback) this reads the real AnalyserNode.
 * Guests see a smooth session pulse because audio only plays on the host device.
 */
export function Spectrum({
  playing,
  live,
  bars = 44,
  className,
  height = 96,
  accent = 'violet',
}: {
  playing: boolean;
  live: boolean;
  bars?: number;
  className?: string;
  height?: number;
  accent?: 'violet' | 'blue' | 'pink';
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playingRef = useRef(playing);
  const liveRef = useRef(live);
  playingRef.current = playing;
  liveRef.current = live;

  useEffect(() => {
    let raf = 0;
    const data = new Uint8Array(audioEngine.getSpectrumSize());
    const palette = accent === 'blue' ? ['#3B82F6', '#60A5FA', '#C084FC'] : accent === 'pink' ? ['#EC4899', '#C084FC', '#8B5CF6'] : ['#8B5CF6', '#C084FC', '#60A5FA'];
    const smoothed = new Float32Array(bars);
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const surface = setupCanvas(canvas);
      if (!surface) return;
      const { ctx, width, h: _h } = { ...surface, h: surface.height };
      const h = height;
      const t = now / 1000;
      const isLive = liveRef.current && audioEngine.readSpectrum(data);
      const isPlaying = playingRef.current;
      const gap = Math.max(1.5, width / bars / 4.5);
      const barWidth = (width - gap * (bars - 1)) / bars;
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, palette[1]);
      gradient.addColorStop(0.45, palette[0]);
      gradient.addColorStop(1, palette[2]);
      ctx.fillStyle = gradient;
      const center = h / 2;
      for (let i = 0; i < bars; i += 1) {
        let value: number;
        if (isLive) {
          const index = Math.min(data.length - 1, Math.floor((i / bars) * data.length * 0.72));
          value = Math.pow(data[index] / 255, 0.85);
          value = Math.max(value, 0.03);
        } else {
          const n = i / bars;
          const wave = 0.5 + 0.5 * Math.sin(t * (isPlaying ? 3.2 : 0.8) + i * 0.48);
          const wave2 = 0.5 + 0.5 * Math.sin(t * (isPlaying ? 5.4 : 1.1) + i * 0.23 + 1.3);
          const shape = Math.pow(Math.sin(Math.PI * n), 0.7);
          value = isPlaying ? Math.max(0.07, (wave * 0.62 + wave2 * 0.38) * shape) : 0.045 + 0.025 * shape;
        }
        smoothed[i] = smoothed[i] * 0.55 + value * 0.45;
        const barHeight = Math.max(3, smoothed[i] * (h - 8));
        const x = i * (barWidth + gap);
        const y = center - barHeight / 2;
        const radius = Math.min(barWidth / 2, 3);
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, barWidth, barHeight, radius);
        else ctx.rect(x, y, barWidth, barHeight);
        ctx.fill();
      }
      if (isPlaying) {
        const glow = ctx.createRadialGradient(width / 2, center, 0, width / 2, center, width * 0.45);
        glow.addColorStop(0, accent === 'blue' ? 'rgba(59,130,246,0.10)' : accent === 'pink' ? 'rgba(236,72,153,0.10)' : 'rgba(139,92,246,0.10)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, h);
        ctx.globalCompositeOperation = 'source-over';
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bars, height, accent]);

  return <canvas ref={canvasRef} className={cn('block w-full', className)} style={{ height }} aria-hidden="true" />;
}

/** Oscilloscope-style waveform. Live data on the host; a soft session wave on guest devices. */
export function Waveform({
  playing,
  live,
  className,
  height = 112,
  amplitude = 0.8,
}: {
  playing: boolean;
  live: boolean;
  className?: string;
  height?: number;
  amplitude?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playingRef = useRef(playing);
  const liveRef = useRef(live);
  const ampRef = useRef(amplitude);
  playingRef.current = playing;
  liveRef.current = live;
  ampRef.current = amplitude;

  useEffect(() => {
    let raf = 0;
    const data = new Uint8Array(audioEngine.getWaveformSize());
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const surface = setupCanvas(canvas);
      if (!surface) return;
      const { ctx, width } = surface;
      const h = height;
      const mid = h / 2;
      const t = now / 1000;
      const isPlaying = playingRef.current;
      const isLive = liveRef.current && audioEngine.readWaveform(data);

      // Subtle center line + grid.
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < width; gx += 32) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(width, mid);
      ctx.stroke();

      const gradient = ctx.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, '#3B82F6');
      gradient.addColorStop(0.5, '#C084FC');
      gradient.addColorStop(1, '#8B5CF6');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(139,92,246,0.65)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      const points = 160;
      for (let i = 0; i <= points; i += 1) {
        const p = i / points;
        let v: number;
        if (isLive) {
          const index = Math.min(data.length - 1, Math.floor(p * (data.length - 1)));
          v = (data[index] - 128) / 128;
        } else {
          const env = Math.sin(Math.PI * p);
          v = isPlaying
            ? (Math.sin(p * Math.PI * 7 + t * 4.2) * 0.45 + Math.sin(p * Math.PI * 15 - t * 2.6) * 0.22 + Math.sin(p * Math.PI * 3 + t * 1.3) * 0.3) * env * 0.55
            : Math.sin(p * Math.PI * 4 + t * 0.8) * 0.035 * env;
        }
        const x = p * width;
        const y = mid + v * ampRef.current * (h * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [height]);

  return <canvas ref={canvasRef} className={cn('block w-full', className)} style={{ height }} aria-hidden="true" />;
}
