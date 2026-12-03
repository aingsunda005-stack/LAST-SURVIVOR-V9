import React, { useEffect, useRef, useState } from 'react';
import {
  ArenaControlBridge,
  BattleArena3D,
  PendingCombatEvents,
  ServerMatchLiveState,
} from './engine/BattleArena3D';
import { LobbyScene3D, LobbySlotProjection } from './engine/LobbyScene3D';
import {
  HarborPreMatchScene3D,
  HarborRemoteDockState,
  PreMatchBoardingPhase,
} from './engine/HarborPreMatchScene3D';
import {
  BootLoadingScreen,
  BootStartupStage,
  LobbyTransitionScreen,
  MatchLoadingScreen,
  ORIGINAL_LOGO_SRC,
} from './components/LoadingScreens';
import { LobbyHud } from './components/LobbyHud';
import { LoginScreen } from './components/LoginScreen';
import { OnboardingFlow } from './components/OnboardingFlow';
import { LeaderboardPanel, SeasonPassPanel } from './components/SeasonPassAndLeaderboardPanels';
import {
  HudEditorModal,
  MatchmakingModal,
  MatchResultModal,
  PauseModal,
  PreMatchLobbyModal,
  SettingsPanel,
} from './components/SettingsAndModals';
import { CharacterPanel, ShopPanel, VaultPanel } from './components/ShopVaultPanels';
import { LuckyRoyalePanel } from './components/LuckyRoyalePanel';
import { CloudDownloadPanel } from './components/CloudDownloadPanel';
import { FriendsPanel, MailPanel, ProfilePanel } from './components/SocialAndProfilePanels';
import { PetPanel, WeaponsArmoryPanel } from './components/PetAndWeaponsPanels';
import { EventsMissionsPanel } from './components/EventsMissionsPanel';
import { WorldChatDrawer } from './components/WorldChatDrawer';
import { TouchHudOverlay } from './components/TouchHudOverlay';
import { NetworkMonitorPanel } from './components/NetworkMonitorPanel';
import { ACHIEVEMENTS, LOADING_TIPS, MISSIONS_CATALOG } from './game/catalog';
import { applyMatchDeltaToCombatants } from './game/networkOptimizer';
import { computeAutoOptimizedSettings, detectDeviceCapabilities } from './game/performance';
import {
  applyMatchProgression,
  getBotDifficultyForExperience,
  getTeamSizeMaxMembers,
  INDONESIA_SERVER_ID,
  normalizeExperienceLevel,
  normalizeGameMode,
} from './game/rules';
import {
  AuthoritativeMatchResult,
  CatalogItem,
  CombatantSnapshot,
  ConnectionStatus,
  FlightPath,
  FriendEntry,
  FriendRequestEntry,
  GameMode,
  GameScreen,
  HudLayoutConfig,
  MailEntry,
  MatchHudSnapshot,
  MatchmakingStatusPayload,
  NetworkTelemetrySnapshot,
  PartyInviteEntry,
  PartyMember,
  PartyState,
  PlayerProfile,
  PlayerSettings,
  PreMatchLobbyState,
  SafeZoneState,
  ServerRegion,
  TeamSize,
} from './game/types';
import { audioSys } from './services/audioSystem';
import {
  auth,
  claimMailRewardDoc,
  flushPendingFirestoreSync,
  hasPersistedSession,
  loadLocalGuestProfile,
  loadOrCreateFirestoreProfile,
  respondFriendRequestDoc,
  searchPlayersByCodeOrName,
  sendFriendRequestDoc,
  setPersistedSessionFlag,
  signInAsGuest,
  signInWithCustomOAuthPopup,
  signInWithFacebookAccount,
  signInWithGoogleAccount,
  signOutAccount,
  subscribeAuth,
  subscribeIncomingFriendRequests,
  subscribePlayerMail,
  syncProfileToStorage,
  testFirestoreConnection,
  upgradeGuestWithProvider,
  verifyBackendAuthToken,
} from './services/firebaseClient';
import {
  multiplayer,
  OnlinePlayerPresence,
  PartyChatMessage,
  WorldChatMessage,
} from './services/multiplayerClient';
import { cloudDownloadManager } from './services/cloudDownloadManager';
import {
  deploymentLogger,
  runMapDeploymentPipeline,
  validateBermudaMapIntegrity,
} from './game/deploymentFlow';
import { computeServerSyncedCountdown } from './game/preMatchShip';

function buildLocalFlightPath(seed: number): FlightPath {
  const angle = ((seed % 360) * Math.PI) / 180;
  const dist = 215;
  return {
    startX: Math.round(Math.cos(angle) * dist),
    startZ: Math.round(Math.sin(angle) * dist),
    endX: Math.round(-Math.cos(angle) * dist),
    endZ: Math.round(-Math.sin(angle) * dist),
    altitude: 96,
    durationSec: 22,
  };
}

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Popup login ditutup sebelum selesai. Silakan coba lagi.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Browser memblokir popup login. Izinkan popup untuk melanjutkan.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Provider login ini belum diaktifkan di Firebase Console Authentication.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Email sudah terdaftar dengan metode login lain. Gunakan provider asli kamu.';
  }
  if (err instanceof Error) return err.message;
  return 'Gagal menghubungkan ke layanan autentikasi.';
}

