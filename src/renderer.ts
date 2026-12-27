import { GameWorld } from './physics';
import type { Platform, PlayerState, TestOrb } from './types';

interface LoadedAssets {
  bgFar: HTMLImageElement | null;
  bgMid: HTMLImageElement | null;
  groundPattern: CanvasPattern | null;
  groundImg: HTMLImageElement | null;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Painterly Southeast Asian / Borobudur HTML5 Canvas renderer.
 * Prioritizes local assets from public/assets/, with lush procedural fallback.
 */
export class GameRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly assets: LoadedAssets = {
    bgFar: null,
    bgMid: null,
    groundPattern: null,
    groundImg: null
  };

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
    void this.loadAssets();
  }

  private async loadAssets(): Promise<void> {
    const [far, mid, ground] = await Promise.all([
      loadImage('./assets/bg-far.jpg'),
      loadImage('./assets/bg-mid.png'),
      loadImage('./assets/ground-stone.jpg')
    ]);
    this.assets.bgFar = far;
    this.assets.bgMid = mid;
    this.assets.groundImg = ground;
    if (ground) {
      const pattern = this.ctx.createPattern(ground, 'repeat');
      if (pattern && typeof DOMMatrix !== 'undefined') {
        pattern.setTransform(new DOMMatrix().scale(0.32, 0.32));
      }
      this.assets.groundPattern = pattern;
    }
  }

  render(world: GameWorld): void {
    const ctx = this.ctx;
    const w = world.level.width;
    const h = world.level.height;

    // Gentle camera parallax driven by players' midpoint
    const midX = (world.p1.x + world.p2.x) * 0.5;
    const camOffsetX = (midX - w * 0.5) * 0.045;
    const shakeX = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 1.4 : 0;
    const shakeY = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 1.4 : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 1. Far misty sunrise & Borobudur silhouette
    this.drawFarBackground(ctx, w, h, camOffsetX, world.time);

    // 2. Diagonal warm morning God Rays
    this.drawGodRays(ctx, w, h, world.time, camOffsetX);

    // 3. Midground stone arches, vines & ferns
    this.drawMidground(ctx, w, h, camOffsetX, world.time);

    // 4. Hanging foreground/chasm swaying vines
    this.drawHangingVines(ctx, w, world.time, camOffsetX);

    // 5. Distant chasm mist back-layer
    this.drawMistBand(ctx, w, h, world.level.mistY, world.time, 0.42, 1.0);

    // 6. Platforms with volcanic andesite texture + moss
    for (const plat of world.level.platforms) {
      this.drawPlatform(ctx, plat, world.time);
    }

    // 7. Borobudur glowing stone stele goal
    this.drawStele(ctx, world);

    // 8. Soft contact shadows under characters
    this.drawContactShadow(ctx, world, world.p1);
    this.drawContactShadow(ctx, world, world.p2);

    // 9. Orb drop markers (subtle diegetic temple light shafts)
    this.drawOrbSpawners(ctx, world);

    // 10. Glowing Verlet elastic rope
    this.drawRope(ctx, world);

    // 11. Articulated characters
    this.drawCharacter(ctx, world.p1, world.time);
    this.drawCharacter(ctx, world.p2, world.time);

    // 12. Test stone orbs & firefly spheres
    for (const orb of world.orbs) {
      this.drawOrb(ctx, orb, world.time);
    }

    // 13. Diegetic floating rescue prompts
    this.drawDiegeticHints(ctx, world);

    // 14. Additive glowing particles & drifting golden pollen/fireflies
    this.drawFireflies(ctx, world);
    this.drawParticles(ctx, world);

    // 15. Foreground warm morning mist across bottom of chasm
    this.drawMistBand(ctx, w, h, world.level.mistY + 26, world.time * 1.18, 0.62, 0.72);

    // 16. Soft warm vignette
    const vig = ctx.createRadialGradient(w * 0.52, h * 0.45, w * 0.24, w * 0.5, h * 0.5, w * 0.74);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(6,13,11,0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(-16, -16, w + 32, h + 32);

    ctx.restore();
  }

  private drawFarBackground(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    time: number
  ): void {
    if (this.assets.bgFar) {
      const img = this.assets.bgFar;
      const scale = Math.max((w + 64) / img.width, (h + 32) / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      const dx = (w - dw) * 0.5 - camX * 0.42;
      const dy = (h - dh) * 0.5;
      ctx.drawImage(img, dx, dy, dw, dh);

      // Gentle sunrise atmospheric blend so foreground characters pop clearly
      const wash = ctx.createLinearGradient(0, 0, 0, h);
      wash.addColorStop(0, 'rgba(26, 42, 34, 0.22)');
      wash.addColorStop(0.58, 'rgba(235, 178, 92, 0.08)');
      wash.addColorStop(1, 'rgba(14, 28, 24, 0.58)');
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    // Procedural sunrise fallback
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#2a3d3b');
    sky.addColorStop(0.32, '#5a6e59');
    sky.addColorStop(0.58, '#c89b5d');
    sky.addColorStop(0.8, '#e8c484');
    sky.addColorStop(1, '#263a33');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Soft rising sun glow
    const sunX = w * 0.58 - camX * 0.25;
    const sunY = h * 0.43;
    const sun = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 340);
    sun.addColorStop(0, 'rgba(255, 244, 200, 0.85)');
    sun.addColorStop(0.35, 'rgba(246, 190, 96, 0.42)');
    sun.addColorStop(1, 'rgba(246, 190, 96, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // Distant volcanic mountain ridge
    ctx.fillStyle = 'rgba(54, 72, 62, 0.55)';
    ctx.beginPath();
    ctx.moveTo(-40, h);
    ctx.lineTo(-40, 390);
    ctx.quadraticCurveTo(190 - camX * 0.2, 245, 420 - camX * 0.2, 345);
    ctx.quadraticCurveTo(640 - camX * 0.2, 210, 880 - camX * 0.2, 320);
    ctx.quadraticCurveTo(1100 - camX * 0.2, 240, w + 40, 370);
    ctx.lineTo(w + 40, h);
    ctx.closePath();
    ctx.fill();

    // Distant Borobudur stepped stupa silhouette
    const bx = w * 0.56 - camX * 0.35;
    const by = 415;
    ctx.fillStyle = 'rgba(42, 54, 48, 0.56)';
    ctx.fillRect(bx - 135, by - 14, 270, 90);
    ctx.fillRect(bx - 105, by - 36, 210, 24);
    ctx.fillRect(bx - 74, by - 58, 148, 24);
    // Main bell stupa
    ctx.beginPath();
    ctx.moveTo(bx - 32, by - 58);
    ctx.quadraticCurveTo(bx - 28, by - 102, bx, by - 120);
    ctx.quadraticCurveTo(bx + 28, by - 102, bx + 32, by - 58);
    ctx.closePath();
    ctx.fill();
    // Side mini stupas
    for (const off of [-84, -52, 52, 84]) {
      ctx.beginPath();
      ctx.moveTo(bx + off - 12, by - 58);
      ctx.quadraticCurveTo(bx + off, by - 88, bx + off + 12, by - 58);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle shimmering cloud haze
    ctx.fillStyle = `rgba(255, 224, 158, ${0.09 + Math.sin(time * 0.4) * 0.02})`;
    ctx.fillRect(0, 320, w, 140);
  }

  private drawGodRays(
    ctx: CanvasRenderingContext2D,
    _w: number,
    h: number,
    time: number,
    camX: number
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rays = [
      { x: 180, width: 130, alpha: 0.11 },
      { x: 470, width: 175, alpha: 0.13 },
      { x: 760, width: 140, alpha: 0.10 },
      { x: 1040, width: 190, alpha: 0.12 }
    ];
    for (let i = 0; i < rays.length; i++) {
      const r = rays[i];
      const pulse = 0.78 + Math.sin(time * 0.55 + i * 1.4) * 0.22;
      const sx = r.x - camX * 0.6;
      const grad = ctx.createLinearGradient(sx, 0, sx - 210, h);
      grad.addColorStop(0, `rgba(255, 224, 146, ${r.alpha * pulse})`);
      grad.addColorStop(0.65, `rgba(255, 206, 120, ${r.alpha * 0.45 * pulse})`);
      grad.addColorStop(1, 'rgba(255, 200, 110, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx + r.width, 0);
      ctx.lineTo(sx + r.width - 250, h);
      ctx.lineTo(sx - 230, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMidground(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    time: number
  ): void {
    if (this.assets.bgMid) {
      const img = this.assets.bgMid;
      const scale = Math.max((w + 90) / img.width, (h + 24) / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      const dx = (w - dw) * 0.5 - camX * 0.85;
      const dy = (h - dh) * 0.5 - 10;

      ctx.save();
      ctx.globalAlpha = 0.86;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
      return;
    }

    // Painterly midground volcanic arch silhouette fallback behind the chasm
    ctx.save();
    ctx.translate(-camX * 0.72, 0);
    ctx.fillStyle = 'rgba(20, 34, 29, 0.52)';
    // Left broken pillar
    ctx.beginPath();
    ctx.moveTo(275, h);
    ctx.lineTo(295, 195);
    ctx.quadraticCurveTo(345, 130, 415, 145);
    ctx.lineTo(415, 195);
    ctx.quadraticCurveTo(355, 205, 345, 270);
    ctx.lineTo(345, h);
    ctx.closePath();
    ctx.fill();

    // Right arch framing the altar
    ctx.beginPath();
    ctx.moveTo(960, h);
    ctx.lineTo(950, 210);
    ctx.quadraticCurveTo(905, 142, 825, 165);
    ctx.lineTo(820, 205);
    ctx.quadraticCurveTo(885, 212, 895, 295);
    ctx.lineTo(900, h);
    ctx.closePath();
    ctx.fill();

    // Distant jungle fern silhouettes
    for (const fx of [130, 220, 430, 865, 1040, 1215]) {
      const sway = Math.sin(time * 1.1 + fx * 0.03) * 4;
      ctx.strokeStyle = 'rgba(26, 48, 38, 0.48)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(fx, h);
      ctx.quadraticCurveTo(fx + sway * 1.5, h - 105, fx + 26 + sway * 2, h - 155);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawHangingVines(
    ctx: CanvasRenderingContext2D,
    _w: number,
    time: number,
    camX: number
  ): void {
    const vines = [
      { x: 325, len: 185, amp: 8 },
      { x: 420, len: 132, amp: 6 },
      { x: 560, len: 112, amp: 7 },
      { x: 705, len: 126, amp: 9 },
      { x: 845, len: 158, amp: 6 },
      { x: 960, len: 205, amp: 7 }
    ];
    ctx.save();
    ctx.translate(-camX * 0.9, 0);
    for (let i = 0; i < vines.length; i++) {
      const v = vines[i];
      const sway = Math.sin(time * 1.25 + i * 1.1) * v.amp;
      ctx.strokeStyle = 'rgba(42, 78, 52, 0.72)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(v.x, -8);
      ctx.quadraticCurveTo(v.x + sway * 0.6, v.len * 0.5, v.x + sway, v.len);
      ctx.stroke();

      // Tiny vine leaves
      for (let t = 0.25; t <= 0.92; t += 0.22) {
        const lx = v.x + sway * t;
        const ly = v.len * t;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 122, 74, 0.78)' : 'rgba(84, 146, 82, 0.72)';
        ctx.beginPath();
        ctx.ellipse(lx + (t * 10 > 5 ? 6 : -6), ly, 7, 3.5, t * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawPlatform(ctx: CanvasRenderingContext2D, plat: Platform, _time: number): void {
    ctx.save();

    // Base rounded stone clipping region
    const r = plat.kind === 'pillar' ? 12 : 10;
    ctx.beginPath();
    ctx.roundRect(plat.x, plat.y, plat.w, plat.h, [r, r, 0, 0]);
    ctx.save();
    ctx.clip();

    if (this.assets.groundPattern) {
      ctx.fillStyle = this.assets.groundPattern;
      ctx.fillRect(plat.x, plat.y, plat.w, plat.h);
      // Deep atmospheric shading toward the bottom chasm
      const shade = ctx.createLinearGradient(0, plat.y, 0, plat.y + 220);
      shade.addColorStop(0, 'rgba(30, 38, 32, 0.08)');
      shade.addColorStop(0.35, 'rgba(18, 28, 24, 0.35)');
      shade.addColorStop(1, 'rgba(8, 16, 14, 0.85)');
      ctx.fillStyle = shade;
      ctx.fillRect(plat.x, plat.y, plat.w, plat.h);
    } else {
      // Procedural dark volcanic andesite blocks
      const stoneGrad = ctx.createLinearGradient(0, plat.y, 0, plat.y + plat.h);
      stoneGrad.addColorStop(0, '#494e48');
      stoneGrad.addColorStop(0.28, '#2d332f');
      stoneGrad.addColorStop(1, '#131a18');
      ctx.fillStyle = stoneGrad;
      ctx.fillRect(plat.x, plat.y, plat.w, plat.h);

      // Subtle masonry seams
      ctx.strokeStyle = 'rgba(14, 20, 18, 0.52)';
      ctx.lineWidth = 2;
      const rowH = 34;
      for (let ry = plat.y + 28; ry < plat.y + plat.h; ry += rowH) {
        ctx.beginPath();
        ctx.moveTo(plat.x, ry);
        ctx.lineTo(plat.x + plat.w, ry);
        ctx.stroke();
        const offset = ((Math.round(ry / rowH) + plat.mossSeed) % 2) * 32;
        for (let rx = plat.x + offset; rx < plat.x + plat.w; rx += 64) {
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + rowH);
          ctx.stroke();
        }
      }
    }

    // Carved Javanese border band near top lip
    ctx.fillStyle = 'rgba(24, 32, 27, 0.55)';
    ctx.fillRect(plat.x, plat.y + 12, plat.w, 16);
    ctx.fillStyle = 'rgba(222, 188, 122, 0.14)';
    for (let cx = plat.x + 16; cx < plat.x + plat.w - 10; cx += 28) {
      ctx.beginPath();
      ctx.moveTo(cx, plat.y + 14);
      ctx.lineTo(cx + 8, plat.y + 20);
      ctx.lineTo(cx, plat.y + 26);
      ctx.lineTo(cx - 8, plat.y + 20);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();

    // Lush moss overhang cap along sunlit top edge
    const mossGrad = ctx.createLinearGradient(0, plat.y - 4, 0, plat.y + 15);
    mossGrad.addColorStop(0, '#8ec262');
    mossGrad.addColorStop(0.5, '#468247');
    mossGrad.addColorStop(1, '#254c33');
    ctx.fillStyle = mossGrad;
    ctx.beginPath();
    ctx.roundRect(plat.x - 2, plat.y - 3, plat.w + 4, 14, [7, 7, 5, 5]);
    ctx.fill();

    // Hanging moss tufts
    for (let mx = plat.x + 10; mx < plat.x + plat.w - 8; mx += 18) {
      const h = 6 + ((mx * 17 + plat.mossSeed) % 13);
      ctx.beginPath();
      ctx.ellipse(mx, plat.y + 8, 6.5, h * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm golden sunrise rim highlight on walkable top
    ctx.strokeStyle = 'rgba(255, 232, 158, 0.56)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(plat.x + 6, plat.y + 0.5);
    ctx.lineTo(plat.x + plat.w - 6, plat.y + 0.5);
    ctx.stroke();

    ctx.restore();
  }

  private drawStele(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    const s = world.level.stele;
    const both = world.p1.onGoal && world.p2.onGoal;
    const anyOn = world.p1.onGoal || world.p2.onGoal;
    const pulse = 0.72 + Math.sin(world.time * 3.2) * 0.28;

    ctx.save();

    // Ground aura rings for P1 & P2 arrival feedback
    const auraR = s.radius * (both ? 1.15 : 1.0);
    const glow = ctx.createRadialGradient(s.x, s.y - 54, 12, s.x, s.y - 48, auraR * 1.35);
    glow.addColorStop(
      0,
      both
        ? `rgba(255, 236, 155, ${0.48 * pulse})`
        : anyOn
          ? `rgba(142, 240, 200, ${0.3 * pulse})`
          : `rgba(244, 188, 92, ${0.18 * pulse})`
    );
    glow.addColorStop(1, 'rgba(244, 188, 92, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(s.x, s.y - 50, auraR * 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Pedestal base
    ctx.fillStyle = '#3b433d';
    ctx.beginPath();
    ctx.roundRect(s.x - 48, s.y - 18, 96, 18, 4);
    ctx.fill();

    // Carved Borobudur monolith body
    const bodyGrad = ctx.createLinearGradient(s.x - 28, s.y - s.h, s.x + 28, s.y);
    bodyGrad.addColorStop(0, '#5a6056');
    bodyGrad.addColorStop(0.6, '#39403a');
    bodyGrad.addColorStop(1, '#222a26');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(s.x - 32, s.y - 16);
    ctx.lineTo(s.x - 26, s.y - s.h + 36);
    ctx.lineTo(s.x, s.y - s.h);
    ctx.lineTo(s.x + 26, s.y - s.h + 36);
    ctx.lineTo(s.x + 32, s.y - 16);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = both ? '#ffdf8c' : 'rgba(244, 198, 114, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Glowing carved dual-spiral runes (Left = P1 Amber, Right = P2 Jade)
    ctx.save();
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    // P1 Amber rune
    ctx.strokeStyle = world.p1.onGoal || both ? '#ffd26a' : 'rgba(242, 177, 77, 0.32)';
    ctx.shadowColor = '#ffb94d';
    ctx.shadowBlur = world.p1.onGoal || both ? 18 : 4;
    ctx.beginPath();
    ctx.arc(s.x - 10, s.y - 68, 9, Math.PI * 0.2, Math.PI * 1.85);
    ctx.stroke();
    // P2 Jade rune
    ctx.strokeStyle = world.p2.onGoal || both ? '#72f7d4' : 'rgba(74, 210, 173, 0.32)';
    ctx.shadowColor = '#4ad2ad';
    ctx.shadowBlur = world.p2.onGoal || both ? 18 : 4;
    ctx.beginPath();
    ctx.arc(s.x + 10, s.y - 68, 9, -Math.PI * 0.8, Math.PI * 0.85);
    ctx.stroke();
    ctx.restore();

    // Floating lotus crown orb above stele
    const bob = Math.sin(world.time * 2.4) * 5;
    ctx.save();
    ctx.shadowColor = both ? '#fff0a8' : '#f4b65b';
    ctx.shadowBlur = both ? 26 : 14;
    ctx.fillStyle = both ? '#fff6cf' : '#ffcf78';
    ctx.beginPath();
    ctx.arc(s.x, s.y - s.h - 20 + bob, both ? 10 : 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle ground indicator ring
    ctx.strokeStyle = both
      ? 'rgba(255, 232, 148, 0.88)'
      : anyOn
        ? 'rgba(130, 240, 200, 0.6)'
        : 'rgba(244, 194, 102, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.ellipse(s.x, s.y - 1, 56, 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
  }

  private drawOrbSpawners(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const sp of world.level.orbSpawners) {
      const pulse = 0.55 + Math.sin(world.time * 2.2 + sp.x) * 0.25;
      const g = ctx.createRadialGradient(sp.x, sp.y - 8, 2, sp.x, sp.y - 8, 36);
      g.addColorStop(0, `rgba(255, 224, 142, ${0.3 * pulse})`);
      g.addColorStop(1, 'rgba(255, 224, 142, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y - 8, 36, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawRope(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    const r = world.rope;
    const nodes = r.nodes;
    if (nodes.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const buildPath = (): void => {
      ctx.beginPath();
      ctx.moveTo(nodes[0].x, nodes[0].y);
      for (let i = 1; i < nodes.length - 1; i++) {
        const mx = (nodes[i].x + nodes[i + 1].x) * 0.5;
        const my = (nodes[i].y + nodes[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(nodes[i].x, nodes[i].y, mx, my);
      }
      ctx.lineTo(nodes[nodes.length - 1].x, nodes[nodes.length - 1].y);
    };

    const start = nodes[0];
    const end = nodes[nodes.length - 1];
    const grad = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
    if (r.taut) {
      grad.addColorStop(0, '#ffcb62');
      grad.addColorStop(0.5, '#fff5bf');
      grad.addColorStop(1, '#7cf7d2');
    } else {
      grad.addColorStop(0, '#f4b65b');
      grad.addColorStop(0.5, '#c9f0c9');
      grad.addColorStop(1, '#4ad2ad');
    }

    // Pass 1: wide outer glow aura
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    buildPath();
    ctx.strokeStyle = r.taut ? 'rgba(255, 224, 128, 0.55)' : 'rgba(196, 232, 168, 0.28)';
    ctx.lineWidth = 10 + r.tension * 11;
    ctx.stroke();
    ctx.restore();

    // Pass 2: rich mid braid
    buildPath();
    ctx.strokeStyle = grad;
    ctx.lineWidth = 4.5 + r.tension * 2;
    ctx.stroke();

    // Pass 3: incandescent energy core
    buildPath();
    ctx.strokeStyle = r.taut ? '#fffce2' : 'rgba(255, 248, 224, 0.78)';
    ctx.lineWidth = r.taut ? 2.4 : 1.7;
    ctx.stroke();

    // Animated traveling energy bead when rope is taut or reeling
    if (r.tension > 0.2 || world.p1.anchored || world.p2.anchored) {
      const t = (r.pulsePhase * 0.22) % 1;
      const idx = Math.min(nodes.length - 1, Math.floor(t * (nodes.length - 1)));
      const bead = nodes[idx];
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = '#fff5be';
      ctx.shadowColor = '#ffd46e';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(bead.x, bead.y, 4.2 + r.tension * 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Glowing tension readout dots at waist attachments
    for (const pt of [start, end]) {
      ctx.fillStyle = pt === start ? '#ffd77d' : '#80f5d5';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawContactShadow(ctx: CanvasRenderingContext2D, world: GameWorld, p: PlayerState): void {
    // Raycast straight down to nearest platform top
    let bestY: number | null = null;
    for (const plat of world.level.platforms) {
      if (p.x >= plat.x - 6 && p.x <= plat.x + plat.w + 6 && plat.y >= p.y - 4) {
        if (bestY === null || plat.y < bestY) bestY = plat.y;
      }
    }
    if (bestY === null) return;
    const dist = Math.max(0, bestY - p.y);
    if (dist > 150) return;
    const scale = Math.max(0.28, 1 - dist / 155);
    ctx.save();
    ctx.fillStyle = `rgba(6, 12, 10, ${0.42 * scale})`;
    ctx.beginPath();
    ctx.ellipse(p.x, bestY + 1, 17 * scale, 4.8 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawCharacter(ctx: CanvasRenderingContext2D, p: PlayerState, time: number): void {
    ctx.save();

    // Anchor glowing ground rune ring
    if (p.anchorGlow > 0.04) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.strokeStyle = p.colorGlow;
      ctx.globalAlpha = p.anchorGlow * 0.85;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - 1, 24 + Math.sin(time * 8) * 2, 7.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      const aura = ctx.createRadialGradient(p.x, p.y - 20, 6, p.x, p.y - 20, 40);
      aura.addColorStop(0, p.id === 'p1' ? `rgba(255,204,96,${0.42 * p.anchorGlow})` : `rgba(88,240,196,${0.42 * p.anchorGlow})`);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 20, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Physics trailing scarf / cape ribbon (drawn in world coordinates behind character)
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.scarf[0].x, p.scarf[0].y);
    for (let i = 1; i < p.scarf.length - 1; i++) {
      const mx = (p.scarf[i].x + p.scarf[i + 1].x) * 0.5;
      const my = (p.scarf[i].y + p.scarf[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(p.scarf[i].x, p.scarf[i].y, mx, my);
    }
    const last = p.scarf[p.scarf.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.strokeStyle = p.colorPrimary;
    ctx.lineWidth = 7.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 248, 220, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Articulated body transform with squash/stretch & forward velocity lean
    ctx.translate(p.x, p.y);
    const crouchY = p.anchored ? 6 : 0;
    ctx.translate(0, crouchY);
    ctx.scale(p.squashX, p.squashY);
    ctx.rotate(p.lean);

    const f = p.facing;
    const moving = p.grounded && Math.abs(p.vx) > 20 && !p.anchored;
    const legSwing = p.anchored
      ? 0.42
      : moving
        ? Math.sin(p.runPhase) * 0.65
        : !p.grounded
          ? Math.sin(p.runPhase * 1.4) * 0.35 + (p.vy < 0 ? 0.32 : -0.25)
          : 0.08;
    const armSwing = p.anchored ? 0.55 : -legSwing * 0.85;

    // Back leg
    this.drawLimb(ctx, -3 * f, -18, -legSwing * f, 10, 9, p.colorSecondary, '#2b241d');
    // Front leg
    this.drawLimb(ctx, 4 * f, -18, legSwing * f, 10, 9, '#393228', '#221c16');

    // Explorer tunic torso
    ctx.fillStyle = p.colorSecondary;
    ctx.beginPath();
    ctx.roundRect(-9, -34, 18, 19, 6);
    ctx.fill();

    // Glowing harness chest belt where the tether attaches
    ctx.strokeStyle = p.colorPrimary;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-9, -24);
    ctx.lineTo(9, -24);
    ctx.stroke();

    // Back arm
    this.drawLimb(ctx, -5 * f, -31, armSwing * f, 8, 7, p.colorSecondary, '#e2be96');
    // Front arm (reaches forward slightly when swinging/reeling)
    this.drawLimb(ctx, 5 * f, -31, -armSwing * f + (p.dangling ? -0.9 * f : 0), 8, 7, p.colorPrimary, '#ecc9a0');

    // Head
    ctx.fillStyle = '#efd0a8';
    ctx.beginPath();
    ctx.arc(f * 1, -41, 8.8, 0, Math.PI * 2);
    ctx.fill();

    // Explorer bamboo-woven headband / conical hat brim accent
    ctx.fillStyle = p.colorPrimary;
    ctx.beginPath();
    ctx.ellipse(f * 1, -46.5, 11.5, 3.8, f * -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = p.colorSecondary;
    ctx.beginPath();
    ctx.arc(f * 1, -46.5, 8.2, Math.PI, 0);
    ctx.fill();

    // Expressive eyes facing movement direction
    ctx.fillStyle = '#1e1915';
    ctx.beginPath();
    ctx.arc(f * 4.5, -40.8, 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Rescue golden flash halo
    if (p.rescueFlash > 0.05) {
      ctx.strokeStyle = `rgba(255, 240, 168, ${p.rescueFlash})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, -26, 26 + (1 - p.rescueFlash) * 14, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();

    // Tiny floating P1 / P2 badge
    ctx.save();
    ctx.font = '700 10px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = p.id === 'p1' ? '#ffe097' : '#96ffde';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 4;
    ctx.fillText(p.id.toUpperCase(), p.x, p.y - 59);
    ctx.restore();
  }

  private drawLimb(
    ctx: CanvasRenderingContext2D,
    ox: number,
    oy: number,
    angle: number,
    upperLen: number,
    lowerLen: number,
    upperColor: string,
    endColor: string
  ): void {
    const mx = ox + Math.sin(angle) * upperLen;
    const my = oy + Math.cos(angle) * upperLen;
    const bend = angle * 0.55;
    const ex = mx + Math.sin(bend) * lowerLen;
    const ey = my + Math.cos(bend) * lowerLen;

    ctx.lineCap = 'round';
    ctx.strokeStyle = upperColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(mx, my);
    ctx.stroke();

    ctx.strokeStyle = endColor;
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  }

  private drawOrb(ctx: CanvasRenderingContext2D, orb: TestOrb, time: number): void {
    ctx.save();
    ctx.translate(orb.x, orb.y);
    ctx.rotate(orb.rotation);

    const glowR = orb.r * (1.8 + orb.glow * 0.9);
    const aura = ctx.createRadialGradient(0, 0, orb.r * 0.25, 0, 0, glowR);
    if (orb.kind === 'stone') {
      aura.addColorStop(0, `rgba(255, 224, 140, ${0.42 + orb.glow * 0.35})`);
      aura.addColorStop(1, 'rgba(255, 198, 92, 0)');
    } else {
      aura.addColorStop(0, `rgba(128, 255, 218, ${0.52 + orb.glow * 0.35})`);
      aura.addColorStop(1, 'rgba(84, 220, 180, 0)');
    }
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();

    if (orb.kind === 'stone') {
      const sg = ctx.createRadialGradient(-4, -5, 2, 0, 0, orb.r);
      sg.addColorStop(0, '#a89f87');
      sg.addColorStop(0.58, '#5f5c50');
      sg.addColorStop(1, '#2b2d28');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(0, 0, orb.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffda86';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, orb.r * 0.62, 0, Math.PI * 1.4);
      ctx.stroke();
    } else {
      const fg = ctx.createRadialGradient(-3, -3, 1, 0, 0, orb.r);
      fg.addColorStop(0, '#f4fffb');
      fg.addColorStop(0.55, '#6df4ce');
      fg.addColorStop(1, '#1d8c73');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(0, 0, orb.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${0.55 + Math.sin(time * 9) * 0.25})`;
      ctx.beginPath();
      ctx.arc(-4, -4, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawDiegeticHints(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '600 12px "Segoe UI", "PingFang SC", sans-serif';

    if (world.p1DangleHint) {
      this.drawPillLabel(ctx, world.p2.x, world.p2.y - 82, '按住 ↓ 锚定并拉起 P1', '#88f7d6');
    } else if (world.p2DangleHint) {
      this.drawPillLabel(ctx, world.p1.x, world.p1.y - 82, '按住 S 锚定并拉起 P2', '#ffdc88');
    } else if (world.stats.elapsed < 7 && !world.stats.won) {
      this.drawPillLabel(ctx, 640, 488, '荡绳 / 互拉跨越深渊', '#f6e7c2');
    }

    ctx.restore();
  }

  private drawPillLabel(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    color: string
  ): void {
    const metrics = ctx.measureText(text);
    const pw = metrics.width + 18;
    const ph = 24;
    const px = Math.max(8, Math.min(1272 - pw, x - pw * 0.5));
    const py = Math.max(58, y - ph * 0.5);

    ctx.fillStyle = 'rgba(13, 24, 21, 0.72)';
    ctx.strokeStyle = 'rgba(244, 194, 102, 0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.fillText(text, px + pw * 0.5, py + 16);
  }

  private drawFireflies(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const f of world.fireflies) {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(f.phase * 2.1));
      ctx.fillStyle =
        f.hue === 'gold'
          ? `rgba(255, 224, 138, ${a})`
          : `rgba(120, 248, 212, ${a})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, world: GameWorld): void {
    ctx.save();
    for (const pt of world.particles) {
      const ratio = Math.max(0, pt.life / pt.maxLife);
      ctx.globalCompositeOperation = pt.additive ? 'screen' : 'source-over';
      ctx.globalAlpha = pt.alpha * ratio;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * (0.5 + ratio * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMistBand(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    baseY: number,
    time: number,
    alpha: number,
    warmth: number
  ): void {
    ctx.save();
    const grad = ctx.createLinearGradient(0, baseY - 24, 0, h + 16);
    grad.addColorStop(0, `rgba(235, 212, 168, 0)`);
    grad.addColorStop(
      0.42,
      `rgba(${Math.round(218 + 20 * warmth)}, ${Math.round(208 + 8 * warmth)}, ${Math.round(176)}, ${alpha * 0.65})`
    );
    grad.addColorStop(1, `rgba(38, 62, 54, ${Math.min(0.95, alpha * 1.15)})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-20, h + 20);
    for (let x = -20; x <= w + 20; x += 64) {
      const wave =
        Math.sin(x * 0.0085 + time * 0.52) * 14 +
        Math.cos(x * 0.015 - time * 0.35) * 8;
      ctx.lineTo(x, baseY + wave);
    }
    ctx.lineTo(w + 20, h + 20);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
