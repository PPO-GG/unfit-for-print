// composables/useLobbyReactive.ts
// Vue reactivity bridge for Y.Doc shared types.
//
// Yjs shared types (Y.Map, Y.Array) don't trigger Vue reactivity on their own.
// This composable observes Yjs changes and exposes reactive refs that update
// automatically when the Y.Doc changes (locally or via remote sync).
//
// ARCHITECTURE NOTE: Values stored as JSON strings in Y.Map are automatically
// parsed into JavaScript objects for the reactive refs. This keeps the Y.Doc
// simple (string values in Y.Map entries) while giving consumers rich typed objects.
//
// Usage:
//   const lobbyDoc = useLobbyDoc()
//   const reactive = useLobbyReactive(lobbyDoc)
//   // reactive.gameState.value.phase === "submitting"
//   // reactive.players.value === { "user123": { name: "Alice", ... } }

import {
  ref,
  computed,
  onUnmounted,
  getCurrentInstance,
  watch,
  type Ref,
} from "vue";
import type { LobbyDocResult } from "~/composables/useLobbyDoc";
import type { GameState, PlayerId, CardId } from "~/types/game";
import type { CardTexts } from "~/types/gamecards";
import type { PlayerPayload } from "~/composables/useLobbyMutations";
import { mergeCardTextKeys } from "~/utils/cardTexts";
import { readChunkedArray } from "~/utils/chunkedDocValue";
import { mergeSubmissions } from "~/utils/submissions";
import { parseCustomCards } from "~/utils/customCards";
import { readKickedAt } from "~/utils/kickedPlayers";

// ─── Helper: Observe a Y.Map and expose its contents as a reactive ref ──────

function useYMapReactive<T>(
  lobbyDoc: LobbyDocResult,
  getMap: () => import("yjs").Map<any>,
  parser: (raw: Record<string, any>) => T,
): Ref<T | null> {
  const data = ref<T | null>(null) as Ref<T | null>;
  let unobserve: (() => void) | null = null;

  const setupObserver = () => {
    cleanupObserver();

    if (!lobbyDoc.doc.value) {
      data.value = null;
      return;
    }

    try {
      const ymap = getMap();
      // Initial read
      const snapshot = Object.fromEntries(ymap.entries());
      data.value = parser(snapshot);

      // Observe changes
      const handler = () => {
        const updated = Object.fromEntries(ymap.entries());
        data.value = parser(updated);
      };
      ymap.observe(handler);
      unobserve = () => ymap.unobserve(handler);
    } catch {
      data.value = null;
    }
  };

  const cleanupObserver = () => {
    if (unobserve) {
      try {
        unobserve();
      } catch {
        /* provider may be destroyed */
      }
      unobserve = null;
    }
  };

  // Re-setup observer when the doc ref changes (connect/disconnect)
  watch(() => lobbyDoc.doc.value, setupObserver, { immediate: true });

  if (getCurrentInstance()) {
    onUnmounted(cleanupObserver);
  }

  return data;
}

// ─── Helper: Observe a Y.Array and expose its contents as a reactive ref ────

function useYArrayReactive<T>(
  lobbyDoc: LobbyDocResult,
  getArray: () => import("yjs").Array<string>,
  parser: (item: string) => T,
): Ref<T[]> {
  const data = ref<T[]>([]) as Ref<T[]>;
  let unobserve: (() => void) | null = null;

  const setupObserver = () => {
    cleanupObserver();

    if (!lobbyDoc.doc.value) {
      data.value = [];
      return;
    }

    try {
      const yarray = getArray();

      // Initial read
      data.value = yarray.toArray().map(parser);

      // Observe changes
      const handler = () => {
        data.value = yarray.toArray().map(parser);
      };
      yarray.observe(handler);
      unobserve = () => yarray.unobserve(handler);
    } catch {
      data.value = [];
    }
  };

  const cleanupObserver = () => {
    if (unobserve) {
      try {
        unobserve();
      } catch {
        /* provider may be destroyed */
      }
      unobserve = null;
    }
  };

  watch(() => lobbyDoc.doc.value, setupObserver, { immediate: true });

  if (getCurrentInstance()) {
    onUnmounted(cleanupObserver);
  }

  return data;
}

// ─── JSON Parse Helpers ─────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ─── Parsers ────────────────────────────────────────────────────────────────

