import Constants from 'expo-constants';

/**
 * ICE configuration from `app.config.ts` extras (ENV-driven) with sensible
 * defaults. TURN/STUN are optional: host candidates work on local networks.
 */
export type IceConfig = {
  stunServer: string;
  turnUrl: string;
  turnUsername: string;
  turnCredential: string;
};

const DEFAULTS: IceConfig = {
  stunServer: 'stun:stun.l.google.com:19302',
  turnUrl: '',
  turnUsername: '',
  turnCredential: '',
};

function withScheme(value: string, fallback: 'stun' | 'turn'): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  // Providers often give "host:port" without the URI scheme. WebRTC requires
  // one ("turn:host:port", "stun:host:port").
  if (/^(stun|stuns|turn|turns):/i.test(trimmed)) return trimmed;
  return `${fallback}:${trimmed}`;
}

function turnUrls(value: string): string[] {
  const normalized = withScheme(value, 'turn');
  if (!normalized) return [];
  // TLS is already a single transport.
  if (/^turns:/i.test(normalized)) return [normalized];
  // Respect an explicit transport choice.
  if (/[?&]transport=/i.test(normalized)) return [normalized];
  const base = normalized.split('?')[0];
  // Mobile carriers frequently block UDP, so offer TCP as a fallback on the
  // same TURN port.
  return [`${base}?transport=udp`, `${base}?transport=tcp`];
}

export function iceConfig(): IceConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const stunServer =
    typeof extra.stunServer === 'string' && extra.stunServer
      ? withScheme(extra.stunServer, 'stun')
      : DEFAULTS.stunServer;
  return {
    stunServer,
    turnUrl: typeof extra.turnUrl === 'string' ? withScheme(extra.turnUrl, 'turn') : '',
    turnUsername: typeof extra.turnUsername === 'string' ? extra.turnUsername : '',
    turnCredential: typeof extra.turnCredential === 'string' ? extra.turnCredential : '',
  };
}

export type RtcIceServer = {urls: string | string[]; username?: string; credential?: string};

/** True when a TURN relay is configured (needed behind mobile/CGNAT). */
export function hasTurnServer(cfg: IceConfig = iceConfig()): boolean {
  return cfg.turnUrl.trim().length > 0;
}

export function rtcIceServers(cfg: IceConfig = iceConfig()): RtcIceServer[] {
  const servers: RtcIceServer[] = [];
  if (cfg.stunServer) servers.push({urls: cfg.stunServer});
  const urls = turnUrls(cfg.turnUrl);
  if (urls.length > 0) {
    const turn: RtcIceServer = {urls};
    if (cfg.turnUsername) turn.username = cfg.turnUsername;
    if (cfg.turnCredential) turn.credential = cfg.turnCredential;
    servers.push(turn);
  }
  return servers;
}