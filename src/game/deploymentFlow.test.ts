import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeploymentLogger,
  runMapDeploymentPipeline,
  validateBermudaMapIntegrity,
} from './deploymentFlow.ts';
import type { FlightPath, SafeZoneState } from './types.ts';

function makeFlightPath(): FlightPath {
  return {
    startX: -480,
    startZ: -480,
    endX: 480,
    endZ: 480,
    altitude: 190,
    durationSec: 34,
  };
}

function makeSafeZone(): SafeZoneState {
  return {
    phase: 1,
    centerX: 0,
    centerZ: 0,
    currentRadius: 560,
    targetRadius: 340,
    nextCenterX: 12,
    nextCenterZ: -8,
    phaseTimeRemaining: 65,
    isShrinking: false,
    damagePerSecond: 1.5,
  };
}

test('validateBermudaMapIntegrity validates valid Bermuda data and rejects invalid flightPath or safeZone', () => {
  const valid = validateBermudaMapIntegrity(101, makeFlightPath(), makeSafeZone());
  assert.equal(valid.ok, true);
  assert.ok(valid.regionCount > 0);
  assert.ok(valid.buildingCount > 0);

  const badSeed = validateBermudaMapIntegrity(Number.NaN, makeFlightPath(), makeSafeZone());
  assert.equal(badSeed.ok, false);

  const badFlight = validateBermudaMapIntegrity(
    101,
    { ...makeFlightPath(), durationSec: 0 },
    makeSafeZone()
  );
  assert.equal(badFlight.ok, false);

  const badZone = validateBermudaMapIntegrity(
    101,
    makeFlightPath(),
    { ...makeSafeZone(), currentRadius: -10 }
  );
  assert.equal(badZone.ok, false);
});

test('runMapDeploymentPipeline completes all deployment steps in order and logs required events', async () => {
  const logger = createDeploymentLogger();
  const stages: Array<{ stage: string; progress: number }> = [];

  const result = await runMapDeploymentPipeline({
    uid: 'uid_deploy_1',
    matchId: 'M-ID-1001',
    roomId: 'RM-ID-1001',
    mode: 'Ranked',
    teamSize: 'Squad',
    seed: 2026,
    flightPath: makeFlightPath(),
    safeZone: makeSafeZone(),
    logger,
    onStageProgress: (stage, _label, progress) => {
      stages.push({ stage, progress });
    },
    validateSession: async () => ({ ok: true, roomId: 'RM-ID-1001' }),
    loadAssets: async () => undefined,
    initializePlayerAndArena: async () => undefined,
    syncWithServer: async () => ({ ok: true }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.matchId, 'M-ID-1001');
  assert.equal(result.roomId, 'RM-ID-1001');
  assert.equal(stages[stages.length - 1]?.progress, 100);

  const loggedEvents = new Set(result.logs.map((entry) => entry.event));
  for (const requiredEvent of [
    'Session Validation',
    'Room ID',
    'Map Loading',
    'Asset Loading',
    'Player Initialization',
    'Server Connection',
    'Deployment Result',
  ] as const) {
    assert.ok(loggedEvents.has(requiredEvent), `Missing debug log event: ${requiredEvent}`);
  }
  assert.ok(result.logs.every((entry) => entry.ok === true));
});

test('runMapDeploymentPipeline enforces per-stage timeout and never returns fake success', async () => {
  const logger = createDeploymentLogger();
  const stages: string[] = [];

  const result = await runMapDeploymentPipeline({
    uid: 'uid_timeout_1',
    matchId: 'M-ID-TIMEOUT',
    roomId: 'RM-ID-TIMEOUT',
    mode: 'Classic',
    teamSize: 'Solo',
    seed: 101,
    flightPath: makeFlightPath(),
    safeZone: makeSafeZone(),
    logger,
    timeouts: {
      serverSyncMs: 60,
    },
    onStageProgress: (stage) => {
      stages.push(stage);
    },
    validateSession: async () => ({ ok: true, roomId: 'RM-ID-TIMEOUT' }),
    loadAssets: async () => undefined,
    initializePlayerAndArena: async () => undefined,
    syncWithServer: () => new Promise(() => {}),
  });

  assert.equal(result.ok, false);
  assert.equal(result.errorStage, 'syncing_server');
  assert.ok(result.errorMessage && result.errorMessage.includes('timeout'));
  assert.ok(!stages.includes('entering_match'));

  const finalLog = result.logs.find((l) => l.event === 'Deployment Result');
  assert.ok(finalLog);
  assert.equal(finalLog.ok, false);
});

test('runMapDeploymentPipeline stops on session rejection without initializing arena', async () => {
  const logger = createDeploymentLogger();
  let arenaInitialized = false;

  const result = await runMapDeploymentPipeline({
    uid: 'uid_reject_1',
    matchId: 'M-ID-REJECT',
    roomId: 'RM-ID-REJECT',
    mode: 'Ranked',
    teamSize: 'Duo',
    seed: 55,
    flightPath: makeFlightPath(),
    safeZone: makeSafeZone(),
    logger,
    onStageProgress: () => undefined,
    validateSession: async () => ({
      ok: false,
      reason: 'Session ditolak oleh server Indonesia.',
    }),
    loadAssets: async () => undefined,
    initializePlayerAndArena: async () => {
      arenaInitialized = true;
    },
    syncWithServer: async () => ({ ok: true }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.errorStage, 'validating_session');
  assert.equal(result.errorMessage, 'Session ditolak oleh server Indonesia.');
  assert.equal(arenaInitialized, false);
});

test('runMapDeploymentPipeline aborts cleanly when cancelled by user', async () => {
  const logger = createDeploymentLogger();
  const controller = new AbortController();

  const promise = runMapDeploymentPipeline({
    uid: 'uid_abort_1',
    matchId: 'M-ID-ABORT',
    roomId: 'RM-ID-ABORT',
    mode: 'Classic',
    teamSize: 'Squad',
    seed: 99,
    flightPath: makeFlightPath(),
    safeZone: makeSafeZone(),
    signal: controller.signal,
    logger,
    onStageProgress: () => undefined,
    validateSession: async () => ({ ok: true }),
    loadAssets: () => new Promise((resolve) => setTimeout(resolve, 400)),
    initializePlayerAndArena: async () => undefined,
    syncWithServer: async () => ({ ok: true }),
  });

  setTimeout(() => controller.abort(), 30);
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.errorStage, 'loading_assets');
});