function parseGameState(raw: Record<string, any>): GameState {
  return {
    phase: raw.phase ?? "waiting",
    round: raw.round ?? 0,
    judgeId: raw.judgeId ?? null,
    blackCard: safeParseJson(raw.blackCard, null),
    // The retired blob only. Current submissions live in their own Y.Map
    // and are overlaid onto this in the `gameState` computed below.
    submissions: safeParseJson(raw.submissions, {}),
    scores: safeParseJson(raw.scores, {}),
    roundWinner: raw.roundWinner ?? undefined,
    winningCards: safeParseJson(raw.winningCards, undefined),
    roundEndStartTime: raw.roundEndStartTime ?? null,
    skippedPlayers: safeParseJson(raw.skippedPlayers, []),
    revealedCards: safeParseJson(raw.revealedCards, {}),
    readAloudText: raw.readAloudText ?? "",
    promptSerial: raw.promptSerial ?? undefined,
    blackSkipUsed: safeParseJson(raw.blackSkipUsed, false),
    gameEndTime: raw.gameEndTime ?? undefined,
    returnedToLobby: safeParseJson(raw.returnedToLobby, {}),
    players: safeParseJson(raw.players, {}),
    config: safeParseJson(raw.config, {
      maxPoints: 10,
      cardsPerPlayer: 10,
      cardPacks: [],
      isPrivate: false,
      lobbyName: "",
    }),
    // Card data is in the separate "cards" map, but GameState
    // interface includes these fields — stub them from the cards map
    whiteDeck: [],
    blackDeck: [],
    hands: {},
    discardWhite: [],
    discardBlack: [],
  };
}

interface LobbyMeta {
  code: string;
  /** userId → when the host kicked them. See utils/kickedPlayers.ts. */
  kickedAt: Record<string, number>;
  hostUserId: string;
  status: "waiting" | "playing" | "complete";
  createdAt: number;
  /**
   * Set when the host left and no signed-in player could take over. Every
   * client goes home when it appears; the Postgres row is already gone.
   */
  closedAt: number | null;
}

function parseMeta(raw: Record<string, any>): LobbyMeta {
  return {
    code: raw.code ?? "",
    kickedAt: readKickedAt(raw),
    hostUserId: raw.hostUserId ?? "",
    status: raw.status ?? "waiting",
    createdAt: raw.createdAt ?? 0,
    closedAt: typeof raw.closedAt === "number" ? raw.closedAt : null,
  };
}

export interface LobbySettings {
  maxPoints: number;
  cardsPerPlayer: number;
  maxPick: number;
  /**
   * Whether a join password is required. The password itself is never in the
   * doc — it lives hashed in Postgres and is checked by /api/lobby/join.
   */
  hasPassword?: boolean;
  cardPacks: string[];
  isPrivate: boolean;
  lobbyName: string;
  roundEndCountdownDuration: number;
  manualDraw: boolean;
  blankCards: boolean;
}

function parseSettings(raw: Record<string, any>): LobbySettings {
  return {
    maxPoints: raw.maxPoints ?? 10,
    cardsPerPlayer: raw.cardsPerPlayer ?? 10,
    maxPick: raw.maxPick ?? 3,
    hasPassword: safeParseJson(raw.hasPassword, false),
    cardPacks: safeParseJson(raw.cardPacks, []),
    isPrivate: raw.isPrivate ?? false,
    lobbyName: raw.lobbyName ?? "",
    roundEndCountdownDuration: raw.roundEndCountdownDuration ?? 5,
    manualDraw: raw.manualDraw ?? false,
    blankCards: raw.blankCards ?? false,
  };
}

interface LobbyCards {
  whiteDeck: CardId[];
  blackDeck: CardId[];
  discardWhite: CardId[];
  discardBlack: CardId[];
  cardTexts: CardTexts;
}

function parseCards(raw: Record<string, any>): LobbyCards {
  // Chunked + flat card-text keys, merged by the one shared reader.
  const cardTexts = mergeCardTextKeys(raw);

  return {
    whiteDeck: safeParseJson(raw.whiteDeck, []),
    // Chunked, like cardTexts above. Both writers — startGame and the engine's
    // writeBlackDeck — blank the plain `blackDeck` key on purpose once chunks
    // are authoritative, so reading it directly reports an empty deck for
    // every game since chunking shipped.
    blackDeck: readChunkedArray<CardId>(raw, "blackDeck"),
    discardWhite: safeParseJson(raw.discardWhite, []),
    discardBlack: safeParseJson(raw.discardBlack, []),
    cardTexts,
  };
}

function parsePlayers(
  raw: Record<string, any>,
): Record<PlayerId, PlayerPayload> {
  const result: Record<PlayerId, PlayerPayload> = {};
  for (const [pid, jsonStr] of Object.entries(raw)) {
    try {
      result[pid] = JSON.parse(jsonStr as string);
    } catch {
      /* skip malformed */
    }
  }
  return result;
}

function parseHands(raw: Record<string, any>): Record<PlayerId, CardId[]> {
  const result: Record<PlayerId, CardId[]> = {};
  for (const [pid, jsonStr] of Object.entries(raw)) {
    try {
      result[pid] = JSON.parse(jsonStr as string);
    } catch {
      /* skip malformed */
    }
  }
  return result;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  timestamp: number;
  isSystem: boolean;
}

function parseChatMessage(raw: string): ChatMessage {
  try {
    return JSON.parse(raw);
  } catch {
    return {
      id: "",
      userId: "system",
      name: "System",
      text: raw,
      timestamp: Date.now(),
      isSystem: true,
    };
  }
}

// ─── Main Composable ────────────────────────────────────────────────────────

