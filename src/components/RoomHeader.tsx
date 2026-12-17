import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  QrCode,
  Radio,
  SlidersHorizontal,
  Square,
  Volume2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { cn, roomTheme } from '../lib/format';
import { useRoom } from '../state/room';
import { useToast } from '../state/toast';
import { ConfirmDialog, Logo, Spinner } from './ui';

export function RoomHeader({ variant = 'room' }: { variant?: 'room' | 'dj' }) {
  const room = useRoom();
  const { state, isHost, connected, hostAudioReady, enableHostAudio } = room;
  const { toast } = useToast();
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const theme = roomTheme(state.room.theme);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(state.room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast(`Room code: ${state.room.code}`, 'info');
    }
  };

  const onLeaveClick = () => {
    if (isHost) setLeaveOpen(true);
    else void room.leaveRoom();
  };

  const endAndLeave = async () => {
    if (ending) return;
    setEnding(true);
    try {
      await room.request('room:close');
      navigate('/rooms');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not end the room.', 'error');
      setEnding(false);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b bg-[var(--bg)]/85 backdrop-blur-xl" style={{ borderColor: 'var(--line)' }}>
        <div className="mx-auto flex h-16 max-w-[1500px] items-center gap-2 px-3 sm:gap-3 sm:px-5">
          <button type="button" className="icon-btn shrink-0" onClick={onLeaveClick} title={isHost ? 'End room & leave' : 'Leave room'} aria-label={isHost ? 'End room and leave' : 'Leave room'}>
            <ArrowLeft size={17} />
          </button>

          <Link to="/" className="hidden shrink-0 sm:block" aria-label="SyncUp home">
            <Logo compact size="sm" />
          </Link>

          <span className={cn('hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/15 text-white sm:flex', theme.gradient)} aria-hidden="true">
            <Radio size={14} />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-display text-sm font-semibold sm:text-base">{state.room.name}</h1>
              {isHost && <span className="chip chip-accent hidden !px-2 !py-0.5 text-[9px] sm:inline-flex">Host</span>}
            </div>
            <button type="button" onClick={() => void copyCode()} className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold tracking-[0.16em] text-[var(--text-2)] transition hover:text-violet-300" title="Copy room code">
              {state.room.code}
              {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={10} />}
            </button>
          </div>

          <span
            className={cn(
              'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:inline-flex',
              connected ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300' : 'border-amber-400/25 bg-amber-500/10 text-amber-300',
            )}
            title={connected ? 'Connected to the host over WebSocket' : 'Connection lost — trying to reconnect'}
          >
            {connected ? <Wifi size={12} /> : <WifiOff size={12} className="animate-pulse" />}
            {connected ? 'Live' : 'Reconnecting…'}
          </span>

          {isHost && !hostAudioReady && (
            <button type="button" className="btn btn-sm border border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25" onClick={enableHostAudio} title="Some browsers block audio until you tap. Enable playback on this device.">
              <Volume2 size={14} />
              <span className="hidden md:inline">Enable host audio</span>
              <span className="md:hidden">Audio</span>
            </button>
          )}

          <button type="button" className="btn btn-secondary btn-sm" onClick={room.openInvite} title="Invite friends with QR code or link">
            <QrCode size={15} />
            <span className="hidden lg:inline">Invite</span>
          </button>

          {variant === 'room' ? (
            <Link to={`/room/${state.room.code}/dj`} className="btn btn-primary btn-sm" title="Open DJ Studio">
              <SlidersHorizontal size={15} />
              <span className="hidden sm:inline">DJ Studio</span>
            </Link>
          ) : (
            <Link to={`/room/${state.room.code}`} className="btn btn-primary btn-sm" title="Back to the listening room">
              <Radio size={15} />
              <span className="hidden sm:inline">Listening Room</span>
            </Link>
          )}

          {isHost && (
            <button type="button" className="icon-btn shrink-0 hover:!border-rose-400/40 hover:!text-rose-300" onClick={() => setLeaveOpen(true)} title="End room" aria-label="End room">
              <Square size={15} />
            </button>
          )}
        </div>
      </header>

      <ConfirmDialog
        open={leaveOpen}
        title="End this room?"
        message="You are the host. If you leave, nobody can hear the music, so leaving ends the room for everyone. Keep this device on and SyncUp open for the whole session."
        confirmLabel={ending ? 'Ending…' : 'End room for everyone'}
        danger
        busy={ending}
        onCancel={() => setLeaveOpen(false)}
        onConfirm={() => void endAndLeave()}
      />
    </>
  );
}

/** Small shared component for locked / unavailable controls. */
export function PermissionHint({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-amber-400/20 bg-amber-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-amber-200/90">{children}</p>;
}

export function LoadingDots() {
  return <Spinner size={14} />;
}
