import './style.css';
import { SoundEngine } from './audio';
import { BOROBUDUR_LEVEL } from './level';
import {
  buildInviteUrl,
  getEffectiveRelayWsUrl,
  getEffectiveRoomCode,
  hasInviteParams,
  NetworkAdapter,
  normalizeRoomCode
} from './network';
import { emptyInput, GameWorld } from './physics';
import { GameRenderer } from './renderer';
import type { AiMode, ControlMode, PlayerInput } from './types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const canvas = byId<HTMLCanvasElement>('game-canvas');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Canvas 2D context unavailable');

const btnModeLocal = byId<HTMLButtonElement>('btn-mode-local');
const btnModeOnline = byId<HTMLButtonElement>('btn-mode-online');
const btnAiToggle = byId<HTMLButtonElement>('btn-ai-toggle');
const btnOrbSpawn = byId<HTMLButtonElement>('btn-orb-spawn');
const btnMute = byId<HTMLButtonElement>('btn-mute');
const btnReset = byId<HTMLButtonElement>('btn-reset');
const btnReplay = byId<HTMLButtonElement>('btn-replay');
const onlinePanel = byId<HTMLElement>('online-panel');
const wsUrlInput = byId<HTMLInputElement>('ws-url-input');
const roomInput = byId<HTMLInputElement>('room-input');
const btnRoleToggle = byId<HTMLButtonElement>('btn-role-toggle');
const btnConnect = byId<HTMLButtonElement>('btn-connect');
const btnDisconnect = byId<HTMLButtonElement>('btn-disconnect');
const btnCopyInvite = byId<HTMLButtonElement>('btn-copy-invite');
const netPill = byId<HTMLButtonElement>('net-pill');
const panelPill = byId<HTMLElement>('panel-pill');
const netStatusEl = byId<HTMLElement>('net-status');
const netRttEl = byId<HTMLElement>('net-rtt');
const statusBadge = byId<HTMLElement>('status-badge');
const victoryOverlay = byId<HTMLElement>('victory-overlay');
const victoryStats = byId<HTMLElement>('victory-stats');

// Touch ergonomic controls
const movePad = byId<HTMLElement>('touch-move-pad');
const sliderThumb = byId<HTMLElement>('slider-thumb');
const sliderArrowLeft = byId<HTMLElement>('slider-arrow-left');
const sliderArrowRight = byId<HTMLElement>('slider-arrow-right');
const touchJump = byId<HTMLButtonElement>('touch-jump');
const touchAnchor = byId<HTMLButtonElement>('touch-anchor');

// Detect touch devices to reveal ergonomic controls
const isTouchDevice =
  window.matchMedia('(pointer: coarse)').matches ||
  'ontouchstart' in window ||
  navigator.maxTouchPoints > 0;
if (isTouchDevice) {
  document.body.classList.add('is-touch');
}

