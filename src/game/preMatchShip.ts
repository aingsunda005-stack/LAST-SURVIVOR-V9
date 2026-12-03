export const PREMATCH_DEFAULT_COUNTDOWN_SEC = 20;

export interface HarborObstacleBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export interface HarborCrewNpcDef {
  id: string;
  name: string;
  role: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  shirtHex: number;
  accentHex: number;
  hatHex: number;
  gesture: 'wave' | 'signal' | 'inspect' | 'lookout';
}

export interface ShipDeckSeat {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export const HARBOR_DOCK_BOUNDS = {
  minX: -14.2,
  maxX: 14.2,
  minZ: -5.25, // Hard barrier before gangplank while countdown > 0
  maxZ: 18.2,
  pierEdgeZ: -6.0,
} as const;

export const SHIP_MOOR_ANCHOR = {
  x: 0,
  y: 0,
  z: -14.5,
  deckY: 1.65,
  gangplankStartZ: -5.7,
  gangplankEndZ: -10.35,
  deckMinX: -9.8,
  deckMaxX: 9.8,
  deckMinZ: -17.2,
  deckMaxZ: -10.6,
} as const;

// Solid dock crates, bollards & harbor kiosk for collision clamping
export const HARBOR_DOCK_OBSTACLES: HarborObstacleBox[] = [
  { id: 'crate_west_1', minX: -10.6, maxX: -7.4, minZ: 1.2, maxZ: 4.4, height: 1.8 },
  { id: 'crate_east_1', minX: 7.4, maxX: 10.6, minZ: 2.0, maxZ: 5.2, height: 1.6 },
  { id: 'crate_south_west', minX: -12.4, maxX: -8.6, minZ: 10.5, maxZ: 14.0, height: 2.1 },
  { id: 'harbor_booth', minX: 8.6, maxX: 13.6, minZ: 10.2, maxZ: 15.8, height: 3.2 },
  { id: 'bollard_left', minX: -6.8, maxX: -5.4, minZ: -5.8, maxZ: -4.4, height: 0.9 },
  { id: 'bollard_right', minX: 5.4, maxX: 6.8, minZ: -5.8, maxZ: -4.4, height: 0.9 },
];

export const HARBOR_CREW_NPCS: HarborCrewNpcDef[] = [
  {
    id: 'crew_captain_bima',
    name: 'Kapten Bima',
    role: 'Kapten Kapal',
    x: 2.35,
    y: 0,
    z: -4.85,
    yaw: 0.25,
    shirtHex: 0xf8fafc,
    accentHex: 0xf59e0b,
    hatHex: 0x0f172a,
    gesture: 'wave',
  },
  {
    id: 'crew_officer_raka',
    name: 'Kru Raka',
    role: 'Petugas Boarding',
    x: -2.35,
    y: 0,
    z: -4.85,
    yaw: -0.25,
    shirtHex: 0x1e3a5f,
    accentHex: 0x38bdf8,
    hatHex: 0x1e293b,
    gesture: 'signal',
  },
  {
    id: 'crew_quartermaster_sari',
    name: 'Kru Sari',
    role: 'Logistik Pelabuhan',
    x: -6.6,
    y: 0,
    z: 3.4,
    yaw: 1.2,
    shirtHex: 0x0f766e,
    accentHex: 0xfbbf24,
    hatHex: 0x334155,
    gesture: 'inspect',
  },
  {
    id: 'crew_lookout_dimas',
    name: 'Kru Dimas',
    role: 'Mualim Dek',
    x: 5.2,
    y: SHIP_MOOR_ANCHOR.deckY,
    z: -12.6,
    yaw: 0,
    shirtHex: 0x1e3a5f,
    accentHex: 0xf97316,
    hatHex: 0xf8fafc,
    gesture: 'lookout',
  },
];

export interface ServerSyncedCountdownResult {
  remainingMs: number;
  remainingSec: number;
  isDeparture: boolean;
}

/**
 * Computes deterministic remaining countdown seconds using server clock anchor
 * (`departureAtMs` & `serverTimeMs`), preventing per-frame resets and keeping
 * late joiners synced to the exact same server second.
 */
export function computeServerSyncedCountdown(params: {
  departureAtMs?: number;
  serverTimeMs?: number;
  clientAnchorMs?: number;
  fallbackCountdownSec: number;
  nowMs?: number;
}): ServerSyncedCountdownResult {
  const nowMs = params.nowMs ?? Date.now();
  const maxSec = 120;
  if (
    typeof params.departureAtMs === 'number' &&
    Number.isFinite(params.departureAtMs)
  ) {
    const serverOffsetMs =
      typeof params.serverTimeMs === 'number' &&
      Number.isFinite(params.serverTimeMs) &&
      typeof params.clientAnchorMs === 'number' &&
      Number.isFinite(params.clientAnchorMs)
        ? params.serverTimeMs - params.clientAnchorMs
        : 0;
    const approxServerNow = nowMs + serverOffsetMs;
    const rawRemainingMs = Math.max(0, params.departureAtMs - approxServerNow);
    const remainingMs = Math.min(maxSec * 1000, rawRemainingMs);
    const remainingSec = Math.ceil(remainingMs / 1000);
    return {
      remainingMs,
      remainingSec,
      isDeparture: remainingMs <= 0,
    };
  }

  const clampedSec = Math.max(0, Math.min(maxSec, Math.ceil(params.fallbackCountdownSec || 0)));
  return {
    remainingMs: clampedSec * 1000,
    remainingSec: clampedSec,
    isDeparture: clampedSec <= 0,
  };
}

/**
 * Clamps a player's position within the harbor pier bounds and outside
 * solid crates/barriers. Prevents boarding the ship while `boardingOpen === false`.
 */
export function clampHarborPlayerPosition(
  x: number,
  z: number,
  radius = 0.45,
  boardingOpen = false
): { x: number; z: number; blockedByShipBarrier: boolean } {
  let nx = Number.isFinite(x) ? x : 0;
  let nz = Number.isFinite(z) ? z : 4;
  let blockedByShipBarrier = false;

  if (!boardingOpen && nz < HARBOR_DOCK_BOUNDS.minZ + radius) {
    nz = HARBOR_DOCK_BOUNDS.minZ + radius;
    blockedByShipBarrier = true;
  }

  nx = Math.max(HARBOR_DOCK_BOUNDS.minX + radius, Math.min(HARBOR_DOCK_BOUNDS.maxX - radius, nx));
  nz = Math.min(HARBOR_DOCK_BOUNDS.maxZ - radius, nz);
  if (boardingOpen) {
    nz = Math.max(SHIP_MOOR_ANCHOR.deckMinZ + radius, nz);
  }

  for (const box of HARBOR_DOCK_OBSTACLES) {
    const minX = box.minX - radius;
    const maxX = box.maxX + radius;
    const minZ = box.minZ - radius;
    const maxZ = box.maxZ + radius;
    if (nx > minX && nx < maxX && nz > minZ && nz < maxZ) {
      const dLeft = Math.abs(nx - minX);
      const dRight = Math.abs(maxX - nx);
      const dBack = Math.abs(nz - minZ);
      const dFront = Math.abs(maxZ - nz);
      const minDist = Math.min(dLeft, dRight, dBack, dFront);
      if (minDist === dLeft) nx = minX;
      else if (minDist === dRight) nx = maxX;
      else if (minDist === dBack) nz = minZ;
      else nz = maxZ;
    }
  }

  return { x: nx, z: nz, blockedByShipBarrier };
}

/**
 * Deterministic dock spawn slots for joined players & AI teammates/bots on the pier.
 */
export function getHarborDockSpawnPosition(index: number): { x: number; z: number; yaw: number } {
  if (index === 0) {
    return { x: 0, z: 3.6, yaw: Math.PI }; // Local player facing the moored ship
  }
  const slot = index - 1;
  const col = slot % 6;
  const row = Math.floor(slot / 6);
  const spreadX = (col - 2.5) * 2.15 + ((row % 2) * 0.7 - 0.35);
  const posZ = 0.2 + row * 2.35;
  const clamped = clampHarborPlayerPosition(spreadX, Math.min(16.5, posZ), 0.45, false);
  return {
    x: Number(clamped.x.toFixed(2)),
    z: Number(clamped.z.toFixed(2)),
    yaw: Math.PI + ((col - 2.5) * 0.08),
  };
}

/**
 * Guaranteed non-clipping deck/cabin standing & seating positions inside the ship.
 * All coordinates lie strictly inside ship deck perimeter (`deckMinX..deckMaxX`, `deckMinZ..deckMaxZ`)
 * and clear of the central bridge superstructure (`x ∈ [-2.4, 2.4], z ∈ [-16.6, -13.6]`).
 */
export function getShipDeckSeatPosition(index: number): ShipDeckSeat {
  const safeZones: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; yaw: number }> = [
    // Foredeck & mid-starboard promenade
    { minX: -8.6, maxX: -3.2, minZ: -15.6, maxZ: -11.4, yaw: 0 },
    // Foredeck & mid-port promenade
    { minX: 3.2, maxX: 8.6, minZ: -15.6, maxZ: -11.4, yaw: 0 },
    // Forward muster strip in front of bridge
    { minX: -3.0, maxX: 3.0, minZ: -12.9, maxZ: -11.3, yaw: Math.PI },
  ];
  const zone = safeZones[index % safeZones.length];
  const localIdx = Math.floor(index / safeZones.length);
  const cols = zone === safeZones[2] ? 4 : 3;
  const col = localIdx % cols;
  const row = Math.floor(localIdx / cols) % 3;
  const u = cols <= 1 ? 0.5 : col / (cols - 1);
  const v = row / 2;

