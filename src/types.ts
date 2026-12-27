export type ControlMode = 'local' | 'online';
export type PlayerId = 'p1' | 'p2';
export type AiMode = 'smart' | 'anchor' | 'follow';
export type AiPhase = 'escort' | 'anchor_support' | 'rescue_pull' | 'follow_jump';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Platform {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'main' | 'step' | 'pillar' | 'altar';
  mossSeed: number;
}

export interface PlayerInput {
  left: boolean;
  right: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  anchor: boolean;
}

export interface ScarfNode {
  x: number;
  y: number;
  px: number;
  py: number;
}

export interface PlayerState {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: 1 | -1;
  grounded: boolean;
  anchored: boolean;
  dangling: boolean;
  inMist: boolean;
  onGoal: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  squashX: number;
  squashY: number;
  runPhase: number;
  lean: number;
  anchorGlow: number;
  rescueFlash: number;
  lastSafeX: number;
  lastSafeY: number;
  colorPrimary: string;
  colorSecondary: string;
  colorGlow: string;
  scarf: ScarfNode[];
}

export interface RopeNode {
  x: number;
  y: number;
  px: number;
  py: number;
  pinned: boolean;
}

export interface RopeState {
  nodes: RopeNode[];
  restLength: number;
  tensionStart: number;
  maxStretch: number;
  segmentCount: number;
  distance: number;
  tension: number; // 0..1 normalized
  taut: boolean;
  pulsePhase: number;
  lastTwangTime: number;
}

export interface TestOrb {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  kind: 'stone' | 'firefly';
  bounces: number;
  hitCooldown: number;
  rotation: number;
  vRot: number;
  life: number;
  glow: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  color: string;
  alpha: number;
  gravity: number;
  additive?: boolean;
}

export interface Firefly {
  x: number;
  y: number;
  baseX: number;
  baseY: number;
  phase: number;
  speed: number;
  ampX: number;
  ampY: number;
  r: number;
  hue: 'gold' | 'jade';
}

export interface LevelDef {
  width: number;
  height: number;
  mistY: number;
  killY: number;
  platforms: Platform[];
  spawnP1: Vec2;
  spawnP2: Vec2;
  stele: { x: number; y: number; radius: number; w: number; h: number };
  orbSpawners: Vec2[];
}

export interface GameStats {
  elapsed: number;
  rescues: number;
  deflects: number;
  won: boolean;
  winTimer: number;
}

export interface OrbSyncItem {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  kind: 'stone' | 'firefly';
  bounces: number;
  rotation: number;
  vRot: number;
  life: number;
}

export interface NetPlayerPacket {
  type: 'STATE';
  senderId: string;
  role: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  jumping: boolean;
  anchored: boolean;
  isAnchoring: boolean;
  dangling: boolean;
  ropeStart?: Vec2;
  ropeEnd?: Vec2;
  ropeTension?: number;
  ropeTaut?: boolean;
  sentAt: number;
}

export interface NetWorldSyncPacket {
  type: 'WORLD_SYNC';
  senderId: string;
  role: PlayerId;
  orbs: OrbSyncItem[];
  won: boolean;
  elapsed: number;
  rescues: number;
  deflects: number;
  sentAt: number;
}

export interface NetEventPacket {
  type: 'EVENT';
  senderId: string;
  role: PlayerId;
  event: 'RESET' | 'SPAWN_ORB' | 'JUMP' | 'VICTORY';
  sentAt: number;
}

export interface NetPingPacket {
  type: 'PING' | 'PONG' | '__ping' | '__pong';
  t?: number;
  sentAt?: number;
}

export type NetStatus = 'idle' | 'connecting' | 'relay' | 'p2p' | 'reconnecting' | 'error';

export interface RemoteInterpState {
  targetX: number;
  targetY: number;
  targetVx: number;
  targetVy: number;
  facing: 1 | -1;
  grounded: boolean;
  jumping: boolean;
  anchored: boolean;
  dangling: boolean;
  ropeStart: Vec2 | null;
  ropeEnd: Vec2 | null;
  ropeTension: number;
  ropeTaut: boolean;
  lastPacketAt: number;
  hasData: boolean;
}