// Globally prevent long-press context menus & selection popups
window.addEventListener('contextmenu', (e) => {
  if (!(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
  }
});
window.addEventListener('selectstart', (e) => {
  if (!(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
  }
});

const sound = new SoundEngine();
const world = new GameWorld(BOROBUDUR_LEVEL, sound);
const renderer = new GameRenderer(ctx);

const AI_MODES: AiMode[] = ['smart', 'anchor', 'follow'];
const AI_MODE_LABELS: Record<AiMode, string> = {
  smart: '🤖 智能协同',
  anchor: '⚓ 原地死锚',
  follow: '🪂 主动跟跳'
};
const AI_STATUS_LABELS: Record<AiMode, string> = {
  smart: '单人 + AI 智能协同',
  anchor: '单人 + AI 原地死锚',
  follow: '单人 + AI 主动跟跳'
};

let mode: ControlMode = 'local';
let aiModeIndex = 0;
let aiMode: AiMode = AI_MODES[aiModeIndex];
let p2ManualOverrideUntil = 0;
let victoryShown = false;

let currentNetStatus: import('./types').NetStatus = 'idle';
let currentNetRtt: number | null = null;
let onlinePanelOpen = false;

function formatLatencyPill(status: import('./types').NetStatus, rtt: number | null): string {
  const rttText = rtt === null ? '-- ms' : `${rtt} ms`;
  if (status === 'p2p') return `🟢 P2P · ${rttText}`;
  if (status === 'relay') return `🟡 CF · ${rttText}`;
  if (status === 'reconnecting') return '🟠 重连中…';
  if (status === 'connecting') return '🟠 连接中…';
  if (status === 'error') return '🔴 异常';
  return '⚪ 未连接';
}

function updateLatencyPills(): void {
  const text = formatLatencyPill(currentNetStatus, currentNetRtt);
  for (const el of [netPill, panelPill]) {
    el.textContent = text;
    el.classList.remove('is-idle', 'is-connecting', 'is-reconnecting', 'is-relay', 'is-p2p', 'is-error');
    el.classList.add(`is-${currentNetStatus}`);
  }
}

const network = new NetworkAdapter({
  onStatus(status, label) {
    currentNetStatus = status;
    netStatusEl.textContent = label;
    netStatusEl.classList.remove('ok', 'warn');
    if (status === 'p2p' || status === 'relay') {
      netStatusEl.classList.add('ok');
      btnConnect.classList.add('hidden');
      btnDisconnect.classList.remove('hidden');
    } else if (status === 'error' || status === 'connecting' || status === 'reconnecting') {
      netStatusEl.classList.add('warn');
      btnConnect.classList.remove('hidden');
      btnDisconnect.classList.add('hidden');
    } else {
      btnConnect.classList.remove('hidden');
      btnDisconnect.classList.add('hidden');
    }
    updateLatencyPills();
  },
  onRtt(ms) {
    currentNetRtt = ms;
    netRttEl.textContent = ms === null ? '' : `${ms} ms`;
    updateLatencyPills();
  },
  onRoleChange(role) {
    btnRoleToggle.textContent = `身份: ${role.toUpperCase()}`;
  },
  onRemoteEvent(ev) {
    if (ev === 'RESET') {
      resetGame(false);
    } else if (ev === 'SPAWN_ORB') {
      world.spawnTestOrb();
    }
  },
  onWorldSync(pkt) {
    world.applyWorldSync(pkt);
  }
});

// Pre-fill signaling URL & room code from URL params (?relay=...&room=...) or localStorage
wsUrlInput.value = getEffectiveRelayWsUrl();
roomInput.value = getEffectiveRoomCode();
updateLatencyPills();

// Input tracking
const keys = new Set<string>();
let p1JumpQueued = false;
let p2JumpQueued = false;
const touchState = { left: false, right: false, jumpHeld: false, jumpQueued: false, anchor: false };

function unlockAudio(): void {
  sound.unlock();
}

window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', (e) => {
  unlockAudio();

  if (e.target instanceof HTMLInputElement) return;

  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) {
    e.preventDefault();
  }

  if (e.code === 'Tab' && !e.repeat) {
    cycleAiMode();
    return;
  }
  if (e.code === 'KeyR' && !e.repeat) {
    resetGame(true);
    return;
  }
  if (e.code === 'KeyO' && !e.repeat) {
    world.spawnTestOrb();
    if (mode === 'online') network.sendEvent('SPAWN_ORB');
    return;
  }

  if (!keys.has(e.code)) {
    if (e.code === 'KeyW' || e.code === 'Space') p1JumpQueued = true;
    if (e.code === 'ArrowUp') {
      p2JumpQueued = true;
      p2ManualOverrideUntil = performance.now() + 3000;
    }
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowDown') {
      p2ManualOverrideUntil = performance.now() + 3000;
    }
  }
  keys.add(e.code);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  resetMoveSlider();
  touchState.jumpHeld = false;
  touchState.anchor = false;
  touchJump.classList.remove('pressed');
  touchAnchor.classList.remove('pressed');
});

// Single-thumb wide horizontal movement slider with seamless direction switching
let movePointerId: number | null = null;

function updateMoveSlider(clientX: number): void {
  const rect = movePad.getBoundingClientRect();
  const centerX = rect.left + rect.width * 0.5;
  const maxTravel = Math.max(24, rect.width * 0.5 - 30);
  const rawOffset = clientX - centerX;
  const clamped = Math.max(-maxTravel, Math.min(maxTravel, rawOffset));
  const norm = clamped / maxTravel;
  const deadzone = 0.14;

  touchState.left = norm < -deadzone;
  touchState.right = norm > deadzone;
  sliderThumb.style.transform = `translate(-50%, -50%) translateX(${clamped.toFixed(1)}px)`;
  sliderArrowLeft.classList.toggle('active', touchState.left);
  sliderArrowRight.classList.toggle('active', touchState.right);
}