  const x = zone.minX + u * (zone.maxX - zone.minX);
  const z = zone.minZ + v * (zone.maxZ - zone.minZ);
  return {
    x: Number(x.toFixed(2)),
    y: SHIP_MOOR_ANCHOR.deckY,
    z: Number(z.toFixed(2)),
    yaw: zone.yaw,
  };
}

/**
 * Multi-waypoint boarding curve: Dock -> Gangplank Approach -> Gangplank Deck -> Assigned Ship Spot.
 * Guarantees smooth non-clipping ascent up the gangplank without passing through ship hull.
 */
export function computeBoardingPathPosition(
  startPos: { x: number; y: number; z: number },
  seat: ShipDeckSeat,
  progress01: number
): { x: number; y: number; z: number; yaw: number } {
  const p = Math.max(0, Math.min(1, progress01));
  const approach = { x: 0, y: 0, z: SHIP_MOOR_ANCHOR.gangplankStartZ + 0.45 };
  const gangplankTop = {
    x: 0,
    y: SHIP_MOOR_ANCHOR.deckY,
    z: SHIP_MOOR_ANCHOR.gangplankEndZ - 0.8,
  };

  let x = startPos.x;
  let y = startPos.y;
  let z = startPos.z;
  let prevX = startPos.x;
  let prevZ = startPos.z;

  if (p < 0.38) {
    const t = p / 0.38;
    const smooth = t * t * (3 - 2 * t);
    x = startPos.x + (approach.x - startPos.x) * smooth;
    y = startPos.y + (approach.y - startPos.y) * smooth;
    z = startPos.z + (approach.z - startPos.z) * smooth;
    prevX = startPos.x;
    prevZ = startPos.z;
  } else if (p < 0.72) {
    const t = (p - 0.38) / 0.34;
    const smooth = t * t * (3 - 2 * t);
    x = approach.x + (gangplankTop.x - approach.x) * smooth;
    y = approach.y + (gangplankTop.y - approach.y) * smooth;
    z = approach.z + (gangplankTop.z - approach.z) * smooth;
    prevX = approach.x;
    prevZ = approach.z;
  } else {
    const t = (p - 0.72) / 0.28;
    const smooth = t * t * (3 - 2 * t);
    x = gangplankTop.x + (seat.x - gangplankTop.x) * smooth;
    y = gangplankTop.y + (seat.y - gangplankTop.y) * smooth;
    z = gangplankTop.z + (seat.z - gangplankTop.z) * smooth;
    prevX = gangplankTop.x;
    prevZ = gangplankTop.z;
  }

  const dx = x - prevX;
  const dz = z - prevZ;
  const yaw = Math.hypot(dx, dz) > 0.02 ? Math.atan2(dx, dz) : seat.yaw;

  return { x, y, z, yaw };
}

/**
 * Computes ship world transform during the departure voyage out of harbor.
 */
export function computeShipVoyageTransform(voyageProgress01: number): {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
} {
  const t = Math.max(0, Math.min(1, voyageProgress01));
  const ease = t * t * (1.8 - 0.8 * t);
  const x = ease * 36;
  const z = SHIP_MOOR_ANCHOR.z - ease * 62;
  const yaw = -ease * 0.46;
  const pitch = Math.sin(t * Math.PI * 3.5) * 0.018;
  const roll = Math.sin(t * Math.PI * 2.5) * 0.024 - ease * 0.04;
  return {
    x,
    y: Math.sin(t * Math.PI * 4) * 0.12,
    z,
    yaw,
    pitch,
    roll,
  };
}
