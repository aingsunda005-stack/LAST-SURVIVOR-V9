import * as THREE from 'three';
import { isLowQualityPreset, normalizeGraphicsPreset } from '../game/performance.ts';
import type { DeviceCapabilities, PlayerSettings } from '../game/types.ts';

export type BareboneTextureSize = 128 | 256 | 512;

export type BareboneTextureKind =
  | 'grass'
  | 'sand'
  | 'rock'
  | 'bark'
  | 'pine_foliage'
  | 'palm_foliage'
  | 'sakura_foliage'
  | 'road_asphalt'
  | 'cobble_road'
  | 'runway'
  | 'concrete'
  | 'plaster'
  | 'brick'
  | 'wood_plank'
  | 'metal_panel'
  | 'corrugated_metal'
  | 'roof_tile'
  | 'ocean_wave'
  | 'surface_bump'
  | 'bone'
  | 'bone_bump'
  | 'sakura_courtyard'
  | 'sakura_banner'
  | 'arena_deck';

export type BareboneAtlasTileKey =
  | 'concrete'
  | 'plaster'
  | 'brick'
  | 'wood_plank'
  | 'metal_panel'
  | 'corrugated_metal'
  | 'roof_tile'
  | 'stone_plinth';

export interface BarebonePaletteEntry {
  base: string;
  motif: string;
  line: string;
  accent?: string;
}

export const BAREBONE_PALETTES: Record<BareboneTextureKind, BarebonePaletteEntry> = {
  grass: { base: '#5f874c', motif: '#6b9456', line: '#4d723d', accent: '#7da866' },
  sand: { base: '#d9c598', motif: '#e2d0a8', line: '#c4ae7d', accent: '#efe0be' },
  rock: { base: '#6e7b88', motif: '#7d8a98', line: '#515c68', accent: '#94a3b8' },
  bark: { base: '#5c4334', motif: '#6c503f', line: '#3e2c21', accent: '#80614e' },
  pine_foliage: { base: '#2c5a3e', motif: '#366b4b', line: '#1f432d', accent: '#48825e' },
  palm_foliage: { base: '#4a7b3c', motif: '#598d49', line: '#365e2b', accent: '#6ca359' },
  sakura_foliage: { base: '#f4a7cb', motif: '#fbcfe8', line: '#db6ea3', accent: '#fdf2f8' },
  road_asphalt: { base: '#333b47', motif: '#3c4553', line: '#232933', accent: '#e5b24c' },
  cobble_road: { base: '#5d6978', motif: '#6d7a8b', line: '#3d4652', accent: '#8896a8' },
  runway: { base: '#2a323e', motif: '#333d4b', line: '#1d242e', accent: '#e2e8f0' },
  concrete: { base: '#9ca5b0', motif: '#aab3be', line: '#77818d', accent: '#c3ccd6' },
  plaster: { base: '#ded8ce', motif: '#e8e2d8', line: '#bfb7aa', accent: '#f3eee6' },
  brick: { base: '#965442', motif: '#a7614e', line: '#706961', accent: '#b8725e' },
  wood_plank: { base: '#835b39', motif: '#916642', line: '#593b22', accent: '#a2764f' },
  metal_panel: { base: '#bcc6d4', motif: '#cbd5e1', line: '#758396', accent: '#e2e8f0' },
  corrugated_metal: { base: '#596778', motif: '#748498', line: '#374250', accent: '#94a3b8' },
  roof_tile: { base: '#96432a', motif: '#ab5034', line: '#632917', accent: '#c26546' },
  ocean_wave: { base: '#808080', motif: '#969696', line: '#686868', accent: '#ababab' },
  surface_bump: { base: '#848484', motif: '#9a9a9a', line: '#6a6a6a', accent: '#b0b0b0' },
  bone: { base: '#e5dcc7', motif: '#eee6d4', line: '#c4b698', accent: '#f6f0e2' },
  bone_bump: { base: '#8c8c8c', motif: '#a0a0a0', line: '#6e6e6e', accent: '#b6b6b6' },
  sakura_courtyard: { base: '#76645a', motif: '#857267', line: '#594a42', accent: '#f5b8d4' },
  sakura_banner: { base: '#9d2455', motif: '#c2366f', line: '#f9cfe1', accent: '#f5d061' },
  arena_deck: { base: '#212c40', motif: '#2b3952', line: '#446387', accent: '#e0a943' },
};

