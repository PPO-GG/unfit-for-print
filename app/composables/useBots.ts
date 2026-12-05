// composables/useBots.ts
// Client-side bot orchestrator.
// Watches game state and triggers bot actions (play cards, judge) via Y.Doc engine.
// Only runs logic on the host's client to avoid duplicate bot actions.

import {
  ref,
  watch,
  computed,
  getCurrentInstance,
  onUnmounted,
  type Ref,
  type ComputedRef,
} from "vue";
import type { Lobby } from "~/types/lobby";
import type { Player } from "~/types/player";
import type { GameState } from "~/types/game";
import { isCustomCardId } from "~/utils/customCards";

const MAX_BOTS = 5;

// Shared across all useBots instances to prevent duplicate requests
// from multiple component mounts (desktop sidebar + mobile slideover)
const addingBot = ref(false);
const botError = ref<string | null>(null);

// Shared across all useBots instances to prevent duplicate bot actions.
// Previously these were local to each useBots() call, meaning each
// component mount (page, sidebar, slideover) had its own independent
// guards — causing duplicate judge/play actions that overwrote each
// other's winner selections with different random picks.
const botActionsInFlight = new Set<string>();
interface PendingTimer {
  timer: ReturnType<typeof setTimeout>;
  actionKey?: string;
}
let pendingBotTimers: PendingTimer[] = [];

/** The prompt the pending submit timers were armed against. Module-level like
 *  the two above, so multiple useBots instances agree on when the prompt has
 *  actually changed rather than each clearing the others' timers. */
let lastScheduledPromptSerial: number | null = null;

function clearPendingBotTimers() {
  for (const item of pendingBotTimers) {
    clearTimeout(item.timer);
    if (item.actionKey) {
      botActionsInFlight.delete(item.actionKey);
    }
  }
  pendingBotTimers = [];
}

function clearAllBotActions() {
  clearPendingBotTimers();
  botActionsInFlight.clear();
  lastScheduledPromptSerial = null;
}