function resetMoveSlider(): void {
  movePointerId = null;
  touchState.left = false;
  touchState.right = false;
  movePad.classList.remove('active');
  sliderThumb.style.transform = 'translate(-50%, -50%) translateX(0px)';
  sliderArrowLeft.classList.remove('active');
  sliderArrowRight.classList.remove('active');
}

movePad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlockAudio();
  movePointerId = e.pointerId;
  movePad.classList.add('active');
  try {
    movePad.setPointerCapture(e.pointerId);
  } catch {
    // ignore
  }
  updateMoveSlider(e.clientX);
});

movePad.addEventListener('pointermove', (e) => {
  if (movePointerId !== e.pointerId) return;
  e.preventDefault();
  updateMoveSlider(e.clientX);
});

movePad.addEventListener('pointerup', (e) => {
  if (movePointerId !== e.pointerId) return;
  e.preventDefault();
  resetMoveSlider();
});

movePad.addEventListener('pointercancel', (e) => {
  if (movePointerId !== e.pointerId) return;
  e.preventDefault();
  resetMoveSlider();
});

movePad.addEventListener('lostpointercapture', () => {
  if (movePointerId !== null) resetMoveSlider();
});

function bindTouchHold(
  btn: HTMLButtonElement,
  onChange: (pressed: boolean) => void
): void {
  const press = (e: PointerEvent): void => {
    e.preventDefault();
    unlockAudio();
    btn.classList.add('pressed');
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onChange(true);
  };
  const release = (e: PointerEvent): void => {
    e.preventDefault();
    btn.classList.remove('pressed');
    onChange(false);
  };
  btn.addEventListener('pointerdown', press);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
}

bindTouchHold(touchJump, (p) => {
  if (p && !touchState.jumpHeld) touchState.jumpQueued = true;
  touchState.jumpHeld = p;
});
bindTouchHold(touchAnchor, (p) => {
  touchState.anchor = p;
});

function updateAiButtonUi(): void {
  btnAiToggle.textContent = AI_MODE_LABELS[aiMode];
  btnAiToggle.classList.remove('mode-smart', 'mode-anchor', 'mode-follow');
  btnAiToggle.classList.add('active', `mode-${aiMode}`);
  if (mode === 'local') {
    statusBadge.textContent = AI_STATUS_LABELS[aiMode];
  }
}

function cycleAiMode(): void {
  aiModeIndex = (aiModeIndex + 1) % AI_MODES.length;
  aiMode = AI_MODES[aiModeIndex];
  p2ManualOverrideUntil = 0;
  updateAiButtonUi();
}

function setMode(next: ControlMode, openPanel = next === 'online'): void {
  mode = next;
  const isOnline = next === 'online';
  onlinePanelOpen = isOnline && openPanel;
  btnModeLocal.classList.toggle('active', !isOnline);
  btnModeLocal.setAttribute('aria-selected', String(!isOnline));
  btnModeOnline.classList.toggle('active', isOnline);
  btnModeOnline.setAttribute('aria-selected', String(isOnline));
  onlinePanel.classList.toggle('hidden', !onlinePanelOpen);
  btnAiToggle.classList.toggle('hidden', isOnline);
  statusBadge.textContent = isOnline ? '联机测试模式' : AI_STATUS_LABELS[aiMode];
  if (!isOnline) {
    network.disconnect();
  }
}

function resetGame(broadcast: boolean): void {
  world.reset();
  victoryShown = false;
  victoryOverlay.classList.add('hidden');
  if (broadcast && mode === 'online') {
    network.sendEvent('RESET');
  }
}

btnModeLocal.addEventListener('click', () => setMode('local'));
btnModeOnline.addEventListener('click', () => setMode('online', true));
netPill.addEventListener('click', () => {
  if (mode !== 'online') {
    setMode('online', true);
  } else {
    onlinePanelOpen = !onlinePanelOpen;
    onlinePanel.classList.toggle('hidden', !onlinePanelOpen);
  }
});
btnAiToggle.addEventListener('click', cycleAiMode);
updateAiButtonUi();
btnOrbSpawn.addEventListener('click', () => {
  unlockAudio();
  if (mode === 'online' && network.isActive() && !network.isHost()) {
    network.sendEvent('SPAWN_ORB');
    return;
  }
  world.spawnTestOrb();
  if (mode === 'online' && network.isActive()) {
    network.sendWorldSync(world.orbs, world.stats, performance.now(), true);
  }
});
btnMute.addEventListener('click', () => {
  const muted = sound.toggleMute();
  btnMute.textContent = muted ? '✕' : '♪';
  btnMute.classList.toggle('active', !muted);
});
btnReset.addEventListener('click', () => resetGame(true));
btnReplay.addEventListener('click', () => resetGame(true));

