import {
  BERMUDA_BRIDGES,
  BERMUDA_BUILDINGS,
  BERMUDA_LOOT_DEFS,
  BERMUDA_REGIONS,
  BERMUDA_ROADS,
  groundHeightAt,
} from './bermudaMap';
import { INDONESIA_SERVER_ID } from './rules';
import type { FlightPath, GameMode, SafeZoneState, TeamSize } from './types';

export type DeploymentStageId =
  | 'validating_session'
  | 'loading_map_data'
  | 'loading_assets'
  | 'initializing_player'
  | 'syncing_server'
  | 'entering_match'
  | 'failed';

export type DeploymentDebugEventName =
  | 'Matchmaking Request'
  | 'Matchmaking Response'
  | 'Room ID'
  | 'Session Validation'
  | 'Map Loading'
  | 'Asset Loading'
  | 'Player Initialization'
  | 'Server Connection'
  | 'Deployment Result';

export interface DeploymentDebugEntry {
  ts: string;
  event: DeploymentDebugEventName;
  ok: boolean;
  detail: string;
  roomId?: string;
  matchId?: string;
  uid?: string;
}

export interface DeploymentStageMeta {
  id: DeploymentStageId;
  label: string;
  progress: number;
}

export const DEPLOYMENT_STAGES: Record<DeploymentStageId, DeploymentStageMeta> = {
  validating_session: { id: 'validating_session', label: 'Validating Session', progress: 15 },
  loading_map_data: { id: 'loading_map_data', label: 'Loading Bermuda Map', progress: 32 },
  loading_assets: { id: 'loading_assets', label: 'Loading Resources', progress: 50 },
  initializing_player: { id: 'initializing_player', label: 'Initializing Player', progress: 72 },
  syncing_server: { id: 'syncing_server', label: 'Syncing with Server', progress: 88 },
  entering_match: { id: 'entering_match', label: 'Starting Match', progress: 96 },
  failed: { id: 'failed', label: 'Deployment Failed', progress: 0 },
};

export interface DeploymentLogger {
  log: (
    event: DeploymentDebugEventName,
    ok: boolean,
    detail: string,
    meta?: { roomId?: string; matchId?: string; uid?: string }
  ) => void;
  getEntries: () => DeploymentDebugEntry[];
  clear: () => void;
}

