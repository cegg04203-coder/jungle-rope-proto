import {
  ROPE_FREE_LENGTH,
  ROPE_MAX_STRETCH,
  ROPE_SEGMENTS,
  ROPE_TENSION_START
} from './level';
import type {
  AiMode,
  AiPhase,
  Firefly,
  GameStats,
  LevelDef,
  NetWorldSyncPacket,
  Particle,
  Platform,
  PlayerId,
  PlayerInput,
  PlayerState,
  RopeNode,
  RopeState,
  ScarfNode,
  TestOrb
} from './types';
import { SoundEngine } from './audio';

const GRAVITY = 1280;
const MOVE_SPEED = 290;
const GROUND_ACCEL = 2400;
const GROUND_FRICTION = 2150;
const AIR_ACCEL = 1580;
const AIR_DRAG = 150;
const JUMP_VEL = -548;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.1;
const PLAYER_W = 28;
const PLAYER_H = 48;
const HARNESS_OFFSET_Y = 24;
const MAX_DT = 0.05;
const SUBSTEP_DT = 1 / 120;

export function emptyInput(): PlayerInput {
  return { left: false, right: false, jumpHeld: false, jumpPressed: false, anchor: false };
}

function createScarf(x: number, y: number): ScarfNode[] {
  const nodes: ScarfNode[] = [];
  for (let i = 0; i < 6; i++) {
    nodes.push({ x: x - i * 6, y: y - 30, px: x - i * 6, py: y - 30 });
  }
  return nodes;
}

function createPlayer(id: PlayerId, x: number, y: number): PlayerState {
  const isP1 = id === 'p1';
  return {
    id,
    x,
    y,
    vx: 0,
    vy: 0,
    w: PLAYER_W,
    h: PLAYER_H,
    facing: 1,
    grounded: false,
    anchored: false,
    dangling: false,
    inMist: false,
    onGoal: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    squashX: 1,
    squashY: 1,
    runPhase: 0,
    lean: 0,
    anchorGlow: 0,
    rescueFlash: 0,
    lastSafeX: x,
    lastSafeY: y,
    colorPrimary: isP1 ? '#f2b14d' : '#4ad2ad',
    colorSecondary: isP1 ? '#b86122' : '#1d7e6f',
    colorGlow: isP1 ? 'rgba(255, 200, 102, 0.9)' : 'rgba(98, 240, 202, 0.9)',
    scarf: createScarf(x, y)
  };
}

function createRope(p1: PlayerState, p2: PlayerState): RopeState {
  const nodes: RopeNode[] = [];
  const ax = p1.x;
  const ay = p1.y - HARNESS_OFFSET_Y;
  const bx = p2.x;
  const by = p2.y - HARNESS_OFFSET_Y;
  for (let i = 0; i <= ROPE_SEGMENTS; i++) {
    const t = i / ROPE_SEGMENTS;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t + Math.sin(t * Math.PI) * 32;
    nodes.push({ x, y, px: x, py: y, pinned: i === 0 || i === ROPE_SEGMENTS });
  }
  return {
    nodes,
    restLength: ROPE_FREE_LENGTH,
    tensionStart: ROPE_TENSION_START,
    maxStretch: ROPE_MAX_STRETCH,
    segmentCount: ROPE_SEGMENTS,
    distance: Math.hypot(bx - ax, by - ay),
    tension: 0,
    taut: false,
    pulsePhase: 0,
    lastTwangTime: -10
  };
}

function createFireflies(level: LevelDef): Firefly[] {
  const list: Firefly[] = [];
  for (let i = 0; i < 34; i++) {
    const baseX = Math.random() * level.width;
    const baseY = 120 + Math.random() * (level.mistY - 90);
    list.push({
      x: baseX,
      y: baseY,
      baseX,
      baseY,
      phase: Math.random() * Math.PI * 2,
      speed: 0.45 + Math.random() * 0.9,
      ampX: 16 + Math.random() * 34,
      ampY: 12 + Math.random() * 28,
      r: 1.4 + Math.random() * 2.2,
      hue: i % 3 === 0 ? 'jade' : 'gold'
    });
  }
  return list;
}

export class GameWorld {
  readonly level: LevelDef;
  readonly sound: SoundEngine;

  p1: PlayerState;
  p2: PlayerState;
  rope: RopeState;
  orbs: TestOrb[] = [];
  particles: Particle[] = [];
  fireflies: Firefly[];
  stats: GameStats;

  time = 0;
  shake = 0;
  hitstop = 0;
  nextOrbId = 1;
  autoOrbTimer = 4.2;
  private accumulator = 0;
  private rescueCooldown = 0;

  // For subtle diegetic hints
  p1DangleHint = false;
  p2DangleHint = false;

  // AI internal state
  private aiJumpCooldown = 0;
  private aiOrbTargetX: number | null = null;
  private aiMode: AiMode = 'smart';
  private aiPhase: AiPhase = 'escort';
  private aiActive = false;

  constructor(level: LevelDef, sound: SoundEngine) {
    this.level = level;
    this.sound = sound;
    this.p1 = createPlayer('p1', level.spawnP1.x, level.spawnP1.y);
    this.p2 = createPlayer('p2', level.spawnP2.x, level.spawnP2.y);
    this.rope = createRope(this.p1, this.p2);
    this.fireflies = createFireflies(level);
    this.stats = { elapsed: 0, rescues: 0, deflects: 0, won: false, winTimer: 0 };
    // Place both players cleanly on ground
    this.p1.y = 492;
    this.p1.grounded = true;
    this.p1.lastSafeX = this.p1.x;
    this.p1.lastSafeY = 492;
    this.p2.y = 492;
    this.p2.grounded = true;
    this.p2.lastSafeX = this.p2.x;
    this.p2.lastSafeY = 492;
  }