export interface BareboneTextureBudget {
  targetSize: BareboneTextureSize;
  streamInitialSize: BareboneTextureSize;
  shouldStreamUpgrade: boolean;
  enableMipmaps: boolean;
  anisotropy: 1 | 2 | 4;
  useBumpMaps: boolean;
  atlasSize: 256 | 512 | 1024;
  lowMemoryMode: boolean;
}

export function resolveEffectiveBareboneTextureSize(
  settings: Pick<PlayerSettings, 'graphicsPreset' | 'textureQuality' | 'autoLowEndMode'>,
  isSoftwareGl = false,
  maxTextureSize = 4096
): BareboneTextureSize {
  if (isSoftwareGl || isLowQualityPreset(settings) || settings.textureQuality === 'Low') {
    return 128;
  }
  const canonical = normalizeGraphicsPreset(settings.graphicsPreset);
  let desired: BareboneTextureSize = 256;
  if (canonical === 'High' || canonical === 'Ultra') {
    desired = settings.textureQuality === 'Medium' ? 256 : 512;
  } else if (settings.textureQuality === 'High') {
    desired = 256;
  }
  if (maxTextureSize <= 1024 && desired > 256) {
    desired = 256;
  }
  return desired;
}

export function resolveBareboneTextureBudget(
  settings: Pick<PlayerSettings, 'graphicsPreset' | 'textureQuality' | 'autoLowEndMode'>,
  opts: {
    isSoftwareGl?: boolean;
    caps?: Partial<
      Pick<DeviceCapabilities, 'maxTextureSize' | 'ramGb' | 'graphicsApi' | 'isSoftwareRenderer'>
    >;
    deviceMaxAnisotropy?: number;
  } = {}
): BareboneTextureBudget {
  const isSoftwareGl = Boolean(opts.isSoftwareGl || opts.caps?.isSoftwareRenderer);
  const maxTex = opts.caps?.maxTextureSize ?? 2048;
  const ramGb = opts.caps?.ramGb ?? 4;
  const isWebGl1 = opts.caps?.graphicsApi === 'WebGL 1 / OpenGL ES 2.0';
  const isLowQuality = isLowQualityPreset(settings);
  const lowMemoryMode = Boolean(
    isSoftwareGl || isLowQuality || ramGb <= 2 || isWebGl1 || maxTex < 2048
  );

  let targetSize = resolveEffectiveBareboneTextureSize(settings, isSoftwareGl, maxTex);
  if (lowMemoryMode) {
    targetSize = 128;
  }

  const streamInitialSize: BareboneTextureSize = 128;
  const shouldStreamUpgrade = !lowMemoryMode && targetSize > streamInitialSize;
  const enableMipmaps = !lowMemoryMode;
  const rawAniso = Math.max(1, opts.deviceMaxAnisotropy ?? 1);
  const anisotropy: 1 | 2 | 4 = lowMemoryMode
    ? 1
    : targetSize >= 512
    ? (Math.min(4, Math.max(2, rawAniso)) >= 4 ? 4 : 2)
    : Math.min(2, rawAniso) >= 2
    ? 2
    : 1;
  const useBumpMaps = !lowMemoryMode;
  const atlasSize: 256 | 512 | 1024 = lowMemoryMode
    ? 256
    : targetSize >= 512
    ? 1024
    : 512;

  return {
    targetSize,
    streamInitialSize,
    shouldStreamUpgrade,
    enableMipmaps,
    anisotropy,
    useBumpMaps,
    atlasSize,
    lowMemoryMode,
  };
}

export function configureBareboneTextureSampling(
  tex: THREE.Texture,
  opts: {
    isColor?: boolean;
    repeatX?: number;
    repeatY?: number;
    anisotropy?: number;
    enableMipmaps?: boolean;
  } = {}
): void {
  const isColor = opts.isColor ?? true;
  const enableMipmaps = opts.enableMipmaps ?? true;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  if (enableMipmaps) {
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.max(1, Math.min(4, opts.anisotropy ?? 1));
  } else {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 1;
  }
  tex.needsUpdate = true;
}

