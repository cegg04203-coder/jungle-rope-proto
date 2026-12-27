import type { LevelDef } from './types';

export const WORLD_W = 1280;
export const WORLD_H = 720;

export const ROPE_FREE_LENGTH = 180;
export const ROPE_TENSION_START = 240;
export const ROPE_MAX_STRETCH = 385;
export const ROPE_SEGMENTS = 18;

export const BOROBUDUR_LEVEL: LevelDef = {
  width: WORLD_W,
  height: WORLD_H,
  mistY: 575,
  killY: 705,
  spawnP1: { x: 185, y: 468 },
  spawnP2: { x: 295, y: 468 },
  stele: {
    x: 1132,
    y: 446,
    radius: 78,
    w: 58,
    h: 136
  },
  orbSpawners: [
    { x: 505, y: 78 },
    { x: 768, y: 68 }
  ],
  platforms: [
    // Left volcanic rock start platform (stepped altar terrace)
    {
      id: 'left-step',
      x: 18,
      y: 446,
      w: 120,
      h: 290,
      kind: 'step',
      mossSeed: 11
    },
    {
      id: 'left-main',
      x: 0,
      y: 492,
      w: 392,
      h: 260,
      kind: 'main',
      mossSeed: 23
    },
    // Narrow mossy volcanic ruin pillar mid-chasm for swing/perch/orb play
    {
      id: 'mid-pillar',
      x: 598,
      y: 526,
      w: 84,
      h: 240,
      kind: 'pillar',
      mossSeed: 37
    },
    // Right elevated Borobudur altar platform
    {
      id: 'right-altar',
      x: 878,
      y: 446,
      w: 420,
      h: 300,
      kind: 'altar',
      mossSeed: 53
    }
  ]
};
