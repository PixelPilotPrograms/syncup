import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WsServerMessage } from '../../shared/types';
import { getToken } from '../lib/api';
import { useAuth } from './auth';
import { useToast } from './toast';

type SocketStatus = 'idle' | 'connecting' | 'online' | 'reconnecting';
type Listener = (message: WsServerMessage) => void;
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number };

type SocketContextValue = {
  status: SocketStatus;
  connected: boolean;
  serverName: string;
  serverOffset: number;
  serverNow: () => number;
  request: <T = unknown>(type: string, payload?: Record<string, unknown>) => Promise<T>;
  send: (type: string, payload?: Record<string, unknown>) => void;
  on: (type: string, listener: Listener) => () => void;
};

const SocketContext = createContext<SocketContextValue | null>(null);

function socketUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const token = user ? getToken() : '';
  const { toast } = useToast();
  const [status, setStatus] = useState<SocketStatus>('idle');
  const [serverName, setServerName] = useState('SyncUp');
  const [serverOffset, setServerOffset] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const statusRef = useRef<SocketStatus>('idle');
  const listenersRef = useRef<Map<string, Set<Listener>>>(new Map());
  const pendingRef = useRef<Map<string, Pending>>(new Map());
  const offsetRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);
  const closedByUsRef = useRef(false);
  const reqCounterRef = useRef(0);
  const connectRef = useRef<(() => void) | null>(null);
  const waitersRef = useRef<{ resolve: () => void; reject: (error: Error) => void; timer: number }[]>([]);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const changeStatus = useCallback((next: SocketStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const emitLocal = useCallback((type: string, message: WsServerMessage) => {
    const listeners = listenersRef.current.get(type);
    if (!listeners) return;
    for (const listener of listeners) {
      try {
        listener(message);
      } catch (error) {
        console.error(`[socket] listener for ${type} failed`, error);
      }
    }
  }, []);

  const resolveWaiters = useCallback(() => {
    const waiters = waitersRef.current;
    waitersRef.current = [];
    for (const waiter of waiters) {
      window.clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }, []);

  const rejectWaiters = useCallback((message: string) => {
    const waiters = waitersRef.current;
    waitersRef.current = [];
    for (const waiter of waiters) {
      window.clearTimeout(waiter.timer);
      waiter.reject(new Error(message));
    }
  }, []);

  const rejectPending = useCallback((message: string) => {
    const pending = [...pendingRef.current.values()];
    pendingRef.current.clear();
    for (const item of pending) {
      window.clearTimeout(item.timer);
      item.reject(new Error(message));
    }
  }, []);

  const handleMessage = useCallback(
    (raw: string) => {
      let message: WsServerMessage & { reqId?: string; error?: string; code?: string };
      try {
        message = JSON.parse(raw) as typeof message;
      } catch {
        return;
      }
      if (!message || typeof message.type !== 'string') return;

      if (message.type === 'pong') {
        const now = Date.now();
        const rtt = Math.max(0, now - Number(message.t || now));
        const sample = Number(message.serverTime) + rtt / 2 - now;
        offsetRef.current = offsetRef.current === 0 ? sample : offsetRef.current * 0.8 + sample * 0.2;
        setServerOffset(offsetRef.current);
        emitLocal('pong', message);
        return;
      }
      if (message.type === 'hello') {
        offsetRef.current = Number(message.serverTime) - Date.now();
        setServerOffset(offsetRef.current);
        setServerName(message.serverName || 'SyncUp');
        changeStatus('online');
        attemptsRef.current = 0;
        resolveWaiters();
        emitLocal('hello', message);
        try {
          wsRef.current?.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        } catch {
          // ignore
        }
        return;
      }
      if (message.type === 'ack') {
        const reqId = message.reqId;
        if (!reqId) return;
        const pending = pendingRef.current.get(reqId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingRef.current.delete(reqId);
          pending.resolve((message as { data?: unknown }).data);
        }
        return;
      }
      if (message.type === 'error') {
        if (message.reqId) {
          const pending = pendingRef.current.get(message.reqId);
          if (pending) {
            window.clearTimeout(pending.timer);
            pendingRef.current.delete(message.reqId);
            pending.reject(new Error(message.error || 'Request failed.'));
            return;
          }
        }
        if (message.code === 'AUTH_FAILED') {
          window.dispatchEvent(new CustomEvent('syncup:unauthorized'));
          return;
        }
        emitLocal('error', message);
        return;
      }
      if (message.type === 'notification') {
        toastRef.current(message.message, message.level || 'info');
        emitLocal('notification', message);
        return;
      }
      emitLocal(message.type, message);
    },
    [changeStatus, emitLocal, resolveWaiters],
  );

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    attemptsRef.current += 1;
    const delay = Math.min(5000, 700 * 2 ** Math.min(attemptsRef.current - 1, 3)) + Math.random() * 250;
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      connectRef.current?.();
    }, delay);
  }, []);

  const connect = useCallback(() => {
    if (!token) return;
    const existing = wsRef.current;
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return;
    closedByUsRef.current = false;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    changeStatus(attemptsRef.current > 0 ? 'reconnecting' : 'connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(socketUrl());
    } catch {
      changeStatus('reconnecting');
      scheduleReconnect();
      return;
    }
    wsRef.current = ws;
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      try {
        ws.send(JSON.stringify({ type: 'auth', token }));
      } catch {
        // onclose will schedule a retry.
      }
    };
    ws.onmessage = (event) => {
      if (wsRef.current === ws) handleMessage(String(event.data));
    };
    ws.onerror = () => {
      // onclose handles reconnect.
    };
    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      rejectPending('The connection to the host was lost. Reconnecting…');
      if (closedByUsRef.current) {
        changeStatus('idle');
        return;
      }
      changeStatus('reconnecting');
      rejectWaiters('The host is reconnecting. Try again in a moment.');
      scheduleReconnect();
    };
  }, [token, changeStatus, handleMessage, rejectPending, rejectWaiters, scheduleReconnect]);

  useEffect(() => {
    if (!token || !user) {
      closedByUsRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, 'Signed out');
      rejectPending('Signed out.');
      rejectWaiters('Signed out.');
      changeStatus('idle');
      return;
    }
    attemptsRef.current = 0;
    connectRef.current = connect;
    connect();
    const onOnline = () => {
      if (closedByUsRef.current) return;
      attemptsRef.current = 0;
      connectRef.current?.();
    };
    window.addEventListener('online', onOnline);
    return () => {
      closedByUsRef.current = true;
      window.removeEventListener('online', onOnline);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, 'Leaving');
      rejectPending('Connection closed.');
      rejectWaiters('Connection closed.');
    };
  }, [token, user?.id, connect, changeStatus, rejectPending, rejectWaiters]);

  useEffect(() => {
    if (status !== 'online') return;
    const timer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        } catch {
          // ignore
        }
      }
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [status]);

  const waitForOnline = useCallback(
    (timeoutMs = 9000): Promise<void> => {
      if (statusRef.current === 'online' && wsRef.current?.readyState === WebSocket.OPEN) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const waiter = {
          resolve,
          reject,
          timer: window.setTimeout(() => {
            waitersRef.current = waitersRef.current.filter((w) => w !== waiter);
            reject(new Error('Could not connect to the SyncUp host. Check that it is running.'));
          }, timeoutMs),
        };
        waitersRef.current.push(waiter);
      });
    },
    [],
  );

  const request = useCallback(
    async <T = unknown,>(type: string, payload: Record<string, unknown> = {}): Promise<T> => {
      await waitForOnline();
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected to the SyncUp host.');
      const reqId = `${Date.now().toString(36)}-${++reqCounterRef.current}-${Math.random().toString(36).slice(2, 6)}`;
      return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingRef.current.delete(reqId);
          reject(new Error('The host did not respond. Try again.'));
        }, 12_000);
        pendingRef.current.set(reqId, { resolve: resolve as (value: unknown) => void, reject, timer });
        try {
          ws.send(JSON.stringify({ ...payload, type, reqId }));
        } catch {
          window.clearTimeout(timer);
          pendingRef.current.delete(reqId);
          reject(new Error('Could not send the request to the host.'));
        }
      });
    },
    [waitForOnline],
  );

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ ...payload, type }));
    } catch {
      // ignore
    }
  }, []);

  const on = useCallback((type: string, listener: Listener) => {
    let set = listenersRef.current.get(type);
    if (!set) {
      set = new Set();
      listenersRef.current.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }, []);

  const value = useMemo<SocketContextValue>(
    () => ({
      status,
      connected: status === 'online',
      serverName,
      serverOffset,
      serverNow: () => Date.now() + offsetRef.current,
      request,
      send,
      on,
    }),
    [status, serverName, serverOffset, request, send, on],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
