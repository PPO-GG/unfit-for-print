// composables/useLobbyMutations.ts
// Centralized mutation logic for the lobby Y.Doc.
//
// All writes to the lobby Y.Doc go through this composable to keep
// mutation logic in one place and ensure all multi-field updates
// are wrapped in doc.transact() for atomicity.
//
// Usage:
//   const lobbyDoc = useLobbyDoc()
//   const mutations = useLobbyMutations(lobbyDoc)
//   mutations.initializeLobby({ ... })

import type { LobbyDocResult } from "~/composables/useLobbyDoc";
import { clearSubmissions } from "~/utils/submissions";
import { clearCustomCards } from "~/utils/customCards";
import {
  chunkEntries,
  splitArrayChunks,
  splitRecordChunks,
} from "~/utils/chunkedDocValue";
import { uuid } from "~/utils/uuid";
import { kickedMetaKey } from "~/utils/kickedPlayers";
import type { PlayerId, CardId } from "~/types/game";
import type { CardTexts } from "~/types/gamecards";

// ─── Initialization Payload ─────────────────────────────────────────────────

export interface LobbyInitPayload {
  code: string;
  hostUserId: string;
  hostName: string;
  hostAvatar: string;
  hostActiveDecoration?: string;
  settings: {
    maxPoints: number;
    cardsPerPlayer: number;
    maxPick: number;
    cardPacks: string[];
    isPrivate: boolean;
    lobbyName: string;
    roundEndCountdownDuration?: number;
    manualDraw?: boolean;
    blankCards?: boolean;
    /**
     * Whether a join password is required. The password ITSELF is never in the
     * Y.Doc — it used to be, in plaintext, broadcast to every client. It now
     * lives hashed in Postgres via POST /api/lobby/password; this flag exists
     * only so the UI can show the lock.
     */
    hasPassword?: boolean;
  };
}

// ─── Player Payload ─────────────────────────────────────────────────────────

export interface PlayerPayload {
  userId: string;
  name: string;
  avatar: string;
  isHost: boolean;
  joinedAt: string;
  provider: string;
  playerType: "player" | "spectator" | "bot";
  activeDecoration?: string;
  ready?: boolean;
}

// ─── Game Start Payload (returned by server after card fetch) ────────────────

export interface GameStartPayload {
  whiteDeck: CardId[];
  blackDeck: CardId[];
  /** No `text`: clients resolve it through useCardTexts. */
  blackCard: { id: CardId; pick: number };
  hands: Record<PlayerId, CardId[]>;
  /** Retained for docs created before card texts left the Y.Doc. */
  cardTexts?: CardTexts;
  /** Black card id → pick count. The engine needs this synchronously. */
  blackPicks: Record<CardId, number>;
  playerOrder: PlayerId[];
  judgeId: PlayerId;
}

// ─── Composable ─────────────────────────────────────────────────────────────