  reset(): void {
    this.p1 = createPlayer('p1', this.level.spawnP1.x, 492);
    this.p2 = createPlayer('p2', this.level.spawnP2.x, 492);
    this.p1.grounded = true;
    this.p2.grounded = true;
    this.p1.lastSafeY = 492;
    this.p2.lastSafeY = 492;
    this.rope = createRope(this.p1, this.p2);
    this.orbs = [];
    this.particles = [];
    this.stats = { elapsed: 0, rescues: 0, deflects: 0, won: false, winTimer: 0 };
    this.shake = 0;
    this.hitstop = 0;
    this.autoOrbTimer = 3.8;
    this.rescueCooldown = 0;
    this.spawnDustBurst(this.p1.x, this.p1.y, '#ffda8c', 12);
    this.spawnDustBurst(this.p2.x, this.p2.y, '#8ef5d7', 12);
  }

  spawnTestOrb(customX?: number): void {
    const spawner =
      customX !== undefined
        ? { x: customX, y: 74 }
        : this.level.orbSpawners[this.nextOrbId % this.level.orbSpawners.length];
    const kind = this.nextOrbId % 2 === 0 ? 'firefly' : 'stone';
    this.orbs.push({
      id: this.nextOrbId++,
      x: spawner.x + (Math.random() - 0.5) * 32,
      y: spawner.y,
      vx: (Math.random() - 0.5) * 44,
      vy: 30,
      r: kind === 'stone' ? 17 : 14,
      kind,
      bounces: 0,
      hitCooldown: 0,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 2.2,
      life: 16,
      glow: 1
    });
    if (this.orbs.length > 5) {
      this.orbs.shift();
    }
    this.spawnSparkBurst(spawner.x, spawner.y + 8, kind === 'stone' ? '#ffd384' : '#96ffdd', 8);
  }

  getP2Badge(): string {
    if (!this.aiActive) return 'P2';
    if (this.aiMode === 'anchor') return 'P2 · ⚓';
    if (this.aiMode === 'follow') return 'P2 · 🪂';
    if (this.aiPhase === 'rescue_pull' || this.aiPhase === 'anchor_support') return 'P2 · ⚓';
    return 'P2 · 🤖';
  }

  step(
    rawDt: number,
    in1: PlayerInput,
    in2: PlayerInput,
    opts?: {
      remotePlayer?: PlayerId | null;
      aiFor?: PlayerId | null;
      aiMode?: AiMode;
      isAuthority?: boolean;
    }
  ): void {
    const dt = Math.min(MAX_DT, Math.max(0, rawDt));
    const isAuthority = opts?.isAuthority ?? true;
    this.time += dt;
    this.aiMode = opts?.aiMode ?? 'smart';
    this.aiActive = Boolean(opts?.aiFor);

    // Update ambient visuals even during hitstop
    this.updateFireflies(dt);
    this.updateParticles(dt);
    this.shake = Math.max(0, this.shake - dt * 28);
    this.rescueCooldown = Math.max(0, this.rescueCooldown - dt);

    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      return;
    }

    if (!this.stats.won) {
      this.stats.elapsed += dt;
    } else {
      this.stats.winTimer += dt;
    }

    // Periodic ambient orb drop (host-authoritative in online mode)
    if (isAuthority) {
      this.autoOrbTimer -= dt;
      const midActive =
        (this.p1.x > 330 && this.p1.x < 940) || (this.p2.x > 330 && this.p2.x < 940);
      if (this.autoOrbTimer <= 0 && midActive && this.orbs.length < 2 && !this.stats.won) {
        this.spawnTestOrb();
        this.autoOrbTimer = 5.6;
      }
    }

    this.accumulator += dt;
    let firstSub = true;
    while (this.accumulator >= SUBSTEP_DT) {
      const sub1: PlayerInput =
        opts?.aiFor === 'p1'
          ? this.computeAiInput(this.p1, this.p2, SUBSTEP_DT)
          : { ...in1, jumpPressed: firstSub ? in1.jumpPressed : false };
      const sub2: PlayerInput =
        opts?.aiFor === 'p2'
          ? this.computeAiInput(this.p2, this.p1, SUBSTEP_DT)
          : { ...in2, jumpPressed: firstSub ? in2.jumpPressed : false };

      this.substep(SUBSTEP_DT, sub1, sub2, opts?.remotePlayer ?? null);
      this.accumulator -= SUBSTEP_DT;
      firstSub = false;
    }

    // Update decorative scarf trails once per frame
    this.updateScarf(this.p1, dt);
    this.updateScarf(this.p2, dt);

    // Diegetic dangle rescue hints
    this.p1DangleHint = !this.p1.grounded && this.p1.y > 505 && this.p1.x > 380 && this.p1.x < 890;
    this.p2DangleHint = !this.p2.grounded && this.p2.y > 505 && this.p2.x > 380 && this.p2.x < 890;