export function useLobbyReactive(lobbyDoc: LobbyDocResult) {
  // Observe each Y.Map / Y.Array and expose as typed reactive refs
  const meta = useYMapReactive(lobbyDoc, lobbyDoc.getMeta, parseMeta);
  const settings = useYMapReactive(
    lobbyDoc,
    lobbyDoc.getSettings,
    parseSettings,
  );
  const rawGameState = useYMapReactive(
    lobbyDoc,
    lobbyDoc.getGameState,
    parseGameState,
  );
  const submissionsMap = useYMapReactive(
    lobbyDoc,
    lobbyDoc.getSubmissions,
    (raw) => mergeSubmissions(undefined, raw),
  );

  // Submissions live in their own per-player Y.Map (see ~/utils/submissions.ts
  // for why), but every component reads them off `gameState.submissions`. The
  // overlay keeps that contract, so the move cost no component a change — the
  // same trick the per-client card-text resolution uses for `blackCard.text`.
  const gameState = computed<GameState | null>(() => {
    const gs = rawGameState.value;
    if (!gs) return null;
    const perPlayer = submissionsMap.value;
    // Identity is preserved when the map is empty (a legacy doc, or a round
    // nobody has played into yet) so watchers do not see a new object a tick.
    if (!perPlayer || Object.keys(perPlayer).length === 0) return gs;
    return { ...gs, submissions: { ...gs.submissions, ...perPlayer } };
  });
  const customCards = useYMapReactive(
    lobbyDoc,
    lobbyDoc.getCustomCards,
    parseCustomCards,
  );
  const cards = useYMapReactive(lobbyDoc, lobbyDoc.getCards, parseCards);
  const players = useYMapReactive(lobbyDoc, lobbyDoc.getPlayers, parsePlayers);
  const hands = useYMapReactive(lobbyDoc, lobbyDoc.getHands, parseHands);
  const chat = useYArrayReactive(lobbyDoc, lobbyDoc.getChat, parseChatMessage);

  // ── Derived Computeds ─────────────────────────────────────────────────

  const userStore = useUserStore();

  const myId = computed<PlayerId>(() => userStore.user?.id ?? "");

  const isWaiting = computed(() => {
    const phase = gameState.value?.phase;
    return !phase || phase === "waiting";
  });

  // "submitting-complete" is a brief 500ms intermediate phase after the last card
  // is submitted but before judging begins. Include it in isSubmitting so components
  // that conditionally render on this flag (e.g., GameTable's v-if) stay mounted
  // during the animation window. Without this, GameTable unmounts briefly, destroying
  // pile card positions and preventing the FLIP animation from capturing "first" rects.
  const isSubmitting = computed(() => {
    const phase = gameState.value?.phase;
    return phase === "submitting" || phase === "submitting-complete";
  });
  const isJudging = computed(() => gameState.value?.phase === "judging");
  const isRoundEnd = computed(() => gameState.value?.phase === "roundEnd");
  const isComplete = computed(() => gameState.value?.phase === "complete");

  const isPlaying = computed(() => {
    const phase = gameState.value?.phase;
    return (
      phase === "submitting" ||
      phase === "submitting-complete" ||
      phase === "judging" ||
      phase === "roundEnd"
    );
  });

  const isJudge = computed(() => myId.value === gameState.value?.judgeId);

  const isHost = computed(() => myId.value === meta.value?.hostUserId);

  const myHand = computed<CardId[]>(() => {
    if (!myId.value) return [];
    return hands.value?.[myId.value] ?? [];
  });

  const mySubmission = computed<CardId[] | null>(() => {
    if (!myId.value) return null;
    return gameState.value?.submissions?.[myId.value] ?? null;
  });

  const leaderboard = computed(() => {
    const scores = gameState.value?.scores ?? {};
    return Object.entries(scores)
      .map(([pid, points]) => ({ playerId: pid, points }))
      .sort((a, b) => b.points - a.points);
  });

  const playerList = computed<import("~/types/player").Player[]>(() => {
    if (!players.value) return [];
    return Object.entries(players.value).map(([pid, p]) => ({
      $id: pid, // Use the userId as the id in this model
      userId: p.userId,
      lobbyId: meta.value?.code ?? "",
      name: p.name,
      avatar: p.avatar,
      isHost: p.isHost,
      joinedAt: p.joinedAt,
      provider: p.provider,
      playerType: p.playerType,
      activeDecoration: p.activeDecoration,
      ready: p.ready ?? false,
    }));
  });

  const cardTexts = computed<CardTexts>(() => cards.value?.cardTexts ?? {});

  return {
    // Raw Y.Doc reactive state
    meta,
    settings,
    gameState,
    customCards,
    cards,
    hands,
    players,
    chat,

    // Derived computeds
    myId,
    myHand,
    mySubmission,
    isWaiting,
    isSubmitting,
    isJudging,
    isRoundEnd,
    isComplete,
    isPlaying,
    isJudge,
    isHost,
    leaderboard,
    playerList,
    cardTexts,
  };
}
