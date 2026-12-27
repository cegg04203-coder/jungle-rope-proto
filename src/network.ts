import type {
  NetEventPacket,
  NetPingPacket,
  NetPlayerPacket,
  NetStatus,
  PlayerId,
  PlayerState,
  RemoteInterpState
} from './types';

export const DEFAULT_RELAY_WS_URL = 'wss://villia-relay.你的子域.workers.dev/ws';

/** China-accessible public STUN servers matching villia-relay setup */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.chat.bilibili.com:3478' }
];

const HEARTBEAT_MS = 15000;
const SEND_INTERVAL_MS = 40; // ~25Hz state sync

type SignalMessage =
  | { type: 'webrtc_offer'; role: PlayerId; sdp: RTCSessionDescriptionInit }
  | { type: 'webrtc_answer'; role: PlayerId; sdp: RTCSessionDescriptionInit }
  | { type: 'webrtc_ice'; role: PlayerId; candidate: RTCIceCandidateInit }
  | NetPlayerPacket
  | NetEventPacket
  | NetPingPacket;

export interface NetworkCallbacks {
  onStatus: (status: NetStatus, label: string) => void;
  onRtt: (ms: number | null) => void;
  onRemoteEvent: (event: NetEventPacket['event']) => void;
}

/**
 * Dual-mode online adapter:
 * 1. Connects to Cloudflare Workers WebSocket room (villia-relay compatible)
 * 2. Attempts native WebRTC P2P DataChannel upgrade automatically
 * 3. Smoothly interpolates remote player position with linear interpolation
 */
export class NetworkAdapter {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private role: PlayerId = 'p1';
  private status: NetStatus = 'idle';
  private heartbeatTimer: number | null = null;
  private lastSendAt = 0;
  private lastPingAt = 0;
  private readonly callbacks: NetworkCallbacks;

