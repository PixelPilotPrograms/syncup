import dgram from 'node:dgram';
import { DISCOVERY_PORT, VERSION, getLanUrls } from './config';
import { getSetting } from './db';
import { isPrivateNetworkHost } from './util';

export type NearbyHost = {
  address: string;
  port: number;
  url: string;
  name: string;
  version: string;
  lastSeen: number;
};

type Beacon = { app: string; name: string; port: number; version: string; rooms?: number };

/** Local-network discovery over UDP broadcast. Works only on networks that allow broadcast traffic. */
export class LanDiscovery {
  private socket: dgram.Socket | null = null;
  private beaconTimer: NodeJS.Timeout | null = null;
  private hosts = new Map<string, NearbyHost>();
  private servicePort: number | null = null;

  start(servicePort: number): void {
    this.servicePort = servicePort;
    if (process.env.SYNCUP_DISABLE_DISCOVERY === '1') return;
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = socket;
      socket.on('error', (error) => {
        console.warn(`[discovery] UDP discovery unavailable: ${error.message}`);
      });
      socket.on('message', (msg, rinfo) => this.onMessage(msg, rinfo.address));
      socket.bind(DISCOVERY_PORT, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // ignore
        }
        this.sendBeacon();
        this.beaconTimer = setInterval(() => this.sendBeacon(), 5000);
        this.beaconTimer.unref();
      });
    } catch (error) {
      console.warn('[discovery] Could not start LAN discovery:', error instanceof Error ? error.message : error);
    }
  }

  stop(): void {
    if (this.beaconTimer) clearInterval(this.beaconTimer);
    this.beaconTimer = null;
    try {
      this.socket?.close();
    } catch {
      // ignore
    }
    this.socket = null;
  }

  private sendBeacon(): void {
    if (!this.socket || !this.servicePort) return;
    const beacon: Beacon = {
      app: 'syncup',
      name: getSetting('server_name', 'SyncUp'),
      port: this.servicePort,
      version: VERSION,
    };
    const data = Buffer.from(JSON.stringify(beacon));
    try {
      this.socket.send(data, 0, data.length, DISCOVERY_PORT, '255.255.255.255');
    } catch {
      // Broadcast is not available on every network or container.
    }
  }

  private onMessage(msg: Buffer, address: string): void {
    try {
      if (msg.length > 2048) return;
      const beacon = JSON.parse(msg.toString('utf8')) as Beacon;
      if (!beacon || beacon.app !== 'syncup') return;
      const port = Number(beacon.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
      if (address === '127.0.0.1' || address === '::1') return;
      const key = `${address}:${port}`;
      this.hosts.set(key, {
        address,
        port,
        url: `http://${address}:${port}`,
        name: String(beacon.name || 'SyncUp host').slice(0, 60),
        version: String(beacon.version || '').slice(0, 20),
        lastSeen: Date.now(),
      });
      if (this.hosts.size > 30) {
        const oldest = [...this.hosts.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
        if (oldest) this.hosts.delete(oldest[0]);
      }
    } catch {
      // Ignore unrelated UDP traffic.
    }
  }

  getHosts(): NearbyHost[] {
    const cutoff = Date.now() - 25_000;
    for (const [key, host] of this.hosts) if (host.lastSeen < cutoff) this.hosts.delete(key);
    return [...this.hosts.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

export type ProbedHost = {
  name: string;
  url: string;
  version: string;
  rooms: unknown[];
};

/** Probe another SyncUp host on the local network. Only private/local addresses are allowed. */
export async function probeHost(rawUrl: string): Promise<ProbedHost> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid host address, such as http://192.168.1.20:3000');
  }
  if (parsed.protocol !== 'http:') throw new Error('Only local http:// addresses can be probed.');
  if (!isPrivateNetworkHost(parsed.hostname)) throw new Error('Only private/local network addresses are allowed.');
  if (parsed.username || parsed.password) throw new Error('Host addresses cannot include credentials.');
  const port = parsed.port ? Number(parsed.port) : 80;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use a local port between 1024 and 65535.');
  const origin = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  let health: Response;
  try {
    health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
  } catch {
    throw new Error('No SyncUp host answered at that address.');
  }
  if (!health.ok) throw new Error('That address did not answer like a SyncUp host.');
  const info = (await health.json()) as { app?: string; serverName?: string; version?: string };
  if (info.app !== 'syncup') throw new Error('That address is not a SyncUp host.');
  let rooms: unknown[] = [];
  try {
    const roomsResponse = await fetch(`${origin}/api/rooms/public`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
    if (roomsResponse.ok) {
      const data = (await roomsResponse.json()) as { rooms?: unknown[] };
      rooms = Array.isArray(data.rooms) ? data.rooms : [];
    }
  } catch {
    rooms = [];
  }
  return { name: String(info.serverName || 'SyncUp host').slice(0, 60), url: origin, version: String(info.version || ''), rooms };
}

export function localAddressHints(): string[] {
  return [...getLanUrls(), `http://localhost:${process.env.PORT || 3000}`];
}