export function useLobbyMutations(lobbyDoc: LobbyDocResult) {
  const {
    doc,
    getMeta,
    getSettings,
    getGameState,
    getSubmissions,
    getCustomCards,
    getCards,
    getHands,
    getPlayers,
    getChat,
  } = lobbyDoc;

  const requireDoc = () => {
    if (!doc.value) throw new Error("[LobbyMutations] No active Y.Doc");
    return doc.value;
  };

  // ── Lobby Initialization ───────────────────────────────────────────────
  // Called by the host after creating the lobby. Sets up the full Y.Doc
  // structure with initial values.

  const initializeLobby = (payload: LobbyInitPayload): void => {
    const ydoc = requireDoc();

    ydoc.transact(() => {
      // Meta
      const meta = getMeta();
      meta.set("code", payload.code);
      meta.set("hostUserId", payload.hostUserId);
      meta.set("status", "waiting");
      meta.set("createdAt", Date.now());

      // Settings
      const settings = getSettings();
      settings.set("maxPoints", payload.settings.maxPoints);
      settings.set("cardsPerPlayer", payload.settings.cardsPerPlayer);
      settings.set("maxPick", payload.settings.maxPick ?? 3);
      settings.set("cardPacks", JSON.stringify(payload.settings.cardPacks));
      settings.set("isPrivate", payload.settings.isPrivate);
      settings.set("lobbyName", payload.settings.lobbyName);
      settings.set(
        "roundEndCountdownDuration",
        payload.settings.roundEndCountdownDuration ?? 5,
      );
      settings.set("manualDraw", payload.settings.manualDraw ?? false);
      settings.set("blankCards", payload.settings.blankCards ?? false);
      settings.set(
        "hasPassword",
        JSON.stringify(payload.settings.hasPassword ?? false),
      );

      // Game state — blank until game starts
      const gameState = getGameState();
      gameState.set("phase", "waiting");
      gameState.set("round", 0);
      gameState.set("judgeId", null);
      gameState.set("blackCard", null);
      clearSubmissions(gameState, getSubmissions());
      clearCustomCards(getCustomCards());
      gameState.set("scores", "{}");
      gameState.set("roundWinner", null);
      gameState.set("winningCards", "[]");
      gameState.set("roundEndStartTime", null);
      gameState.set("skippedPlayers", "[]");
      gameState.set("revealedCards", "{}");
      gameState.set("readAloudText", "");
      gameState.set("gameEndTime", null);

      // Cards — empty until game starts
      const cards = getCards();
      cards.set("whiteDeck", "[]");
      cards.set("blackDeck", "[]");
      cards.set("discardWhite", "[]");
      cards.set("discardBlack", "[]");

      // Players — add host as first player
      const players = getPlayers();
      players.set(
        payload.hostUserId,
        JSON.stringify({
          userId: payload.hostUserId,
          name: payload.hostName,
          avatar: payload.hostAvatar,
          isHost: true,
          joinedAt: new Date().toISOString(),
          provider: "unfit",
          playerType: "player",
          activeDecoration: payload.hostActiveDecoration || "",
        } satisfies PlayerPayload),
      );

      // Chat — starts empty, add a welcome system message
      const chat = getChat();
      chat.push([
        JSON.stringify({
          id: uuid(),
          userId: "system",
          name: "System",
          text: `${payload.hostName} created the lobby`,
          timestamp: Date.now(),
          isSystem: true,
        }),
      ]);
    });
  };

  // ── Player Management ──────────────────────────────────────────────────

  const addPlayer = (player: PlayerPayload): void => {
    const ydoc = requireDoc();
    ydoc.transact(() => {
      getPlayers().set(player.userId, JSON.stringify(player));
      // Back in, so a kick from earlier must not send them home again.
      getMeta().delete(kickedMetaKey(player.userId));

      // System chat message
      getChat().push([
        JSON.stringify({
          id: uuid(),
          userId: "system",
          name: "System",
          text: `${player.name} joined the lobby`,
          timestamp: Date.now(),
          isSystem: true,
        }),
      ]);
    });
  };

  const removePlayer = (playerId: string, playerName?: string): void => {
    const ydoc = requireDoc();
    ydoc.transact(() => {
      getPlayers().delete(playerId);
      getHands().delete(playerId);

      if (playerName) {
        getChat().push([
          JSON.stringify({
            id: uuid(),
            userId: "system",
            name: "System",
            text: `${playerName} left the lobby`,
            timestamp: Date.now(),
            isSystem: true,
          }),
        ]);
      }
    });
  };

  /**
   * Removes a player the host kicked, and leaves the marker their own client
   * watches for to go home (see utils/kickedPlayers.ts).
   */
  const kickPlayer = (playerId: string, playerName?: string): void => {
    const ydoc = requireDoc();
    ydoc.transact(() => {
      getMeta().set(kickedMetaKey(playerId), Date.now());
      getPlayers().delete(playerId);
      getHands().delete(playerId);

      if (playerName) {
        getChat().push([
          JSON.stringify({
            id: uuid(),
            userId: "system",
            name: "System",
            text: `${playerName} was kicked from the lobby`,
            timestamp: Date.now(),
            isSystem: true,
          }),
        ]);
      }
    });
  };

  // ── Player Ready State ─────────────────────────────────────────────────

  const setPlayerReady = (playerId: string, ready: boolean): void => {
    const ydoc = requireDoc();
    ydoc.transact(() => {
      const playersMap = getPlayers();
      const raw = playersMap.get(playerId);
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        playersMap.set(playerId, JSON.stringify({ ...parsed, ready }));
      } catch {
        /* skip malformed player entry */
      }
    });
  };

  // ── Settings ───────────────────────────────────────────────────────────

  const updateSettings = (
    updates: Partial<LobbyInitPayload["settings"]>,
  ): void => {
    const ydoc = requireDoc();
    ydoc.transact(() => {
      const settings = getSettings();
      if (updates.maxPoints !== undefined)
        settings.set("maxPoints", updates.maxPoints);
      if (updates.cardsPerPlayer !== undefined)
        settings.set("cardsPerPlayer", updates.cardsPerPlayer);
      if (updates.maxPick !== undefined)
        settings.set("maxPick", updates.maxPick);
      if (updates.cardPacks !== undefined)
        settings.set("cardPacks", JSON.stringify(updates.cardPacks));
      if (updates.isPrivate !== undefined)
        settings.set("isPrivate", updates.isPrivate);
      if (updates.lobbyName !== undefined)
        settings.set("lobbyName", updates.lobbyName);
      if (updates.roundEndCountdownDuration !== undefined) {
        settings.set(
          "roundEndCountdownDuration",
          updates.roundEndCountdownDuration,
        );
      }
      if (updates.manualDraw !== undefined)
        settings.set("manualDraw", updates.manualDraw);
      if (updates.blankCards !== undefined)
        settings.set("blankCards", updates.blankCards);
      // Only the flag, never the secret — see LobbyInitPayload.settings.
      if (updates.hasPassword !== undefined)
        settings.set("hasPassword", JSON.stringify(updates.hasPassword));
    });
  };

  // ── Game Start ─────────────────────────────────────────────────────────
  // Called after the server returns shuffled cards + resolved texts.
  // Populates the Y.Doc with the initial game state.

  const startGame = (payload: GameStartPayload): void => {
    const ydoc = requireDoc();

    // Split into multiple small transactions. Teleportal silently drops
    // WebSocket messages larger than ~64KB, so each Y.Doc update must
    // stay well under that threshold.

    // 1. Black pick counts — the only card metadata the doc carries. Card
    //    TEXT is never written here: clients resolve what they display via
    //    useCardTexts. This is what removed the old cardTexts_0…N chunking;
    //    a pick map is small enough to be a single key.
    const cards = getCards();
    // Chunked, and each chunk in its own transaction. With every pack enabled
    // the pick map is ~58.6KB and the deck ~55.7KB — a single update that large
    // is silently dropped on the way to the server, leaving the document with
    // no cards at all and nothing for a joining client to sync or snapshot.
    // Many small updates accumulate fine, so the size cap is per update, not
    // per document.
    for (const [key, value] of chunkEntries(
      "blackPicks",
      splitRecordChunks(payload.blackPicks ?? {}),
    )) {
      ydoc.transact(() => cards.set(key, value));
    }

    // 2. Decks (split white and black to keep each update small)
    ydoc.transact(() => {
      cards.set("whiteDeck", JSON.stringify(payload.whiteDeck));
      cards.set("discardWhite", "[]");
      cards.set("discardBlack", "[]");
    });
    for (const [key, value] of chunkEntries(
      "blackDeck",
      splitArrayChunks(payload.blackDeck),
    )) {
      ydoc.transact(() => cards.set(key, value));
    }
    // The plain key stays blank: chunks are authoritative from here on.
    ydoc.transact(() => cards.set("blackDeck", "[]"));

    // 3. Hands
    ydoc.transact(() => {
      const hands = getHands();
      for (const [playerId, hand] of Object.entries(payload.hands)) {
        hands.set(playerId, JSON.stringify(hand));
      }
    });

    // 4. Game state + meta (triggers phase change — must be last so
    //    card data is already available when clients transition)
    ydoc.transact(() => {
      getMeta().set("status", "playing");

      const gs = getGameState();
      gs.set("phase", "submitting");
      gs.set("round", 1);
      gs.set("judgeId", payload.judgeId);
      gs.set("blackCard", JSON.stringify(payload.blackCard));
      clearSubmissions(gs, getSubmissions());
      clearCustomCards(getCustomCards());
      gs.set("roundWinner", null);
      gs.set("winningCards", "[]");
      gs.set("roundEndStartTime", null);
      gs.set("skippedPlayers", "[]");
      gs.set("revealedCards", "{}");
      gs.set("readAloudText", "");
      gs.set("gameEndTime", null);
      // Keys the stat_rounds ledger that makes record-round idempotent.
      // `round` restarts at 1 every game, so the lobby alone cannot tell this
      // game's round 1 from the last one's. Fresh per game, rematches included.
      gs.set("gameId", uuid());
      // Seed the per-prompt keys so round 1 is a normal round like any other.
      // `promptSerial` must be a RAW number (like `round`); without it the
      // GameTable watchers both decline on the first write — `isNewPrompt`
      // needs a defined `prev`, and `isLegacyRoundStart` only fires while the
      // serial is absent — so the first prompt change of every game lost its
      // pile reset. `blackSkipUsed` must be seeded too, or a skip in the final
      // round of a game carries into the rematch and disables the button.
      gs.set("promptSerial", 0);
      gs.set("blackSkipUsed", JSON.stringify(false));

      const scores: Record<string, number> = {};
      for (const playerId of payload.playerOrder) {
        scores[playerId] = 0;
      }
      gs.set("scores", JSON.stringify(scores));
      gs.set("playerOrder", JSON.stringify(payload.playerOrder));

      const playerNameMap: Record<string, string> = {};
      const playersMap = getPlayers();
      for (const [pid, raw] of playersMap.entries()) {
        try {
          const p = JSON.parse(raw);
          playerNameMap[pid] = p.name;
        } catch {
          /* skip malformed */
        }
      }
      gs.set("players", JSON.stringify(playerNameMap));
    });
  };

  return {
    initializeLobby,
    addPlayer,
    removePlayer,
    kickPlayer,
    setPlayerReady,
    updateSettings,
    startGame,
  };
}