  readonly remote: RemoteInterpState = {
    targetX: 295,
    targetY: 492,
    targetVx: 0,
    targetVy: 0,
    facing: 1,
    grounded: true,
    anchored: false,
    lastPacketAt: 0,
    hasData: false
  };

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
  }

  getRole(): PlayerId {
    return this.role;
  }

  setRole(role: PlayerId): void {
    this.role = role;
  }

  getStatus(): NetStatus {
    return this.status;
  }

  isActive(): boolean {
    return this.status === 'relay' || this.status === 'p2p';
  }

  connect(rawUrl: string, rawRoom: string): void {
    this.disconnect();
    const cleanRoom = rawRoom.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'borobudur-01';
    const base = rawUrl.trim();

    if (!/^wss?:\/\//i.test(base) || base.includes('你的子域')) {
      this.setStatus('error', '请先填入有效的 Workers WebSocket 地址（wss://...）');
      return;
    }

    const sep = base.includes('?') ? '&' : '?';
    const wsUrl = `${base}${sep}room=${encodeURIComponent(cleanRoom)}&role=${this.role}`;
    this.setStatus('connecting', `正在连接房间 ${cleanRoom}...`);

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        if (this.ws !== ws) return;
        this.setStatus('relay', `已接入 WS 中继 (${cleanRoom}) · 尝试 P2P 升级`);
        this.startHeartbeat();
        this.sendPing();
        // Host (P1) initiates WebRTC offer; P2 waits for offer
        if (this.role === 'p1') {
          void this.initWebRtcOffer();
        }
      });

      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as SignalMessage;
          this.handleMessage(msg);
        } catch {
          // Ignore malformed relay frames
        }
      });

      ws.addEventListener('error', () => {
        if (this.ws !== ws) return;
        this.setStatus('error', '连接失败 · 请检查 wss:// 地址与房间服务');
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return;
        this.stopHeartbeat();
        if (this.status !== 'error') {
          this.setStatus('idle', '连接已断开');
        }
        this.callbacks.onRtt(null);
      });
    } catch {
      this.setStatus('error', 'WebSocket 初始化失败');
    }
  }

  disconnect(): void {
    this.stopHeartbeat();
    if (this.dc) {
      try {
        this.dc.close();
      } catch {
        // noop
      }
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // noop
      }
      this.pc = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // noop
      }
    }
    this.remote.hasData = false;
    this.callbacks.onRtt(null);
    this.setStatus('idle', '未连接 · 优先 WebRTC P2P + WS 中继');
  }

  sendLocalState(player: PlayerState, nowMs: number): void {
    if (!this.isActive()) return;
    if (nowMs - this.lastSendAt < SEND_INTERVAL_MS) return;
    this.lastSendAt = nowMs;

    const pkt: NetPlayerPacket = {
      type: 'STATE',
      role: this.role,
      x: Math.round(player.x * 10) / 10,
      y: Math.round(player.y * 10) / 10,
      vx: Math.round(player.vx),
      vy: Math.round(player.vy),
      facing: player.facing,
      grounded: player.grounded,
      anchored: player.anchored,
      sentAt: nowMs
    };
    this.sendFast(pkt);
  }

  sendEvent(event: NetEventPacket['event']): void {
    if (!this.isActive()) return;
    const pkt: NetEventPacket = {
      type: 'EVENT',
      role: this.role,
      event,
      sentAt: Date.now()
    };
    this.sendFast(pkt);
  }

  applyRemoteInterpolation(targetPlayer: PlayerState, dt: number): void {
    if (!this.remote.hasData) return;
    // Linear interpolation + gentle dead-reckoning
    const alpha = Math.min(1, dt * 14);
    const predX = this.remote.targetX + this.remote.targetVx * 0.016;
    const predY = this.remote.targetY + this.remote.targetVy * 0.016;
    targetPlayer.x += (predX - targetPlayer.x) * alpha;
    targetPlayer.y += (predY - targetPlayer.y) * alpha;
    targetPlayer.vx += (this.remote.targetVx - targetPlayer.vx) * alpha;
    targetPlayer.vy += (this.remote.targetVy - targetPlayer.vy) * alpha;
    targetPlayer.facing = this.remote.facing;
    targetPlayer.grounded = this.remote.grounded;
    targetPlayer.anchored = this.remote.anchored;
  }

  private setStatus(status: NetStatus, label: string): void {
    this.status = status;
    this.callbacks.onStatus(status, label);
  }

  private sendFast(msg: SignalMessage): void {
    const payload = JSON.stringify(msg);
    if (this.dc && this.dc.readyState === 'open') {
      this.dc.send(payload);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
    }
  }

  private sendSignal(msg: SignalMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private sendPing(): void {
    this.lastPingAt = performance.now();
    this.sendSignal({ type: '__ping' });
    if (this.dc && this.dc.readyState === 'open') {
      this.dc.send(JSON.stringify({ type: 'PING', sentAt: this.lastPingAt }));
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
      const dc = pc.createDataChannel('borobudur-tether', { ordered: false, maxRetransmits: 0 });
      this.bindDataChannel(dc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal({ type: 'webrtc_offer', role: this.role, sdp: offer });
    } catch {
      // Gracefully remain on WS relay
    }
  }

  private createPeerConnection(): RTCPeerConnection {
    if (this.pc) {
      this.pc.close();
    }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate) {
        this.sendSignal({
          type: 'webrtc_ice',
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
          this.setStatus('relay', 'P2P 已降级回 WS 中继通道');
        }
      }
    });

    return pc;
  }

  private bindDataChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.addEventListener('open', () => {
      this.setStatus('p2p', 'WebRTC P2P 直连已建立');
    });
    dc.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as SignalMessage;
        this.handleMessage(msg);
      } catch {
        // ignore
      }
    });
    dc.addEventListener('close', () => {
      if (this.dc === dc) this.dc = null;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.setStatus('relay', '已切回 WS 中继通道');
      }
    });
  }

  private handleMessage(msg: SignalMessage): void {
    if (msg.type === '__pong' || msg.type === 'PONG') {
      const origin = msg.sentAt ?? this.lastPingAt;
      const rtt = Math.max(1, Math.round(performance.now() - origin));
      this.callbacks.onRtt(rtt);
      return;
    }
    if (msg.type === 'PING') {
      this.sendFast({ type: 'PONG', sentAt: msg.sentAt });
      return;
    }
    if ('role' in msg && msg.role === this.role) {
      return;
    }

    if (msg.type === 'STATE') {
      this.remote.targetX = msg.x;
      this.remote.targetY = msg.y;
      this.remote.targetVx = msg.vx;
      this.remote.targetVy = msg.vy;
      this.remote.facing = msg.facing;
      this.remote.grounded = msg.grounded;
      this.remote.anchored = msg.anchored;
      this.remote.lastPacketAt = performance.now();
      this.remote.hasData = true;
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
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sendSignal({ type: 'webrtc_answer', role: this.role, sdp: answer });
        } catch {
          // stay on relay
        }
      })();
      return;
    }

    if (msg.type === 'webrtc_answer' && this.pc) {
      void this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).catch(() => undefined);
      return;
    }

    if (msg.type === 'webrtc_ice' && this.pc) {
      void this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => undefined);
    }
  }
}
