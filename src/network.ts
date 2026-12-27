import type {
  GameStats,
  NetEventPacket,
  NetPingPacket,
  NetPlayerPacket,
  NetStatus,
  NetWorldSyncPacket,
  OrbSyncItem,
  PlayerId,
  PlayerState,
  RemoteInterpState,
  RopeState,
  TestOrb
} from './types';

/** Default Cloudflare Workers WebSocket relay endpoint (reusing villia-relay architecture) */
export const RELAY_WS_URL = 'wss://villia-relay.你的子域.workers.dev/ws';
export const DEFAULT_RELAY_WS_URL = RELAY_WS_URL;

/** Room prefix isolating Borobudur co-op rooms from VILLIA villa rooms */
export const ROOM_PREFIX = 'borobudur-';
export const DEFAULT_ROOM_CODE = 'borobudur-01';

export const RELAY_WS_STORAGE_KEY = 'borobudur_relay_ws_url';
export const ROOM_STORAGE_KEY = 'borobudur_room_code';

/** China-accessible public STUN servers matching villia-relay setup */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.chat.bilibili.com:3478' }
];

/** Keepalive heartbeat interval: every 15 seconds send {"type":"__ping"} */
const HEARTBEAT_MS = 15000;
/** High-frequency player & rope sync (~30Hz) */
const SEND_INTERVAL_MS = 33;
/** Host authoritative world/orb/victory sync (~10Hz) */
const WORLD_SYNC_INTERVAL_MS = 100;
/** Exponential backoff delays for auto-reconnect: 1s → 2s → 4s */
const RECONNECT_BACKOFF_MS = [1000, 2000, 4000] as const;
const RTT_SMOOTH_WINDOW = 3;
const DATA_CHANNEL_LABEL = 'borobudur-tether';

type SignalMessage =
  | { type: 'peer_ready'; senderId: string; role: PlayerId; sentAt: number }
  | { type: 'webrtc_offer'; senderId: string; role: PlayerId; sdp: RTCSessionDescriptionInit }
  | { type: 'webrtc_answer'; senderId: string; role: PlayerId; sdp: RTCSessionDescriptionInit }
  | { type: 'webrtc_ice'; senderId: string; role: PlayerId; candidate: RTCIceCandidateInit }
  | NetPlayerPacket
  | NetWorldSyncPacket
  | NetEventPacket
  | NetPingPacket;

export interface NetworkCallbacks {
  onStatus: (status: NetStatus, label: string) => void;
  onRtt: (ms: number | null) => void;
  onRoleChange?: (role: PlayerId) => void;
  onRemoteEvent: (event: NetEventPacket['event']) => void;
  onWorldSync?: (packet: NetWorldSyncPacket) => void;
}

export function normalizeRoomCode(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
  if (!cleaned) return DEFAULT_ROOM_CODE;
  if (cleaned.startsWith(ROOM_PREFIX)) return cleaned;
  return `${ROOM_PREFIX}${cleaned}`.slice(0, 40);
}