export function useBots(
  lobby: Ref<Lobby | null>,
  players: Ref<Player[]>,
  isHost: ComputedRef<boolean>,
) {
  let $activityFetch: typeof $fetch =
    typeof $fetch !== "undefined"
      ? $fetch
      : (globalThis as any).$fetch;
  try {
    const nuxtApp = useNuxtApp();
    if ((nuxtApp as any)?.$activityFetch) {
      $activityFetch = (nuxtApp as any).$activityFetch;
    }
  } catch {
    // Outside Nuxt app context (e.g. unit tests)
  }

  // ─── Y.Doc Integration ──────────────────────────────────────────────
  // Bots are written to Y.Doc (the source of truth for real-time state)
  // in addition to the database (for server-side auth/validation).
  const lobbyDoc = useLobbyDoc();
  const mutations = useLobbyMutations(lobbyDoc);

  // Y.Doc game engine — used for bot play/reveal/judge actions
  const engine = useYjsGameEngine(lobbyDoc);

  // Y.Doc reactive state — used to watch game state changes
  const reactive = useLobbyReactive(lobbyDoc);

  // ─── Derived state ────────────────────────────────────────────────────

  const effectiveIsHost = computed(() => isHost.value || reactive.isHost.value);

  const botPlayers = computed(() => {
    const list =
      players?.value && players.value.length > 0
        ? players.value
        : reactive.playerList.value;
    return list.filter((p) => p.playerType === "bot");
  });

  const canAddBot = computed(() => {
    if (!effectiveIsHost.value) return false;
    const isWaiting =
      reactive.isWaiting.value || lobby.value?.status === "waiting";
    if (!isWaiting) return false;
    return botPlayers.value.length < MAX_BOTS;
  });

  // Read game state from Y.Doc reactive bridge.
  const gameState = computed<GameState | null>(
    () => reactive.gameState.value ?? null,
  );

  // ─── Jev decisions ─────────────────────────────────────────────────────
  // /api/bot/decide asks Jev which cards to play or which submission wins.
  // Every failure resolves to null and the caller falls back to the old random
  // behaviour, so a missing key or a Jev outage never stalls a bot.

  const DECIDE_TIMEOUT_MS = 2500;

  const requestDecision = async <T>(
    body: Record<string, unknown>,
  ): Promise<T | null> => {
    if (!lobby.value) return null;
    try {
      const result = await $activityFetch<T>("/api/bot/decide", {
        method: "POST",
        body: { lobbyId: lobby.value.id, ...body },
        timeout: DECIDE_TIMEOUT_MS,
      });
      return result ?? null;
    } catch {
      return null;
    }
  };

  /** True while the table is still on the moment `snapshot` was taken in. A
   *  skipped prompt keeps the phase and round, so promptSerial is what
   *  catches it. */
  const stillAt = (snapshot: GameState, phase: GameState["phase"]): boolean => {
    const now = gameState.value;
    return (
      !!now &&
      now.phase === phase &&
      now.round === snapshot.round &&
      (now.promptSerial ?? 0) === (snapshot.promptSerial ?? 0)
    );
  };

  // ─── Add / Remove Bot ─────────────────────────────────────────────────

  const addBot = async () => {
    if (!lobby.value || addingBot.value) return;

    if (botPlayers.value.length >= MAX_BOTS) {
      useToast().add({
        title: `Maximum of ${MAX_BOTS} bots reached`,
        description: "Remove a bot before adding another.",
        color: "error",
      });
      return;
    }

    if (!canAddBot.value) return;
    addingBot.value = true;
    botError.value = null;

    try {
      const result = await $activityFetch<{
        success: boolean;
        bot: {
          $id?: string;
          id?: string;
          userId: string;
          name: string;
          avatar: string;
          playerType: string;
        };
      }>("/api/bot/add", {
        method: "POST",
        body: {
          lobbyId: lobby.value.id,
          activeBotUserIds: botPlayers.value.map((b) => b.userId),
        },
      });

      // Write the bot into Y.Doc — this triggers reactive updates across
      // all connected clients via useLobbyReactive's observer.
      if (result?.bot && lobbyDoc.doc.value) {
        mutations.addPlayer({
          userId: result.bot.userId,
          name: result.bot.name,
          avatar: result.bot.avatar,
          isHost: false,
          joinedAt: new Date().toISOString(),
          provider: "bot",
          playerType: "bot",
        });
      }
    } catch (err: any) {
      botError.value =
        err?.data?.statusMessage || err.message || "Failed to add bot";
      console.error("Failed to add bot:", err);
    } finally {
      addingBot.value = false;
    }
  };

  const removeBot = async (botUserId: string) => {
    if (!lobby.value) return;

    // Get bot name before removing (for system message in Y.Doc)
    let botName: string | undefined;
    if (lobbyDoc.doc.value) {
      try {
        const raw = lobbyDoc.getPlayers().get(botUserId);
        if (raw) botName = JSON.parse(raw).name;
      } catch {
        /* ignore */
      }
    }

    try {
      await $activityFetch("/api/bot/remove", {
        method: "POST",
        body: {
          lobbyId: lobby.value.id,
          botUserId,
        },
      });

      // Remove from Y.Doc — triggers reactive updates across all clients
      if (lobbyDoc.doc.value) {
        mutations.removePlayer(botUserId, botName);
      }
    } catch (err: any) {
      console.error("Failed to remove bot:", err);
    }
  };

  /**
   * Remove one bot from the lobby. Called when a real player joins
   * to make room. Removes the most recently added bot.
   */
  const removeOneBot = async () => {
    if (!lobby.value || botPlayers.value.length === 0) return;
    // Remove the last bot (most recently joined)
    const lastBot = botPlayers.value[botPlayers.value.length - 1]!;
    await removeBot(lastBot.userId);
  };

  /**
   * Remove all bots from the lobby. Called when the game ends.
   */
  const removeAllBots = async () => {
    if (!lobby.value) return;
    for (const bot of botPlayers.value) {
      try {
        await removeBot(bot.userId);
      } catch {
        // Best-effort cleanup
      }
    }
  };

  // ─── Bot Card Play (via Y.Doc engine) ──────────────────────────────────

  /**
   * Plays a bot's cards via the Y.Doc engine: the server's Jev pick when it
   * has one, otherwise the first cards in hand. Returns true on success.
   */
  const botPlayCards = async (botUserId: string): Promise<boolean> => {
    const state = gameState.value;
    if (!state || state.phase !== "submitting") return false;
    if (state.judgeId === botUserId) return false;
    if (state.submissions?.[botUserId]) return false;

    // Under manual draw nextRound deals nobody — players top up by clicking
    // the deck — so a bot has to draw for itself or its hand runs dry.
    // drawCards is a no-op when manual draw is off.
    engine.drawCards(botUserId);

    const hand = engine.readHand(botUserId);
    if (!hand || hand.length === 0) {
      console.warn(`[useBots] Bot ${botUserId} has no cards in hand`);
      return false;
    }

    const decision = state.blackCard?.id
      ? await requestDecision<{ cardIds: string[] | null }>({
          mode: "play",
          blackCardId: state.blackCard.id,
          botUserId,
          hand,
        })
      : null;

    // The table may have moved on while we waited.
    if (!stillAt(state, "submitting")) return false;
    if (gameState.value?.submissions?.[botUserId]) return false;

    const current = engine.readHand(botUserId) ?? [];
    const pickCount = Math.min(state.blackCard?.pick || 1, current.length);
    if (pickCount === 0) return false;

    const chosen = decision?.cardIds;
    const cardsToPlay =
      Array.isArray(chosen) &&
      chosen.length === pickCount &&
      new Set(chosen).size === chosen.length &&
      chosen.every((id) => current.includes(id))
        ? chosen
        : current.slice(0, pickCount);

    const result = engine.playCard(cardsToPlay, botUserId);
    if (!result.success) {
      console.warn(`[useBots] Bot ${botUserId} play failed:`, result.reason);
    }
    return result.success;
  };

  // ─── Bot Reveal & Judge (via Y.Doc engine) ─────────────────────────────

  /**
   * Bot judge reveals a single card. Returns true if successful.
   */
  const botRevealCard = (playerId: string): boolean => {
    const result = engine.revealCard(playerId);
    return result.success;
  };

  /**
   * Bot judge picks a winner: the server's Jev pick when it has one,
   * otherwise a random submission. `submitterOrder` is the order the decision
   * request listed submissions in, which `winnerIndex` points into.
   */
  const botSelectWinner = async (
    snapshot: GameState,
    submitterOrder: string[],
    decision: Promise<{ winnerIndex: number | null } | null>,
  ): Promise<boolean> => {
    const verdict = await decision;
    if (!stillAt(snapshot, "judging")) return false;

    const submitterIds = Object.keys(gameState.value?.submissions || {});
    if (submitterIds.length === 0) return false;

    const index = verdict?.winnerIndex;
    const picked = typeof index === "number" ? submitterOrder[index] : undefined;
    // A submitter can leave while we wait; their entry is then off the table.
    const winnerId =
      picked && submitterIds.includes(picked)
        ? picked
        : submitterIds[Math.floor(Math.random() * submitterIds.length)]!;

    const result = engine.selectWinner(winnerId);
    if (!result.success) {
      console.warn("[useBots] Bot judge select-winner failed:", result.reason);
    }
    return result.success;
  };

  // ─── Automated Bot Behavior (host-only) ──────────────────────────────
  // The host's client watches game state and fires bot actions automatically.
  // botActionsInFlight & pendingBotTimers are module-level singletons
  // shared across all useBots instances to prevent duplicate actions.
  // Multiple component instances may call processBotsForPhase concurrently,
  // but the botActionsInFlight set ensures each action only fires once.

  const processBotsForPhase = async (state: GameState) => {
    if (!effectiveIsHost.value) return;

    const phase = state.phase;

    if (phase === "submitting") {
      // Make each bot that hasn't submitted yet play cards.
      // Bots submit SEQUENTIALLY with a stagger delay so that each
      // card fly-in animation has time to play before the next bot submits.
      const BOT_STAGGER_MS = 600;

      // Round > 1: add a base delay so bots don't submit while the
      // round-won celebration overlay is still animating out on clients.
      const BASE_DELAY_MS = state.round > 1 ? 2500 : 0;
      let staggerIndex = 0;

      // A judge skipping the prompt keeps the round, the judge and the phase,
      // and only bumps `promptSerial` — so none of the guards below notice it
      // and the branch that clears pending timers (phase left "submitting")
      // never runs. Anything still counting down was armed against the card
      // the judge just rejected, and would drop onto the table the moment they
      // skipped. Cancel those, then let the loop re-arm against the new prompt.
      const promptSerial = state.promptSerial ?? 0;
      if (
        lastScheduledPromptSerial !== null &&
        promptSerial !== lastScheduledPromptSerial
      ) {
        clearPendingBotTimers();
      }
      lastScheduledPromptSerial = promptSerial;

      for (const bot of botPlayers.value) {
        // Keyed by prompt as well as round: on the same round a skip must not
        // look like an action that has already been taken.
        const actionKey = `play-${bot.userId}-${state.round}-${promptSerial}`;
        if (botActionsInFlight.has(actionKey)) continue;
        if (state.submissions?.[bot.userId]) continue; // Already submitted
        if (state.judgeId === bot.userId) continue; // Judge doesn't play

        const delay = BASE_DELAY_MS + staggerIndex * BOT_STAGGER_MS;
        staggerIndex++;

        botActionsInFlight.add(actionKey);
        // The in-flight key is held until the decision request settles, not
        // just until the timer fires, so a watcher re-run mid-request cannot
        // schedule a second play.
        const timer = setTimeout(() => {
          void botPlayCards(bot.userId)
            .catch((err) => console.warn("[useBots] Bot play threw:", err))
            .finally(() => botActionsInFlight.delete(actionKey));
        }, delay);
        pendingBotTimers.push({ timer, actionKey });
      }
    } else if (phase !== "judging") {
      // Phase changed away from submitting/judging — cancel any pending bot timers
      // and free up any locked action keys.
      clearPendingBotTimers();
    }

    if (phase === "judging") {
      // If the judge is a bot, reveal cards one-by-one then pick a winner.
      // This mirrors the human judge experience: flip each card, pause to
      // "think", then select a winner.
      const judgeBot = botPlayers.value.find((b) => b.userId === state.judgeId);
      if (judgeBot) {
        const actionKey = `judge-${judgeBot.userId}-${state.round}`;
        if (botActionsInFlight.has(actionKey)) return;

        botActionsInFlight.add(actionKey);

        const REVEAL_STAGGER_MS = 1200; // time between each card reveal
        const THINKING_DELAY_MS = 2000; // pause after all reveals before picking winner
        const INITIAL_DELAY_MS = 1500; // pause before starting reveals

        // Gather submitter IDs that haven't been revealed yet, shuffled
        // so the reveal order doesn't leak who submitted first/last.
        const submitterIds = Object.keys(state.submissions || {}).filter(
          (id) => !state.revealedCards?.[id],
        );
        // Fisher-Yates shuffle
        for (let i = submitterIds.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [submitterIds[i], submitterIds[j]] = [
            submitterIds[j]!,
            submitterIds[i]!,
          ];
        }

        let totalDelay = INITIAL_DELAY_MS;

        // Ask now, while the reveals play, so the answer is in by the time the
        // bot has "thought" about it. winnerIndex refers to this order.
        const submitterOrder = Object.keys(state.submissions || {});
        // Written cards have no database row, so they travel as their text.
        // A written id with no text yet cannot be read: skip the request and
        // let the judge pick at random.
        const written = reactive.customCards?.value ?? {};
        let unreadable = false;
        const judgeSubmissions = submitterOrder.map((id) =>
          (state.submissions[id] ?? []).map((cardId) => {
            if (!isCustomCardId(cardId)) return cardId;
            const text = written[cardId]?.text;
            if (!text) unreadable = true;
            return { customText: text ?? "" };
          }),
        );
        const decision: Promise<{ winnerIndex: number | null } | null> =
          state.blackCard?.id && submitterOrder.length > 0 && !unreadable
            ? requestDecision<{ winnerIndex: number | null }>({
                mode: "judge",
                blackCardId: state.blackCard.id,
                botUserId: judgeBot.userId,
                submissions: judgeSubmissions,
              })
            : Promise.resolve(null);

        // Schedule staggered reveal calls
        for (let i = 0; i < submitterIds.length; i++) {
          const playerId = submitterIds[i]!;
          const currentRound = state.round;
          const revealTimer = setTimeout(() => {
            // Guard: ensure we're still in judging phase for the same round.
            // If the game moved on (e.g., phase transition or new round), skip.
            const currentState = gameState.value;
            if (
              !currentState ||
              currentState.phase !== "judging" ||
              currentState.round !== currentRound
            ) {
              return;
            }
            botRevealCard(playerId);
          }, totalDelay);
          pendingBotTimers.push({ timer: revealTimer });
          totalDelay += REVEAL_STAGGER_MS;
        }

        // After all reveals + thinking delay, pick a winner
        totalDelay += THINKING_DELAY_MS;
        const judgeTimer = setTimeout(() => {
          void botSelectWinner(state, submitterOrder, decision)
            .catch((err) => console.warn("[useBots] Bot judge threw:", err))
            .finally(() => botActionsInFlight.delete(actionKey));
        }, totalDelay);
        pendingBotTimers.push({ timer: judgeTimer, actionKey });
      }
    }

    if (phase === "complete") {
      // Game over — clean up pending timers
      clearPendingBotTimers();
    }
  };

  // ─── Bot Cleanup on Lobby Reset ───────────────────────────────────────
  // When the lobby transitions from "complete" → "waiting" (via resetGameState),
  // remove all bots so the host starts fresh in the new waiting room.
  let previousPhase: string | null = null;
  const stopPhaseWatcher = watch(
    () => gameState.value?.phase,
    (currentPhase) => {
      if (
        (previousPhase === "complete" || previousPhase === "roundEnd") &&
        currentPhase === "waiting" &&
        effectiveIsHost.value
      ) {
        clearAllBotActions();
        removeAllBots();
      }
      previousPhase = currentPhase ?? null;
    },
    { immediate: true },
  );

  // ─── Game State Watcher ──────────────────────────────────────────────
  // Every useBots instance registers a watcher, but botActionsInFlight
  // (a module-level singleton Set) ensures each action fires only once.
  // We watch both gameState and effectiveIsHost so that if the host status
  // finishes resolving after gameState is already in "submitting", bots
  // still trigger properly.
  const stopWatcher = watch(
    [gameState, effectiveIsHost],
    ([newState, isHostVal]) => {
      if (!newState || !isHostVal) return;
      processBotsForPhase(newState);
    },
    { immediate: true },
  );

  // Clean up watcher when this component unmounts.
  if (getCurrentInstance()) {
    onUnmounted(() => {
      stopWatcher();
      stopPhaseWatcher();
    });
  }

  return {
    // State
    botPlayers,
    canAddBot,
    addingBot,
    botError,

    // Actions
    addBot,
    removeBot,
    removeOneBot,
    removeAllBots,
  };
}
