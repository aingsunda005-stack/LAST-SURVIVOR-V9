import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_SETTINGS } from '../game/catalog.ts';
import {
  applyBareboneAtlasRegionToGeometry,
  BAREBONE_PALETTES,
  getBareboneAtlasUvRect,
  resolveBareboneTextureBudget,
  resolveEffectiveBareboneTextureSize,
} from './bareboneTextures.ts';
import type { BareboneAtlasTileKey, BareboneTextureKind } from './bareboneTextures.ts';

const ALL_TEXTURE_KINDS: BareboneTextureKind[] = [
  'grass',
  'sand',
  'rock',
  'bark',
  'pine_foliage',
  'palm_foliage',
  'sakura_foliage',
  'road_asphalt',
  'cobble_road',
  'runway',
  'concrete',
  'plaster',
  'brick',
  'wood_plank',
  'metal_panel',
  'corrugated_metal',
  'roof_tile',
  'ocean_wave',
  'surface_bump',
  'bone',
  'bone_bump',
  'sakura_courtyard',
  'sakura_banner',
  'arena_deck',
];

test('All Barebone palettes exist with non-flat motif & line colors', () => {
  for (const kind of ALL_TEXTURE_KINDS) {
    const pal = BAREBONE_PALETTES[kind];
    assert.ok(pal, `Missing palette for ${kind}`);
    assert.notEqual(pal.base, pal.motif, `${kind} base must differ from motif`);
    assert.notEqual(pal.base, pal.line, `${kind} base must differ from line`);
  }
});

test('resolveEffectiveBareboneTextureSize scales safely across Low, Medium, High, and GPU limits', () => {
  assert.equal(
    resolveEffectiveBareboneTextureSize(
      { graphicsPreset: 'Low', textureQuality: 'Low', autoLowEndMode: true },
      false,
      4096
    ),
    128
  );
  assert.equal(
    resolveEffectiveBareboneTextureSize(
      { graphicsPreset: 'Medium', textureQuality: 'Medium', autoLowEndMode: false },
      false,
      4096
    ),
    256
  );
  assert.equal(
    resolveEffectiveBareboneTextureSize(
      { graphicsPreset: 'High', textureQuality: 'High', autoLowEndMode: false },
      false,
      4096
    ),
    512
  );
  // GPU capped at 1024px maxTextureSize never requests 512px
  assert.equal(
    resolveEffectiveBareboneTextureSize(
      { graphicsPreset: 'High', textureQuality: 'High', autoLowEndMode: false },
      false,
      1024
    ),
    256
  );
  // Software WebGL always clamps down to 128px
  assert.equal(
    resolveEffectiveBareboneTextureSize(
      { graphicsPreset: 'High', textureQuality: 'High', autoLowEndMode: false },
      true,
      4096
    ),
    128
  );
});

test('resolveBareboneTextureBudget protects Android 5+ 2GB/WebGL1 devices and enables streaming on mid/high', () => {
  const android5LowBudget = resolveBareboneTextureBudget(
    { ...DEFAULT_SETTINGS, graphicsPreset: 'Low', textureQuality: 'Low', autoLowEndMode: true },
    {
      isSoftwareGl: false,
      caps: {
        maxTextureSize: 2048,
        ramGb: 2,
        graphicsApi: 'WebGL 1 / OpenGL ES 2.0',
        isSoftwareRenderer: false,
      },
      deviceMaxAnisotropy: 8,
    }
  );
  assert.equal(android5LowBudget.targetSize, 128);
  assert.equal(android5LowBudget.shouldStreamUpgrade, false);
  assert.equal(android5LowBudget.anisotropy, 1);
  assert.equal(android5LowBudget.useBumpMaps, false);
  assert.equal(android5LowBudget.atlasSize, 256);
  assert.equal(android5LowBudget.lowMemoryMode, true);

  const midBudget = resolveBareboneTextureBudget(
    { ...DEFAULT_SETTINGS, graphicsPreset: 'Medium', textureQuality: 'Medium', autoLowEndMode: false },
    {
      isSoftwareGl: false,
      caps: {
        maxTextureSize: 4096,
        ramGb: 3,
        graphicsApi: 'WebGL 2 / OpenGL ES 3.0',
        isSoftwareRenderer: false,
      },
      deviceMaxAnisotropy: 8,
    }
  );
  assert.equal(midBudget.targetSize, 256);
  assert.equal(midBudget.streamInitialSize, 128);
  assert.equal(midBudget.shouldStreamUpgrade, true);
  assert.equal(midBudget.enableMipmaps, true);
  assert.equal(midBudget.anisotropy, 2);
  assert.equal(midBudget.useBumpMaps, true);
  assert.equal(midBudget.atlasSize, 512);

  const highBudget = resolveBareboneTextureBudget(
    { ...DEFAULT_SETTINGS, graphicsPreset: 'High', textureQuality: 'High', autoLowEndMode: false },
    {
      isSoftwareGl: false,
      caps: {
        maxTextureSize: 4096,
        ramGb: 6,
        graphicsApi: 'WebGL 2 / OpenGL ES 3.0',
        isSoftwareRenderer: false,
      },
      deviceMaxAnisotropy: 16,
    }
  );
  assert.equal(highBudget.targetSize, 512);
  assert.equal(highBudget.shouldStreamUpgrade, true);
  assert.equal(highBudget.enableMipmaps, true);
  assert.equal(highBudget.anisotropy, 4);
  assert.equal(highBudget.atlasSize, 1024);
});

test('Barebone 4x2 Environment Atlas returns strictly disjoint normalized UV regions and remaps BoxGeometry', () => {
  const tiles: BareboneAtlasTileKey[] = [
    'concrete',
    'plaster',
    'brick',
    'wood_plank',
    'metal_panel',
    'corrugated_metal',
    'roof_tile',
    'stone_plinth',
  ];

  const rects = tiles.map((t) => ({ tile: t, rect: getBareboneAtlasUvRect(t) }));
  for (const { tile, rect } of rects) {
    assert.ok(rect.uMin >= 0 && rect.uMin < rect.uMax && rect.uMax <= 1, `Invalid U span for ${tile}`);
    assert.ok(rect.vMin >= 0 && rect.vMin < rect.vMax && rect.vMax <= 1, `Invalid V span for ${tile}`);
  }

  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].rect;
      const b = rects[j].rect;
      const overlapU = a.uMin < b.uMax && a.uMax > b.uMin;
      const overlapV = a.vMin < b.vMax && a.vMax > b.vMin;
      assert.equal(
        overlapU && overlapV,
        false,
        `Atlas tiles ${rects[i].tile} and ${rects[j].tile} must not overlap`
      );
    }
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  applyBareboneAtlasRegionToGeometry(box, 'wood_plank');
  const uv = box.getAttribute('uv');
  const woodRect = getBareboneAtlasUvRect('wood_plank');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    assert.ok(u >= woodRect.uMin - 1e-6 && u <= woodRect.uMax + 1e-6);
    assert.ok(v >= woodRect.vMin - 1e-6 && v <= woodRect.vMax + 1e-6);
  }
  box.dispose();
});