export function isUsableRelayWsUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || !/^wss?:\/\/[^\s]+$/i.test(trimmed)) return false;
  if (trimmed.includes('你的子域') || /your[-_]?subdomain/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'wss:' || parsed.protocol === 'ws:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function getEffectiveRelayWsUrl(
  search = typeof window !== 'undefined' ? window.location.search : ''
): string {
  try {
    const fromUrl = new URLSearchParams(search).get('relay')?.trim();
    if (fromUrl && /^wss?:\/\//i.test(fromUrl)) {
      return fromUrl;
    }
  } catch {
    // ignore URL parse errors
  }
  try {
    const saved = localStorage.getItem(RELAY_WS_STORAGE_KEY)?.trim();
    if (saved && /^wss?:\/\//i.test(saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return RELAY_WS_URL;
}

export function setStoredRelayWsUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim();
  try {
    if (!cleaned || cleaned === RELAY_WS_URL) {
      localStorage.removeItem(RELAY_WS_STORAGE_KEY);
      return cleaned || RELAY_WS_URL;
    }
    localStorage.setItem(RELAY_WS_STORAGE_KEY, cleaned);
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

export function getEffectiveRoomCode(
  search = typeof window !== 'undefined' ? window.location.search : ''
): string {
  try {
    const fromUrl = new URLSearchParams(search).get('room')?.trim();
    if (fromUrl) {
      return normalizeRoomCode(fromUrl);
    }
  } catch {
    // ignore URL parse errors
  }
  try {
    const saved = localStorage.getItem(ROOM_STORAGE_KEY)?.trim();
    if (saved) {
      return normalizeRoomCode(saved);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ROOM_CODE;
}

export function setStoredRoomCode(rawRoom: string): string {
  const normalized = normalizeRoomCode(rawRoom);
  try {
    localStorage.setItem(ROOM_STORAGE_KEY, normalized);
  } catch {
    // ignore storage errors
  }
  return normalized;
}

export function hasInviteParams(
  search = typeof window !== 'undefined' ? window.location.search : ''
): boolean {
  try {
    const params = new URLSearchParams(search);
    const relay = params.get('relay')?.trim() ?? '';
    const room = params.get('room')?.trim() ?? '';
    return isUsableRelayWsUrl(relay) && room.length > 0;
  } catch {
    return false;
  }
}

export function buildInviteUrl(relayUrl: string, roomCode: string): string {
  const normalizedRoom = normalizeRoomCode(roomCode);
  const url = new URL(window.location.href);
  url.searchParams.set('relay', relayUrl.trim());
  url.searchParams.set('room', normalizedRoom);
  return url.toString();
}

function buildCfRoomWsUrl(baseUrl: string, roomCode: string, clientId: string, role: PlayerId): string {
  try {
    const u = new URL(baseUrl);
    u.searchParams.set('room', roomCode);
    u.searchParams.set('clientId', clientId);
    u.searchParams.set('role', role);
    return u.toString();
  } catch {
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}room=${encodeURIComponent(roomCode)}&clientId=${encodeURIComponent(clientId)}&role=${role}`;
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Dual-mode online adapter reusing the `villia-relay` Cloudflare Workers architecture:
 * 1. Connects to Cloudflare Workers WebSocket signaling room (`borobudur-*` prefix)
 * 2. Upgrades automatically to WebRTC DataChannel P2P when both peers join
 * 3. Falls back seamlessly to WebSocket relay if P2P fails or is not yet open
 * 4. Heartbeats every 15s (`{"type":"__ping"}` / `{"type":"__pong"}`) with exponential backoff reconnect (1s → 2s → 4s)
 */
export class NetworkAdapter {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private role: PlayerId = 'p1';
  private clientId = '';
  private activeUrl = '';
  private activeRoom = DEFAULT_ROOM_CODE;
  private manualDisconnect = true;
  private status: NetStatus = 'idle';
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private lastSendAt = 0;
  private lastWorldSyncAt = 0;
  private lastPingAt = 0;
  private rttSamples: number[] = [];
  private currentRttMs: number | null = null;
  private readonly callbacks: NetworkCallbacks;

  readonly remote: RemoteInterpState = {
    targetX: 295,
    targetY: 492,
    targetVx: 0,
    targetVy: 0,
    facing: 1,
    grounded: true,
    jumping: false,
    anchored: false,
    dangling: false,
    ropeStart: null,
    ropeEnd: null,
    ropeTension: 0,
    ropeTaut: false,
    lastPacketAt: 0,
    hasData: false
  };

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
    this.bindLifecycleRecovery();
  }

  getRole(): PlayerId {
    return this.role;
  }

  setRole(role: PlayerId): void {
    if (this.role === role) return;
    this.role = role;
    this.callbacks.onRoleChange?.(role);
  }

  getStatus(): NetStatus {
    return this.status;
  }

  getRttMs(): number | null {
    return this.currentRttMs;
  }

  getRoomCode(): string {
    return this.activeRoom;
  }

  isActive(): boolean {
    return this.status === 'relay' || this.status === 'p2p';
  }

  isHost(): boolean {
    return this.role === 'p1';
  }

  connect(rawUrl: string, rawRoom: string): void {
    this.teardownAll();
    this.manualDisconnect = false;
    this.reconnectAttempt = 0;
    this.rttSamples = [];
    this.currentRttMs = null;

    const cleanRoom = setStoredRoomCode(rawRoom);
    const base = setStoredRelayWsUrl(rawUrl);
    this.activeRoom = cleanRoom;
    this.activeUrl = base;
    this.clientId = `boro_${this.role}_${Math.random().toString(36).slice(2, 8)}`;

    if (!isUsableRelayWsUrl(base)) {
      this.manualDisconnect = true;
      this.setStatus('error', '请先填入有效的 Workers 信令地址（wss://...）');
      return;
    }

    this.openSocket(false);
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.reconnectAttempt = 0;
    this.teardownAll();
    this.remote.hasData = false;
    this.remote.ropeStart = null;
    this.remote.ropeEnd = null;
    this.updateRtt(null);
    this.setStatus('idle', '未连接 · 优先 WebRTC P2P + CF WS 兜底');
  }

  sendLocalState(player: PlayerState, rope: RopeState, nowMs: number): void {
    if (!this.isActive()) return;
    if (nowMs - this.lastSendAt < SEND_INTERVAL_MS) return;
    this.lastSendAt = nowMs;

    const startNode = rope.nodes[0];
    const endNode = rope.nodes[rope.nodes.length - 1];

    const pkt: NetPlayerPacket = {
      type: 'STATE',
      senderId: this.clientId,
      role: this.role,
      x: round1(player.x),
      y: round1(player.y),
      vx: Math.round(player.vx),
      vy: Math.round(player.vy),
      facing: player.facing,
      grounded: player.grounded,
      jumping: !player.grounded && player.vy < -20,
      anchored: player.anchored,
      isAnchoring: player.anchored,
      dangling: player.dangling,
      ropeStart: startNode ? { x: round1(startNode.x), y: round1(startNode.y) } : undefined,
      ropeEnd: endNode ? { x: round1(endNode.x), y: round1(endNode.y) } : undefined,
      ropeTension: Math.round(rope.tension * 100) / 100,
      ropeTaut: rope.taut,
      sentAt: nowMs
    };
    this.sendFast(pkt);
  }

  /** Host (P1) broadcasts authoritative orb states and victory outcome */
  sendWorldSync(orbs: TestOrb[], stats: GameStats, nowMs: number, force = false): void {
    if (!this.isActive() || !this.isHost()) return;
    if (!force && nowMs - this.lastWorldSyncAt < WORLD_SYNC_INTERVAL_MS) return;
    this.lastWorldSyncAt = nowMs;

    const compactOrbs: OrbSyncItem[] = orbs.map((o) => ({
      id: o.id,
      x: round1(o.x),
      y: round1(o.y),
      vx: Math.round(o.vx),
      vy: Math.round(o.vy),
      r: o.r,
      kind: o.kind,
      bounces: o.bounces,
      rotation: Math.round(o.rotation * 100) / 100,
      vRot: Math.round(o.vRot * 100) / 100,
      life: Math.round(o.life * 10) / 10
    }));

    const pkt: NetWorldSyncPacket = {
      type: 'WORLD_SYNC',
      senderId: this.clientId,
      role: this.role,
      orbs: compactOrbs,
      won: stats.won,
      elapsed: Math.round(stats.elapsed * 10) / 10,
      rescues: stats.rescues,
      deflects: stats.deflects,
      sentAt: nowMs
    };
    this.sendFast(pkt);
  }

  sendEvent(event: NetEventPacket['event']): void {
    if (!this.isActive()) return;
    const pkt: NetEventPacket = {
      type: 'EVENT',
      senderId: this.clientId,
      role: this.role,
      event,
      sentAt: Date.now()
    };
    this.sendFast(pkt);
  }

  applyRemoteInterpolation(targetPlayer: PlayerState, dt: number): void {
    if (!this.remote.hasData) return;
    // Linear interpolation (Lerp) + mild velocity lead for crisp, jitter-free motion
    const dist = Math.hypot(this.remote.targetX - targetPlayer.x, this.remote.targetY - targetPlayer.y);
    if (dist > 260) {
      // Snap on very large resets/respawns to avoid slow dragging across the map
      targetPlayer.x = this.remote.targetX;
      targetPlayer.y = this.remote.targetY;
    } else {
      const alpha = Math.min(1, dt * 16);
      const predX = this.remote.targetX + this.remote.targetVx * 0.016;
      const predY = this.remote.targetY + this.remote.targetVy * 0.016;
      targetPlayer.x += (predX - targetPlayer.x) * alpha;
      targetPlayer.y += (predY - targetPlayer.y) * alpha;
    }

    const velAlpha = Math.min(1, dt * 16);
    targetPlayer.vx += (this.remote.targetVx - targetPlayer.vx) * velAlpha;
    targetPlayer.vy += (this.remote.targetVy - targetPlayer.vy) * velAlpha;
    targetPlayer.facing = this.remote.facing;
    targetPlayer.grounded = this.remote.grounded;
    targetPlayer.anchored = this.remote.anchored;
    targetPlayer.dangling = this.remote.dangling;
  }

  private bindLifecycleRecovery(): void {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.handleForegroundRecovery();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.handleForegroundRecovery(true);
      });
    }
  }

  private handleForegroundRecovery(force = false): void {
    if (this.manualDisconnect || !isUsableRelayWsUrl(this.activeUrl)) return;
    const wsAlive = this.ws && this.ws.readyState === WebSocket.OPEN;
    const p2pAlive = this.dc && this.dc.readyState === 'open';
    if (!force && wsAlive) {
      this.sendPing();
      if (!p2pAlive) {
        this.announcePeerReady();
      }
      return;
    }
    if (!force && p2pAlive) {
      this.sendPing();
      return;
    }
    this.reconnectAttempt = 0;
    this.scheduleReconnect('切回前台恢复连接');
  }

  private openSocket(isReconnect: boolean): void {
    this.clearReconnectTimer();
    this.closeSocketOnly();

    const wsUrl = buildCfRoomWsUrl(this.activeUrl, this.activeRoom, this.clientId, this.role);
    this.setStatus(
      isReconnect ? 'reconnecting' : 'connecting',
      isReconnect ? `正在重连房间 ${this.activeRoom}...` : `正在连接房间 ${this.activeRoom}...`
    );

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect('WebSocket 初始化失败');
      return;
    }

    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.reconnectAttempt = 0;
      const p2pOpen = this.dc?.readyState === 'open';
      this.setStatus(
        p2pOpen ? 'p2p' : 'relay',
        p2pOpen
          ? `WebRTC P2P 直连已保持 (${this.activeRoom})`
          : `已接入 CF 专属房间 (${this.activeRoom}) · 尝试 P2P 升级`
      );
      this.startHeartbeat();
      this.sendPing();
      this.announcePeerReady();
      // If host joins when peer is already present, initiate offer
      if (this.role === 'p1' && !p2pOpen) {
        void this.initWebRtcOffer();
      }
    });

    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as SignalMessage;
        this.handleMessage(msg);
      } catch {
        // Ignore malformed relay frames
      }
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      // Close event will trigger exponential backoff reconnect
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      if (this.manualDisconnect) return;

      if (this.dc?.readyState === 'open') {
        // Keep P2P alive while trying to restore CF signaling socket in background
        this.scheduleReconnect('CF 信令断开，保持 P2P');
        return;
      }
      this.scheduleReconnect('连接已断开');
    });
  }

  private scheduleReconnect(reason: string): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) return;
    if (this.reconnectAttempt >= RECONNECT_BACKOFF_MS.length) {
      this.setStatus('error', `${reason} · 自动重连已暂停，可点击重连`);
      this.updateRtt(null);
      return;
    }

    const delayMs = RECONNECT_BACKOFF_MS[this.reconnectAttempt];
    this.reconnectAttempt += 1;
    const delaySec = Math.round(delayMs / 1000);
    if (this.dc?.readyState !== 'open') {
      this.setStatus(
        'reconnecting',
        `重连中… ${delaySec}s 后第 ${this.reconnectAttempt}/${RECONNECT_BACKOFF_MS.length} 次重连`
      );
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) return;
      this.openSocket(true);
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocketOnly(): void {
    this.stopHeartbeat();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // noop
      }
    }
  }

  private teardownPeer(): void {
    this.pendingIceCandidates = [];
    if (this.dc) {
      const oldDc = this.dc;
      this.dc = null;
      try {
        oldDc.close();
      } catch {
        // noop
      }
    }
    if (this.pc) {
      const oldPc = this.pc;
      this.pc = null;
      try {
        oldPc.close();
      } catch {
        // noop
      }
    }
  }

  private teardownAll(): void {
    this.clearReconnectTimer();
    this.teardownPeer();
    this.closeSocketOnly();
  }

  private setStatus(status: NetStatus, label: string): void {
    this.status = status;
    this.callbacks.onStatus(status, label);
  }

  private updateRtt(rawMs: number | null): void {
    if (rawMs === null) {
      this.currentRttMs = null;
      this.rttSamples = [];
      this.callbacks.onRtt(null);
      return;
    }
    const clamped = Math.max(1, Math.min(9999, Math.round(rawMs)));
    this.rttSamples.push(clamped);
    if (this.rttSamples.length > RTT_SMOOTH_WINDOW) {
      this.rttSamples.shift();
    }
    const avg = Math.max(
      1,
      Math.round(this.rttSamples.reduce((sum, v) => sum + v, 0) / this.rttSamples.length)
    );
    this.currentRttMs = avg;
    this.callbacks.onRtt(avg);
  }

  private sendFast(msg: SignalMessage): void {
    const payload = JSON.stringify(msg);
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(payload);
        return;
      } catch {
        // Fallback to WebSocket relay below
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(payload);
      } catch {
        // noop
      }
    }
  }

  private sendSignal(msg: SignalMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        // noop
      }
    }
  }

  private announcePeerReady(): void {
    this.sendSignal({
      type: 'peer_ready',
      senderId: this.clientId,
      role: this.role,
      sentAt: Date.now()
    });
  }

  private sendPing(): void {
    const now = Date.now();
    this.lastPingAt = now;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendSignal({ type: '__ping', t: now });
    }
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify({ type: 'PING', sentAt: now }));
      } catch {
        // noop
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.sendPing();
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async initWebRtcOffer(): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      const pc = this.createPeerConnection();
      const dc = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: false, maxRetransmits: 0 });
      this.bindDataChannel(dc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal({
        type: 'webrtc_offer',
        senderId: this.clientId,
        role: this.role,
        sdp: offer
      });
    } catch {
      // Gracefully remain on CF WS relay
    }
  }

  private createPeerConnection(): RTCPeerConnection {
    this.teardownPeer();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate) {
        this.sendSignal({
          type: 'webrtc_ice',
          senderId: this.clientId,
          role: this.role,
          candidate: ev.candidate.toJSON()
        });
      }
    });

    pc.addEventListener('datachannel', (ev) => {
      this.bindDataChannel(ev.channel);
    });

    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.setStatus('relay', `P2P 暂不可用，已自动走 CF WS 兜底 (${this.activeRoom})`);
        }
      }
    });

    return pc;
  }

  private flushPendingIceCandidates(): void {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queued = this.pendingIceCandidates;
    this.pendingIceCandidates = [];
    for (const cand of queued) {
      void this.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
    }
  }

  private bindDataChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.addEventListener('open', () => {
      if (this.dc !== dc) return;
      this.setStatus('p2p', `WebRTC P2P 直连已建立 (${this.activeRoom})`);
      this.sendPing();
    });
    dc.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as SignalMessage;
        this.handleMessage(msg, 'p2p');
      } catch {
        // ignore
      }
    });
    dc.addEventListener('close', () => {
      if (this.dc === dc) this.dc = null;
      if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.manualDisconnect) {
        this.setStatus('relay', `已切回 CF WS 兜底通道 (${this.activeRoom})`);
      }
    });
  }

  private handleMessage(msg: SignalMessage, source: 'ws' | 'p2p' = 'ws'): void {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === '__pong') {
      const origin = typeof msg.t === 'number' ? msg.t : msg.sentAt ?? this.lastPingAt;
      if (origin > 0 && this.dc?.readyState !== 'open') {
        this.updateRtt(Date.now() - origin);
      }
      return;
    }
    if (msg.type === '__ping') {
      return;
    }
    if (msg.type === 'PONG') {
      const origin = msg.sentAt ?? this.lastPingAt;
      if (origin > 0 && (source === 'p2p' || this.dc?.readyState !== 'open')) {
        this.updateRtt(Date.now() - origin);
      }
      return;
    }
    if (msg.type === 'PING') {
      const reply: NetPingPacket = { type: 'PONG', sentAt: msg.sentAt };
      if (source === 'p2p' && this.dc?.readyState === 'open') {
        try {
          this.dc.send(JSON.stringify(reply));
        } catch {
          // noop
        }
      } else {
        this.sendFast(reply);
      }
      return;
    }

    if ('senderId' in msg && msg.senderId === this.clientId) {
      return;
    }

    // Handle peer arrival & prevent identical-role collision (auto-assign second peer to P2)
    if (msg.type === 'peer_ready') {
      if (msg.role === this.role) {
        if (this.clientId > msg.senderId) {
          this.setRole(this.role === 'p1' ? 'p2' : 'p1');
        }
      }
      if (this.role === 'p1' && this.dc?.readyState !== 'open') {
        void this.initWebRtcOffer();
      }
      return;
    }

    if ('role' in msg && msg.role === this.role && msg.type !== 'webrtc_ice') {
      return;
    }

    if (msg.type === 'STATE') {
      this.remote.targetX = msg.x;
      this.remote.targetY = msg.y;
      this.remote.targetVx = msg.vx;
      this.remote.targetVy = msg.vy;
      this.remote.facing = msg.facing;
      this.remote.grounded = msg.grounded;
      this.remote.jumping = Boolean(msg.jumping);
      this.remote.anchored = Boolean(msg.isAnchoring ?? msg.anchored);
      this.remote.dangling = Boolean(msg.dangling);
      if (msg.ropeStart) this.remote.ropeStart = msg.ropeStart;
      if (msg.ropeEnd) this.remote.ropeEnd = msg.ropeEnd;
      if (typeof msg.ropeTension === 'number') this.remote.ropeTension = msg.ropeTension;
      if (typeof msg.ropeTaut === 'boolean') this.remote.ropeTaut = msg.ropeTaut;
      this.remote.lastPacketAt = performance.now();
      this.remote.hasData = true;
      return;
    }

    if (msg.type === 'WORLD_SYNC') {
      if (this.role !== 'p1') {
        this.callbacks.onWorldSync?.(msg);
      }
      return;
    }

    if (msg.type === 'EVENT') {
      this.callbacks.onRemoteEvent(msg.event);
      return;
    }

    if (msg.type === 'webrtc_offer') {
      void (async () => {
        try {
          const pc = this.createPeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          this.flushPendingIceCandidates();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sendSignal({
            type: 'webrtc_answer',
            senderId: this.clientId,
            role: this.role,
            sdp: answer
          });
        } catch {
          // stay on CF WS relay
        }
      })();
      return;
    }

    if (msg.type === 'webrtc_answer' && this.pc) {
      void this.pc
        .setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(() => this.flushPendingIceCandidates())
        .catch(() => undefined);
      return;
    }

    if (msg.type === 'webrtc_ice') {
      if (this.pc && this.pc.remoteDescription) {
        void this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => undefined);
      } else {
        this.pendingIceCandidates.push(msg.candidate);
      }
    }
  }
}