    // Check dual stele arrival (host-authoritative in online mode)
    if (isAuthority) {
      this.checkVictory();
    }
  }

  /** Apply host-authoritative orb positions and victory stats on guest */
  applyWorldSync(pkt: NetWorldSyncPacket): void {
    this.orbs = pkt.orbs.map((item) => {
      const existing = this.orbs.find((o) => o.id === item.id);
      if (existing) {
        return {
          ...existing,
          x: existing.x + (item.x - existing.x) * 0.45,
          y: existing.y + (item.y - existing.y) * 0.45,
          vx: item.vx,
          vy: item.vy,
          bounces: item.bounces,
          rotation: item.rotation,
          vRot: item.vRot,
          life: item.life
        };
      }
      return {
        id: item.id,
        x: item.x,
        y: item.y,
        vx: item.vx,
        vy: item.vy,
        r: item.r,
        kind: item.kind,
        bounces: item.bounces,
        hitCooldown: 0,
        rotation: item.rotation,
        vRot: item.vRot,
        life: item.life,
        glow: 1
      };
    });

    this.stats.rescues = pkt.rescues;
    this.stats.deflects = pkt.deflects;
    this.stats.elapsed = pkt.elapsed;
    if (pkt.won && !this.stats.won) {
      this.stats.won = true;
      this.stats.winTimer = 0.7;
      this.sound.playVictory();
      this.shake = 7;
    }
  }

  private substep(
    dt: number,
    in1: PlayerInput,
    in2: PlayerInput,
    remotePlayer: PlayerId | null
  ): void {
    const p1Remote = remotePlayer === 'p1';
    const p2Remote = remotePlayer === 'p2';

    if (!p1Remote) this.integratePlayer(this.p1, in1, dt);
    if (!p2Remote) this.integratePlayer(this.p2, in2, dt);

    // Rope elastic spring coupling + active reel
    this.solveRopeCoupling(dt, in1, in2, p1Remote, p2Remote);

    // Resolve platform collisions
    if (!p1Remote) this.resolvePlatforms(this.p1);
    if (!p2Remote) this.resolvePlatforms(this.p2);

    // Mist soft catch / rescue
    if (!p1Remote) this.handleMistRecovery(this.p1, this.p2);
    if (!p2Remote) this.handleMistRecovery(this.p2, this.p1);

    // Keep inside horizontal screen bounds
    this.clampHorizontal(this.p1);
    this.clampHorizontal(this.p2);

    // Update visual Verlet rope chain
    this.updateRopeVerlet(dt);

    // Update & deflect test orbs against taut rope
    this.updateOrbs(dt);

    // Smoothly relax squash/stretch & flashes
    for (const p of [this.p1, this.p2]) {
      p.squashX += (1 - p.squashX) * Math.min(1, dt * 16);
      p.squashY += (1 - p.squashY) * Math.min(1, dt * 16);
      p.anchorGlow += ((p.anchored ? 1 : 0) - p.anchorGlow) * Math.min(1, dt * 12);
      p.rescueFlash = Math.max(0, p.rescueFlash - dt * 1.9);
      const targetLean = Math.max(-0.26, Math.min(0.26, p.vx / 1150));
      p.lean += (targetLean - p.lean) * Math.min(1, dt * 12);
    }
  }

  private integratePlayer(p: PlayerState, input: PlayerInput, dt: number): void {
    const prevAnchor = p.anchored;
    p.anchored = input.anchor && (p.grounded || p.coyoteTimer > 0.02);
    if (p.anchored !== prevAnchor) {
      this.sound.playAnchor(p.anchored);
      if (p.anchored) {
        p.squashX = 1.24;
        p.squashY = 0.78;
        this.spawnDustBurst(p.x, p.y, p.colorPrimary, 6);
      }
    }

    // Timers for forgiving game feel
    if (p.grounded) {
      p.coyoteTimer = COYOTE_TIME;
    } else {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }
    if (input.jumpPressed) {
      p.jumpBufferTimer = JUMP_BUFFER;
    } else {
      p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
    }

    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (dir !== 0) {
      p.facing = dir > 0 ? 1 : -1;
    }

    if (p.anchored) {
      // Planted firmly: slow damping, still allowed to reel teammate with left/right
      p.vx *= Math.pow(0.002, dt);
      if (Math.abs(p.vx) < 2) p.vx = 0;
    } else if (p.grounded) {
      const accel = dir !== 0 ? GROUND_ACCEL : GROUND_FRICTION;
      const target = dir * MOVE_SPEED;
      if (p.vx < target) p.vx = Math.min(target, p.vx + accel * dt);
      else if (p.vx > target) p.vx = Math.max(target, p.vx - accel * dt);
    } else {
      // Responsive air control + pendulum swing push
      if (dir !== 0) {
        p.vx += dir * AIR_ACCEL * dt;
        const maxAir = p.dangling ? 410 : 345;
        if (Math.abs(p.vx) > maxAir) {
          p.vx += (Math.sign(p.vx) * maxAir - p.vx) * Math.min(1, dt * 8);
        }
      } else {
        p.vx *= Math.max(0, 1 - (AIR_DRAG / 1000) * dt);
      }
    }

    // Coyote + Jump Buffer execution
    if (p.jumpBufferTimer > 0 && p.coyoteTimer > 0) {
      p.vy = JUMP_VEL;
      p.grounded = false;
      p.anchored = false;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      p.squashX = 0.78;
      p.squashY = 1.28;
      // Extra playful hop momentum if released from a taut swing
      if (Math.abs(p.vx) > 220) {
        p.vx *= 1.07;
      }
      this.sound.playJump(p.id === 'p2');
      this.spawnDustBurst(p.x, p.y, p.colorPrimary, 8);
    }

    // Variable jump height cut
    if (!input.jumpHeld && p.vy < -170) {
      p.vy += GRAVITY * 0.95 * dt;
    }

    p.vy += GRAVITY * dt;
    if (p.vy > 860) p.vy = 860;

    // Run cycle animation phase
    if (p.grounded && Math.abs(p.vx) > 18 && !p.anchored) {
      p.runPhase += dt * Math.abs(p.vx) * 0.048;
    } else if (!p.grounded) {
      p.runPhase += dt * 4.5;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }

  private solveRopeCoupling(
    dt: number,
    in1: PlayerInput,
    in2: PlayerInput,
    p1Remote: boolean,
    p2Remote: boolean
  ): void {
    const p1 = this.p1;
    const p2 = this.p2;
    const ax = p1.x;
    const ay = p1.y - HARNESS_OFFSET_Y;
    const bx = p2.x;
    const by = p2.y - HARNESS_OFFSET_Y;
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const nx = dx / dist;
    const ny = dy / dist;

    this.rope.distance = dist;
    const wasTaut = this.rope.taut;
    this.rope.taut = dist >= ROPE_TENSION_START;
    this.rope.tension = Math.max(0, Math.min(1, (dist - ROPE_FREE_LENGTH) / 170));
    this.rope.pulsePhase += dt * (2.6 + this.rope.tension * 7.2);

    // Track dangling state
    p1.dangling = !p1.grounded && dist > ROPE_TENSION_START * 0.92 && (p2.grounded || p2.anchored) && p1.y > 495;
    p2.dangling = !p2.grounded && dist > ROPE_TENSION_START * 0.92 && (p1.grounded || p1.anchored) && p2.y > 495;

    // Trigger twang sound when rope snaps taut
    if (this.rope.taut && !wasTaut && this.time - this.rope.lastTwangTime > 0.28) {
      this.rope.lastTwangTime = this.time;
      this.sound.playRopeTwang(Math.max(0.35, this.rope.tension));
      this.spawnSparkBurst((ax + bx) * 0.5, (ay + by) * 0.5, '#ffe69c', 6);
    }

    // Effective inverse masses: anchored player becomes a rock-solid fulcrum!
    let invM1 = p1Remote ? 0 : p1.anchored ? 0.04 : p1.grounded ? 0.42 : 0.72;
    let invM2 = p2Remote ? 0 : p2.anchored ? 0.04 : p2.grounded ? 0.42 : 0.72;
    const sumInv = invM1 + invM2;
    if (sumInv <= 0) return;

    // Elastic spring & damping when stretched beyond ROPE_TENSION_START (240px)
    if (dist > ROPE_TENSION_START) {
      const stretch = dist - ROPE_TENSION_START;
      const k = 28 + stretch * 0.22; // progressive golden elasticity
      const pullAccel = stretch * k;

      const rvx = p2.vx - p1.vx;
      const rvy = p2.vy - p1.vy;
      const relAlong = rvx * nx + rvy * ny;
      const damping = relAlong > 0 ? relAlong * 7.5 : relAlong * 2.1;

      const impulse = (pullAccel + damping) * dt;
      const w1 = invM1 / sumInv;
      const w2 = invM2 / sumInv;

      p1.vx += nx * impulse * w1;
      p1.vy += ny * impulse * w1;
      p2.vx -= nx * impulse * w2;
      p2.vy -= ny * impulse * w2;

      // Hard stretch safety leash near maxStretch
      if (dist > ROPE_MAX_STRETCH) {
        const excess = dist - ROPE_MAX_STRETCH;
        p1.x += nx * excess * w1;
        p1.y += ny * excess * w1;
        p2.x -= nx * excess * w2;
        p2.y -= ny * excess * w2;
      }

      // Emit occasional taut sparkles
      if (Math.random() < 0.16 + this.rope.tension * 0.22) {
        const t = Math.random();
        this.particles.push({
          x: ax + dx * t,
          y: ay + dy * t,
          vx: (Math.random() - 0.5) * 40,
          vy: -20 - Math.random() * 45,
          r: 1.5 + Math.random() * 2,
          life: 0.36,
          maxLife: 0.36,
          color: t < 0.5 ? '#ffd984' : '#7ef3d1',
          alpha: 0.9,
          gravity: -20,
          additive: true
        });
      }
    }

    // Active anchor-reeling rescue!
    // When anchored and pressing Left/Right (or directional toward partner), violently reel them in!
    const reelFromP1 = p1.anchored && !p2Remote && (in1.left || in1.right || p2.dangling);
    const reelFromP2 = p2.anchored && !p1Remote && (in2.left || in2.right || p1.dangling);

    if (reelFromP1 && dist > 64) {
      const pullDirX = (in1.right ? 1 : 0) - (in1.left ? 1 : 0);
      // Either holding direction away from partner or pressing toward safety boosts reel
      const manualBoost = pullDirX !== 0 && Math.sign(pullDirX) !== Math.sign(dx) ? 1.55 : pullDirX !== 0 ? 1.2 : 0.78;
      const force = 860 * manualBoost;
      p2.vx -= nx * force * dt;
      p2.vy -= ny * force * dt;
      // Extra upward lift when rescuing from chasm
      if (p2.y > p1.y + 8) {
        p2.vy -= 490 * manualBoost * dt;
      }
      if (Math.random() < 0.25) {
        this.spawnSparkBurst(p1.x, p1.y - 16, '#ffd27a', 1);
      }
    }

    if (reelFromP2 && dist > 64) {
      const pullDirX = (in2.right ? 1 : 0) - (in2.left ? 1 : 0);
      const manualBoost = pullDirX !== 0 && Math.sign(pullDirX) !== Math.sign(-dx) ? 1.55 : pullDirX !== 0 ? 1.2 : 0.78;
      const force = 860 * manualBoost;
      p1.vx += nx * force * dt;
      p1.vy += ny * force * dt;
      if (p1.y > p2.y + 8) {
        p1.vy -= 490 * manualBoost * dt;
      }
      if (Math.random() < 0.25) {
        this.spawnSparkBurst(p2.x, p2.y - 16, '#84f7d8', 1);
      }
    }
  }

  private resolvePlatforms(p: PlayerState): void {
    const wasGrounded = p.grounded;
    const prevVy = p.vy;
    const prevX = p.x;
    const halfW = p.w * 0.5;
    p.grounded = false;

    for (const plat of this.level.platforms) {
      const withinX = p.x + halfW > plat.x + 2 && p.x - halfW < plat.x + plat.w - 2;
      if (!withinX) continue;

      const prevBottom = p.y - p.vy * SUBSTEP_DT;

      // Top landing
      if (p.vy >= 0 && prevBottom <= plat.y + 18 && p.y >= plat.y) {
        p.y = plat.y;
        p.vy = 0;
        p.grounded = true;
        // Record safe ledge spot (slightly inside platform edges)
        if (p.x > plat.x + 16 && p.x < plat.x + plat.w - 16) {
          p.lastSafeX = p.x;
          p.lastSafeY = plat.y;
        }

        // Detect rescue when landing safely after dangling/falling deep
        if (!wasGrounded && prevVy > 110) {
          const intensity = Math.min(1, prevVy / 680);
          p.squashX = 1 + intensity * 0.28;
          p.squashY = 1 - intensity * 0.25;
          this.sound.playLand(intensity);
          this.spawnDustBurst(p.x, p.y, '#c8bfa4', 4 + Math.round(intensity * 6));
        }

        if ((p.dangling || p.inMist) && this.rescueCooldown <= 0) {
          this.triggerRescueCelebration(p);
        }
        p.inMist = false;
        continue;
      }

      // Forgiving horizontal ledge step-up (14px lip tolerance)
      if (p.y > plat.y && p.y <= plat.y + 16 && p.vy > -120) {
        p.y = plat.y;
        p.vy = Math.min(p.vy, 0);
        p.grounded = true;
        continue;
      }

      // Side wall push-out
      if (p.y > plat.y + 16 && p.y - p.h < plat.y + plat.h) {
        const distLeft = Math.abs(p.x + halfW - plat.x);
        const distRight = Math.abs(p.x - halfW - (plat.x + plat.w));
        if (distLeft < distRight && prevX <= plat.x + halfW) {
          p.x = plat.x - halfW;
          if (p.vx > 0) p.vx = 0;
        } else {
          p.x = plat.x + plat.w + halfW;
          if (p.vx < 0) p.vx = 0;
        }
      }
    }
  }

  private handleMistRecovery(p: PlayerState, partner: PlayerState): void {
    if (p.y > this.level.mistY + 24 && !p.grounded) {
      p.inMist = true;
      // Softly float/suspend in mist if partner is alive and on solid ground
      if (partner.grounded) {
        const dist = Math.hypot(partner.x - p.x, partner.y - p.y);
        if (p.y > this.level.killY - 40 && dist < ROPE_MAX_STRETCH + 40) {
          // Gentle elastic mist bounce upward so partner can reel them in!
          p.y = this.level.killY - 40;
          p.vy = -310;
          this.spawnDustBurst(p.x, this.level.mistY + 28, '#e8eadf', 10);
          this.sound.playRopeTwang(0.6);
          return;
        }
      }
    }

    // Both in deep mist or exceeded bottom bound -> soft respawn on last safe ledge
    if (p.y > this.level.killY + 28) {
      p.x = partner.grounded ? Math.max(48, Math.min(this.level.width - 48, partner.x - 40)) : p.lastSafeX;
      p.y = partner.grounded ? partner.y - 42 : p.lastSafeY - 30;
      p.vx = 0;
      p.vy = -120;
      p.inMist = false;
      p.rescueFlash = 0.85;
      this.spawnSparkBurst(p.x, p.y, p.colorPrimary, 16);
      this.sound.playRescue();
    }
  }

  private triggerRescueCelebration(p: PlayerState): void {
    this.stats.rescues += 1;
    this.rescueCooldown = 1.4;
    p.rescueFlash = 0.9;
    this.sound.playRescue();
    this.spawnSparkBurst(p.x, p.y - 24, '#ffe28f', 16);
    this.shake = Math.max(this.shake, 4.5);
  }

  private clampHorizontal(p: PlayerState): void {
    const pad = 22;
    if (p.x < pad) {
      p.x = pad;
      if (p.vx < 0) p.vx = 0;
    } else if (p.x > this.level.width - pad) {
      p.x = this.level.width - pad;
      if (p.vx > 0) p.vx = 0;
    }
  }

  private updateRopeVerlet(dt: number): void {
    const r = this.rope;
    const nodes = r.nodes;
    const n = nodes.length - 1;
    const ax = this.p1.x;
    const ay = this.p1.y - HARNESS_OFFSET_Y;
    const bx = this.p2.x;
    const by = this.p2.y - HARNESS_OFFSET_Y;

    nodes[0].x = ax;
    nodes[0].y = ay;
    nodes[0].px = ax;
    nodes[0].py = ay;
    nodes[n].x = bx;
    nodes[n].y = by;
    nodes[n].px = bx;
    nodes[n].py = by;

    const damping = this.rope.taut ? 0.92 : 0.968;
    const ropeGravity = this.rope.taut ? 180 : 920;

    for (let i = 1; i < n; i++) {
      const node = nodes[i];
      const vx = (node.x - node.px) * damping;
      const vy = (node.y - node.py) * damping;
      node.px = node.x;
      node.py = node.y;
      node.x += vx;
      node.y += vy + ropeGravity * dt * dt;
    }

    // Desired segment length: relaxed sag inside 180px, crisp taut line past 240px
    const totalLen =
      this.rope.distance < this.rope.tensionStart
        ? Math.max(this.rope.distance * 1.045, this.rope.restLength * 0.96)
        : this.rope.distance * 0.996;
    const segLen = totalLen / this.rope.segmentCount;

    const iterations = 12;
    for (let iter = 0; iter < iterations; iter++) {
      nodes[0].x = ax;
      nodes[0].y = ay;
      nodes[n].x = bx;
      nodes[n].y = by;

      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.0001;
        const diff = (d - segLen) / d;
        const ox = dx * diff;
        const oy = dy * diff;

        if (i === 0) {
          b.x -= ox;
          b.y -= oy;
        } else if (i + 1 === n) {
          a.x += ox;
          a.y += oy;
        } else {
          a.x += ox * 0.5;
          a.y += oy * 0.5;
          b.x -= ox * 0.5;
          b.y -= oy * 0.5;
        }
      }

      // Gently keep rope from sinking inside platforms
      for (let i = 1; i < n; i++) {
        const node = nodes[i];
        for (const plat of this.level.platforms) {
          if (node.x >= plat.x && node.x <= plat.x + plat.w && node.y > plat.y - 3 && node.y < plat.y + 38) {
            node.y = plat.y - 3;
          }
        }
      }
    }
  }

  private updateOrbs(dt: number): void {
    const nodes = this.rope.nodes;
    const ropeActive = this.rope.distance >= 130;

    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const orb = this.orbs[i];
      orb.life -= dt;
      orb.hitCooldown = Math.max(0, orb.hitCooldown - dt);
      orb.glow = Math.max(0, orb.glow - dt * 1.6);

      const grav = orb.kind === 'stone' ? 680 : 320;
      orb.vy += grav * dt;
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      orb.rotation += orb.vRot * dt;

      // Soft horizontal wall bounce
      if (orb.x < orb.r + 12) {
        orb.x = orb.r + 12;
        orb.vx = Math.abs(orb.vx) * 0.78;
      } else if (orb.x > this.level.width - orb.r - 12) {
        orb.x = this.level.width - orb.r - 12;
        orb.vx = -Math.abs(orb.vx) * 0.78;
      }

      // Bounce lightly on platforms
      for (const plat of this.level.platforms) {
        if (
          orb.x + orb.r > plat.x &&
          orb.x - orb.r < plat.x + plat.w &&
          orb.y + orb.r >= plat.y &&
          orb.y - orb.r < plat.y + 24 &&
          orb.vy > 0
        ) {
          orb.y = plat.y - orb.r;
          orb.vy = -Math.max(150, orb.vy * 0.52);
          orb.vx *= 0.88;
          this.spawnDustBurst(orb.x, plat.y, '#c9b896', 4);
        }
      }

      // Taut rope string collision -> bouncy slingshot deflection!
      if (ropeActive && orb.hitCooldown <= 0) {
        let bestDist = Infinity;
        let hitX = 0;
        let hitY = 0;
        let segNx = 0;
        let segNy = -1;

        for (let s = 0; s < nodes.length - 1; s++) {
          const a = nodes[s];
          const b = nodes[s + 1];
          const abx = b.x - a.x;
          const aby = b.y - a.y;
          const lenSq = abx * abx + aby * aby || 1;
          const t = Math.max(0, Math.min(1, ((orb.x - a.x) * abx + (orb.y - a.y) * aby) / lenSq));
          const cx = a.x + abx * t;
          const cy = a.y + aby * t;
          const d = Math.hypot(orb.x - cx, orb.y - cy);
          if (d < bestDist) {
            bestDist = d;
            hitX = cx;
            hitY = cy;
            const dSafe = d || 0.001;
            segNx = (orb.x - cx) / dSafe;
            segNy = (orb.y - cy) / dSafe;
          }
        }

        const hitRadius = orb.r + (this.rope.taut ? 11 : 7);
        if (bestDist <= hitRadius) {
          // Always favor upward exhilarating bounce
          if (segNy > 0.25) {
            segNy = -Math.abs(segNy);
          }
          const boost = this.rope.taut ? 1.25 : 0.92;
          const launchSpeed = Math.max(430, Math.hypot(orb.vx, orb.vy) * 1.18) * boost;
          orb.vx = segNx * launchSpeed * 0.62 + (Math.random() - 0.5) * 75;
          orb.vy = -Math.max(410, Math.abs(segNy) * launchSpeed + 180);
          orb.y = hitY - hitRadius - 2;
          orb.vRot = (Math.random() - 0.5) * 10;
          orb.bounces += 1;
          orb.hitCooldown = 0.22;
          orb.glow = 1.6;
          this.stats.deflects += 1;

          // Visual bow pluck on rope nodes!
          for (let s = 2; s < nodes.length - 2; s++) {
            const dn = Math.abs(nodes[s].x - hitX);
            if (dn < 85) {
              nodes[s].y += (1 - dn / 85) * 18;
            }
          }

          this.hitstop = 0.028;
          this.shake = Math.max(this.shake, 5.5);
          this.sound.playOrbBounce(orb.bounces);
          this.spawnSparkBurst(hitX, hitY, orb.kind === 'stone' ? '#ffe59c' : '#8affde', 14);
        }
      }

      if (orb.y > this.level.killY + 60 || orb.life <= 0) {
        this.orbs.splice(i, 1);
      }
    }
  }

  private computeAiInput(me: PlayerState, partner: PlayerState, dt: number): PlayerInput {
    this.aiJumpCooldown = Math.max(0, this.aiJumpCooldown - dt);
    const input = emptyInput();
    const myPlat = this.findPlatformUnder(me);
    const partnerPlat = this.findPlatformUnder(partner);
    const overAbyss =
      !partner.grounded &&
      ((partner.x > 365 && partner.x < 905) || partner.y > 504);

    // Mode: ⚓ 原地死锚 (stay rock-solid where grounded; reel inward if partner falls)
    if (this.aiMode === 'anchor') {
      this.aiPhase = 'anchor_support';
      if (me.grounded) {
        input.anchor = true;
        if (overAbyss) {
          // Actively pull partner back toward shore/platform center while anchored
          const safeCenter = myPlat ? myPlat.x + myPlat.w * 0.5 : me.x;
          if (partner.x > me.x && me.x > safeCenter - 20) input.left = true;
          else if (partner.x < me.x && me.x < safeCenter + 20) input.right = true;
        }
      } else if (me.dangling) {
        input.jumpPressed = true;
        input.jumpHeld = true;
      }
      return input;
    }

    // Mode: 🪂 主动跟跳 (aggressively mirror & leap across gaps with partner)
    if (this.aiMode === 'follow') {
      this.aiPhase = 'follow_jump';
      const targetX = partner.x - partner.facing * 68;
      const dx = targetX - me.x;
      if (dx > 14) input.right = true;
      else if (dx < -14) input.left = true;

      if (me.grounded && myPlat && this.aiJumpCooldown <= 0) {
        const atRightEdge = input.right && me.x > myPlat.x + myPlat.w - 32;
        const atLeftEdge = input.left && me.x < myPlat.x + 32;
        const partnerJumped = !partner.grounded && partner.vy < -160 && Math.abs(partner.x - me.x) < 250;
        if (atRightEdge || atLeftEdge || partnerJumped || partner.y < me.y - 54) {
          input.jumpPressed = true;
          input.jumpHeld = true;
          this.aiJumpCooldown = 0.28;
        }
      } else if (!me.grounded && me.vy < 0) {
        input.jumpHeld = true;
      }
      return input;
    }

    // Mode: 🤖 智能协同 (Smart State Machine)
    // State 1: Rescue Pull — partner fell into abyss / dangling -> anchor & reel inward!
    const partnerNeedsRescue =
      !partner.grounded &&
      (partner.inMist || partner.dangling || partner.y > 502) &&
      partner.x > 360 &&
      partner.x < 910;
    if (partnerNeedsRescue && me.grounded) {
      this.aiPhase = 'rescue_pull';
      input.anchor = true;
      // Pull away from partner toward the interior of the current platform
      if (myPlat) {
        const innerX = partner.x > me.x ? myPlat.x + 28 : myPlat.x + myPlat.w - 28;
        if (partner.x > me.x && me.x > innerX) input.left = true;
        else if (partner.x < me.x && me.x < innerX) input.right = true;
      } else if (partner.x > me.x) {
        input.left = true;
      } else {
        input.right = true;
      }
      return input;
    }

    // State 2: Auto Anchor Fulcrum — partner jumped & is airborne over chasm/far stretch
    const partnerAirborneSwing =
      !partner.grounded &&
      me.grounded &&
      myPlat !== null &&
      (overAbyss || this.rope.distance > ROPE_FREE_LENGTH * 0.94 || partner.y < me.y - 34);
    if (partnerAirborneSwing) {
      this.aiPhase = 'anchor_support';
      input.anchor = true;
      // Slight gentle bracing counter-pull when rope gets tight so player swings smoothly
      if (this.rope.taut) {
        if (partner.x > me.x) input.left = true;
        else input.right = true;
      }
      return input;
    }

    // State 3: Safe Escort — follow at comfortable trailing distance, never walk blindly off cliffs
    this.aiPhase = 'escort';
    const nearestOrb = this.orbs.find((o) => o.y < 390 && o.vy > 0 && o.x > 360 && o.x < 880);
    if (nearestOrb && me.grounded && Math.abs(partner.x - nearestOrb.x) < 220) {
      this.aiOrbTargetX = nearestOrb.x + (nearestOrb.x >= partner.x ? 120 : -120);
    } else {
      this.aiOrbTargetX = null;
    }

    let targetX = partner.x - partner.facing * 94;
    if (partner.x > 890) {
      targetX = this.level.stele.x + 28;
    } else if (this.aiOrbTargetX !== null) {
      targetX = Math.max(60, Math.min(this.level.width - 60, this.aiOrbTargetX));
    }

    // Determine whether partner has already moved to a different platform
    const partnerOnOtherPlatform =
      partnerPlat !== null && myPlat !== null && partnerPlat.id !== myPlat.id;

    // Clamp escort movement safely inside current platform unless intentionally jumping to follow
    if (me.grounded && myPlat && !partnerOnOtherPlatform && !partner.anchored) {
      const safeMin = myPlat.x + 30;
      const safeMax = myPlat.x + myPlat.w - 30;
      targetX = Math.max(safeMin, Math.min(safeMax, targetX));
    }

    const dx = targetX - me.x;
    if (dx > 16) input.right = true;
    else if (dx < -16) input.left = true;

    // Only leap intentionally across platforms when partner is safely on another platform,
    // anchored as a swing fulcrum, or AI is dangling
    let shouldJump = false;
    if (me.grounded && myPlat && this.aiJumpCooldown <= 0) {
      const atRightEdge = input.right && me.x > myPlat.x + myPlat.w - 34;
      const atLeftEdge = input.left && me.x < myPlat.x + 34;

      if (partnerOnOtherPlatform && (atRightEdge || atLeftEdge)) {
        shouldJump = true;
      } else if (
        partner.anchored &&
        Math.abs(partner.x - me.x) > 88 &&
        (atRightEdge || atLeftEdge)
      ) {
        shouldJump = true;
      } else if (
        partnerPlat &&
        partnerPlat.id === myPlat.id &&
        partner.y < me.y - 62
      ) {
        shouldJump = true;
      } else if (me.dangling) {
        shouldJump = true;
      }
    }

    if (shouldJump) {
      input.jumpPressed = true;
      input.jumpHeld = true;
      this.aiJumpCooldown = 0.28;
    } else if (!me.grounded && me.vy < 0) {
      input.jumpHeld = true;
    }

    return input;
  }

  private findPlatformUnder(p: PlayerState): Platform | null {
    for (const plat of this.level.platforms) {
      if (p.x >= plat.x - 10 && p.x <= plat.x + plat.w + 10 && Math.abs(p.y - plat.y) < 10) {
        return plat;
      }
    }
    return null;
  }

  private checkVictory(): void {
    const s = this.level.stele;
    const p1In = Math.hypot(this.p1.x - s.x, this.p1.y - s.y) < s.radius && this.p1.grounded;
    const p2In = Math.hypot(this.p2.x - s.x, this.p2.y - s.y) < s.radius && this.p2.grounded;
    this.p1.onGoal = p1In;
    this.p2.onGoal = p2In;

    if (p1In && p2In && !this.stats.won) {
      this.stats.won = true;
      this.stats.winTimer = 0;
      this.sound.playVictory();
      this.shake = 7;
      for (let i = 0; i < 48; i++) {
        const angle = (Math.PI * 2 * i) / 48 + Math.random() * 0.2;
        const speed = 110 + Math.random() * 240;
        this.particles.push({
          x: s.x,
          y: s.y - 60,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 120,
          r: 2.5 + Math.random() * 3.5,
          life: 1.4 + Math.random() * 0.8,
          maxLife: 2.2,
          color: i % 2 === 0 ? '#ffe18f' : '#7ef4d1',
          alpha: 1,
          gravity: 120,
          additive: true
        });
      }
    }
  }

  private updateScarf(p: PlayerState, dt: number): void {
    const anchorX = p.x - p.facing * 5;
    const anchorY = p.y - 31;
    const nodes = p.scarf;
    nodes[0].x = anchorX;
    nodes[0].y = anchorY;

    const wind = Math.sin(this.time * 2.4 + (p.id === 'p1' ? 0 : 1.8)) * 28 - p.facing * 32;
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      const vx = (n.x - n.px) * 0.9;
      const vy = (n.y - n.py) * 0.9;
      n.px = n.x;
      n.py = n.y;
      n.x += vx + wind * dt * 0.95;
      n.y += vy + 240 * dt * dt + Math.sin(this.time * 5 + i * 0.9) * 0.35;
    }

    const segLen = 6.6;
    for (let iter = 0; iter < 5; iter++) {
      nodes[0].x = anchorX;
      nodes[0].y = anchorY;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = (d - segLen) / d;
        b.x -= dx * diff;
        b.y -= dy * diff;
      }
    }
  }

  private updateFireflies(dt: number): void {
    for (const f of this.fireflies) {
      f.phase += dt * f.speed;
      f.x = f.baseX + Math.sin(f.phase) * f.ampX;
      f.y = f.baseY + Math.cos(f.phase * 0.78) * f.ampY;
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
  }

  spawnDustBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 16,
        y: y - 2,
        vx: (Math.random() - 0.5) * 115,
        vy: -25 - Math.random() * 85,
        r: 2 + Math.random() * 3,
        life: 0.38 + Math.random() * 0.28,
        maxLife: 0.66,
        color,
        alpha: 0.72,
        gravity: 160
      });
    }
  }

  spawnSparkBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 190;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 35,
        r: 1.8 + Math.random() * 2.6,
        life: 0.32 + Math.random() * 0.34,
        maxLife: 0.66,
        color,
        alpha: 0.95,
        gravity: 120,
        additive: true
      });
    }
  }
}