export function paintBareboneSurface(
  ctx: CanvasRenderingContext2D,
  kind: BareboneTextureKind,
  width: number,
  height: number
): void {
  const pal = BAREBONE_PALETTES[kind];

  if (kind === 'ocean_wave') {
    const img = ctx.createImageData(width, height);
    const twoPi = Math.PI * 2;
    for (let y = 0; y < height; y++) {
      const v = (y / height) * twoPi;
      for (let x = 0; x < width; x++) {
        const u = (x / width) * twoPi;
        const w1 =
          Math.sin(u * 2 + Math.cos(v * 2) * 0.7) * 0.4 +
          Math.cos(v * 3 - Math.sin(u * 2) * 0.6) * 0.35 +
          Math.sin((u + v) * 4) * 0.25;
        const w2 =
          Math.cos(u * 4 + v * 3) * 0.45 +
          Math.sin(u * 3 - v * 5) * 0.35 +
          Math.cos((u - v) * 6) * 0.2;
        const r = Math.max(24, Math.min(232, Math.round(128 + w1 * 78)));
        const g = Math.max(24, Math.min(232, Math.round(128 + w2 * 78)));
        const idx = (y * width + x) * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = Math.round((r + g) * 0.5);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return;
  }

  ctx.save();
  const baseH = kind === 'sakura_banner' ? 512 : 256;
  ctx.scale(width / 256, height / baseH);

  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, 256, baseH);

  switch (kind) {
    case 'grass': {
      // Smooth clean lawn grid with subtle diamond turf chevrons & dot nodes
      ctx.fillStyle = pal.motif;
      for (let y = 0; y < 256; y += 64) {
        for (let x = 0; x < 256; x += 64) {
          if (((x / 64 + y / 64) & 1) === 0) {
            ctx.fillRect(x, y, 64, 64);
          }
        }
      }
      ctx.strokeStyle = pal.line;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2;
      for (let p = 0; p < 256; p += 32) {
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, 256);
        ctx.moveTo(0, p);
        ctx.lineTo(256, p);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = pal.accent || pal.motif;
      for (let y = 16; y < 256; y += 32) {
        for (let x = 16; x < 256; x += 32) {
          ctx.beginPath();
          ctx.moveTo(x, y - 5);
          ctx.lineTo(x + 5, y);
          ctx.lineTo(x, y + 5);
          ctx.lineTo(x - 5, y);
          ctx.closePath();
          ctx.fill();
        }
      }
      break;
    }

    case 'sand': {
      // Smooth wave bands + geometric stipple dots
      ctx.fillStyle = pal.motif;
      for (let y = 0; y < 256; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y + 12);
        ctx.bezierCurveTo(64, y + 2, 192, y + 22, 256, y + 12);
        ctx.lineTo(256, y + 24);
        ctx.bezierCurveTo(192, y + 34, 64, y + 14, 0, y + 24);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = pal.line;
      ctx.globalAlpha = 0.35;
      for (let y = 8; y < 256; y += 16) {
        for (let x = (y % 32 === 8 ? 8 : 16); x < 256; x += 24) {
          ctx.beginPath();
          ctx.arc(x, y, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'rock': {
      // Clean geometric strata & beveled stone polygons
      ctx.fillStyle = pal.motif;
      const blocks = [
        [8, 8, 112, 72],
        [128, 8, 120, 56],
        [128, 72, 120, 88],
        [8, 88, 112, 92],
        [8, 188, 152, 60],
        [168, 168, 80, 80],
      ];
      for (const [bx, by, bw, bh] of blocks) {
        ctx.fillRect(bx, by, bw, bh);
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      for (const [bx, by, bw, bh] of blocks) {
        ctx.strokeRect(bx, by, bw, bh);
      }
      ctx.strokeStyle = pal.accent || pal.motif;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 64);
      ctx.lineTo(256, 80);
      ctx.moveTo(0, 176);
      ctx.lineTo(256, 160);
      ctx.stroke();
      break;
    }

    case 'bark': {
      // Clean vertical wood grain channels & subtle horizontal ring bands
      ctx.fillStyle = pal.motif;
      for (let x = 0; x < 256; x += 32) {
        ctx.fillRect(x + 4, 0, 14, 256);
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2.5;
      for (let x = 0; x < 256; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x + 2, 0);
        ctx.lineTo(x + 2, 256);
        ctx.stroke();
      }
      ctx.fillStyle = pal.accent || pal.motif;
      ctx.globalAlpha = 0.45;
      for (let y = 24; y < 256; y += 64) {
        for (let x = 16; x < 256; x += 64) {
          ctx.fillRect(x, y, 22, 6);
        }
      }
      break;
    }

    case 'pine_foliage':
    case 'palm_foliage':
    case 'sakura_foliage': {
      // Smooth geometric chevron / rosette leaf clusters
      const isSakura = kind === 'sakura_foliage';
      const step = 42.66;
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 6; col++) {
          const cx = (col + (row % 2) * 0.5) * step;
          const cy = (row + 0.5) * step;
          ctx.fillStyle = (row + col) % 2 === 0 ? pal.motif : pal.accent || pal.motif;
          ctx.beginPath();
          ctx.arc(cx % 256, cy, isSakura ? 14 : 16, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = pal.line;
          ctx.lineWidth = 2;
          ctx.beginPath();
          if (isSakura) {
            ctx.arc(cx % 256, cy, 5, 0, Math.PI * 2);
          } else {
            ctx.moveTo((cx % 256) - 9, cy + 5);
            ctx.lineTo(cx % 256, cy - 8);
            ctx.lineTo((cx % 256) + 9, cy + 5);
          }
          ctx.stroke();
        }
      }
      break;
    }

    case 'road_asphalt': {
      // Smooth asphalt with clean micro-dot grid, shoulder borders & dashed center line
      ctx.fillStyle = pal.motif;
      for (let y = 16; y < 256; y += 32) {
        for (let x = 24; x < 232; x += 32) {
          ctx.fillRect(x, y, 4, 4);
        }
      }
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(10, 0, 6, 256);
      ctx.fillRect(240, 0, 6, 256);
      ctx.fillStyle = pal.accent || '#e5b24c';
      ctx.fillRect(123, 18, 10, 88);
      ctx.fillRect(123, 148, 10, 88);
      break;
    }

    case 'cobble_road': {
      // Crisp beveled staggered pavers
      const cw = 64;
      const ch = 32;
      for (let r = 0; r < 8; r++) {
        const ox = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= 4; c++) {
          const x = c * cw + ox;
          const y = r * ch;
          ctx.fillStyle = (r + c) % 2 === 0 ? pal.motif : pal.accent || pal.base;
          ctx.fillRect(x + 3, y + 3, cw - 6, ch - 6);
          ctx.strokeStyle = pal.line;
          ctx.lineWidth = 3;
          ctx.strokeRect(x + 1.5, y + 1.5, cw - 3, ch - 3);
        }
      }
      break;
    }

    case 'runway': {
      // Smooth dark deck with runway grid & crisp center/threshold markings
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2;
      for (let p = 0; p < 256; p += 64) {
        ctx.strokeRect(p, 0, 64, 256);
      }
      ctx.fillStyle = pal.accent || '#e2e8f0';
      ctx.fillRect(10, 0, 8, 256);
      ctx.fillRect(238, 0, 8, 256);
      ctx.fillRect(122, 20, 12, 86);
      ctx.fillRect(122, 148, 12, 86);
      break;
    }

    case 'concrete': {
      // Clean architectural concrete panels with corner anchor dots
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      for (let y = 0; y < 256; y += 128) {
        for (let x = 0; x < 256; x += 128) {
          ctx.fillStyle = (x + y) % 256 === 0 ? pal.motif : pal.base;
          ctx.fillRect(x + 2, y + 2, 124, 124);
          ctx.strokeRect(x + 1.5, y + 1.5, 125, 125);
          ctx.fillStyle = pal.line;
          ctx.fillRect(x + 12, y + 12, 5, 5);
          ctx.fillRect(x + 110, y + 12, 5, 5);
          ctx.fillRect(x + 12, y + 110, 5, 5);
          ctx.fillRect(x + 110, y + 110, 5, 5);
        }
      }
      break;
    }

    case 'plaster': {
      // Smooth warm plaster with architectural horizontal bands & subtle square grid
      ctx.fillStyle = pal.motif;
      ctx.fillRect(0, 16, 256, 224);
      ctx.strokeStyle = pal.line;
      ctx.globalAlpha = 0.38;
      ctx.lineWidth = 2;
      for (let y = 0; y < 256; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y);
        ctx.stroke();
      }
      for (let x = 0; x < 256; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 256);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.line;
      ctx.fillRect(0, 0, 256, 10);
      ctx.fillRect(0, 242, 256, 14);
      break;
    }

    case 'brick': {
      // Clean running-bond bricks with smooth two-tone bevel fill
      const rows = 8;
      const cols = 4;
      const rh = 256 / rows;
      const cw = 256 / cols;
      ctx.fillStyle = pal.line;
      ctx.fillRect(0, 0, 256, 256);
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? pal.base : pal.motif;
          ctx.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
          ctx.fillStyle = pal.accent || pal.motif;
          ctx.fillRect(c * cw + off + 4, r * rh + 4, cw - 8, 4);
        }
      }
      break;
    }

    case 'wood_plank': {
      // Crisp horizontal planks with clean bevel seams & peg dots
      for (let y = 0; y < 256; y += 32) {
        const idx = y / 32;
        ctx.fillStyle = idx % 2 === 0 ? pal.base : pal.motif;
        ctx.fillRect(0, y, 256, 29);
        ctx.fillStyle = pal.line;
        ctx.fillRect(0, y + 29, 256, 3);
        const seamX = ((idx * 96 + 48) % 224) + 16;
        ctx.fillRect(seamX, y, 3, 29);
        ctx.fillStyle = pal.accent || pal.motif;
        ctx.fillRect(seamX - 10, y + 13, 4, 4);
        ctx.fillRect(seamX + 9, y + 13, 4, 4);
      }
      break;
    }

    case 'metal_panel': {
      // Precision Barebone tactical steel panels with corner rivets & diagonal brace line
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      for (let y = 0; y < 256; y += 128) {
        for (let x = 0; x < 256; x += 64) {
          ctx.fillStyle = (x / 64 + y / 128) % 2 === 0 ? pal.motif : pal.base;
          ctx.fillRect(x + 2, y + 2, 60, 124);
          ctx.strokeRect(x + 1.5, y + 1.5, 61, 125);
          ctx.fillStyle = pal.accent || '#e2e8f0';
          ctx.fillRect(x + 8, y + 8, 48, 3);
          ctx.fillStyle = pal.line;
          ctx.fillRect(x + 10, y + 16, 4, 4);
          ctx.fillRect(x + 50, y + 16, 4, 4);
          ctx.fillRect(x + 10, y + 108, 4, 4);
          ctx.fillRect(x + 50, y + 108, 4, 4);
        }
      }
      break;
    }

    case 'corrugated_metal': {
      // Smooth clean vertical ribs with cross-seam bars
      for (let x = 0; x < 256; x += 16) {
        ctx.fillStyle = pal.line;
        ctx.fillRect(x, 0, 4, 256);
        ctx.fillStyle = pal.base;
        ctx.fillRect(x + 4, 0, 6, 256);
        ctx.fillStyle = pal.motif;
        ctx.fillRect(x + 10, 0, 6, 256);
      }
      ctx.fillStyle = pal.line;
      ctx.fillRect(0, 126, 256, 4);
      break;
    }

    case 'roof_tile': {
      // Geometric interlocking clay/slate roof tiles
      for (let y = 0; y < 256; y += 32) {
        ctx.fillStyle = (y / 32) % 2 === 0 ? pal.base : pal.motif;
        ctx.fillRect(0, y, 256, 28);
        ctx.fillStyle = pal.line;
        ctx.fillRect(0, y + 28, 256, 4);
        for (let x = (y % 64 === 0 ? 0 : 16); x < 256; x += 32) {
          ctx.fillRect(x, y, 3, 28);
        }
      }
      break;
    }

    case 'surface_bump':
    case 'bone_bump': {
      // Uniform clean geometric grid bump (zero static speckle)
      ctx.fillStyle = pal.motif;
      for (let y = 0; y < 256; y += 32) {
        for (let x = 0; x < 256; x += 32) {
          ctx.fillRect(x + 3, y + 3, 26, 26);
        }
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2;
      for (let p = 0; p < 256; p += 32) {
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, 256);
        ctx.moveTo(0, p);
        ctx.lineTo(256, p);
        ctx.stroke();
      }
      break;
    }

    case 'bone': {
      // Clean Barebone anatomical bone finish with sleek longitudinal bands
      ctx.fillStyle = pal.motif;
      for (let x = 16; x < 256; x += 48) {
        ctx.fillRect(x, 0, 18, 256);
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.35;
      for (let y = 32; y < 256; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y);
        ctx.stroke();
      }
      break;
    }

    case 'sakura_courtyard': {
      // Smooth zen raked stripes & crisp geometric stone-tile border + minimal sakura petal motifs
      ctx.fillStyle = pal.motif;
      for (let y = 0; y < 256; y += 16) {
        ctx.fillRect(0, y, 256, 6);
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, 248, 248);
      ctx.strokeRect(128, 0, 1, 256);
      ctx.fillStyle = pal.accent || '#f5b8d4';
      const petals = [
        [44, 52],
        [196, 86],
        [82, 188],
        [208, 212],
      ];
      for (const [px, py] of petals) {
        ctx.beginPath();
        ctx.ellipse(px, py, 6, 3, 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'sakura_banner': {
      const grad = ctx.createLinearGradient(0, 0, 0, 512);
      grad.addColorStop(0, pal.base);
      grad.addColorStop(0.55, pal.motif);
      grad.addColorStop(1, pal.base);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 512);

      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 6;
      ctx.strokeRect(14, 14, 228, 484);
      ctx.strokeStyle = pal.accent || '#f5d061';
      ctx.lineWidth = 2;
      ctx.strokeRect(24, 24, 208, 464);

      ctx.save();
      ctx.translate(128, 245);
      for (let i = 0; i < 5; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 5);
        ctx.fillStyle = pal.line;
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.quadraticCurveTo(32, -46, 15, -84);
        ctx.lineTo(0, -70);
        ctx.lineTo(-15, -84);
        ctx.quadraticCurveTo(-32, -46, 0, -10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = pal.accent || '#f5d061';
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'arena_deck': {
      // Smooth futuristic Barebone hex-tech & square deck grid with amber accents
      ctx.fillStyle = pal.motif;
      for (let y = 0; y < 256; y += 64) {
        for (let x = 0; x < 256; x += 64) {
          if (((x / 64 + y / 64) & 1) === 0) {
            ctx.fillRect(x + 2, y + 2, 60, 60);
          }
        }
      }
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2.5;
      for (let p = 0; p <= 256; p += 64) {
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, 256);
        ctx.moveTo(0, p);
        ctx.lineTo(256, p);
        ctx.stroke();
      }
      ctx.fillStyle = pal.accent || '#e0a943';
      for (let y = 64; y < 256; y += 128) {
        for (let x = 64; x < 256; x += 128) {
          ctx.fillRect(x - 4, y - 4, 8, 8);
        }
      }
      break;
    }
  }

  ctx.restore();
}

export function createBareboneCanvasTexture(
  kind: BareboneTextureKind,
  size: BareboneTextureSize | number = 256,
  opts: {
    isColor?: boolean;
    repeatX?: number;
    repeatY?: number;
    anisotropy?: number;
    enableMipmaps?: boolean;
  } = {}
): THREE.CanvasTexture {
  const w = size;
  const h = kind === 'sakura_banner' ? Math.min(512, size * 2) : size;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  paintBareboneSurface(ctx, kind, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  configureBareboneTextureSampling(tex, {
    isColor: opts.isColor ?? (kind !== 'surface_bump' && kind !== 'bone_bump' && kind !== 'ocean_wave'),
    repeatX: opts.repeatX ?? 1,
    repeatY: opts.repeatY ?? 1,
    anisotropy: opts.anisotropy ?? 1,
    enableMipmaps: opts.enableMipmaps ?? true,
  });
  return tex;
}

const ATLAS_TILES: BareboneAtlasTileKey[] = [
  'concrete',
  'plaster',
  'brick',
  'wood_plank',
  'metal_panel',
  'corrugated_metal',
  'roof_tile',
  'stone_plinth',
];

const ATLAS_TILE_TO_KIND: Record<BareboneAtlasTileKey, BareboneTextureKind> = {
  concrete: 'concrete',
  plaster: 'plaster',
  brick: 'brick',
  wood_plank: 'wood_plank',
  metal_panel: 'metal_panel',
  corrugated_metal: 'corrugated_metal',
  roof_tile: 'roof_tile',
  stone_plinth: 'rock',
};

export function getBareboneAtlasUvRect(tile: BareboneAtlasTileKey): {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
} {
  const idx = Math.max(0, ATLAS_TILES.indexOf(tile));
  const col = idx % 4;
  const row = Math.floor(idx / 4);
  const cellW = 0.25;
  const cellH = 0.5;
  const padU = 0.008;
  const padV = 0.016;
  const uMin = col * cellW + padU;
  const uMax = (col + 1) * cellW - padU;
  // Row 0 sits in the top half of the canvas -> V in [0.5, 1.0] when flipY=true
  const vMax = 1 - row * cellH - padV;
  const vMin = 1 - (row + 1) * cellH + padV;
  return { uMin, uMax, vMin, vMax };
}

export function applyBareboneAtlasRegionToGeometry(
  geometry: THREE.BufferGeometry,
  tile: BareboneAtlasTileKey
): void {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  const rect = getBareboneAtlasUvRect(tile);
  const uSpan = rect.uMax - rect.uMin;
  const vSpan = rect.vMax - rect.vMin;
  for (let i = 0; i < uv.count; i++) {
    const rawU = THREE.MathUtils.clamp(uv.getX(i), 0, 1);
    const rawV = THREE.MathUtils.clamp(uv.getY(i), 0, 1);
    uv.setXY(i, rect.uMin + rawU * uSpan, rect.vMin + rawV * vSpan);
  }
  uv.needsUpdate = true;
}

export function createBareboneEnvironmentAtlas(
  atlasSize: 256 | 512 | 1024 = 512,
  opts: {
    anisotropy?: number;
    enableMipmaps?: boolean;
  } = {}
): THREE.CanvasTexture {
  const tileSize = Math.max(64, Math.floor(atlasSize / 4));
  const canvas = document.createElement('canvas');
  canvas.width = tileSize * 4;
  canvas.height = tileSize * 2;
  const ctx = canvas.getContext('2d')!;

  ATLAS_TILES.forEach((tile, idx) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    ctx.save();
    ctx.translate(col * tileSize, row * tileSize);
    ctx.beginPath();
    ctx.rect(0, 0, tileSize, tileSize);
    ctx.clip();
    paintBareboneSurface(ctx, ATLAS_TILE_TO_KIND[tile], tileSize, tileSize);
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  configureBareboneTextureSampling(tex, {
    isColor: true,
    repeatX: 1,
    repeatY: 1,
    anisotropy: opts.anisotropy ?? 1,
    enableMipmaps: opts.enableMipmaps ?? true,
  });
  return tex;
}

export interface BareboneStreamController {
  enqueueUpgrade: (
    tex: THREE.CanvasTexture,
    kind: BareboneTextureKind,
    targetSize: BareboneTextureSize
  ) => void;
  cancelAll: () => void;
}

export function createBareboneStreamController(): BareboneStreamController {
  let cancelled = false;
  const queue: { tex: THREE.CanvasTexture; kind: BareboneTextureKind; targetSize: BareboneTextureSize }[] = [];
  let timerId: number | null = null;
  let idleId: number | null = null;
  let scheduled = false;

  const scheduleNext = () => {
    if (cancelled || scheduled || queue.length === 0) return;
    scheduled = true;
    const win = typeof window !== 'undefined'
      ? (window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback?: (id: number) => void;
        })
      : undefined;

    if (win && typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(flushOne, { timeout: 180 });
    } else if (typeof setTimeout === 'function') {
      timerId = setTimeout(flushOne, 32) as unknown as number;
    }
  };

  const flushOne = () => {
    scheduled = false;
    timerId = null;
    idleId = null;
    if (cancelled) return;
    const job = queue.shift();
    if (!job) return;
    const img = job.tex.image as HTMLCanvasElement | undefined;
    if (img && typeof img.getContext === 'function') {
      const h = job.kind === 'sakura_banner' ? Math.min(512, job.targetSize * 2) : job.targetSize;
      if (img.width !== job.targetSize || img.height !== h) {
        img.width = job.targetSize;
        img.height = h;
      }
      const ctx = img.getContext('2d');
      if (ctx) {
        paintBareboneSurface(ctx, job.kind, img.width, img.height);
        job.tex.needsUpdate = true;
      }
    }
    if (queue.length > 0) {
      scheduleNext();
    }
  };

  return {
    enqueueUpgrade(tex, kind, targetSize) {
      if (cancelled) return;
      queue.push({ tex, kind, targetSize });
      scheduleNext();
    },
    cancelAll() {
      cancelled = true;
      queue.length = 0;
      if (timerId !== null && typeof clearTimeout === 'function') {
        clearTimeout(timerId);
        timerId = null;
      }
      const win = typeof window !== 'undefined'
        ? (window as unknown as { cancelIdleCallback?: (id: number) => void })
        : undefined;
      if (idleId !== null && win && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
        idleId = null;
      }
    },
  };
}
