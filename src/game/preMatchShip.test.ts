import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PREMATCH_DEFAULT_COUNTDOWN_SEC,
  HARBOR_DOCK_BOUNDS,
  HARBOR_DOCK_OBSTACLES,
  HARBOR_CREW_NPCS,
  SHIP_MOOR_ANCHOR,
  computeServerSyncedCountdown,
  clampHarborPlayerPosition,
  getHarborDockSpawnPosition,
  getShipDeckSeatPosition,
  computeBoardingPathPosition,
  computeShipVoyageTransform,
} from './preMatchShip.ts';

test('Pre-Match Harbor defaults to 20s countdown and defines crew NPCs', () => {
  assert.equal(PREMATCH_DEFAULT_COUNTDOWN_SEC, 20);
  assert.ok(HARBOR_CREW_NPCS.length >= 4);
  for (const npc of HARBOR_CREW_NPCS) {
    assert.ok(npc.name.length > 0);
    assert.ok(npc.role.length > 0);
  }
});

test('computeServerSyncedCountdown tracks server departureAtMs without resetting and syncs late joiners', () => {
  const serverStart = 1_700_000_000_000;
  const departureAtMs = serverStart + 20_000;

  // Player A joins at t=0 (client clock +3000ms fast relative to server)
  const clientAAnchor = serverStart + 3000;
  const a0 = computeServerSyncedCountdown({
    departureAtMs,
    serverTimeMs: serverStart,
    clientAnchorMs: clientAAnchor,
    fallbackCountdownSec: 20,
    nowMs: clientAAnchor,
  });
  assert.equal(a0.remainingSec, 20);
  assert.equal(a0.isDeparture, false);

  // Player A 7.4 seconds later -> 12.6s left -> ceil = 13s (does not reset to 20)
  const aLater = computeServerSyncedCountdown({
    departureAtMs,
    serverTimeMs: serverStart,
    clientAnchorMs: clientAAnchor,
    fallbackCountdownSec: 20,
    nowMs: clientAAnchor + 7_400,
  });
  assert.equal(aLater.remainingSec, 13);
  assert.equal(aLater.isDeparture, false);

  // Late joiner Player B joins at server t=+12_500ms (with clock -5000ms slow) -> syncs to 8s
  const clientBAnchor = serverStart + 12_500 - 5000;
  const bLate = computeServerSyncedCountdown({
    departureAtMs,
    serverTimeMs: serverStart + 12_500,
    clientAnchorMs: clientBAnchor,
    fallbackCountdownSec: 8,
    nowMs: clientBAnchor,
  });
  assert.equal(bLate.remainingSec, 8);
  assert.equal(bLate.isDeparture, false);

  // At t >= 20_000ms -> DEPARTURE!
  const end = computeServerSyncedCountdown({
    departureAtMs,
    serverTimeMs: serverStart,
    clientAnchorMs: clientAAnchor,
    fallbackCountdownSec: 0,
    nowMs: clientAAnchor + 20_050,
  });
  assert.equal(end.remainingSec, 0);
  assert.equal(end.remainingMs, 0);
  assert.equal(end.isDeparture, true);
});

test('clampHarborPlayerPosition blocks ship boarding before countdown completes and resolves obstacles', () => {
  const radius = 0.45;
  // Walking toward moored ship (z -> -12) while boardingOpen === false must hit ship barrier
  const blocked = clampHarborPlayerPosition(0, -12, radius, false);
  assert.equal(blocked.blockedByShipBarrier, true);
  assert.ok(blocked.z >= HARBOR_DOCK_BOUNDS.minZ + radius - 1e-6);

  // Walking onto gangplank/ship once boardingOpen === true is permitted
  const allowed = clampHarborPlayerPosition(0, -12, radius, true);
  assert.equal(allowed.blockedByShipBarrier, false);
  assert.equal(allowed.z, -12);

  // Pier perimeter clamps X and maxZ
  const outer = clampHarborPlayerPosition(99, 99, radius, false);
  assert.ok(outer.x <= HARBOR_DOCK_BOUNDS.maxX - radius + 1e-6);
  assert.ok(outer.z <= HARBOR_DOCK_BOUNDS.maxZ - radius + 1e-6);

  // Obstacle push-out: placing player inside crate_west_1 pushes them outside expanded obstacle AABB
  const box = HARBOR_DOCK_OBSTACLES[0];
  const midX = (box.minX + box.maxX) / 2;
  const midZ = (box.minZ + box.maxZ) / 2;
  const pushed = clampHarborPlayerPosition(midX, midZ, radius, false);
  const inside =
    pushed.x > box.minX - radius + 1e-6 &&
    pushed.x < box.maxX + radius - 1e-6 &&
    pushed.z > box.minZ - radius + 1e-6 &&
    pushed.z < box.maxZ + radius - 1e-6;
  assert.equal(inside, false);
});

test('Dock spawns, Ship Deck Seats, Boarding Curve, and Ship Voyage avoid clipping', () => {
  // Check 50 dock spawns are strictly behind barrier and inside dock
  for (let i = 0; i < 50; i++) {
    const pos = getHarborDockSpawnPosition(i);
    assert.ok(pos.x >= HARBOR_DOCK_BOUNDS.minX && pos.x <= HARBOR_DOCK_BOUNDS.maxX);
    assert.ok(pos.z >= HARBOR_DOCK_BOUNDS.minZ && pos.z <= HARBOR_DOCK_BOUNDS.maxZ);
  }

  // Check 50 ship deck seats stay inside deck bounds and outside bridge superstructure ([-2.4..2.4], [-16.6..-13.6])
  for (let i = 0; i < 50; i++) {
    const seat = getShipDeckSeatPosition(i);
    assert.equal(seat.y, SHIP_MOOR_ANCHOR.deckY);
    assert.ok(seat.x >= SHIP_MOOR_ANCHOR.deckMinX && seat.x <= SHIP_MOOR_ANCHOR.deckMaxX);
    assert.ok(seat.z >= SHIP_MOOR_ANCHOR.deckMinZ && seat.z <= SHIP_MOOR_ANCHOR.deckMaxZ);
    const insideBridge =
      seat.x > -2.4 && seat.x < 2.4 && seat.z > -16.6 && seat.z < -13.6;
    assert.equal(insideBridge, false, `Seat ${i} clipped into ship bridge`);
  }

  // Boarding curve smoothly ascends from dock (y=0) up gangplank to ship deckY
  const start = { x: -4, y: 0, z: 3 };
  const target = getShipDeckSeatPosition(0);
  const b0 = computeBoardingPathPosition(start, target, 0);
  const bMid = computeBoardingPathPosition(start, target, 0.55);
  const bEnd = computeBoardingPathPosition(start, target, 1);
  assert.equal(b0.y, 0);
  assert.ok(bMid.y > 0 && bMid.y < SHIP_MOOR_ANCHOR.deckY);
  assert.equal(bEnd.x, target.x);
  assert.equal(bEnd.y, SHIP_MOOR_ANCHOR.deckY);
  assert.equal(bEnd.z, target.z);

  // Ship voyage moves steadily away from the pier into open ocean
  const v0 = computeShipVoyageTransform(0);
  const v1 = computeShipVoyageTransform(1);
  assert.equal(v0.z, SHIP_MOOR_ANCHOR.z);
  assert.ok(v1.z < v0.z - 40);
});