btnRoleToggle.addEventListener('click', () => {
  const next = network.getRole() === 'p1' ? 'p2' : 'p1';
  network.setRole(next);
});

btnConnect.addEventListener('click', () => {
  const normalizedRoom = normalizeRoomCode(roomInput.value);
  roomInput.value = normalizedRoom;
  network.connect(wsUrlInput.value, normalizedRoom);
});

btnDisconnect.addEventListener('click', () => {
  network.disconnect();
});

btnCopyInvite.addEventListener('click', () => {
  const normalizedRoom = normalizeRoomCode(roomInput.value);
  roomInput.value = normalizedRoom;
  const inviteUrl = buildInviteUrl(wsUrlInput.value, normalizedRoom);
  const doneLabel = '✅ 已复制邀请链接';
  const prevLabel = '一键复制邀请链接';
  const showDone = (): void => {
    btnCopyInvite.textContent = doneLabel;
    window.setTimeout(() => {
      btnCopyInvite.textContent = prevLabel;
    }, 1800);
  };
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(inviteUrl).then(showDone).catch(() => {
      window.prompt('复制此邀请链接发给伙伴：', inviteUrl);
    });
  } else {
    window.prompt('复制此邀请链接发给伙伴：', inviteUrl);
  }
});

// Auto-join room when friend opens an invite link with valid ?relay=...&room=...
if (hasInviteParams()) {
  setMode('online', false);
  network.connect(wsUrlInput.value, roomInput.value);
}

// Main animation loop
let lastTime = performance.now();

function frame(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  const p1In: PlayerInput = {
    left: keys.has('KeyA') || touchState.left,
    right: keys.has('KeyD') || touchState.right,
    jumpHeld: keys.has('KeyW') || keys.has('Space') || touchState.jumpHeld,
    jumpPressed: p1JumpQueued || touchState.jumpQueued,
    anchor: keys.has('KeyS') || touchState.anchor
  };
  p1JumpQueued = false;
  touchState.jumpQueued = false;

  const p2In: PlayerInput = {
    left: keys.has('ArrowLeft'),
    right: keys.has('ArrowRight'),
    jumpHeld: keys.has('ArrowUp'),
    jumpPressed: p2JumpQueued,
    anchor: keys.has('ArrowDown')
  };
  p2JumpQueued = false;

  if (mode === 'online' && network.isActive()) {
    const myRole = network.getRole();
    const remoteRole = myRole === 'p1' ? 'p2' : 'p1';
    const isHost = network.isHost();
    const localInput = myRole === 'p1' ? p1In : { ...p1In, left: p1In.left || p2In.left, right: p1In.right || p2In.right, jumpHeld: p1In.jumpHeld || p2In.jumpHeld, jumpPressed: p1In.jumpPressed || p2In.jumpPressed, anchor: p1In.anchor || p2In.anchor };

    world.step(
      dt,
      myRole === 'p1' ? localInput : emptyInput(),
      myRole === 'p2' ? localInput : emptyInput(),
      { remotePlayer: remoteRole, aiFor: null, isAuthority: isHost }
    );
    network.applyRemoteInterpolation(remoteRole === 'p1' ? world.p1 : world.p2, dt);
    network.sendLocalState(myRole === 'p1' ? world.p1 : world.p2, world.rope, now);
    if (isHost) {
      network.sendWorldSync(world.orbs, world.stats, now);
    }
  } else {
    const useAiForP2 = mode === 'local' && now > p2ManualOverrideUntil;
    world.step(dt, p1In, p2In, {
      remotePlayer: null,
      aiFor: useAiForP2 ? 'p2' : null,
      aiMode,
      isAuthority: true
    });
  }

  renderer.render(world);

  if (world.stats.won && !victoryShown && world.stats.winTimer > 0.65) {
    victoryShown = true;
    victoryStats.textContent = `耗时 ${world.stats.elapsed.toFixed(1)}s · 互救 ${world.stats.rescues} 次 · 弹射石球 ${world.stats.deflects} 次`;
    victoryOverlay.classList.remove('hidden');
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
