import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { isLowQualityPreset } from '../game/performance';
import {
  HARBOR_CREW_NPCS,
  HARBOR_DOCK_OBSTACLES,
  SHIP_MOOR_ANCHOR,
  clampHarborPlayerPosition,
  computeBoardingPathPosition,
  computeShipVoyageTransform,
  getHarborDockSpawnPosition,
  getShipDeckSeatPosition,
} from '../game/preMatchShip';
import { EquippedLoadout, PlayerSettings, PreMatchLobbyState } from '../game/types';
import { createBareboneCanvasTexture } from './bareboneTextures';
import {
  applyEnvironmentMap,
  createConfiguredRenderer,
  createManagedFrameLoop,
  createOceanWaterMaterial,
  detectSoftwareWebGL,
  getEffectiveTextureSize,
  makeArenaDeckTexture,
  makeBarkTexture,
  makeCobbleRoadTexture,
  makeCorrugatedMetalTexture,
  makeFoliageTexture,
  makeMetalPanelTexture,
  makeOceanSurfaceTexture,
  makePlasterWallTexture,
  makeRockTexture,
  makeRoofTileTexture,
  makeSandTexture,
  makeWoodPlankTexture,
} from './threeHelpers';
import {
  CharacterRig,
  createCharacterRig,
  disposeObject3D,
  updateCharacterPose,
} from './threeModels';

export type PreMatchBoardingPhase = 'waiting' | 'departure' | 'boarding' | 'departing';

export interface HarborRemoteDockState {
  x: number;
  z: number;
  yaw: number;
  animState: string;
}

interface HarborPreMatchScene3DProps {
  room: PreMatchLobbyState;
  localUid: string;
  equipped: EquippedLoadout;
  settings: PlayerSettings;
  boardingPhase: PreMatchBoardingPhase;
  remotePositionsRef: React.MutableRefObject<Map<string, HarborRemoteDockState>>;
  moveJoyRef: React.MutableRefObject<{ x: number; y: number }>;
  sprintRef?: React.MutableRefObject<boolean>;
  onLocalMove?: (x: number, z: number, yaw: number, animState: string) => void;
  onBarrierBlocked?: () => void;
}

interface PassengerVisualEntry {
  uid: string;
  isLocal: boolean;
  isBot: boolean;
  slotIdx: number;
  rig: CharacterRig;
  x: number;
  y: number;
  z: number;
  yaw: number;
  animState: string;
  boardStart: { x: number; y: number; z: number } | null;
  attachedToShip: boolean;
}