export function createDeploymentLogger(maxEntries = 60): DeploymentLogger {
  const entries: DeploymentDebugEntry[] = [];
  return {
    log(event, ok, detail, meta) {
      const entry: DeploymentDebugEntry = {
        ts: new Date().toISOString(),
        event,
        ok,
        detail,
        ...(meta?.roomId ? { roomId: meta.roomId } : {}),
        ...(meta?.matchId ? { matchId: meta.matchId } : {}),
        ...(meta?.uid ? { uid: meta.uid } : {}),
      };
      entries.push(entry);
      if (entries.length > maxEntries) {
        entries.shift();
      }
      const prefix = `[LS-DEPLOY][${ok ? 'OK' : 'ERR'}][${event}]`;
      const suffix = [
        meta?.roomId ? `room=${meta.roomId}` : '',
        meta?.matchId ? `match=${meta.matchId}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      if (ok) {
        console.info(`${prefix} ${detail}${suffix ? ` (${suffix})` : ''}`);
      } else {
        console.error(`${prefix} ${detail}${suffix ? ` (${suffix})` : ''}`);
      }
    },
    getEntries() {
      return [...entries];
    },
    clear() {
      entries.length = 0;
    },
  };
}

export const deploymentLogger = createDeploymentLogger();

export class DeploymentStageError extends Error {
  public readonly stage: DeploymentStageId;
  public readonly causeCode: string;

  constructor(stage: DeploymentStageId, message: string, causeCode = 'DEPLOYMENT_FAILED') {
    super(message);
    this.name = 'DeploymentStageError';
    this.stage = stage;
    this.causeCode = causeCode;
  }
}

export async function withStageTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  stage: DeploymentStageId,
  timeoutMessage: string,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new DeploymentStageError(stage, 'Proses deploy dibatalkan.', 'ABORTED');
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DeploymentStageError(stage, 'Proses deploy dibatalkan oleh pemain.', 'ABORTED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DeploymentStageError(stage, timeoutMessage, 'TIMEOUT'));
    }, timeoutMs);

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err instanceof DeploymentStageError) {
          reject(err);
        } else {
          reject(
            new DeploymentStageError(
              stage,
              err instanceof Error ? err.message : timeoutMessage,
              'STAGE_ERROR'
            )
          );
        }
      }
    );
  });
}

export function validateBermudaMapIntegrity(
  seed: number,
  flightPath: FlightPath | null,
  safeZone?: SafeZoneState | null
): { ok: boolean; reason?: string; regionCount: number; buildingCount: number } {
  if (!Number.isFinite(seed)) {
    return {
      ok: false,
      reason: 'Seed map Bermuda tidak valid.',
      regionCount: BERMUDA_REGIONS.length,
      buildingCount: BERMUDA_BUILDINGS.length,
    };
  }
  if (
    BERMUDA_REGIONS.length === 0 ||
    BERMUDA_ROADS.length === 0 ||
    BERMUDA_BRIDGES.length === 0 ||
    BERMUDA_BUILDINGS.length === 0 ||
    BERMUDA_LOOT_DEFS.length === 0
  ) {
    return {
      ok: false,
      reason: 'Data wilayah atau struktur map Bermuda tidak lengkap.',
      regionCount: BERMUDA_REGIONS.length,
      buildingCount: BERMUDA_BUILDINGS.length,
    };
  }
  const centerHeight = groundHeightAt(0, 0);
  if (!Number.isFinite(centerHeight)) {
    return {
      ok: false,
      reason: 'Elevasi medan Bermuda gagal dihitung.',
      regionCount: BERMUDA_REGIONS.length,
      buildingCount: BERMUDA_BUILDINGS.length,
    };
  }
  if (flightPath) {
    const coords = [
      flightPath.startX,
      flightPath.startZ,
      flightPath.endX,
      flightPath.endZ,
      flightPath.altitude,
      flightPath.durationSec,
    ];
    if (coords.some((v) => !Number.isFinite(v)) || flightPath.durationSec <= 0) {
      return {
        ok: false,
        reason: 'Data jalur pesawat Bermuda dari server tidak valid.',
        regionCount: BERMUDA_REGIONS.length,
        buildingCount: BERMUDA_BUILDINGS.length,
      };
    }
  }
  if (safeZone && (!Number.isFinite(safeZone.currentRadius) || safeZone.currentRadius <= 0)) {
    return {
      ok: false,
      reason: 'Data Safe Zone awal tidak valid.',
      regionCount: BERMUDA_REGIONS.length,
      buildingCount: BERMUDA_BUILDINGS.length,
    };
  }

  return {
    ok: true,
    regionCount: BERMUDA_REGIONS.length,
    buildingCount: BERMUDA_BUILDINGS.length,
  };
}

export interface DeploymentPipelineContext {
  uid: string;
  matchId: string;
  roomId?: string;
  mode: GameMode;
  teamSize: TeamSize;
  seed: number;
  flightPath: FlightPath | null;
  safeZone: SafeZoneState | null;
  signal?: AbortSignal;
  logger?: DeploymentLogger;
  timeouts?: {
    sessionMs?: number;
    mapMs?: number;
    assetsMs?: number;
    playerInitMs?: number;
    serverSyncMs?: number;
  };
  onStageProgress: (stage: DeploymentStageId, label: string, progress: number) => void;
  validateSession: () => Promise<{ ok: boolean; reason?: string; roomId?: string }>;
  loadMapData?: () => Promise<{ ok: boolean; reason?: string }>;
  loadAssets: () => Promise<void>;
  initializePlayerAndArena: () => Promise<void>;
  syncWithServer: () => Promise<{ ok: boolean; reason?: string }>;
}

export interface DeploymentPipelineResult {
  ok: boolean;
  matchId: string;
  roomId?: string;
  errorStage?: DeploymentStageId;
  errorMessage?: string;
  logs: DeploymentDebugEntry[];
}

export async function runMapDeploymentPipeline(
  ctx: DeploymentPipelineContext
): Promise<DeploymentPipelineResult> {
  const logger = ctx.logger || deploymentLogger;
  const sessionTimeout = ctx.timeouts?.sessionMs ?? 7000;
  const mapTimeout = ctx.timeouts?.mapMs ?? 4000;
  const assetsTimeout = ctx.timeouts?.assetsMs ?? 5000;
  const playerTimeout = ctx.timeouts?.playerInitMs ?? 12000;
  const syncTimeout = ctx.timeouts?.serverSyncMs ?? 7000;

  let activeRoomId = ctx.roomId;

  const setStage = (stage: DeploymentStageId) => {
    const meta = DEPLOYMENT_STAGES[stage];
    ctx.onStageProgress(stage, meta.label, meta.progress);
  };

  try {
    if (!ctx.uid || !ctx.matchId) {
      throw new DeploymentStageError(
        'validating_session',
        'Session pemain atau Match ID tidak ditemukan.',
        'INVALID_SESSION'
      );
    }

    // 1. Validate Player Session & Server Room Membership
    setStage('validating_session');
    const sessionRes = await withStageTimeout(
      ctx.validateSession(),
      sessionTimeout,
      'validating_session',
      'Validasi session ke server Indonesia timeout. Periksa koneksi lalu coba lagi.',
      ctx.signal
    );
    if (!sessionRes.ok) {
      throw new DeploymentStageError(
        'validating_session',
        sessionRes.reason || 'Validasi session pertandingan ditolak oleh server.',
        'SESSION_REJECTED'
      );
    }
    if (sessionRes.roomId) {
      activeRoomId = sessionRes.roomId;
    }
    logger.log(
      'Session Validation',
      true,
      `Session pemain tervalidasi untuk mode ${ctx.mode} (${ctx.teamSize}) di server ${INDONESIA_SERVER_ID}.`,
      { uid: ctx.uid, matchId: ctx.matchId, roomId: activeRoomId }
    );
    if (activeRoomId) {
      logger.log('Room ID', true, `Room & Match ID terkonfirmasi.`, {
        uid: ctx.uid,
        matchId: ctx.matchId,
        roomId: activeRoomId,
      });
    }

    // 2. Fetch & Validate Bermuda Map Data
    setStage('loading_map_data');
    const mapRes = await withStageTimeout(
      ctx.loadMapData
        ? ctx.loadMapData()
        : Promise.resolve(validateBermudaMapIntegrity(ctx.seed, ctx.flightPath, ctx.safeZone)),
      mapTimeout,
      'loading_map_data',
      'Gagal mengambil data map Bermuda dalam batas waktu.',
      ctx.signal
    );
    if (!mapRes.ok) {
      throw new DeploymentStageError(
        'loading_map_data',
        mapRes.reason || 'Data map Bermuda korup atau tidak lengkap.',
        'MAP_INVALID'
      );
    }
    logger.log(
      'Map Loading',
      true,
      `Data map Bermuda siap (seed=${ctx.seed}, regions=${BERMUDA_REGIONS.length}, buildings=${BERMUDA_BUILDINGS.length}).`,
      { uid: ctx.uid, matchId: ctx.matchId, roomId: activeRoomId }
    );

    // 3. Load Map Resources & Assets
    setStage('loading_assets');
    await withStageTimeout(
      ctx.loadAssets(),
      assetsTimeout,
      'loading_assets',
      'Pemuatan resource arena Bermuda melebihi batas waktu.',
      ctx.signal
    );
    logger.log('Asset Loading', true, 'Resource visual & manifest arena Bermuda berhasil dimuat.', {
      uid: ctx.uid,
      matchId: ctx.matchId,
      roomId: activeRoomId,
    });

    // 4. Initialize Player Character & 3D Arena
    setStage('initializing_player');
    await withStageTimeout(
      ctx.initializePlayerAndArena(),
      playerTimeout,
      'initializing_player',
      'Inisialisasi karakter pemain & render arena 3D gagal atau timeout.',
      ctx.signal
    );
    logger.log(
      'Player Initialization',
      true,
      'Karakter pemain, rig senjata, pesawat, dan arena Bermuda 3D siap.',
      { uid: ctx.uid, matchId: ctx.matchId, roomId: activeRoomId }
    );

    // 5. Synchronize Player with Server
    setStage('syncing_server');
    const syncRes = await withStageTimeout(
      ctx.syncWithServer(),
      syncTimeout,
      'syncing_server',
      'Sinkronisasi pemain dengan server Indonesia timeout.',
      ctx.signal
    );
    if (!syncRes.ok) {
      throw new DeploymentStageError(
        'syncing_server',
        syncRes.reason || 'Server gagal mengonfirmasi sinkronisasi pemain.',
        'SYNC_FAILED'
      );
    }
    logger.log('Server Connection', true, 'Sinkronisasi pemain & snapshot pertandingan terkonfirmasi.', {
      uid: ctx.uid,
      matchId: ctx.matchId,
      roomId: activeRoomId,
    });

    // 6. Enter Match & Display Gameplay
    setStage('entering_match');
    ctx.onStageProgress('entering_match', 'Entering Match', 100);
    logger.log('Deployment Result', true, 'Deploy ke Bermuda berhasil; masuk ke gameplay.', {
      uid: ctx.uid,
      matchId: ctx.matchId,
      roomId: activeRoomId,
    });

    return {
      ok: true,
      matchId: ctx.matchId,
      roomId: activeRoomId,
      logs: logger.getEntries(),
    };
  } catch (err) {
    const stageErr =
      err instanceof DeploymentStageError
        ? err
        : new DeploymentStageError(
            'failed',
            err instanceof Error ? err.message : 'Gagal masuk ke pertandingan.'
          );

    const eventMap: Record<DeploymentStageId, DeploymentDebugEventName> = {
      validating_session: 'Session Validation',
      loading_map_data: 'Map Loading',
      loading_assets: 'Asset Loading',
      initializing_player: 'Player Initialization',
      syncing_server: 'Server Connection',
      entering_match: 'Deployment Result',
      failed: 'Deployment Result',
    };

    if (stageErr.causeCode !== 'ABORTED') {
      logger.log(eventMap[stageErr.stage] || 'Deployment Result', false, stageErr.message, {
        uid: ctx.uid,
        matchId: ctx.matchId,
        roomId: activeRoomId,
      });
      logger.log('Deployment Result', false, `Deploy gagal pada tahap ${stageErr.stage}: ${stageErr.message}`, {
        uid: ctx.uid,
        matchId: ctx.matchId,
        roomId: activeRoomId,
      });
    }

    return {
      ok: false,
      matchId: ctx.matchId,
      roomId: activeRoomId,
      errorStage: stageErr.stage,
      errorMessage: stageErr.message,
      logs: logger.getEntries(),
    };
  }
}
