import { createContext, useContext } from 'react';
import type { ChatMessage, RoomState } from '../../shared/types';

export type InviteInfo = {
  code: string;
  joinUrl: string;
  qrDataUrl: string;
  lanUrls: string[];
  baseUrl: string;
};

export type RoomContextValue = {
  code: string;
  state: RoomState;
  isHost: boolean;
  connected: boolean;
  /** Estimated server clock (ms since epoch), corrected for network offset. */
  serverNow: () => number;
  messages: ChatMessage[];
  /** Sends a WS request scoped to this room (adds `code` and returns the ack data). */
  request: <T = unknown>(type: string, payload?: Record<string, unknown>) => Promise<T>;
  /** Fire-and-forget WS message scoped to this room. */
  send: (type: string, payload?: Record<string, unknown>) => void;
  invite: InviteInfo | null;
  inviteLoading: boolean;
  openInvite: () => void;
  leaveRoom: () => Promise<void>;
  hostAudioReady: boolean;
  enableHostAudio: () => void;
};

export const RoomContext = createContext<RoomContextValue | null>(null);

export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error('useRoom must be used inside a room');
  return ctx;
}