export const HarborPreMatchScene3D: React.FC<HarborPreMatchScene3DProps> = ({
  room,
  localUid,
  equipped,
  settings,
  boardingPhase,
  remotePositionsRef,
  moveJoyRef,
  sprintRef,
  onLocalMove,
  onBarrierBlocked,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const roomRef = useRef(room);
  const localUidRef = useRef(localUid);
  const equippedRef = useRef(equipped);
  const settingsRef = useRef(settings);
  const phaseRef = useRef<PreMatchBoardingPhase>(boardingPhase);
  const phaseEnteredAtRef = useRef<number>(performance.now());
  const localMoveCbRef = useRef(onLocalMove);
  const barrierBlockedCbRef = useRef(onBarrierBlocked);

  roomRef.current = room;
  localUidRef.current = localUid;
  equippedRef.current = equipped;
  settingsRef.current = settings;
  localMoveCbRef.current = onLocalMove;
  barrierBlockedCbRef.current = onBarrierBlocked;

  useEffect(() => {
    if (phaseRef.current !== boardingPhase) {
      phaseRef.current = boardingPhase;
      phaseEnteredAtRef.current = performance.now();
    }
  }, [boardingPhase]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const lowQ = isLowQualityPreset(settings);
    const enableMipmaps = !lowQ && !isSoftwareGl;
    const renderer = createConfiguredRenderer(container, settings, isSoftwareGl);
    const texSize = getEffectiveTextureSize(
      settings,
      isSoftwareGl,
      renderer.capabilities.maxTextureSize
    );
    const maxAniso = lowQ ? 1 : Math.min(2, renderer.capabilities.getMaxAnisotropy());
    const sceneTextures: THREE.Texture[] = [];

    const regTex = <T extends THREE.Texture>(t: T, repX = 1, repY = 1): T => {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repX, repY);
      t.anisotropy = maxAniso;
      sceneTextures.push(t);
      return t;
    };

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x69a7d4);
    scene.fog = new THREE.FogExp2(0x9bc7e4, 0.0082);

    const envTex = applyEnvironmentMap(renderer, scene, lowQ || isSoftwareGl);

    const camera = new THREE.PerspectiveCamera(
      50,
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
      0.1,
      280
    );

    // Warm Sunset / Tropical Harbor Lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e3a5f, 0.95);
    scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.05);
    sunLight.position.set(24, 30, 18);
    sunLight.castShadow = !isSoftwareGl && !lowQ && settings.shadowQuality !== 'Off';
    const shadowRes = settings.shadowQuality === 'High' ? 1024 : 512;
    sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 90;
    const sBound = 28;
    sunLight.shadow.camera.left = -sBound;
    sunLight.shadow.camera.right = sBound;
    sunLight.shadow.camera.top = sBound;
    sunLight.shadow.camera.bottom = -sBound;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const harborFillLight = new THREE.DirectionalLight(0x7dd3fc, 0.72);
    harborFillLight.position.set(-18, 12, -20);
    scene.add(harborFillLight);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    // 1. Barebone Sky Sun & Far Bermuda Horizon Silhouettes
    const sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(7.5, 28),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, fog: false })
    );
    sunDisc.position.set(42, 34, -125);
    worldGroup.add(sunDisc);

    const sunHalo = new THREE.Mesh(
      new THREE.CircleGeometry(13, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        fog: false,
      })
    );
    sunHalo.position.set(42, 34, -125.5);
    worldGroup.add(sunHalo);

    const rockTex = regTex(makeRockTexture(texSize, enableMipmaps), 2, 2);
    const islandSilhouetteMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      color: 0x3b6358,
      roughness: 0.9,
      metalness: 0.05,
    });
    [
      [-72, 2, -108, 36, 18],
      [-24, 4, -122, 46, 26],
      [34, 3, -118, 42, 22],
      [88, 2, -102, 32, 16],
    ].forEach(([ix, iy, iz, rw, rh]) => {
      const ridge = new THREE.Mesh(new THREE.ConeGeometry(rw, rh, 6), islandSilhouetteMat);
      ridge.position.set(ix, iy, iz);
      ridge.rotation.y = 0.45;
      worldGroup.add(ridge);
    });

    // 2. Animated Ocean Water Surface (with Barebone wave normal & foam depth attribute)
    const oceanWaveTex = regTex(makeOceanSurfaceTexture(lowQ ? 128 : 256, enableMipmaps), 1, 1);
    const { material: oceanMat, uniforms: oceanUniforms } = createOceanWaterMaterial(oceanWaveTex);
    const oceanGeo = new THREE.PlaneGeometry(340, 340, lowQ ? 24 : 44, lowQ ? 24 : 44);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanPosAttr = oceanGeo.attributes.position as THREE.BufferAttribute;
    const depthArray = new Float32Array(oceanPosAttr.count);
    for (let i = 0; i < oceanPosAttr.count; i++) {
      const wx = oceanPosAttr.getX(i);
      const wz = oceanPosAttr.getZ(i);
      // Shallow water near coastline/pier (z > -4), deeper open ocean northward (z < -10)
      const nearShore = Math.abs(wx) < 28 && wz > -6 && wz < 32;
      depthArray[i] = nearShore ? 0.55 : Math.max(0.9, Math.min(4.0, (8 - wz) * 0.09 + 1.2));
    }
    oceanGeo.setAttribute('aDepth', new THREE.BufferAttribute(depthArray, 1));
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.position.set(0, -1.25, -45);
    worldGroup.add(oceanMesh);

    // 3. Harbor Pier, Coastal Jetty, Lighthouse & Barebone Environment Props
    const pierWoodTex = regTex(makeWoodPlankTexture(texSize, enableMipmaps), 6, 6);
    const concreteTex = regTex(
      createBareboneCanvasTexture('concrete', texSize, { isColor: true, enableMipmaps }),
      4,
      3
    );
    const cobbleTex = regTex(makeCobbleRoadTexture(texSize, enableMipmaps), 4, 3);
    const crateTex = regTex(makeCorrugatedMetalTexture(texSize, enableMipmaps), 1, 1);
    const wallTex = regTex(makePlasterWallTexture(texSize, enableMipmaps), 2, 2);
    const roofTex = regTex(makeRoofTileTexture(texSize, enableMipmaps), 2, 2);
    const sandTex = regTex(makeSandTexture(texSize, enableMipmaps), 5, 2);
    const barkTex = regTex(makeBarkTexture(texSize, enableMipmaps), 1, 3);
    const palmTex = regTex(makeFoliageTexture('palm', texSize, enableMipmaps), 2, 2);
    const shipMetalTex = regTex(makeMetalPanelTexture(texSize, enableMipmaps), 4, 2);
    const shipDeckTex = regTex(makeArenaDeckTexture(texSize, enableMipmaps), 4, 2);

    const pierDeckMat = new THREE.MeshStandardMaterial({
      map: pierWoodTex,
      color: 0xb6895b,
      roughness: 0.78,
      metalness: 0.05,
    });
    const pierTimberMat = new THREE.MeshStandardMaterial({
      map: barkTex,
      color: 0x5c3e26,
      roughness: 0.88,
      metalness: 0.04,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0x9aa4b2,
      roughness: 0.85,
      metalness: 0.08,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      map: cobbleTex,
      color: 0x6b7788,
      roughness: 0.86,
      metalness: 0.06,
    });

    // Main Wooden Harbor Pier Deck (`x ∈ [-15, 15], z ∈ [-6, 19], y = 0`)
    const mainPier = new THREE.Mesh(new THREE.BoxGeometry(30, 0.48, 25), pierDeckMat);
    mainPier.position.set(0, -0.24, 6.5);
    mainPier.receiveShadow = true;
    worldGroup.add(mainPier);

    // Concrete Pier Apron & Harbor Boulevard (`z ∈ [18, 30]`)
    const quayApron = new THREE.Mesh(new THREE.BoxGeometry(58, 1.4, 14), apronMat);
    quayApron.position.set(0, -0.7, 25);
    quayApron.receiveShadow = true;
    worldGroup.add(quayApron);

    // Sandy Shoreline Flanking the Harbor
    const shoreBeach = new THREE.Mesh(
      new THREE.BoxGeometry(110, 1.1, 24),
      new THREE.MeshStandardMaterial({ map: sandTex, color: 0xe2cc98, roughness: 0.9 })
    );
    shoreBeach.position.set(0, -0.92, 29);
    shoreBeach.receiveShadow = true;
    worldGroup.add(shoreBeach);

    // Pier Timber Support Pilings into Water
    const pilingGeo = new THREE.CylinderGeometry(0.24, 0.28, 2.2, 8);
    [-14, -7, 0, 7, 14].forEach((px) => {
      [-5.6, 0, 6, 12].forEach((pz) => {
        const piling = new THREE.Mesh(pilingGeo, pierTimberMat);
        piling.position.set(px, -1.1, pz);
        worldGroup.add(piling);
      });
    });

    // Pier Edge Yellow Caution Trim + Side Railings
    const safetyYellowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.45,
      metalness: 0.25,
    });
    const edgeStripeLeft = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.06, 0.42), safetyYellowMat);
    edgeStripeLeft.position.set(-8.8, 0.02, -5.78);
    const edgeStripeRight = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.06, 0.42), safetyYellowMat);
    edgeStripeRight.position.set(8.8, 0.02, -5.78);
    worldGroup.add(edgeStripeLeft, edgeStripeRight);

    // Pier Bollards & Ropes matching HARBOR_DOCK_OBSTACLES
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.72 });
    const crateMatA = new THREE.MeshStandardMaterial({ map: crateTex, color: 0x3b82f6, roughness: 0.55, metalness: 0.25 });
    const crateMatB = new THREE.MeshStandardMaterial({ map: crateTex, color: 0xd97706, roughness: 0.58, metalness: 0.2 });

    HARBOR_DOCK_OBSTACLES.forEach((obs) => {
      const cx = (obs.minX + obs.maxX) / 2;
      const cz = (obs.minZ + obs.maxZ) / 2;
      const w = obs.maxX - obs.minX;
      const d = obs.maxZ - obs.minZ;
      if (obs.id.startsWith('bollard')) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, obs.height, 10), bollardMat);
        post.position.set(cx, obs.height / 2, cz);
        post.castShadow = true;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.14, 10), safetyYellowMat);
        cap.position.set(cx, obs.height + 0.04, cz);
        worldGroup.add(post, cap);
      } else if (obs.id === 'harbor_booth') {
        const walls = new THREE.Mesh(
          new THREE.BoxGeometry(w, obs.height, d),
          new THREE.MeshStandardMaterial({ map: wallTex, color: 0xe2e8f0, roughness: 0.72 })
        );
        walls.position.set(cx, obs.height / 2, cz);
        walls.castShadow = true;
        walls.receiveShadow = true;
        const roof = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.5, 0.36, d + 0.5),
          new THREE.MeshStandardMaterial({ map: roofTex, color: 0x993a24, roughness: 0.65 })
        );
        roof.position.set(cx, obs.height + 0.18, cz);
        roof.castShadow = true;
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.72, 0.55, 0.15),
          new THREE.MeshStandardMaterial({
            color: 0x0f172a,
            emissive: 0x0284c7,
            emissiveIntensity: 0.5,
          })
        );
        sign.position.set(cx, obs.height - 0.5, obs.minZ - 0.08);
        worldGroup.add(walls, roof, sign);
      } else {
        const mat = obs.id.includes('east') ? crateMatB : crateMatA;
        const box = new THREE.Mesh(new THREE.BoxGeometry(w, obs.height, d), mat);
        box.position.set(cx, obs.height / 2, cz);
        box.castShadow = true;
        box.receiveShadow = true;
        worldGroup.add(box);
      }
    });

    // Side Guard Rails on Pier Sides
    const railPostGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.05, 8);
    [-14.6, 14.6].forEach((rx) => {
      for (let rz = -5; rz <= 17; rz += 3.5) {
        const p = new THREE.Mesh(railPostGeo, concreteMat);
        p.position.set(rx, 0.52, rz);
        worldGroup.add(p);
      }
      const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 23), safetyYellowMat);
      railBar.position.set(rx, 0.92, 6);
      worldGroup.add(railBar);
    });

    // Harbor Lighthouse Jetty (East Side) with Rotating Beacon
    const jetty = new THREE.Mesh(new THREE.BoxGeometry(8, 1.6, 8), concreteMat);
    jetty.position.set(22, -0.55, -4);
    const towerBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 2.0, 7.2, 12),
      new THREE.MeshStandardMaterial({ map: wallTex, color: 0xf8fafc, roughness: 0.65 })
    );
    towerBase.position.set(22, 3.8, -4);
    const towerBand = new THREE.Mesh(
      new THREE.CylinderGeometry(1.56, 1.72, 2.2, 12),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 })
    );
    towerBand.position.set(22, 4.2, -4);
    const lanternGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.05, 1.4, 12),
      new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.5,
      })
    );
    lanternGlass.position.set(22, 8.1, -4);
    const beaconPivot = new THREE.Group();
    beaconPivot.position.set(22, 8.1, -4);
    const beaconCone = new THREE.Mesh(
      new THREE.ConeGeometry(2.6, 14, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    beaconCone.rotation.z = Math.PI / 2;
    beaconCone.position.set(-7.5, 0, 0);
    beaconPivot.add(beaconCone);
    worldGroup.add(jetty, towerBase, towerBand, lanternGlass, beaconPivot);

    // Coastal Palm Trees on Quay Apron
    const palmMat = new THREE.MeshStandardMaterial({ map: palmTex, color: 0x4d7c3f, roughness: 0.8 });
    [-21, -15, 16, 22].forEach((px, i) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 4.8, 7), pierTimberMat);
      trunk.position.set(px, 2.4, 22.5 + (i % 2) * 1.5);
      trunk.rotation.z = px < 0 ? 0.08 : -0.08;
      const crown = new THREE.Mesh(new THREE.ConeGeometry(2.2, 1.5, 7), palmMat);
      crown.position.set(px + (px < 0 ? -0.35 : 0.35), 4.9, 22.5 + (i % 2) * 1.5);
      worldGroup.add(trunk, crown);
    });

    // Pier Entry Barrier Gate (`z = -5.25`) - Closed until countdown === 0!
    const barrierGroup = new THREE.Group();
    barrierGroup.position.set(-2.6, 0, -5.25);
    const barrierPostL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.1, 8), bollardMat);
    barrierPostL.position.set(0, 0.55, 0);
    const barrierPostR = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.1, 8), bollardMat);
    barrierPostR.position.set(5.2, 0.55, 0);
    const barrierArmPivot = new THREE.Group();
    barrierArmPivot.position.set(0, 0.92, 0);
    const barrierBar = new THREE.Mesh(
      new THREE.BoxGeometry(5.1, 0.16, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.35 })
    );
    barrierBar.position.set(2.55, 0, 0);
    const barrierStripe = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.17, 0.17), safetyYellowMat);
    barrierStripe.position.set(2.55, 0, 0);
    barrierArmPivot.add(barrierBar, barrierStripe);
    barrierGroup.add(barrierPostL, barrierPostR, barrierArmPivot);
    worldGroup.add(barrierGroup);

    // 4. Articulated Gangplank Connecting Pier (z=-5.7, y=0.05) -> Ship Deck (z=-10.35, y=1.65)
    const gangplankPivot = new THREE.Group();
    gangplankPivot.position.set(0, 0.08, -5.7);
    const gpLength = 4.95;
    const gpDeck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, gpLength), pierDeckMat);
    gpDeck.position.set(0, 0, -gpLength / 2);
    const gpRailL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, gpLength), safetyYellowMat);
    gpRailL.position.set(-1.55, 0.45, -gpLength / 2);
    const gpRailR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, gpLength), safetyYellowMat);
    gpRailR.position.set(1.55, 0.45, -gpLength / 2);
    gangplankPivot.add(gpDeck, gpRailL, gpRailR);
    // Raised slightly by default until boarding starts
    gangplankPivot.rotation.x = 0.34;
    worldGroup.add(gangplankPivot);

    // 5. Large Barebone Moored Assault / Transport Ship
    const shipGroup = new THREE.Group();
    shipGroup.position.set(SHIP_MOOR_ANCHOR.x, SHIP_MOOR_ANCHOR.y, SHIP_MOOR_ANCHOR.z);
    worldGroup.add(shipGroup);

    const hullLowerMat = new THREE.MeshStandardMaterial({ map: shipMetalTex, color: 0x7f1d1d, roughness: 0.62, metalness: 0.35 });
    const hullUpperMat = new THREE.MeshStandardMaterial({ map: shipMetalTex, color: 0x334155, roughness: 0.46, metalness: 0.55 });
    const cabinWhiteMat = new THREE.MeshStandardMaterial({ map: shipMetalTex, color: 0xe2e8f0, roughness: 0.42, metalness: 0.35 });
    const deckMat = new THREE.MeshStandardMaterial({ map: shipDeckTex, color: 0x475569, roughness: 0.68, metalness: 0.25 });
    const bridgeGlassMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.55,
      roughness: 0.15,
      metalness: 0.85,
    });

    // Lower hull & Upper hull (Ship runs East-West horizontally in front of pier: width 26m along X, beam 9.2m along Z)
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(24.5, 2.2, 8.6), hullLowerMat);
    lowerHull.position.set(0, -0.5, 0);
    const upperHull = new THREE.Mesh(new THREE.BoxGeometry(26.0, 1.5, 9.2), hullUpperMat);
    upperHull.position.set(0, 0.9, 0);
    upperHull.castShadow = true;
    upperHull.receiveShadow = true;

    // Pointed Forward Bow (+X side)
    const bowProw = new THREE.Mesh(new THREE.ConeGeometry(4.6, 6.2, 4), hullUpperMat);
    bowProw.rotation.z = -Math.PI / 2;
    bowProw.rotation.x = Math.PI / 4;
    bowProw.position.set(14.5, 0.75, 0);
    bowProw.scale.set(0.55, 1, 1.15);

    // Main Boarding Deck (flush at world y = SHIP_MOOR_ANCHOR.deckY = 1.65)
    const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(24.2, 0.24, 8.6), deckMat);
    mainDeck.position.set(0, SHIP_MOOR_ANCHOR.deckY - 0.12, 0);
    mainDeck.receiveShadow = true;

    // Bulwark Perimeter Railings around deck (gap at z=+4.3, x∈[-1.7, 1.7] for gangplank entry!)
    const bulwarkRear = new THREE.Mesh(new THREE.BoxGeometry(24.2, 0.95, 0.28), cabinWhiteMat);
    bulwarkRear.position.set(0, SHIP_MOOR_ANCHOR.deckY + 0.45, -4.25);
    const bulwarkPortL = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.95, 0.28), cabinWhiteMat);
    bulwarkPortL.position.set(-7.0, SHIP_MOOR_ANCHOR.deckY + 0.45, 4.25);
    const bulwarkPortR = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.95, 0.28), cabinWhiteMat);
    bulwarkPortR.position.set(7.0, SHIP_MOOR_ANCHOR.deckY + 0.45, 4.25);
    const bulwarkBow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.95, 8.6), cabinWhiteMat);
    bulwarkBow.position.set(12.0, SHIP_MOOR_ANCHOR.deckY + 0.45, 0);
    const bulwarkStern = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.95, 8.6), cabinWhiteMat);
    bulwarkStern.position.set(-12.0, SHIP_MOOR_ANCHOR.deckY + 0.45, 0);

    // Central Bridge Superstructure & Smokestack (kept cleanly inside z ∈ [-3.2, -0.4], x ∈ [-2.2, 2.2])
    const cabinLower = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.5, 2.9), cabinWhiteMat);
    cabinLower.position.set(0, SHIP_MOOR_ANCHOR.deckY + 1.25, -1.7);
    cabinLower.castShadow = true;
    const wheelhouse = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.6, 2.4), cabinWhiteMat);
    wheelhouse.position.set(0, SHIP_MOOR_ANCHOR.deckY + 3.1, -1.6);
    const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.65, 2.52), bridgeGlassMat);
    bridgeGlass.position.set(0, SHIP_MOOR_ANCHOR.deckY + 3.25, -1.55);
    const smokestack = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.68, 2.6, 10), safetyYellowMat);
    smokestack.position.set(-1.3, SHIP_MOOR_ANCHOR.deckY + 4.4, -2.1);
    const mastPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 3.6, 8), bollardMat);
    mastPole.position.set(1.1, SHIP_MOOR_ANCHOR.deckY + 5.2, -1.6);
    const radarSpinPivot = new THREE.Group();
    radarSpinPivot.position.set(1.1, SHIP_MOOR_ANCHOR.deckY + 6.7, -1.6);
    const radarBar = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.24), safetyYellowMat);
    radarSpinPivot.add(radarBar);

    shipGroup.add(
      lowerHull,
      upperHull,
      bowProw,
      mainDeck,
      bulwarkRear,
      bulwarkPortL,
      bulwarkPortR,
      bulwarkBow,
      bulwarkStern,
      cabinLower,
      wheelhouse,
      bridgeGlass,
      smokestack,
      mastPole,
      radarSpinPivot
    );

    // Group inside Ship for Boarded Passengers so they sail seamlessly with Ship Hull
    const shipPassengerLayer = new THREE.Group();
    shipGroup.add(shipPassengerLayer);

    // 6. Ship Crew NPCs (4 named Barebone Crew Members on Dock & Ship Deck)
    const crewRigs: Array<{ def: (typeof HARBOR_CREW_NPCS)[number]; rig: CharacterRig }> = [];
    HARBOR_CREW_NPCS.forEach((npc) => {
      const crewLoadout: EquippedLoadout = {
        characterId: 'char_kael',
        topId: 'top_vanguard',
        pantsId: 'pants_tactical',
        shoesId: 'shoes_combat',
        hatId: 'hat_beret_tactical',
        weaponSkinId: 'wskin_factory',
        emoteId: 'emote_salute',
        backpackId: 'pack_none',
        parachuteId: 'chute_vanguard',
        vehicleId: 'veh_sandrunner',
      };
      const rig = createCharacterRig(crewLoadout, true);
      // Tint crew vest & cap badge nicely
      rig.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && (obj as THREE.Mesh).material) {
          const mats = Array.isArray((obj as THREE.Mesh).material)
            ? ((obj as THREE.Mesh).material as THREE.Material[])
            : [(obj as THREE.Mesh).material as THREE.Material];
          mats.forEach((m) => {
            if (m instanceof THREE.MeshStandardMaterial && obj.name.includes('OutfitTop')) {
              m.color.setHex(npc.shirtHex);
            }
          });
        }
      });
      if (npc.y > 0.5) {
        // Stationed onboard ship deck (relative to shipGroup anchor)
        rig.root.position.set(
          npc.x - SHIP_MOOR_ANCHOR.x,
          npc.y,
          npc.z - SHIP_MOOR_ANCHOR.z
        );
        rig.root.rotation.y = npc.yaw;
        shipGroup.add(rig.root);
      } else {
        rig.root.position.set(npc.x, npc.y, npc.z);
        rig.root.rotation.y = npc.yaw;
        worldGroup.add(rig.root);
      }
      crewRigs.push({ def: npc, rig });
    });

    // 7. Player & Squad/Bot Rigs Management on Pier
    const passengerLayer = new THREE.Group();
    worldGroup.add(passengerLayer);
    const passengerMap = new Map<string, PassengerVisualEntry>();
    const maxVisibleRigs = lowQ || isSoftwareGl ? 8 : 16;

    const syncRosterVisuals = () => {
      const curRoom = roomRef.current;
      const myUid = localUidRef.current;
      const ordered = [
        ...curRoom.players.filter((p) => p.uid === myUid),
        ...curRoom.players.filter((p) => p.uid !== myUid && !p.isBot),
        ...curRoom.players.filter((p) => p.uid !== myUid && p.isBot),
      ].slice(0, maxVisibleRigs);

      const keepUids = new Set(ordered.map((p) => p.uid));
      for (const [uid, entry] of Array.from(passengerMap.entries())) {
        if (!keepUids.has(uid)) {
          entry.rig.root.parent?.remove(entry.rig.root);
          disposeObject3D(entry.rig.root);
          passengerMap.delete(uid);
        }
      }

      ordered.forEach((p, idx) => {
        if (passengerMap.has(p.uid)) {
          passengerMap.get(p.uid)!.slotIdx = idx;
          return;
        }
        const isLocal = p.uid === myUid;
        const spawn =
          typeof p.dockX === 'number' && typeof p.dockZ === 'number'
            ? { x: p.dockX, z: p.dockZ, yaw: p.dockYaw ?? Math.PI }
            : getHarborDockSpawnPosition(idx);
        const rig = createCharacterRig(
          isLocal
            ? equippedRef.current
            : p.equipped || {
                characterId: p.characterId || 'char_kael',
                topId: 'top_vanguard',
                pantsId: 'pants_tactical',
                shoesId: 'shoes_combat',
                hatId: 'hat_none',
                weaponSkinId: 'wskin_factory',
                emoteId: 'emote_salute',
                backpackId: 'pack_tactical',
                parachuteId: 'chute_vanguard',
                vehicleId: 'veh_sandrunner',
              },
          !isLocal
        );
        rig.root.position.set(spawn.x, 0, spawn.z);
        rig.root.rotation.y = spawn.yaw;
        passengerLayer.add(rig.root);
        passengerMap.set(p.uid, {
          uid: p.uid,
          isLocal,
          isBot: Boolean(p.isBot),
          slotIdx: idx,
          rig,
          x: spawn.x,
          y: 0,
          z: spawn.z,
          yaw: spawn.yaw,
          animState: 'idle',
          boardStart: null,
          attachedToShip: false,
        });
      });
    };
    syncRosterVisuals();

    // 8. Local Pier Controls (Keyboard WASD/Arrows + Orbit Drag)
    const keysDown = new Set<string>();
    let cameraYaw = Math.PI; // Facing harbor ship (-Z)
    let cameraPitch = 0.35;
    let draggingLook = false;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let activePointerId: number | null = null;
    let lastNetEmitMs = 0;
    let lastBarrierToastMs = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      keysDown.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysDown.delete(e.key.toLowerCase());
    };
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.closest('[data-prematch-interactive="true"]')) return;
      draggingLook = true;
      activePointerId = e.pointerId;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingLook || e.pointerId !== activePointerId) return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      const sens = 0.0048 * (settingsRef.current.cameraSensitivity || 1);
      cameraYaw -= dx * sens;
      cameraPitch = THREE.MathUtils.clamp(cameraPitch + dy * sens * 0.75, 0.06, 0.72);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId === activePointerId) {
        draggingLook = false;
        activePointerId = null;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // 9. Frame Loop
    const stopLoop = createManagedFrameLoop({
      renderer,
      isSoftwareGl,
      getTargetFps: () => (isSoftwareGl ? 30 : settingsRef.current.fpsLimit || 40),
      onFrame: (dt, elapsed, nowMs) => {
        syncRosterVisuals();
        oceanUniforms.uTime.value = elapsed;
        beaconPivot.rotation.y = elapsed * 0.72;
        radarSpinPivot.rotation.y = elapsed * 1.45;

        const phase = phaseRef.current;
        const phaseElapsedSec = Math.max(0, (nowMs - phaseEnteredAtRef.current) / 1000);

        // Animate barrier & gangplank by phase
        const targetBarrierRot = phase === 'waiting' ? 0 : Math.PI * 0.46;
        barrierArmPivot.rotation.z = THREE.MathUtils.damp(
          barrierArmPivot.rotation.z,
          targetBarrierRot,
          8,
          dt
        );
        const targetGangplankRot =
          phase === 'departure' || phase === 'boarding' ? 0.01 : 0.34;
        gangplankPivot.rotation.x = THREE.MathUtils.damp(
          gangplankPivot.rotation.x,
          targetGangplankRot,
          7,
          dt
        );

        // Gentle idle bob when moored, full voyage sail curve when departing
        if (phase === 'departing') {
          const voyageP = Math.min(1, phaseElapsedSec / 2.75);
          const v = computeShipVoyageTransform(voyageP);
          shipGroup.position.set(v.x, v.y, v.z);
          shipGroup.rotation.set(v.pitch, v.yaw, v.roll);
        } else {
          shipGroup.position.set(
            SHIP_MOOR_ANCHOR.x,
            Math.sin(elapsed * 1.4) * 0.06,
            SHIP_MOOR_ANCHOR.z
          );
          shipGroup.rotation.set(
            Math.sin(elapsed * 1.1) * 0.008,
            0,
            Math.cos(elapsed * 0.9) * 0.01
          );
        }

        // Update 4 Ship Crew NPCs
        crewRigs.forEach(({ def, rig }, i) => {
          const poseMode =
            def.gesture === 'wave' && (phase === 'waiting' || phase === 'departure' || phase === 'boarding')
              ? 'emote'
              : 'lobbyIdle';
          updateCharacterPose(rig, {
            mode: poseMode,
            time: elapsed + i * 0.7,
            dt,
          });
        });

        // Update Players & Bots on Dock -> Boarding -> Ship Deck
        const localEntry = passengerMap.get(localUidRef.current);

        for (const entry of passengerMap.values()) {
          if (phase === 'waiting' || phase === 'departure') {
            if (entry.isLocal) {
              let ix = moveJoyRef.current.x;
              let iy = -moveJoyRef.current.y; // joy y<0 = forward
              if (keysDown.has('w') || keysDown.has('arrowup')) iy += 1;
              if (keysDown.has('s') || keysDown.has('arrowdown')) iy -= 1;
              if (keysDown.has('a') || keysDown.has('arrowleft')) ix -= 1;
              if (keysDown.has('d') || keysDown.has('arrowright')) ix += 1;

              const mag = Math.hypot(ix, iy);
              if (mag > 0.08) {
                const nx = ix / Math.max(1, mag);
                const ny = iy / Math.max(1, mag);
                const forwardX = Math.sin(cameraYaw);
                const forwardZ = Math.cos(cameraYaw);
                const rightX = -forwardZ;
                const rightZ = forwardX;
                const worldMoveX = forwardX * ny + rightX * nx;
                const worldMoveZ = forwardZ * ny + rightZ * nx;
                const sprinting = Boolean(sprintRef?.current) || keysDown.has('shift');
                const speed = sprinting ? 6.2 : 4.2;

                const clamped = clampHarborPlayerPosition(
                  entry.x + worldMoveX * speed * dt,
                  entry.z + worldMoveZ * speed * dt,
                  0.45,
                  false
                );
                if (clamped.blockedByShipBarrier && nowMs - lastBarrierToastMs > 2200) {
                  lastBarrierToastMs = nowMs;
                  barrierBlockedCbRef.current?.();
                }
                entry.x = clamped.x;
                entry.z = clamped.z;
                entry.yaw = Math.atan2(worldMoveX, worldMoveZ);
                entry.animState = sprinting ? 'running' : 'walking';
              } else {
                entry.animState = 'idle';
              }

              if (nowMs - lastNetEmitMs > 120) {
                lastNetEmitMs = nowMs;
                localMoveCbRef.current?.(entry.x, entry.z, entry.yaw, entry.animState);
              }
            } else if (!entry.isBot) {
              const remote = remotePositionsRef.current.get(entry.uid);
              if (remote) {
                entry.x = THREE.MathUtils.damp(entry.x, remote.x, 12, dt);
                entry.z = THREE.MathUtils.damp(entry.z, remote.z, 12, dt);
                entry.yaw = remote.yaw;
                entry.animState = remote.animState;
              }
            } else {
              // Subtle natural idle / short dock patrol for bots on pier
              const base = getHarborDockSpawnPosition(entry.slotIdx);
              const sway = Math.sin(elapsed * 0.65 + entry.slotIdx * 1.4);
              if (entry.slotIdx % 3 === 1) {
                const clamped = clampHarborPlayerPosition(
                  base.x + sway * 1.15,
                  base.z + Math.cos(elapsed * 0.55 + entry.slotIdx) * 0.65,
                  0.45,
                  false
                );
                const dx = clamped.x - entry.x;
                const dz = clamped.z - entry.z;
                if (Math.hypot(dx, dz) > 0.005) {
                  entry.yaw = Math.atan2(dx, dz);
                  entry.animState = 'walking';
                } else {
                  entry.animState = 'idle';
                }
                entry.x = clamped.x;
                entry.z = clamped.z;
              } else {
                entry.animState = 'idle';
              }
            }

            entry.rig.root.position.set(entry.x, 0, entry.z);
            entry.rig.root.rotation.y = entry.yaw;
            updateCharacterPose(entry.rig, {
              mode: entry.animState === 'running' ? 'run' : entry.animState === 'walking' ? 'walk' : 'lobbyIdle',
              time: elapsed + entry.slotIdx * 0.4,
              dt,
            });
          } else if (phase === 'boarding') {
            if (!entry.boardStart) {
              entry.boardStart = { x: entry.x, y: entry.y, z: entry.z };
            }
            const seat = getShipDeckSeatPosition(entry.slotIdx);
            const stagger = Math.min(0.45, entry.slotIdx * 0.04);
            const boardP = THREE.MathUtils.clamp((phaseElapsedSec - stagger) / 1.45, 0, 1);
            const pos = computeBoardingPathPosition(entry.boardStart, seat, boardP);
            entry.x = pos.x;
            entry.y = pos.y;
            entry.z = pos.z;
            entry.yaw = pos.yaw;
            entry.rig.root.position.set(pos.x, pos.y, pos.z);
            entry.rig.root.rotation.y = pos.yaw;
            updateCharacterPose(entry.rig, {
              mode: boardP < 0.98 ? 'run' : 'lobbyIdle',
              time: elapsed + entry.slotIdx * 0.3,
              dt,
            });
          } else if (phase === 'departing') {
            const seat = getShipDeckSeatPosition(entry.slotIdx);
            if (!entry.attachedToShip) {
              entry.attachedToShip = true;
              shipPassengerLayer.add(entry.rig.root);
              entry.rig.root.position.set(
                seat.x - SHIP_MOOR_ANCHOR.x,
                seat.y,
                seat.z - SHIP_MOOR_ANCHOR.z
              );
              entry.rig.root.rotation.y = seat.yaw;
            }
            updateCharacterPose(entry.rig, {
              mode: 'victory',
              time: elapsed + entry.slotIdx * 0.25,
              dt,
            });
          }
        }

        // Camera Framing
        if (phase === 'departing') {
          const sx = shipGroup.position.x;
          const sz = shipGroup.position.z;
          const targetCam = new THREE.Vector3(sx + 16, 10.5, sz + 22);
          camera.position.lerp(targetCam, 1 - Math.exp(-4.5 * dt));
          camera.lookAt(sx + 2.5, 3.0, sz - 2.0);
        } else if (phase === 'boarding' && localEntry) {
          const targetCam = new THREE.Vector3(
            localEntry.x * 0.45 + 6.5,
            4.8,
            localEntry.z + 6.8
          );
          camera.position.lerp(targetCam, 1 - Math.exp(-5 * dt));
          camera.lookAt(0, 1.8, -11.5);
        } else if (localEntry) {
          const camDist = 6.8;
          const lookY = 1.65;
          const desiredCam = new THREE.Vector3(
            localEntry.x - Math.sin(cameraYaw) * Math.cos(cameraPitch) * camDist,
            lookY + Math.sin(cameraPitch) * camDist,
            localEntry.z - Math.cos(cameraYaw) * Math.cos(cameraPitch) * camDist
          );
          desiredCam.y = Math.max(0.95, desiredCam.y);
          camera.position.lerp(desiredCam, 1 - Math.exp(-10 * dt));
          camera.lookAt(localEntry.x, lookY, localEntry.z - 1.4);
        } else {
          camera.position.set(0, 4.6, 10.5);
          camera.lookAt(0, 1.8, -10.5);
        }

        renderer.render(scene, camera);
      },
    });

    return () => {
      stopLoop();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', handleResize);
      disposeObject3D(scene);
      sceneTextures.forEach((t) => t.dispose());
      envTex.dispose();
      renderer.dispose();
    };
  }, [settings.graphicsPreset, settings.shadowQuality, settings.textureQuality]);

  return (
    <div
      ref={mountRef}
      data-testid="harbor-prematch-canvas"
      className="fixed inset-0 z-10 w-full h-full select-none touch-none"
    />
  );
};