export default function App() {
  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [screen, setScreen] = useState<GameScreen>(autostart ? 'lobby' : 'boot');
  const [bootStage, setBootStage] = useState<BootStartupStage>('black');
  const [bootProgress, setBootProgress] = useState(0);
  const [bootStatus, setBootStatus] = useState('Memulai LAST SURVIVOR...');
  const [bootOfflineNotice, setBootOfflineNotice] = useState('');
  const [bootRunId, setBootRunId] = useState(0);
  const [lobbyTransitionText, setLobbyTransitionText] = useState(
    'Mempersiapkan Main Lobby Season 1: Sakura Blossom...'
  );

  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [onboardingReconfigure, setOnboardingReconfigure] = useState(false);
  const loginInProgressRef = useRef(false);

  const [matchLoadProgress, setMatchLoadProgress] = useState(0);
  const [matchLoadStage, setMatchLoadStage] = useState<string>('Validating Session');
  const [matchLoadError, setMatchLoadError] = useState<string | null>(null);
  const [matchTip, setMatchTip] = useState(LOADING_TIPS[0]);
  const [activeRoomId, setActiveRoomId] = useState('');
  const [deployMountArena, setDeployMountArena] = useState(false);
  const [isDeployingMatch, setIsDeployingMatch] = useState(false);
  const [matchmakingError, setMatchmakingError] = useState<string | null>(null);
  const [matchmakingAttemptId, setMatchmakingAttemptId] = useState(0);
  const [preMatchLaunchError, setPreMatchLaunchError] = useState<string | null>(null);

  const [profile, setProfile] = useState<PlayerProfile>(() => {
    const initial = loadLocalGuestProfile();
    if (typeof window !== 'undefined') {
      try {
        if (!localStorage.getItem('last_survivor_perf_calibrated_v1')) {
          const caps = detectDeviceCapabilities();
          const calibratedSettings = computeAutoOptimizedSettings(initial.settings, caps);
          localStorage.setItem('last_survivor_perf_calibrated_v1', '1');
          const updated = { ...initial, settings: calibratedSettings };
          syncProfileToStorage(updated, 'in_lobby').catch(() => undefined);
          return updated;
        }
      } catch {
        // ignore storage errors in restricted environments
      }
    }
    return initial;
  });
  const [mode, setMode] = useState<GameMode>('Classic');
  const [teamSize, setTeamSize] = useState<TeamSize>('Squad');
  const [matchSeed, setMatchSeed] = useState(101);
  const [activeMatchId, setActiveMatchId] = useState('local_match');
  const [flightPath, setFlightPath] = useState<FlightPath | null>(() => buildLocalFlightPath(101));
  const [matchmakingSec, setMatchmakingSec] = useState(0);

  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('CONNECTING');
  const [pingMs, setPingMs] = useState(24);
  const [matchmakingStatus, setMatchmakingStatus] = useState<MatchmakingStatusPayload | null>(null);
  const [preMatchLobby, setPreMatchLobby] = useState<PreMatchLobbyState | null>(null);
  const [localTeamId, setLocalTeamId] = useState('PTY-SOLO');
  const [rejoinState, setRejoinState] = useState<{
    combatants: CombatantSnapshot[];
    matchElapsedSec: number;
    safeZone?: SafeZoneState;
  } | null>(null);
  const [party, setParty] = useState<PartyState>(() => ({
    partyId: 'PTY-SOLO',
    leaderUid: profile.uid,
    mode: 'Classic',
    teamSize: 'Squad',
    status: 'open',
    members: [
      {
        uid: profile.uid,
        nickname: profile.nickname,
        level: profile.level,
        characterId: profile.equipped.characterId,
        ready: true,
        isLeader: true,
      },
    ],
  }));

  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayerPresence[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestEntry[]>([]);
  const [friendsList, setFriendsList] = useState<FriendEntry[]>([]);
  const [mails, setMails] = useState<MailEntry[]>([
    {
      id: 'local_welcome',
      title: 'Welcome to Last Survivor — Season 1',
      body: 'Selamat datang di Bermuda! Klaim suplai awal gratis untuk Classic, Ranked, dan Season Pass Sakura.',
      rewardCoins: 500,
      rewardDiamonds: 30,
      claimed: false,
      createdAt: new Date().toISOString(),
    },
  ]);
  const [partyChat, setPartyChat] = useState<PartyChatMessage[]>([]);
  const [worldChat, setWorldChat] = useState<WorldChatMessage[]>([
    {
      id: 'local_sakura_1',
      senderUid: 'system_sakura',
      senderNickname: 'Sakura HQ',
      rankTier: 'Master',
      text: 'Season 1: Sakura Blossom aktif! Bentuk squad dan terjun ke Pulau Bermuda.',
      ts: Date.now(),
    },
  ]);
  const [worldChatOpen, setWorldChatOpen] = useState(false);
  const [eventsTab, setEventsTab] = useState<'events' | 'missions'>('events');
  const [profileFocus, setProfileFocus] = useState<'overview' | 'achievements'>('overview');
  const [currencyModal, setCurrencyModal] = useState<'coins' | 'diamonds' | null>(null);
  const [slotProjections, setSlotProjections] = useState<LobbySlotProjection[]>([]);
  const [incomingInvite, setIncomingInvite] = useState<PartyInviteEntry | null>(null);
  const [charPulse, setCharPulse] = useState(0);
  const [emotePulse, setEmotePulse] = useState(0);
  const [resetCamPulse, setResetCamPulse] = useState(0);
  const [muted, setMuted] = useState(false);
  const [matchVoiceActive, setMatchVoiceActive] = useState(false);
  const [hudEditorOpen, setHudEditorOpen] = useState(false);
  const [networkTelemetry, setNetworkTelemetry] = useState<NetworkTelemetrySnapshot>(() =>
    multiplayer.getTelemetry()
  );
  const [networkMonitorOpen, setNetworkMonitorOpen] = useState(false);
  const [disruptionDismissed, setDisruptionDismissed] = useState(false);

  const [hudSnapshot, setHudSnapshot] = useState<MatchHudSnapshot | null>(null);
  const [matchResult, setMatchResult] = useState<{
    won: boolean;
    placement: number;
    totalPlayers: number;
    eliminations: number;
    damageDealt: number;
    survivalSeconds: number;
    xpEarned: number;
    coinsEarned: number;
    rankDelta: number;
    validated?: boolean;
    mode?: string;
    region?: ServerRegion;
    scoreboard?: AuthoritativeMatchResult['scoreboard'];
  } | null>(null);

  const controlBridgeRef = useRef<ArenaControlBridge>({
    moveX: 0,
    moveY: 0,
    aimDeltaX: 0,
    aimDeltaY: 0,
    firing: false,
    aiming: false,
    sprintHeld: false,
    jumpRequested: false,
    jumpFromPlaneRequested: false,
    deployParachuteRequested: false,
    crouchRequested: false,
    proneRequested: false,
    reloadRequested: false,
    interactRequested: false,
    switchSlotRequested: null,
    attachScopeRequested: null,
    detachScopeRequested: false,
    useMedkitRequested: false,
    useBandageRequested: false,
    throwGrenadeRequested: false,
    quickMeleeRequested: false,
    mapMarker: null,
  });
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const connectionStatusRef = useRef<ConnectionStatus>('CONNECTING');
  const remoteCombatantsRef = useRef<Map<string, CombatantSnapshot>>(new Map());
  const remoteHistoryRef = useRef<Map<string, CombatantSnapshot[]>>(new Map());
  const serverSafeZoneRef = useRef<SafeZoneState | null>(null);
  const serverMatchStateRef = useRef<ServerMatchLiveState | null>(null);
  const pendingCombatEventsRef = useRef<PendingCombatEvents>({
    fired: [],
    damage: [],
    eliminated: [],
  });
  const takenLootIdsRef = useRef<Set<string>>(new Set());
  const matchAssignedRef = useRef(false);
  const matchmakingAckRef = useRef(false);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const deployLockRef = useRef(false);
  const deployAbortRef = useRef<AbortController | null>(null);
  const [preMatchBoardingPhase, setPreMatchBoardingPhase] =
    useState<PreMatchBoardingPhase>('waiting');
  const [preMatchDisplayCountdown, setPreMatchDisplayCountdown] = useState<number>(20);
  const [preMatchBarrierNotice, setPreMatchBarrierNotice] = useState<string | null>(null);
  const preMatchBoardingPhaseRef = useRef<PreMatchBoardingPhase>('waiting');
  preMatchBoardingPhaseRef.current = preMatchBoardingPhase;
  const preMatchAnchorRef = useRef<{
    clientReceivedAtMs: number;
    lastPlayedSec: number;
    lastRoomId: string | null;
    boardingStarted: boolean;
    voyageFinished: boolean;
  }>({
    clientReceivedAtMs: Date.now(),
    lastPlayedSec: -1,
    lastRoomId: null,
    boardingStarted: false,
    voyageFinished: false,
  });
  const harborRemotePositionsRef = useRef<Map<string, HarborRemoteDockState>>(new Map());
  const harborJoyRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const harborSprintRef = useRef(false);
  const pendingAssignedDeployRef = useRef<{
    matchId: string;
    roomId?: string;
    mode: GameMode;
    teamSize: TeamSize;
    seed: number;
    flightPath: FlightPath | null;
    safeZone: SafeZoneState | null;
  } | null>(null);
  const preMatchSequenceTimersRef = useRef<number[]>([]);
  const arenaInitResolverRef = useRef<{
    resolve: () => void;
    reject: (err: Error) => void;
  } | null>(null);
  const arenaReadyFlagRef = useRef(false);
  const deployContextRef = useRef<{
    matchId: string;
    roomId?: string;
    mode: GameMode;
    teamSize: TeamSize;
    seed: number;
    flightPath: FlightPath | null;
    safeZone: SafeZoneState | null;
  }>({
    matchId: 'local_match',
    mode: 'Classic',
    teamSize: 'Squad',
    seed: 101,
    flightPath: buildLocalFlightPath(101),
    safeZone: null,
  });

  // Mirror screen state to body dataset
  useEffect(() => {
    const mapped =
      screen === 'playing'
        ? 'playing'
        : screen === 'paused'
        ? 'paused'
        : screen === 'gameover'
        ? 'gameover'
        : screen === 'boot' || screen === 'match_loading' || screen === 'entering_lobby'
        ? 'loading'
        : 'title';
    document.body.dataset.state = mapped;
  }, [screen]);

  const enterMainLobbyWithProfile = async (
    loadedProfile: PlayerProfile,
    statusText = 'Memeriksa resource & menyiapkan Main Lobby...'
  ) => {
    setProfile(loadedProfile);
    audioSys.updateSettings(loadedProfile.settings);
    setPersistedSessionFlag(true);
    if (!autostart && !loadedProfile.onboardingCompleted) {
      setOnboardingReconfigure(false);
      setScreen('onboarding');
      return;
    }
    setLobbyTransitionText(statusText);
    setScreen('entering_lobby');
    await Promise.all([
      cloudDownloadManager.fetchManifest().catch(() => null),
      new Promise((r) => setTimeout(r, 680)),
    ]);
    setScreen('lobby');
  };

  // Real 5-Stage APK Startup Sequence (Black Screen -> Original Logo -> Real Loading -> Auth / Session)
  useEffect(() => {
    if (autostart) return;
    let cancelled = false;

    const preloadAsset = (src: string) =>
      new Promise<void>((resolve) => {
        if (typeof Image === 'undefined') {
          resolve();
          return;
        }
        const img = new Image();
        const done = () => resolve();
        img.onload = done;
        img.onerror = done;
        img.src = src;
        window.setTimeout(done, 450);
      });

    const runBoot = async () => {
      setBootOfflineNotice('');
      // Pre-warm original logo immediately while Stage 1 black fade runs
      const logoReady = preloadAsset(ORIGINAL_LOGO_SRC);

      if (bootRunId === 0) {
        // STAGE 1: Initial Black Screen (#050505, 1.1s fade-in)
        setBootStage('black');
        setBootProgress(0);
        await Promise.all([logoReady, new Promise((r) => setTimeout(r, 1100))]);
        if (cancelled) return;

        // STAGE 2: Original LS Game Logo Animation (fade-in -> glow -> hold -> fade-out)
        setBootStage('logo');
        await new Promise((r) => setTimeout(r, 2800));
        if (cancelled) return;
      }

      // STAGE 3: Real Non-Blocking Loading Progress
      setBootStage('loading');
      setBootProgress(12);
      setBootStatus('Memulai LAST SURVIVOR...');
      await new Promise((r) => setTimeout(r, 90));
      if (cancelled) return;

      setBootProgress(30);
      setBootStatus('Memuat konfigurasi...');
      audioSys.updateSettings(profile.settings);
      await new Promise((r) => setTimeout(r, 110));
      if (cancelled) return;

      setBootProgress(50);
      setBootStatus('Memeriksa resource...');
      await Promise.race([
        cloudDownloadManager.fetchManifest().catch(() => null),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
      if (cancelled) return;

      setBootProgress(70);
      setBootStatus('Memuat data karakter...');
      await preloadAsset('/src/assets/images/bg_match_map_1796138126903.jpg');
      if (cancelled) return;

      setBootProgress(86);
      setBootStatus('Memeriksa koneksi...');
      const healthOk = await fetch('/api/health', { cache: 'no-store' })
        .then((r) => r.ok)
        .catch(() => false);
      if (cancelled) return;

      const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!healthOk && isBrowserOffline) {
        setBootStatus('Koneksi internet tidak tersedia');
        setBootOfflineNotice(
          'Perangkat sedang offline dan server belum dapat dijangkau. Coba hubungkan internet lagi atau lanjutkan ke mode Guest (Offline).'
        );
        return;
      }

      await Promise.race([
        testFirestoreConnection().catch(() => false),
        new Promise((r) => setTimeout(r, 900)),
      ]);
      if (cancelled) return;

      setBootProgress(96);
      setBootStatus('Menyiapkan sistem akun...');
      await Promise.race([
        auth.authStateReady(),
        new Promise((r) => setTimeout(r, 4500)),
      ]);
      if (cancelled) return;

      if (auth.currentUser) {
        const tokenCheck = await Promise.race([
          verifyBackendAuthToken(auth.currentUser),
          new Promise<{ ok: false; error: string }>((resolve) =>
            setTimeout(
              () =>
                resolve({
                  ok: false,
                  error: 'Verifikasi token akun timeout. Silakan masuk kembali atau lanjut offline.',
                }),
              5500
            )
          ),
        ]);
        if (cancelled) return;
        if (!tokenCheck.ok) {
          setAuthError(tokenCheck.error || 'Sesi akun kedaluwarsa. Silakan masuk kembali.');
          setBootProgress(100);
          setScreen('login');
          return;
        }
        const loaded = await Promise.race([
          loadOrCreateFirestoreProfile(auth.currentUser),
          new Promise<PlayerProfile>((resolve) =>
            setTimeout(() => resolve(loadLocalGuestProfile()), 5500)
          ),
        ]);
        if (cancelled) return;
        setBootProgress(100);
        await enterMainLobbyWithProfile(loaded, 'Memulihkan sesi akun & memasuki Main Lobby...');
        return;
      }

      if (hasPersistedSession()) {
        const savedGuest = loadLocalGuestProfile();
        setBootProgress(100);
        await enterMainLobbyWithProfile(
          savedGuest,
          'Memulihkan sesi tersimpan & memasuki Main Lobby...'
        );
        return;
      }

      setBootProgress(100);
      setBootStatus('Siap memilih metode akun');
      await new Promise((r) => setTimeout(r, 180));
      if (!cancelled) {
        setScreen('login');
      }
    };

    void runBoot();
    return () => {
      cancelled = true;
    };
  }, [autostart, bootRunId]);

  // Firebase Auth & Real-time Subscriptions
  useEffect(() => {
    let unsubReq: (() => void) | null = null;
    let unsubMail: (() => void) | null = null;

    const unsubAuth = subscribeAuth(async (user) => {
      unsubReq?.();
      unsubMail?.();
      if (user) {
        try {
          const loaded = await loadOrCreateFirestoreProfile(user);
          setProfile(loaded);
          audioSys.updateSettings(loaded.settings);
          unsubReq = subscribeIncomingFriendRequests(user.uid, setFriendRequests);
          unsubMail = subscribePlayerMail(user.uid, setMails);
          if (!loginInProgressRef.current) {
            setScreen((prev) =>
              prev === 'login'
                ? !loaded.onboardingCompleted && !autostart
                  ? 'onboarding'
                  : 'lobby'
                : prev
            );
          }
        } catch (err) {
          console.error('Auth profile load error:', err);
        }
      }
    });

    return () => {
      unsubAuth();
      unsubReq?.();
      unsubMail?.();
    };
  }, []);

  const applyAuthoritativeMatchEnd = (authResult: AuthoritativeMatchResult) => {
    document.exitPointerLock?.();
    if (authResult.won) {
      audioSys.playVictory();
    } else {
      audioSys.playDefeat();
    }

    const currentProfile = profileRef.current;
    const effectiveTeamSize: TeamSize =
      authResult.mode === 'Training Ground' ? 'Solo' : authResult.teamSize;
    const prog = applyMatchProgression(
      currentProfile,
      {
        placement: authResult.placement,
        totalPlayers: authResult.totalPlayers,
        eliminations: authResult.eliminations,
        damageDealt: authResult.damageDealt,
        survivalSeconds: authResult.survivalSeconds,
        mode: authResult.mode,
        teamSize: effectiveTeamSize,
      },
      {
        xpEarned: authResult.xpEarned,
        coinsEarned: authResult.coinsEarned,
        rankDelta: authResult.rankDelta,
        seasonXpEarned: authResult.seasonXpEarned,
      }
    );

    const entry = {
      id: authResult.matchId || `m_${Date.now()}`,
      mode: authResult.mode,
      teamSize: effectiveTeamSize,
      placement: authResult.placement,
      totalPlayers: authResult.totalPlayers,
      eliminations: authResult.eliminations,
      damageDealt: authResult.damageDealt,
      survivalSeconds: authResult.survivalSeconds,
      xpEarned: prog.xpEarned,
      coinsEarned: prog.coinsEarned,
      rankDelta: prog.rankDelta,
      validatedByServer: Boolean(authResult.validated),
      timestamp: new Date().toISOString(),
    };
    const nextProfile: PlayerProfile = {
      ...prog.updated,
      matchHistory: [entry, ...prog.updated.matchHistory].slice(0, 30),
    };
    commitProfile(nextProfile, 'in_lobby');
    multiplayer.leaveMatch();
    setPreMatchLobby(null);
    setRejoinState(null);
    setMatchResult({
      won: authResult.won,
      placement: authResult.placement,
      totalPlayers: authResult.totalPlayers,
      eliminations: authResult.eliminations,
      damageDealt: authResult.damageDealt,
      survivalSeconds: authResult.survivalSeconds,
      xpEarned: prog.xpEarned,
      coinsEarned: prog.coinsEarned,
      rankDelta: prog.rankDelta,
      validated: Boolean(authResult.validated),
      mode: authResult.mode,
      region: authResult.region,
      scoreboard: authResult.scoreboard,
    });
    setScreen('gameover');
  };

  // Real-time Network Telemetry Subscription & Offline Recovery Sync
  useEffect(() => {
    const unsubTelemetry = multiplayer.subscribeTelemetry((snap) => {
      setNetworkTelemetry(snap);
    });
    const handleOnline = () => {
      setDisruptionDismissed(false);
      void flushPendingFirestoreSync();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      unsubTelemetry();
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // WebSocket Multiplayer Connection
  useEffect(() => {
    multiplayer.connect(profileRef.current, {
      onConnectionChange: (isConn, pMs) => {
        setConnected(isConn);
        setPingMs(pMs);
      },
      onConnectionStatusChange: (status, pMs) => {
        setConnectionStatus(status);
        connectionStatusRef.current = status;
        setPingMs(pMs);
        if (status === 'CONNECTED') {
          setDisruptionDismissed(false);
          void flushPendingFirestoreSync();
        }
      },
      onPartyState: (nextParty) => {
        setParty(nextParty);
        setMode(normalizeGameMode(nextParty.mode));
        if (nextParty.teamSize) {
          setTeamSize(nextParty.teamSize);
        }
      },
      onPresenceUpdate: (list) => {
        setOnlinePlayers(list);
      },
      onPartyInvited: (inv) => {
        setIncomingInvite(inv);
      },
      onPartyChat: (msg) => {
        setPartyChat((prev) => [...prev.slice(-30), msg]);
      },
      onWorldChatHistory: (msgs) => {
        if (msgs.length > 0) setWorldChat(msgs.slice(-30));
      },
      onWorldChat: (msg) => {
        setWorldChat((prev) => [...prev.slice(-30), msg]);
      },
      onMatchmakingStatus: (statusPayload) => {
        matchmakingAckRef.current = true;
        setMatchmakingStatus(statusPayload);
      },
      onPreMatchState: (room) => {
        matchmakingAckRef.current = true;
        setMatchmakingStatus(null);
        const now = Date.now();
        preMatchAnchorRef.current.clientReceivedAtMs = now;
        if (preMatchAnchorRef.current.lastRoomId !== room.roomId) {
          preMatchSequenceTimersRef.current.forEach((id) => window.clearTimeout(id));
          preMatchSequenceTimersRef.current = [];
          preMatchAnchorRef.current = {
            clientReceivedAtMs: now,
            lastPlayedSec: -1,
            lastRoomId: room.roomId,
            boardingStarted: false,
            voyageFinished: false,
          };
          pendingAssignedDeployRef.current = null;
          harborRemotePositionsRef.current.clear();
          setPreMatchBarrierNotice(null);
          setPreMatchBoardingPhase('waiting');
          setPreMatchDisplayCountdown(
            computeServerSyncedCountdown({
              departureAtMs: room.departureAtMs,
              serverTimeMs: room.serverTime,
              clientAnchorMs: now,
              fallbackCountdownSec: room.countdownSec,
              nowMs: now,
            }).remainingSec
          );
        }
        room.players.forEach((p) => {
          if (
            p.uid !== profileRef.current.uid &&
            typeof p.dockX === 'number' &&
            typeof p.dockZ === 'number' &&
            !harborRemotePositionsRef.current.has(p.uid)
          ) {
            harborRemotePositionsRef.current.set(p.uid, {
              x: p.dockX,
              z: p.dockZ,
              yaw: p.dockYaw ?? Math.PI,
              animState: p.animState || 'idle',
            });
          }
        });
        setPreMatchLobby(room);
        setScreen('prematch_lobby');
      },
      onPreMatchPositions: (updates) => {
        for (const u of updates) {
          if (u.uid === profileRef.current.uid) continue;
          harborRemotePositionsRef.current.set(u.uid, {
            x: u.dockX,
            z: u.dockZ,
            yaw: u.dockYaw,
            animState: u.animState,
          });
        }
      },
      onPreMatchCancelled: (reason) => {
        preMatchSequenceTimersRef.current.forEach((id) => window.clearTimeout(id));
        preMatchSequenceTimersRef.current = [];
        pendingAssignedDeployRef.current = null;
        setPreMatchBoardingPhase('waiting');
        setPreMatchLobby(null);
        setAuthNotice(reason);
        setScreen('lobby');
      },
      onMatchAssigned: (payload) => {
        matchAssignedRef.current = true;
        deployLockRef.current = false;
        setIsDeployingMatch(false);
        setMatchmakingError(null);
        setPreMatchLaunchError(null);
        remoteCombatantsRef.current.clear();
        remoteHistoryRef.current.clear();
        pendingCombatEventsRef.current = { fired: [], damage: [], eliminated: [] };
        takenLootIdsRef.current.clear();
        serverSafeZoneRef.current = payload.safeZone || null;
        const initTs = Date.now();
        let localInit: CombatantSnapshot | null = null;
        payload.combatants.forEach((c) => {
          const cid = c.uid ?? c.id;
          if (!cid) return;
          if (cid === profileRef.current.uid) {
            localInit = c;
          } else {
            const stamped = { ...c, id: cid, serverTime: c.serverTime ?? initTs };
            remoteCombatantsRef.current.set(cid, stamped);
            remoteHistoryRef.current.set(cid, [stamped]);
          }
        });
        serverMatchStateRef.current = {
          aliveCount: payload.combatants.length,
          totalCount: payload.combatants.length,
          lastSnapshotTs: initTs,
          serverOffsetMs: 0,
          localSnap: localInit,
        };
        const resolvedMode = normalizeGameMode(payload.mode);
        const resolvedFlight = payload.flightPath || buildLocalFlightPath(payload.seed);
        const resolvedRoomId = payload.roomId || payload.matchId;
        setLocalTeamId(payload.partyId || 'PTY-SOLO');
        setRejoinState(null);
        setMatchmakingStatus(null);
        setActiveMatchId(payload.matchId);
        setActiveRoomId(resolvedRoomId);
        setMode(resolvedMode);
        setTeamSize(payload.teamSize);
        setMatchSeed(payload.seed);
        setFlightPath(resolvedFlight);

        const nextDeployCtx = {
          matchId: payload.matchId,
          roomId: resolvedRoomId,
          mode: resolvedMode,
          teamSize: payload.teamSize,
          seed: payload.seed,
          flightPath: resolvedFlight,
          safeZone: payload.safeZone || null,
        };

        if (screenRef.current === 'prematch_lobby') {
          pendingAssignedDeployRef.current = nextDeployCtx;
          if (preMatchAnchorRef.current.voyageFinished) {
            pendingAssignedDeployRef.current = null;
            setPreMatchLobby(null);
            setPreMatchBoardingPhase('waiting');
            void beginMatchLoadingSequence(nextDeployCtx);
          } else {
            triggerShipBoardingSequence();
          }
          return;
        }

        setPreMatchLobby(null);
        void beginMatchLoadingSequence(nextDeployCtx);
      },
      onMatchRejoin: (payload) => {
        matchAssignedRef.current = true;
        remoteCombatantsRef.current.clear();
        remoteHistoryRef.current.clear();
        pendingCombatEventsRef.current = { fired: [], damage: [], eliminated: [] };
        takenLootIdsRef.current = new Set(payload.takenLootIds || []);
        serverSafeZoneRef.current = payload.safeZone || null;
        const nowTs = Date.now();
        let localSnap: CombatantSnapshot | null = null;
        payload.combatants.forEach((c) => {
          const cid = c.uid ?? c.id;
          if (!cid) return;
          if (cid === profileRef.current.uid) {
            localSnap = c;
          } else {
            const stamped = { ...c, id: cid, serverTime: c.serverTime ?? nowTs };
            remoteCombatantsRef.current.set(cid, stamped);
            remoteHistoryRef.current.set(cid, [stamped]);
          }
        });
        serverMatchStateRef.current = {
          aliveCount: payload.combatants.filter((c) => c.alive !== false).length,
          totalCount: payload.combatants.length,
          lastSnapshotTs: nowTs,
          serverOffsetMs: 0,
          localSnap,
        };
        setLocalTeamId(payload.partyId || 'PTY-SOLO');
        setRejoinState({
          combatants: payload.combatants,
          matchElapsedSec: payload.matchElapsedSec || 0,
          safeZone: payload.safeZone,
        });
        setPreMatchLobby(null);
        setMatchmakingStatus(null);
        setActiveMatchId(payload.matchId);
        setMode(normalizeGameMode(payload.mode));
        setTeamSize(payload.teamSize);
        setMatchSeed(payload.seed);
        setFlightPath(payload.flightPath || buildLocalFlightPath(payload.seed));
        setMatchResult(null);
        setScreen('playing');
      },
      onMatchSnapshot: (snap) => {
        serverSafeZoneRef.current = snap.safeZone;
        const serverOffsetMs = snap.serverTime - Date.now();
        let localSnap: CombatantSnapshot | null = null;
        for (const c of snap.combatants) {
          const cid = c.uid ?? c.id;
          if (!cid) continue;
          const stamped = { ...c, id: cid, serverTime: snap.serverTime };
          if (cid === profileRef.current.uid) {
            localSnap = stamped;
          } else {
            remoteCombatantsRef.current.set(cid, stamped);
            const hist = remoteHistoryRef.current.get(cid) || [];
            hist.push(stamped);
            if (hist.length > 14) hist.shift();
            remoteHistoryRef.current.set(cid, hist);
          }
        }
        serverMatchStateRef.current = {
          aliveCount: snap.aliveCount,
          totalCount: snap.totalCount,
          lastSnapshotTs: Date.now(),
          serverOffsetMs,
          localSnap,
        };
      },
      onMatchDelta: (delta) => {
        if (delta.safeZone) {
          serverSafeZoneRef.current = serverSafeZoneRef.current
            ? { ...serverSafeZoneRef.current, ...delta.safeZone }
            : (delta.safeZone as SafeZoneState);
        }
        const serverOffsetMs = delta.serverTime - Date.now();
        const localUid = profileRef.current.uid;
        const prevLocalSnap = serverMatchStateRef.current?.localSnap ?? null;
        const currentList: CombatantSnapshot[] = Array.from(remoteCombatantsRef.current.values());
        if (prevLocalSnap) {
          currentList.push(prevLocalSnap);
        }

        const mergedList = applyMatchDeltaToCombatants(currentList, delta, localUid);
        const touchedRemoteUids = new Set(
          delta.updatedCombatants.map((p) => p.uid).filter((u) => u && u !== localUid)
        );
        if (delta.removedUids) {
          for (const remUid of delta.removedUids) {
            if (remUid !== localUid) {
              remoteCombatantsRef.current.delete(remUid);
              remoteHistoryRef.current.delete(remUid);
            }
          }
        }

        let nextLocalSnap: CombatantSnapshot | null = prevLocalSnap;
        for (const c of mergedList) {
          const cid = c.uid ?? c.id;
          if (!cid) continue;
          if (cid === localUid) {
            nextLocalSnap = { ...c, id: cid, serverTime: c.serverTime ?? delta.serverTime };
          } else {
            const stamped = { ...c, id: cid, serverTime: c.serverTime ?? delta.serverTime };
            remoteCombatantsRef.current.set(cid, stamped);
            if (touchedRemoteUids.has(cid)) {
              const hist = remoteHistoryRef.current.get(cid) || [];
              hist.push(stamped);
              if (hist.length > 14) hist.shift();
              remoteHistoryRef.current.set(cid, hist);
            }
          }
        }

        serverMatchStateRef.current = {
          aliveCount: delta.aliveCount,
          totalCount: delta.totalCount,
          lastSnapshotTs: Date.now(),
          serverOffsetMs,
          localSnap: nextLocalSnap,
        };
      },
      onRemoteCombatant: (snap) => {
        const cid = snap.uid ?? snap.id;
        if (cid) {
          const stamped = { ...snap, id: cid, serverTime: snap.serverTime ?? Date.now() };
          remoteCombatantsRef.current.set(cid, stamped);
          const hist = remoteHistoryRef.current.get(cid) || [];
          hist.push(stamped);
          if (hist.length > 14) hist.shift();
          remoteHistoryRef.current.set(cid, hist);
        }
      },
      onCombatFired: (ev) => {
        pendingCombatEventsRef.current.fired.push(ev);
      },
      onCombatDamage: (ev) => {
        pendingCombatEventsRef.current.damage.push(ev);
      },
      onCombatEliminated: (ev) => {
        pendingCombatEventsRef.current.eliminated.push(ev);
      },
      onMatchEnded: (authResult) => {
        applyAuthoritativeMatchEnd(authResult);
      },
      onLootTaken: (lootId) => {
        takenLootIdsRef.current.add(lootId);
      },
      onError: (msg) => {
        setAuthNotice(msg);
        if (screenRef.current === 'matchmaking') {
          setMatchmakingError(msg);
        } else if (screenRef.current === 'prematch_lobby') {
          setPreMatchLaunchError(msg);
        }
      },
    });
    return () => multiplayer.disconnect();
  }, [profile.uid]);

  // Keep server synced when profile changes
  useEffect(() => {
    const caps = detectDeviceCapabilities();
    const isLowEnd = Boolean(profile.settings.autoLowEndMode) || caps.recommendedLowEndMode;
    multiplayer.updateNetworkSettings(profile.settings.network, isLowEnd);
    multiplayer.updateProfile(profile);
    audioSys.updateSettings(profile.settings);
  }, [profile]);

  // Lobby & Match Music + Cloud Manifest Sync
  useEffect(() => {
    if (screen === 'playing') {
      audioSys.startMusic('match');
    } else if (screen === 'lobby' || screen === 'prematch_lobby') {
      audioSys.startMusic('lobby');
      void cloudDownloadManager.fetchManifest();
      cloudDownloadManager.triggerAutoDownloadOnLobby();
    } else if (screen === 'paused' || screen === 'gameover' || screen === 'login') {
      audioSys.stopMusic();
    }
  }, [screen]);

  // Escape / P key pause toggle inside match
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen === 'playing' && (e.key === 'Escape' || e.key.toLowerCase() === 'p')) {
        document.exitPointerLock?.();
        setScreen('paused');
      } else if (screen === 'paused' && (e.key === 'Escape' || e.key.toLowerCase() === 'p')) {
        setScreen('playing');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen]);

  // Matchmaking Queue (Indonesia Server only; offline fallback ONLY for Training Ground)
  useEffect(() => {
    if (screen !== 'matchmaking') return;
    let cancelled = false;
    matchAssignedRef.current = false;
    setMatchmakingStatus(null);
    setMatchmakingError(null);
    setMatchmakingSec(0);

    const interval = window.setInterval(() => {
      setMatchmakingSec((s) => s + 1);
    }, 1000);

    let ackWatchdog: number | null = null;
    matchmakingAckRef.current = false;

    const launchQueue = async () => {
      const effectiveTeamSize: TeamSize = mode === 'Training Ground' ? 'Solo' : teamSize;

      if (mode === 'Training Ground') {
        if (multiplayer.isSessionAuthenticated()) {
          multiplayer.startMatchmaking('Training Ground', 'Solo', {
            region: INDONESIA_SERVER_ID,
            botDifficulty: profileRef.current.settings.botDifficulty,
            experienceLevel: normalizeExperienceLevel(profileRef.current.experienceLevel),
          });
          ackWatchdog = window.setTimeout(() => {
            if (cancelled || matchAssignedRef.current) return;
            const seed = Math.floor(Math.random() * 100000);
            const trainingMatchId = `training_${Date.now()}`;
            const fp = buildLocalFlightPath(seed);
            remoteCombatantsRef.current.clear();
            remoteHistoryRef.current.clear();
            serverSafeZoneRef.current = null;
            serverMatchStateRef.current = null;
            takenLootIdsRef.current.clear();
            setRejoinState(null);
            setActiveMatchId(trainingMatchId);
            setActiveRoomId(trainingMatchId);
            setMatchSeed(seed);
            setFlightPath(fp);
            void beginMatchLoadingSequence({
              matchId: trainingMatchId,
              roomId: trainingMatchId,
              mode: 'Training Ground',
              teamSize: 'Solo',
              seed,
              flightPath: fp,
              safeZone: null,
            });
          }, 1500);
          return;
        }

        const seed = Math.floor(Math.random() * 100000);
        const trainingMatchId = `training_${Date.now()}`;
        const fp = buildLocalFlightPath(seed);
        remoteCombatantsRef.current.clear();
        remoteHistoryRef.current.clear();
        serverSafeZoneRef.current = null;
        serverMatchStateRef.current = null;
        takenLootIdsRef.current.clear();
        setRejoinState(null);
        setActiveMatchId(trainingMatchId);
        setActiveRoomId(trainingMatchId);
        setMatchSeed(seed);
        setFlightPath(fp);
        void beginMatchLoadingSequence({
          matchId: trainingMatchId,
          roomId: trainingMatchId,
          mode: 'Training Ground',
          teamSize: 'Solo',
          seed,
          flightPath: fp,
          safeZone: null,
        });
        return;
      }

      // Online Classic / Ranked: verify Indonesia server health + authenticated WS session first
      const health = await multiplayer.checkIndonesiaServerHealth(4500);
      if (cancelled) return;
      if (!health.ok) {
        const msg = health.reason || 'Server Indonesia sedang tidak dapat diakses.';
        deploymentLogger.log('Server Connection', false, msg, { uid: profileRef.current.uid });
        setConnectionStatus('SERVER_UNAVAILABLE');
        setMatchmakingError(msg);
        return;
      }

      const authWait = await multiplayer.waitForAuthenticatedSession(7000);
      if (cancelled) return;
      if (!authWait.ok) {
        const msg = authWait.reason || 'Sesi multiplayer ke server Indonesia belum siap.';
        deploymentLogger.log('Server Connection', false, msg, { uid: profileRef.current.uid });
        setConnectionStatus('SERVER_UNAVAILABLE');
        setMatchmakingError(msg);
        return;
      }

      multiplayer.startMatchmaking(mode, effectiveTeamSize, {
        region: INDONESIA_SERVER_ID,
        botDifficulty: profileRef.current.settings.botDifficulty,
        experienceLevel: normalizeExperienceLevel(profileRef.current.experienceLevel),
      });

      ackWatchdog = window.setTimeout(() => {
        if (cancelled || matchAssignedRef.current || matchmakingAckRef.current) return;
        const msg = 'Server matchmaking Indonesia tidak merespons dalam 12 detik. Silakan coba lagi.';
        deploymentLogger.log('Matchmaking Response', false, msg, { uid: profileRef.current.uid });
        setConnectionStatus('SERVER_UNAVAILABLE');
        setMatchmakingError(msg);
      }, 12_000);
    };

    void launchQueue();

    return () => {
      cancelled = true;
      matchmakingAckRef.current = true;
      window.clearInterval(interval);
      if (ackWatchdog !== null) window.clearTimeout(ackWatchdog);
    };
  }, [screen, mode, teamSize, matchmakingAttemptId]);

  const triggerShipBoardingSequence = () => {
    if (preMatchAnchorRef.current.boardingStarted) return;
    preMatchAnchorRef.current.boardingStarted = true;
    preMatchAnchorRef.current.voyageFinished = false;
    setPreMatchBarrierNotice(null);
    setPreMatchDisplayCountdown(0);
    setPreMatchBoardingPhase('departure');
    audioSys.playShipDepartureHorn();

    const tBoard = window.setTimeout(() => {
      if (screenRef.current !== 'prematch_lobby') return;
      setPreMatchBoardingPhase('boarding');
    }, 700);

    const tDepart = window.setTimeout(() => {
      if (screenRef.current !== 'prematch_lobby') return;
      setPreMatchBoardingPhase('departing');
      audioSys.playShipDepartureHorn();
    }, 2550);

    const tLaunch = window.setTimeout(() => {
      preMatchAnchorRef.current.voyageFinished = true;
      if (screenRef.current !== 'prematch_lobby') return;
      const pendingCtx = pendingAssignedDeployRef.current;
      if (pendingCtx) {
        pendingAssignedDeployRef.current = null;
        setPreMatchLobby(null);
        setPreMatchBoardingPhase('waiting');
        void beginMatchLoadingSequence(pendingCtx);
      } else {
        multiplayer.requestPreMatchSync();
      }
    }, 5250);

    preMatchSequenceTimersRef.current = [tBoard, tDepart, tLaunch];
  };

  // Server-synced 20s Pre-Match Countdown Clock (prevents per-frame resets; syncs late joiners)
  useEffect(() => {
    if (screen !== 'prematch_lobby' || !preMatchLobby) return;
    const syncTick = () => {
      if (preMatchAnchorRef.current.boardingStarted) return;
      const res = computeServerSyncedCountdown({
        departureAtMs: preMatchLobby.departureAtMs,
        serverTimeMs: preMatchLobby.serverTime,
        clientAnchorMs: preMatchAnchorRef.current.clientReceivedAtMs,
        fallbackCountdownSec: preMatchLobby.countdownSec,
      });
      setPreMatchDisplayCountdown(res.remainingSec);
      if (res.remainingSec !== preMatchAnchorRef.current.lastPlayedSec) {
        preMatchAnchorRef.current.lastPlayedSec = res.remainingSec;
        if (res.remainingSec > 0) {
          audioSys.playCountdownTick(res.remainingSec);
        }
      }
      if (res.isDeparture && preMatchBoardingPhaseRef.current === 'waiting') {
        triggerShipBoardingSequence();
      }
    };
    syncTick();
    const timer = window.setInterval(syncTick, 180);
    return () => window.clearInterval(timer);
  }, [
    screen,
    preMatchLobby?.roomId,
    preMatchLobby?.departureAtMs,
    preMatchLobby?.serverTime,
    preMatchLobby?.countdownSec,
  ]);

  // Pre-Match launch watchdog: prevents hanging after ship voyage finishes if match:assigned was delayed
  useEffect(() => {
    if (screen !== 'prematch_lobby' || !preMatchLobby) {
      setPreMatchLaunchError(null);
      return;
    }
    if (preMatchDisplayCountdown > 0 && preMatchLobby.status !== 'launching') {
      setPreMatchLaunchError(null);
      return;
    }
    const syncTimer = window.setTimeout(() => {
      if (!matchAssignedRef.current) {
        multiplayer.requestPreMatchSync();
      }
    }, 4500);
    const failTimer = window.setTimeout(() => {
      if (!matchAssignedRef.current) {
        setPreMatchLaunchError(
          'Server belum mengirimkan penugasan room Bermuda. Klik Sinkronkan Ulang atau Keluar Lobby.'
        );
      }
    }, 10_500);
    return () => {
      window.clearTimeout(syncTimer);
      window.clearTimeout(failTimer);
    };
  }, [screen, preMatchDisplayCountdown, preMatchLobby?.status, preMatchLobby?.roomId]);

  const beginMatchLoadingSequence = async (ctxOverride?: {
    matchId: string;
    roomId?: string;
    mode: GameMode;
    teamSize: TeamSize;
    seed: number;
    flightPath: FlightPath | null;
    safeZone: SafeZoneState | null;
  }) => {
    deployAbortRef.current?.abort();
    const controller = new AbortController();
    deployAbortRef.current = controller;

    const ctx = ctxOverride || deployContextRef.current;
    deployContextRef.current = ctx;

    deployLockRef.current = false;
    setIsDeployingMatch(false);
    setMatchLoadError(null);
    setDeployMountArena(false);
    arenaReadyFlagRef.current = false;
    arenaInitResolverRef.current = null;
    setActiveMatchId(ctx.matchId);
    setActiveRoomId(ctx.roomId || ctx.matchId);
    setMatchTip(LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)]);
    setMatchLoadStage('Validating Session');
    setMatchLoadProgress(8);
    setScreen('match_loading');

    const preloadImage = (src: string, timeoutMs = 1500) =>
      new Promise<void>((resolve) => {
        if (typeof Image === 'undefined') {
          resolve();
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const img = new Image();
        img.onload = done;
        img.onerror = done;
        img.src = src;
        window.setTimeout(done, timeoutMs);
      });

    const result = await runMapDeploymentPipeline({
      uid: profileRef.current.uid,
      matchId: ctx.matchId,
      roomId: ctx.roomId,
      mode: ctx.mode,
      teamSize: ctx.teamSize,
      seed: ctx.seed,
      flightPath: ctx.flightPath,
      safeZone: ctx.safeZone,
      signal: controller.signal,
      logger: deploymentLogger,
      onStageProgress: (_stage, label, progress) => {
        if (!controller.signal.aborted) {
          setMatchLoadStage(label);
          setMatchLoadProgress(progress);
        }
      },
      validateSession: async () => {
        if (ctx.mode === 'Training Ground' && !multiplayer.isSessionAuthenticated()) {
          if (!ctx.matchId.startsWith('training_') && !ctx.matchId.startsWith('TRN-')) {
            return { ok: false, reason: 'ID sesi Training Ground tidak valid.' };
          }
          return { ok: true, roomId: ctx.roomId || ctx.matchId };
        }
        let res = await multiplayer.verifyMatchSession(ctx.matchId, 5500);
        if (!res.ok && !controller.signal.aborted) {
          const authWait = await multiplayer.waitForAuthenticatedSession(3500);
          if (authWait.ok) {
            res = await multiplayer.verifyMatchSession(ctx.matchId, 5500);
          }
        }
        if (res.ok && res.flightPath) {
          ctx.flightPath = res.flightPath;
          setFlightPath(res.flightPath);
        }
        if (res.ok && res.safeZone) {
          ctx.safeZone = res.safeZone;
          serverSafeZoneRef.current = res.safeZone;
        }
        if (res.ok && res.roomId) {
          setActiveRoomId(res.roomId);
        }
        return {
          ok: res.ok,
          roomId: res.roomId || ctx.roomId,
          reason: res.reason,
        };
      },
      loadMapData: async () => validateBermudaMapIntegrity(ctx.seed, ctx.flightPath, ctx.safeZone),
      loadAssets: async () => {
        await Promise.all([
          preloadImage('/src/assets/images/bg_match_map_1796138126903.jpg', 1200),
          preloadImage('/assets/hud/icon_fire.png', 1000),
          preloadImage('/assets/hud/icon_aim.png', 1000),
          Promise.race([
            cloudDownloadManager.fetchManifest().catch(() => null),
            new Promise((r) => setTimeout(r, 900)),
          ]),
          // Allow LobbyScene3D WebGL context cleanup to settle before mounting BattleArena3D
          new Promise((r) => setTimeout(r, 80)),
        ]);
      },
      initializePlayerAndArena: async () => {
        arenaReadyFlagRef.current = false;
        return new Promise<void>((resolve, reject) => {
          arenaInitResolverRef.current = { resolve, reject };
          setDeployMountArena(true);
          if (arenaReadyFlagRef.current) {
            arenaInitResolverRef.current = null;
            resolve();
          }
        });
      },
      syncWithServer: async () => {
        if (ctx.mode === 'Training Ground' && !multiplayer.isSessionAuthenticated()) {
          return { ok: true };
        }
        let syncRes = await multiplayer.confirmMatchClientReady(ctx.matchId, 5500);
        if (!syncRes.ok && !controller.signal.aborted) {
          const authWait = await multiplayer.waitForAuthenticatedSession(3500);
          if (authWait.ok) {
            syncRes = await multiplayer.confirmMatchClientReady(ctx.matchId, 5500);
          }
        }
        return syncRes;
      },
    });

    if (controller.signal.aborted) return;

    if (result.ok) {
      setMatchLoadError(null);
      setMatchResult(null);
      setScreen('playing');
    } else {
      setDeployMountArena(false);
      arenaInitResolverRef.current = null;
      setMatchLoadStage('Deployment Failed');
      setMatchLoadError(
        result.errorMessage || 'Gagal memuat pertandingan Bermuda. Silakan coba lagi.'
      );
    }
  };

  const commitProfile = (next: PlayerProfile, status: 'in_lobby' | 'in_match' = 'in_lobby') => {
    setProfile(next);
    syncProfileToStorage(next, status).catch(console.error);
  };

  const handleLoginGuest = async () => {
    setAuthError('');
    audioSys.unlock();
    loginInProgressRef.current = true;
    try {
      const res = await signInAsGuest();
      if (res.user) {
        const tokenCheck = await verifyBackendAuthToken(res.user);
        if (!tokenCheck.ok) {
          setAuthError(tokenCheck.error || 'Validasi sesi Guest gagal.');
          return;
        }
        const loaded = await loadOrCreateFirestoreProfile(res.user);
        await enterMainLobbyWithProfile(loaded, 'Membuat akun Guest & memeriksa resource...');
      } else if (res.localFallbackProfile) {
        if (res.notice) setAuthNotice(res.notice);
        await enterMainLobbyWithProfile(
          res.localFallbackProfile,
          'Menyiapkan profil Guest lokal & memeriksa resource...'
        );
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      loginInProgressRef.current = false;
    }
  };

  const handleLoginGoogle = async () => {
    setAuthError('');
    audioSys.unlock();
    loginInProgressRef.current = true;
    try {
      const user = await signInWithGoogleAccount();
      if (user) {
        const tokenCheck = await verifyBackendAuthToken(user);
        if (!tokenCheck.ok) {
          setAuthError(tokenCheck.error || 'Token Google tidak valid.');
          return;
        }
        const loaded = await loadOrCreateFirestoreProfile(user);
        setAuthNotice(`Login Google berhasil: ${loaded.nickname}`);
        await enterMainLobbyWithProfile(loaded, 'Memverifikasi akun Google & memuat Main Lobby...');
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      loginInProgressRef.current = false;
    }
  };

  const handleLoginFacebook = async () => {
    setAuthError('');
    audioSys.unlock();
    loginInProgressRef.current = true;
    try {
      const user = await signInWithFacebookAccount();
      if (user) {
        const tokenCheck = await verifyBackendAuthToken(user);
        if (!tokenCheck.ok) {
          setAuthError(tokenCheck.error || 'Token Facebook tidak valid.');
          return;
        }
        const loaded = await loadOrCreateFirestoreProfile(user);
        setAuthNotice(`Login Facebook berhasil: ${loaded.nickname}`);
        await enterMainLobbyWithProfile(loaded, 'Memverifikasi akun Facebook & memuat Main Lobby...');
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      loginInProgressRef.current = false;
    }
  };

  const handleLoginVk = async () => {
    setAuthError('');
    audioSys.unlock();
    loginInProgressRef.current = true;
    try {
      const loaded = await signInWithCustomOAuthPopup('vk');
      setAuthNotice(`Login VK berhasil: ${loaded.nickname}`);
      await enterMainLobbyWithProfile(loaded, 'Memverifikasi akun VK & memuat Main Lobby...');
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      loginInProgressRef.current = false;
    }
  };

  const handleLoginX = async () => {
    setAuthError('');
    audioSys.unlock();
    loginInProgressRef.current = true;
    try {
      const loaded = await signInWithCustomOAuthPopup('x');
      setAuthNotice(`Login X berhasil: ${loaded.nickname}`);
      await enterMainLobbyWithProfile(loaded, 'Memverifikasi akun X & memuat Main Lobby...');
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      loginInProgressRef.current = false;
    }
  };

  const handleUpgradeProvider = async (provider: 'google' | 'facebook') => {
    setAuthError('');
    try {
      const res = await upgradeGuestWithProvider(provider);
      if (res.user) {
        const tokenCheck = await verifyBackendAuthToken(res.user);
        if (!tokenCheck.ok) {
          setAuthNotice(tokenCheck.error || 'Verifikasi token provider gagal.');
          return;
        }
        const loaded = await loadOrCreateFirestoreProfile(res.user);
        setProfile(loaded);
        setPersistedSessionFlag(true);
        setAuthNotice(
          res.linked
            ? `Akun Guest berhasil di-upgrade ke ${provider === 'google' ? 'Google' : 'Facebook'}!`
            : `Berhasil masuk dengan akun ${provider === 'google' ? 'Google' : 'Facebook'}.`
        );
      }
    } catch (err) {
      setAuthNotice(formatAuthError(err));
    }
  };

  const handleLogout = async () => {
    setPersistedSessionFlag(false);
    try {
      await signOutAccount();
    } catch (err) {
      console.error('Sign out error:', err);
    }
    multiplayer.disconnect();
    const guest = loadLocalGuestProfile();
    setProfile(guest);
    setAuthNotice('');
    setAuthError('');
    setScreen('login');
  };

  const handleEquipCatalogItem = (item: CatalogItem) => {
    const eq = { ...profile.equipped };
    if (item.slot === 'character' && item.characterId) eq.characterId = item.characterId;
    if (item.slot === 'top') eq.topId = item.id;
    if (item.slot === 'pants') eq.pantsId = item.id;
    if (item.slot === 'shoes') eq.shoesId = item.id;
    if (item.slot === 'hat') eq.hatId = item.id;
    if (item.slot === 'weaponSkin') eq.weaponSkinId = item.id;
    if (item.slot === 'emote') eq.emoteId = item.id;
    if (item.slot === 'backpack') eq.backpackId = item.id;
    if (item.slot === 'parachute') eq.parachuteId = item.id;
    if (item.slot === 'vehicle') eq.vehicleId = item.id;
    if (item.slot === 'pet') eq.petId = item.id;
    setCharPulse((p) => p + 1);
    commitProfile({ ...profile, equipped: eq });
  };

  const triggerEmotePreview = () => {
    audioSys.unlock();
    audioSys.playUiClick(1.22);
    setEmotePulse((p) => p + 1);
  };

  const handleValidateAndStartMatch = () => {
    if (deployLockRef.current || screen === 'matchmaking' || screen === 'match_loading') {
      return;
    }
    deployLockRef.current = true;
    setIsDeployingMatch(true);
    audioSys.unlock();

    const releaseDeployLock = () => {
      deployLockRef.current = false;
      setIsDeployingMatch(false);
    };

    const effectiveTeamSize: TeamSize = mode === 'Training Ground' ? 'Solo' : teamSize;
    const maxCap = mode === 'Training Ground' ? 4 : getTeamSizeMaxMembers(effectiveTeamSize);

    if (party.members.length > 1 && party.leaderUid !== profile.uid) {
      setAuthNotice('Hanya pemimpin party yang bisa menekan tombol MULAI.');
      releaseDeployLock();
      return;
    }
    if (party.members.length > maxCap) {
      setAuthNotice(`Party berisi ${party.members.length} pemain; batas ${effectiveTeamSize} adalah ${maxCap}.`);
      releaseDeployLock();
      return;
    }
    const unready = party.members.find((m) => !m.isLeader && !m.ready);
    if (unready) {
      setAuthNotice(`Menunggu ${unready.nickname} menekan tombol SIAP sebelum masuk matchmaking.`);
      releaseDeployLock();
      return;
    }

    if (mode !== 'Training Ground' && !multiplayer.isConnected()) {
      multiplayer.retryConnect();
    }

    audioSys.playUiClick(1.25);
    setWorldChatOpen(false);
    setMatchmakingError(null);
    setMatchmakingAttemptId((id) => id + 1);
    setScreen('matchmaking');
    window.setTimeout(releaseDeployLock, 350);
  };

  const handleMatchEnd = async (res: {
    won: boolean;
    placement: number;
    totalPlayers: number;
    eliminations: number;
    damageDealt: number;
    survivalSeconds: number;
  }) => {
    document.exitPointerLock?.();
    const effectiveTeamSize: TeamSize = mode === 'Training Ground' ? 'Solo' : teamSize;
    const validated = await multiplayer.validateMatchResult({
      matchId: activeMatchId,
      profile,
      mode,
      teamSize: effectiveTeamSize,
      ...res,
    });

    const prog = applyMatchProgression(
      profile,
      { ...res, mode, teamSize: effectiveTeamSize },
      validated || undefined
    );
    const entry = {
      id: `m_${Date.now()}`,
      mode,
      teamSize: effectiveTeamSize,
      ...res,
      xpEarned: prog.xpEarned,
      coinsEarned: prog.coinsEarned,
      rankDelta: prog.rankDelta,
      validatedByServer: Boolean(validated?.validated),
      timestamp: new Date().toISOString(),
    };
    const nextProfile: PlayerProfile = {
      ...prog.updated,
      matchHistory: [entry, ...prog.updated.matchHistory].slice(0, 30),
    };
    commitProfile(nextProfile, 'in_lobby');
    multiplayer.leaveMatch();
    setMatchResult({
      ...res,
      xpEarned: prog.xpEarned,
      coinsEarned: prog.coinsEarned,
      rankDelta: prog.rankDelta,
      validated: Boolean(validated?.validated),
      mode,
      region: INDONESIA_SERVER_ID,
    });
    setScreen('gameover');
  };

  const isInLobbyFamily =
    screen === 'lobby' ||
    screen === 'character' ||
    screen === 'shop' ||
    screen === 'vault' ||
    screen === 'pet' ||
    screen === 'weapons' ||
    screen === 'events' ||
    screen === 'lucky_royale' ||
    screen === 'cloud_download' ||
    screen === 'season_pass' ||
    screen === 'leaderboard' ||
    screen === 'friends' ||
    screen === 'profile' ||
    screen === 'mail' ||
    screen === 'settings' ||
    screen === 'matchmaking' ||
    screen === 'prematch_lobby';

  const isInBattleFamily = screen === 'playing' || screen === 'paused' || screen === 'gameover';
  const shouldMountBattleArena = isInBattleFamily || (screen === 'match_loading' && deployMountArena);

  const lobbyStageMembers: PartyMember[] =
    screen === 'prematch_lobby' && preMatchLobby
      ? [
          ...preMatchLobby.players.filter((p) => p.uid === profile.uid),
          ...preMatchLobby.players.filter((p) => p.uid !== profile.uid),
        ]
          .slice(0, 4)
          .map((p, idx) => ({
            uid: p.uid,
            nickname: p.nickname,
            level: p.level,
            characterId: p.characterId,
            ready: p.ready,
            isLeader: idx === 0,
            pingMs: p.pingMs,
          }))
      : party.members;

  const claimableMissionsCount = MISSIONS_CATALOG.filter((m) => {
    if (profile.claimedAchievements.includes(m.id)) return false;
    const val =
      m.metric === 'ownedCount' ? profile.ownedItems.length : profile[m.metric];
    return val >= m.target;
  }).length;

  const claimableAchievementsCount = ACHIEVEMENTS.filter(
    (a) => !profile.claimedAchievements.includes(a.id) && profile[a.metric] >= a.target
  ).length;

  return (
    <div className="relative w-full h-full bg-[#050505] overflow-hidden">
      {/* 1. Boot Startup & Real Loading Screen (Stages 1-3) */}
      {screen === 'boot' && (
        <BootLoadingScreen
          stage={bootStage}
          progress={bootProgress}
          statusLabel={bootStatus}
          offlineNotice={bootOfflineNotice}
          onRetryConnection={() => setBootRunId((id) => id + 1)}
          onContinueOfflineGuest={() => {
            void handleLoginGuest();
          }}
        />
      )}

      {/* 1b. Landscape Account Selection Screen (Stage 4) */}
      {screen === 'login' && (
        <LoginScreen
          onLoginGuest={handleLoginGuest}
          onLoginGoogle={handleLoginGoogle}
          onLoginFacebook={handleLoginFacebook}
          onLoginVk={handleLoginVk}
          onLoginX={handleLoginX}
          authError={authError}
          initialLanguage={profile.settings.language}
          onLanguageChange={(language) => {
            setProfile((prev) => ({
              ...prev,
              settings: { ...prev.settings, language },
            }));
          }}
          offlineNotice={
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'Mode offline terdeteksi. Gunakan Guest untuk bermain offline.'
              : ''
          }
        />
      )}

      {/* 1b2. First-Time Player Experience Selection & Tutorial */}
      {screen === 'onboarding' && (
        <OnboardingFlow
          initialNickname={profile.nickname}
          initialExperience={normalizeExperienceLevel(profile.experienceLevel)}
          reconfigureMode={onboardingReconfigure}
          onCancelReconfigure={
            onboardingReconfigure
              ? () => {
                  setOnboardingReconfigure(false);
                  setScreen('settings');
                }
              : undefined
          }
          onComplete={({ nickname, experienceLevel, botDifficulty }) => {
            const nextProfile: PlayerProfile = {
              ...profile,
              nickname,
              experienceLevel,
              onboardingCompleted: true,
              settings: {
                ...profile.settings,
                serverRegion: INDONESIA_SERVER_ID,
                botDifficulty: botDifficulty || getBotDifficultyForExperience(experienceLevel),
              },
            };
            commitProfile(nextProfile, 'in_lobby');
            setAuthNotice(
              `Pengalaman ${experienceLevel.toUpperCase()} aktif · ${nextProfile.settings.botDifficulty} AI Bot · SERVER: INDONESIA 🇮🇩`
            );
            if (onboardingReconfigure) {
              setOnboardingReconfigure(false);
              setScreen('lobby');
            } else {
              void enterMainLobbyWithProfile(
                nextProfile,
                'Menyimpan pilihan pengalaman & memasuki Main Lobby...'
              );
            }
          }}
        />
      )}

      {/* 1c. Entering Main Lobby Transition (Stage 5) */}
      {screen === 'entering_lobby' && (
        <LobbyTransitionScreen profile={profile} statusText={lobbyTransitionText} />
      )}

      {/* 2. Match Loading Screen B */}
      {screen === 'match_loading' && (
        <MatchLoadingScreen
          progress={matchLoadProgress}
          stageLabel={matchLoadStage}
          tip={matchTip}
          mode={mode}
          teamSize={mode === 'Training Ground' ? 'Solo' : teamSize}
          matchId={activeMatchId}
          roomId={activeRoomId}
          errorMessage={matchLoadError}
          onRetry={() => {
            void beginMatchLoadingSequence();
          }}
          onCancel={() => {
            deployAbortRef.current?.abort();
            setDeployMountArena(false);
            setMatchLoadError(null);
            arenaInitResolverRef.current = null;
            multiplayer.leaveMatch();
            setScreen('lobby');
          }}
        />
      )}

      {/* 3. Persistent 3D Sakura Lobby Stage (not rendered during Harbor Pre-Match Lobby) */}
      {isInLobbyFamily &&
        screen !== 'prematch_lobby' &&
        screen !== 'lucky_royale' &&
        screen !== 'cloud_download' && (
        <LobbyScene3D
          equipped={profile.equipped}
          partyMembers={lobbyStageMembers}
          localUid={profile.uid}
          settings={profile.settings}
          previewWeaponId={profile.equipped.lobbyWeaponId || 'sakura_katana'}
          triggerActionPulse={charPulse}
          emotePulse={emotePulse}
          resetCameraPulse={resetCamPulse}
          onCharacterTap={() => audioSys.playUiClick(1.1)}
          onSlotProjections={setSlotProjections}
        />
      )}

      {/* 3b. Harbor Pre-Match 3D Lobby & Ship Boarding */}
      {screen === 'prematch_lobby' && preMatchLobby && (
        <HarborPreMatchScene3D
          room={preMatchLobby}
          localUid={profile.uid}
          equipped={profile.equipped}
          settings={profile.settings}
          boardingPhase={preMatchBoardingPhase}
          remotePositionsRef={harborRemotePositionsRef}
          moveJoyRef={harborJoyRef}
          sprintRef={harborSprintRef}
          onLocalMove={(x, z, yaw, animState) => {
            multiplayer.sendPreMatchMove(x, z, yaw, animState);
          }}
          onBarrierBlocked={() => {
            setPreMatchBarrierNotice(
              'Kapal belum berangkat — tunggu countdown selesai sebelum naik ke kapal!'
            );
            window.setTimeout(() => {
              setPreMatchBarrierNotice((cur) =>
                cur === 'Kapal belum berangkat — tunggu countdown selesai sebelum naik ke kapal!'
                  ? null
                  : cur
              );
            }, 2400);
          }}
        />
      )}

      {/* Auth / Upgrade Notice Toast */}
      {authNotice && isInLobbyFamily && screen !== 'prematch_lobby' && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 bg-[#150d26] border border-pink-400 px-4 py-2 text-xs text-pink-100 flex items-center gap-3 shadow-lg">
          <span>{authNotice}</span>
          <button
            type="button"
            onClick={() => setAuthNotice('')}
            className="text-slate-400 hover:text-white font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Network Disruption / Recovery Banner */}
      {networkTelemetry.serverDisruptionNotice &&
        !disruptionDismissed &&
        (networkTelemetry.status === 'RECONNECTING' ||
          networkTelemetry.status === 'CONNECTION_LOST' ||
          networkTelemetry.status === 'SERVER_UNAVAILABLE') &&
        screen !== 'boot' &&
        screen !== 'login' && (
          <div
            data-testid="app-network-disruption-banner"
            className="fixed top-2 left-1/2 -translate-x-1/2 z-50 bg-[#1a0d12]/95 border border-red-500/80 px-3.5 py-2 text-[11px] text-red-100 flex items-center gap-2.5 shadow-xl max-w-[92vw]"
          >
            <span className="w-2 h-2 rounded-full bg-red-500 shrink-0 animate-pulse" />
            <span className="truncate">{networkTelemetry.serverDisruptionNotice}</span>
            <button
              type="button"
              onClick={() => multiplayer.retryConnect()}
              className="px-2 py-0.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] shrink-0"
            >
              Reconnect
            </button>
            <button
              type="button"
              onClick={() => setDisruptionDismissed(true)}
              aria-label="Tutup peringatan koneksi"
              className="text-slate-400 hover:text-white font-bold shrink-0"
            >
              ✕
            </button>
          </div>
        )}

      {/* 4. Main Lobby HUD */}
      {screen === 'lobby' && (
        <LobbyHud
          profile={profile}
          party={party}
          mode={mode}
          teamSize={teamSize}
          pingMs={pingMs}
          connected={connected}
          connectionStatus={connectionStatus}
          telemetry={networkTelemetry}
          onOpenNetworkMonitor={() => setNetworkMonitorOpen(true)}
          unreadMailCount={mails.filter((m) => !m.claimed).length}
          pendingInvitesCount={friendRequests.length}
          claimableMissionsCount={claimableMissionsCount}
          claimableAchievementsCount={claimableAchievementsCount}
          incomingPartyInvite={incomingInvite}
          slotProjections={slotProjections}
          latestWorldMessage={worldChat[worldChat.length - 1] || null}
          onNavigate={(s) => {
            audioSys.unlock();
            audioSys.playUiClick();
            setWorldChatOpen(false);
            if (s === 'profile') setProfileFocus('overview');
            setScreen(s);
          }}
          onOpenEventsTab={(tab) => {
            audioSys.unlock();
            audioSys.playUiClick();
            setWorldChatOpen(false);
            setEventsTab(tab);
            setScreen('events');
          }}
          onOpenAchievements={() => {
            audioSys.unlock();
            audioSys.playUiClick();
            setWorldChatOpen(false);
            setProfileFocus('achievements');
            setScreen('profile');
          }}
          onOpenWorldChat={() => {
            audioSys.unlock();
            audioSys.playUiClick();
            setWorldChatOpen((o) => !o);
          }}
          onOpenCurrencyInfo={(curr) => {
            audioSys.unlock();
            audioSys.playUiClick();
            setCurrencyModal(curr);
          }}
          onTriggerEmote={triggerEmotePreview}
          onResetCamera={() => {
            audioSys.playUiClick();
            setResetCamPulse((p) => p + 1);
          }}
          onChangeMode={(m) => {
            audioSys.playUiClick();
            setMode(m);
            setParty((prev) => ({ ...prev, mode: m }));
            multiplayer.setPartyMode(m, undefined);
          }}
          onChangeTeamSize={(ts) => {
            audioSys.playUiClick();
            const cap = getTeamSizeMaxMembers(ts);
            if (party.members.length > cap) {
              setAuthNotice(`Party memiliki ${party.members.length} pemain; maksimum ${ts} adalah ${cap}.`);
              return;
            }
            setTeamSize(ts);
            setParty((prev) => ({ ...prev, teamSize: ts }));
            multiplayer.setPartyMode(undefined, ts);
          }}
          onStartMatch={handleValidateAndStartMatch}
          isDeploying={isDeployingMatch}
          onToggleReady={() => {
            const me = party.members.find((m) => m.uid === profile.uid);
            multiplayer.setReady(!(me?.ready ?? false));
          }}
          onToggleVoice={() => {
            const me = party.members.find((m) => m.uid === profile.uid);
            multiplayer.setVoiceActive(!(me?.voiceActive ?? false));
          }}
          onKickMember={(uid) => multiplayer.kickMember(uid)}
          onAcceptPartyInvite={(inv) => {
            multiplayer.joinParty(inv.partyId);
            setIncomingInvite(null);
          }}
          onRejectPartyInvite={() => setIncomingInvite(null)}
          onLinkGoogle={() => handleUpgradeProvider('google')}
          onLinkFacebook={() => handleUpgradeProvider('facebook')}
        />
      )}

      {/* World Chat Slide-Over Drawer */}
      {screen === 'lobby' && worldChatOpen && (
        <WorldChatDrawer
          worldMessages={worldChat}
          partyMessages={partyChat}
          onSendWorld={(text) => {
            if (connected) {
              multiplayer.sendWorldChat(text);
            } else {
              setWorldChat((prev) => [
                ...prev.slice(-30),
                {
                  id: `local_w_${Date.now()}`,
                  senderUid: profile.uid,
                  senderNickname: profile.nickname,
                  rankTier: profile.rankTier,
                  text,
                  ts: Date.now(),
                },
              ]);
            }
          }}
          onSendParty={(text) => multiplayer.sendPartyChat(text)}
          onClose={() => setWorldChatOpen(false)}
        />
      )}

      {/* Currency Supply Info Modal (opened by + button next to Gold/Diamond) */}
      {screen === 'lobby' && currencyModal && (
        <div className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#130d24] border border-pink-500/60 max-w-sm w-full p-5 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">
              {currencyModal === 'coins' ? 'Tambah Gold Coins' : 'Tambah Diamonds'}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              {currencyModal === 'coins'
                ? 'Dapatkan Gold Coins secara langsung dengan menyelesaikan Misi Harian Sakura, bermain Classic/Ranked di Bermuda, atau klaim Mail & Achievements.'
                : 'Dapatkan Diamonds gratis dari hadiah Season 1 Pass, klaim Misi Sakura, Achievements, atau kotak suplai Mail.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setCurrencyModal(null);
                  setEventsTab('missions');
                  setScreen('events');
                }}
                className="flex-1 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold"
              >
                Buka Missions
              </button>
              <button
                type="button"
                onClick={() => {
                  setCurrencyModal(null);
                  setScreen('season_pass');
                }}
                className="flex-1 py-2 bg-pink-500 hover:bg-pink-400 text-white text-xs font-bold"
              >
                Season Pass
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCurrencyModal(null)}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-semibold"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* 5. Lobby Sub-Screens */}
      {screen === 'season_pass' && (
        <SeasonPassPanel
          profile={profile}
          onUpdateProfile={(updated) => commitProfile(updated)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'leaderboard' && (
        <LeaderboardPanel
          profile={profile}
          onSeasonReset={(updated) => {
            commitProfile(updated);
            setAuthNotice(`Season Reset selesai! Rank baru: ${updated.rankTier} (${updated.rankPoints} RP)`);
          }}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'character' && (
        <CharacterPanel
          profile={profile}
          onEquipCharacter={(charId) => {
            setCharPulse((p) => p + 1);
            commitProfile({
              ...profile,
              equipped: { ...profile.equipped, characterId: charId },
            });
          }}
          onUnlockItem={(item, curr) => {
            const cost = curr === 'coins' ? item.priceCoins ?? 0 : item.priceDiamonds ?? 0;
            if (curr === 'coins' && profile.coins < cost) return;
            if (curr === 'diamonds' && profile.diamonds < cost) return;
            setCharPulse((p) => p + 1);
            commitProfile({
              ...profile,
              coins: curr === 'coins' ? profile.coins - cost : profile.coins,
              diamonds: curr === 'diamonds' ? profile.diamonds - cost : profile.diamonds,
              ownedItems: [...profile.ownedItems, item.id],
              equipped: { ...profile.equipped, characterId: item.characterId || item.id },
            });
          }}
          onTriggerEmote={triggerEmotePreview}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'shop' && (
        <ShopPanel
          profile={profile}
          onPurchase={(updated) => commitProfile(updated)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'vault' && (
        <VaultPanel
          profile={profile}
          onEquipItem={handleEquipCatalogItem}
          onTriggerEmote={triggerEmotePreview}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'pet' && (
        <PetPanel
          profile={profile}
          onUpdateProfile={(updated) => commitProfile(updated)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'weapons' && (
        <WeaponsArmoryPanel
          profile={profile}
          onUpdateProfile={(updated) => commitProfile(updated)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'events' && (
        <EventsMissionsPanel
          profile={profile}
          initialTab={eventsTab}
          onUpdateProfile={(updated) => commitProfile(updated)}
          onNavigate={(target) => setScreen(target)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'lucky_royale' && (
        <LuckyRoyalePanel
          profile={profile}
          onUpdateProfile={(updated) => {
            setCharPulse((p) => p + 1);
            commitProfile(updated);
          }}
          onNavigate={(s) => setScreen(s)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'cloud_download' && (
        <CloudDownloadPanel onClose={() => setScreen('lobby')} />
      )}

      {screen === 'friends' && (
        <FriendsPanel
          profile={profile}
          party={party}
          onlinePlayers={onlinePlayers}
          friendRequests={friendRequests}
          friendsList={friendsList}
          partyChat={partyChat}
          onSearchPlayers={searchPlayersByCodeOrName}
          onSendFriendRequest={async (target) => {
            await sendFriendRequestDoc(profile, target);
          }}
          onRespondFriendRequest={async (req, decision) => {
            await respondFriendRequestDoc(req, decision);
            if (decision === 'accepted') {
              setFriendsList((prev) => [
                ...prev,
                {
                  uid: req.fromUid,
                  playerCode: 'FRIEND',
                  nickname: req.fromNickname,
                  level: 1,
                  status: 'online',
                  characterId: 'char_kael',
                  rankTier: 'Bronze',
                },
              ]);
            }
          }}
          onInviteToParty={(uid) => multiplayer.inviteToParty(uid)}
          onJoinPartyCode={(pid) => multiplayer.joinParty(pid)}
          onCreateParty={() => multiplayer.createParty()}
          onKickMember={(uid) => multiplayer.kickMember(uid)}
          onSendPartyChat={(txt) => multiplayer.sendPartyChat(txt)}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'profile' && (
        <ProfilePanel
          profile={profile}
          highlightSection={profileFocus}
          onUpdateNickname={(nick) => commitProfile({ ...profile, nickname: nick })}
          onClaimAchievement={(achId) => {
            const def = ACHIEVEMENTS.find((a) => a.id === achId);
            if (!def || profile.claimedAchievements.includes(achId)) return;
            audioSys.playVictory();
            commitProfile({
              ...profile,
              coins: profile.coins + def.rewardCoins,
              diamonds: profile.diamonds + def.rewardDiamonds,
              claimedAchievements: [...profile.claimedAchievements, achId],
            });
          }}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'mail' && (
        <MailPanel
          mails={mails}
          onClaimMail={async (mail) => {
            if (mail.claimed) return;
            audioSys.playVictory();
            if (auth.currentUser && mail.id !== 'local_welcome') {
              await claimMailRewardDoc(mail.id);
            } else {
              setMails((prev) => prev.map((m) => (m.id === mail.id ? { ...m, claimed: true } : m)));
            }
            commitProfile({
              ...profile,
              coins: profile.coins + mail.rewardCoins,
              diamonds: profile.diamonds + mail.rewardDiamonds,
            });
          }}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'settings' && (
        <SettingsPanel
          profile={profile}
          telemetry={networkTelemetry}
          onUpdateSettings={(nextSettings: PlayerSettings) => {
            try {
              localStorage.setItem('last_survivor_perf_calibrated_v1', '1');
            } catch {
              // ignore storage errors
            }
            commitProfile({ ...profile, settings: nextSettings });
          }}
          onUpdateHudLayout={(nextLayout: HudLayoutConfig) => {
            commitProfile({ ...profile, hudLayout: nextLayout });
          }}
          onOpenOnboarding={() => {
            setOnboardingReconfigure(true);
            setScreen('onboarding');
          }}
          onRunNetworkDiagnostics={() => multiplayer.runNetworkDiagnostics()}
          onReconnectNetwork={() => multiplayer.retryConnect()}
          onOpenNetworkMonitor={() => setNetworkMonitorOpen(true)}
          onLinkGoogle={() => handleUpgradeProvider('google')}
          onLinkFacebook={() => handleUpgradeProvider('facebook')}
          onLogout={handleLogout}
          onClose={() => setScreen('lobby')}
        />
      )}

      {screen === 'matchmaking' && (
        <MatchmakingModal
          mode={mode}
          teamSize={teamSize}
          pingMs={pingMs}
          elapsedSec={matchmakingSec}
          statusPayload={matchmakingStatus}
          connectionStatus={connectionStatus}
          errorMessage={matchmakingError}
          nextRetryInMs={networkTelemetry.nextRetryInMs}
          onRetry={() => {
            setMatchmakingError(null);
            setMatchmakingStatus(null);
            setMatchmakingSec(0);
            if (!multiplayer.isConnected()) {
              multiplayer.retryConnect();
            }
            setMatchmakingAttemptId((id) => id + 1);
          }}
          onLaunchTraining={() => {
            multiplayer.cancelMatchmaking();
            setMode('Training Ground');
            setMatchmakingError(null);
            setMatchmakingStatus(null);
            setMatchmakingSec(0);
            setMatchmakingAttemptId((id) => id + 1);
          }}
          onCancel={() => {
            multiplayer.cancelMatchmaking();
            setMatchmakingError(null);
            setMatchmakingStatus(null);
            setScreen('lobby');
          }}
        />
      )}

      {screen === 'prematch_lobby' && preMatchLobby && (
        <PreMatchLobbyModal
          room={preMatchLobby}
          localUid={profile.uid}
          displayCountdownSec={preMatchDisplayCountdown}
          boardingPhase={preMatchBoardingPhase}
          barrierNotice={preMatchBarrierNotice}
          launchError={preMatchLaunchError}
          moveJoyRef={harborJoyRef}
          sprintRef={harborSprintRef}
          onRetrySync={() => {
            setPreMatchLaunchError(null);
            multiplayer.requestPreMatchSync();
          }}
          onToggleReady={(ready) => multiplayer.setPreMatchReady(ready)}
          onLeave={() => {
            preMatchSequenceTimersRef.current.forEach((id) => window.clearTimeout(id));
            preMatchSequenceTimersRef.current = [];
            pendingAssignedDeployRef.current = null;
            setPreMatchBoardingPhase('waiting');
            setPreMatchBarrierNotice(null);
            setPreMatchLaunchError(null);
            multiplayer.leavePreMatchLobby();
            setPreMatchLobby(null);
            setScreen('lobby');
          }}
        />
      )}

      {/* 6. Active 3D Battle Royale Simulation & Touch HUD */}
      {shouldMountBattleArena && (
        <>
          <BattleArena3D
            profile={profile}
            mode={mode}
            teamSize={mode === 'Training Ground' ? 'Solo' : teamSize}
            matchSeed={matchSeed}
            flightPath={flightPath}
            partyMembers={party.members}
            localTeamId={localTeamId}
            paused={screen !== 'playing' || hudEditorOpen}
            controlBridgeRef={controlBridgeRef}
            remoteCombatantsRef={remoteCombatantsRef}
            remoteHistoryRef={remoteHistoryRef}
            serverSafeZoneRef={serverSafeZoneRef}
            serverMatchStateRef={serverMatchStateRef}
            connectionStatusRef={connectionStatusRef}
            pendingCombatEventsRef={pendingCombatEventsRef}
            takenLootIdsRef={takenLootIdsRef}
            initialRejoinState={rejoinState}
            onHudUpdate={setHudSnapshot}
            onArenaReady={() => {
              arenaReadyFlagRef.current = true;
              if (arenaInitResolverRef.current) {
                const { resolve } = arenaInitResolverRef.current;
                arenaInitResolverRef.current = null;
                resolve();
              }
            }}
            onArenaError={(msg) => {
              arenaReadyFlagRef.current = false;
              if (arenaInitResolverRef.current) {
                const { reject } = arenaInitResolverRef.current;
                arenaInitResolverRef.current = null;
                reject(new Error(msg));
              }
            }}
            onMatchEnd={handleMatchEnd}
          />
          {screen === 'playing' && !hudEditorOpen && (
            <TouchHudOverlay
              hud={hudSnapshot}
              mode={mode}
              nickname={profile.nickname}
              hudLayout={profile.hudLayout}
              settings={profile.settings}
              telemetry={networkTelemetry}
              controlBridgeRef={controlBridgeRef}
              muted={muted}
              voiceActive={matchVoiceActive}
              teamChatMessages={partyChat}
              onToggleMute={() => {
                const next = !muted;
                setMuted(next);
                audioSys.setMuted(next);
              }}
              onToggleVoice={() => {
                const next = !matchVoiceActive;
                setMatchVoiceActive(next);
                multiplayer.setVoiceActive(next);
              }}
              onSendTeamChat={(text) => {
                if (connected) {
                  multiplayer.sendPartyChat(text);
                } else {
                  setPartyChat((prev) => [
                    ...prev.slice(-25),
                    {
                      id: `local_p_${Date.now()}`,
                      senderUid: profile.uid,
                      senderNickname: profile.nickname,
                      text,
                      ts: Date.now(),
                    },
                  ]);
                }
              }}
              onPause={() => {
                document.exitPointerLock?.();
                setScreen('paused');
              }}
              onOpenHudEditor={() => {
                document.exitPointerLock?.();
                setHudEditorOpen(true);
              }}
              onToggleNetworkMonitor={() => setNetworkMonitorOpen((o) => !o)}
            />
          )}
          {hudEditorOpen && (
            <HudEditorModal
              initialLayout={profile.hudLayout}
              onSave={(nextLayout) => commitProfile({ ...profile, hudLayout: nextLayout })}
              onClose={() => setHudEditorOpen(false)}
            />
          )}
        </>
      )}

      {screen === 'paused' && !hudEditorOpen && (
        <PauseModal
          settings={profile.settings}
          telemetry={networkTelemetry}
          onUpdateSettings={(nextSettings) => commitProfile({ ...profile, settings: nextSettings })}
          onOpenNetworkMonitor={() => setNetworkMonitorOpen(true)}
          onResume={() => setScreen('playing')}
          onCustomizeHud={() => setHudEditorOpen(true)}
          onLeave={() => {
            setHudEditorOpen(false);
            multiplayer.leaveMatch();
            setScreen('lobby');
          }}
        />
      )}

      {screen === 'gameover' && matchResult && (
        <MatchResultModal
          result={matchResult}
          onReturnLobby={() => setScreen('lobby')}
          onPlayAgain={handleValidateAndStartMatch}
        />
      )}

      {/* Real-Time Network Monitoring Overlay (when toggled in Network Settings) */}
      {profile.settings.network?.showMonitoringOverlay &&
        !networkMonitorOpen &&
        (screen === 'lobby' || screen === 'playing') && (
          <NetworkMonitorPanel
            telemetry={networkTelemetry}
            mode="overlay"
            onClose={() =>
              commitProfile({
                ...profile,
                settings: {
                  ...profile.settings,
                  network: {
                    ...(profile.settings.network || {
                      mode: 'auto',
                      autoOptimize: true,
                      lowDataMode: false,
                      stableConnectionMode: false,
                      highPerformanceMode: false,
                      autoReconnect: true,
                      showQualityIndicator: true,
                      showMonitoringOverlay: false,
                    }),
                    showMonitoringOverlay: false,
                  },
                },
              })
            }
          />
        )}

      {/* Full Network Monitor & Diagnostics Modal */}
      {networkMonitorOpen && (
        <NetworkMonitorPanel
          telemetry={networkTelemetry}
          mode="modal"
          onRunDiagnostics={() => multiplayer.runNetworkDiagnostics()}
          onReconnect={() => multiplayer.retryConnect()}
          onClose={() => setNetworkMonitorOpen(false)}
        />
      )}
    </div>
  );
}
