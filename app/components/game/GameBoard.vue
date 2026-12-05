<script lang="ts" setup>
import type { Player } from "~/types/player";
import type { Lobby } from "~/types/lobby";
import { useUserStore } from "~/stores/userStore";
import { useLobby } from "~/composables/useLobby";
import { useNotifications } from "~/composables/useNotifications";
import BlackCardDeck from "~/components/game/BlackCardDeck.vue";
import WhiteCardDeck from "~/components/game/WhiteCardDeck.vue";
import GameTable from "~/components/game/GameTable.vue";
import GameOver from "~/components/game/GameOver.vue";
import GameHeader from "~/components/game/GameHeader.vue";
import { SFX } from "~/config/sfx.config";
import { useSpeech } from "~/composables/useSpeech";
import { useCompactLayout } from "~/composables/useCompactLayout";
import { manualDrawSlots } from "~/utils/manualDraw";
import { useUserPrefsStore } from "@/stores/userPrefsStore";
import {
  getProviderFromVoiceId,
  type TTSProviderType,
} from "~/constants/ttsProviders";
import CompactGameLayout from "~/components/game/compact/CompactGameLayout.vue";
import CompactChatSheet from "~/components/game/compact/CompactChatSheet.vue";
import { useRemovePlayer } from "~/composables/useRemovePlayer";
import { useChatUnread } from "~/composables/useChatUnread";
import CornerControls from "~/components/game/CornerControls.vue";
import GameEscMenu, { type EscMenuPlayerAction } from "~/components/game/GameEscMenu.vue";
import GameChatOverlay from "~/components/game/GameChatOverlay.vue";
import { gsap } from "gsap";
import { provideBlankCard } from "~/composables/useBlankCard";
import BlankCardWriter from "~/components/game/BlankCardWriter.vue";

const { t } = useI18n();
const props = defineProps<{ lobby: Lobby; players: Player[] }>();
const emit = defineEmits<{
  (e: "leave"): void;
  (e: "skip-judge"): void;
  (e: "skip-player", playerId: string): void;
  (e: "reset-game"): void;
}>();

// ─── Y.Doc Reactive State ───────────────────────────────────────────────────
// All game state derived from useLobbyReactive — no Appwrite subscriptions.
const { reactive: lobbyReactive, engine } = useLobby();

const state = computed(() => lobbyReactive.gameState.value);
const isSubmitting = lobbyReactive.isSubmitting;
const isJudging = lobbyReactive.isJudging;
const isRoundEnd = lobbyReactive.isRoundEnd;
const isComplete = lobbyReactive.isComplete;
const isJudge = lobbyReactive.isJudge;
const isHost = lobbyReactive.isHost;
const myHand = lobbyReactive.myHand;
const mySubmission = lobbyReactive.mySubmission;
const leaderboard = lobbyReactive.leaderboard;
const cardTexts = lobbyReactive.cardTexts;

const judgeId = computed(() => state.value?.judgeId ?? null);
const blackCard = computed(() => state.value?.blackCard ?? null);
const submissions = computed(() => state.value?.submissions ?? {});

const { playSfx } = useSfx();
const userStore = useUserStore();
const myId = userStore.user?.id ?? "";
const { notify } = useNotifications();

// The blank card draft, shared with the hand and the writer below.
const blank = provideBlankCard({
  settings: lobbyReactive.settings,
  gameState: state,
  myId,
  // A getter: isParticipant is declared further down.
  isParticipant: () => isParticipant.value,
});
// The hand shows the written draft through the same texts as every card.
const handCardTexts = computed(() => ({
  ...cardTexts.value,
  ...blank.draftTexts.value,
}));

// ── TTS (read-aloud broadcast) ──────────────────────────────────
const userPrefs = useUserPrefsStore();

let speechService = {
  speak: (_provider: TTSProviderType, _text: string) => {},
  isSpeaking: ref(false),
};

if (import.meta.client) {
  speechService = useSpeech();
}

const currentProvider = computed(
  (): TTSProviderType => getProviderFromVoiceId(userPrefs.ttsVoice),
);

const readingAloud = computed(() => {
  if (!import.meta.client) return false;
  return speechService.isSpeaking.value;
});

// Guard: prevent re-reading the same text on reconnects / hot-reloads.
// The text is stored as "<nonce>|<actual text>" so re-reading the same
// card produces a different state value.
let lastReadAloudNonce = "";

// Watch for readAloudText changes from ANY client (including the judge)
watch(
  () => state.value?.readAloudText,
  (raw) => {
    if (!raw || !import.meta.client) return;
    // Extract nonce and text: "<nonce>|<text>"
    const pipeIdx = raw.indexOf("|");
    const nonce = pipeIdx >= 0 ? raw.slice(0, pipeIdx) : "";
    const text = pipeIdx >= 0 ? raw.slice(pipeIdx + 1) : raw;
    if (nonce === lastReadAloudNonce) return;
    lastReadAloudNonce = nonce;
    speechService.speak(currentProvider.value, text);
  },
);

/** Judge triggers: broadcast readAloudText to all players via Y.Doc. */
function handleReadAloud(text: string) {
  if (!text) return;
  // Prefix with a timestamp nonce so re-reading the same card triggers a new state change
  const noncedText = `${Date.now()}|${text}`;
  engine.setReadAloud(noncedText);
}

// Add computed properties to check player type
const currentPlayer = computed(() => {
  return props.players.find((p) => p.userId === myId);
});

const isParticipant = computed(() => {
  return (
    currentPlayer.value?.playerType === "player" ||
    !currentPlayer.value?.playerType
  );
});

const isSpectator = computed(() => {
  return currentPlayer.value?.playerType === "spectator";
});

// Empty hand slots this player can fill from the deck. Zero unless manual draw
// is on and drawCards would accept a draw right now.
const drawCount = computed(() =>
  manualDrawSlots({
    manualDraw: !!lobbyReactive.settings.value?.manualDraw,
    handSize: lobbyReactive.myHand.value?.length ?? 0,
    cardsPerPlayer: lobbyReactive.settings.value?.cardsPerPlayer ?? 10,
    isJudge: !!isJudge.value,
    isParticipant: isParticipant.value,
    hasSubmitted: !!submissions.value[myId],
  }),
);
const needsManualDraw = computed(() => drawCount.value > 0);

function handleDeckDraw() {
  const result = engine.drawCards();
  if (result.success && result.drawnCount && result.drawnCount > 0) {
    playSfx(SFX.cardShuffle, { volume: 0.5 });
  }
}

// ── Compact layout: phone-sized screens, and touch-first devices of any size ──
// The desktop fan is hover-driven, which a finger cannot work.
const { isCompactGame } = useCompactLayout();

// ── Immersion: ESC menu & chat ──
const escMenuOpen = ref(false);
const gameChatRef = ref<InstanceType<typeof GameChatOverlay> | null>(null);

// ── Compact chat sheet + badge ──
// Phones get the game menu itself (as a sheet) and a chat of their own.
const chatOpen = ref(false);
function openChat() {
  escMenuOpen.value = false;
  chatOpen.value = true;
}
function handleMenuChat() {
  if (isCompactGame.value) openChat();
  else {
    gameChatRef.value?.toggleChat();
    escMenuOpen.value = false;
  }
}
// The sheet lives only in the compact tree. A tablet that flips to the
// desktop table with it open would otherwise keep a flag that swallows Escape
// there, and reopen the sheet on the way back.
watch(isCompactGame, () => {
  chatOpen.value = false;
});
const { unread: chatUnread } = useChatUnread(
  computed(() => lobbyReactive.chat.value.length),
  chatOpen,
);

// ── Host tools: what the host can do to each other player right now ──
const playerActions = computed<EscMenuPlayerAction[]>(() => {
  if (!isHost.value) return [];
  const s = state.value;
  const skipped = s?.skippedPlayers ?? [];
  return props.players.flatMap((p) => {
    if (!p.userId || p.userId === myId) return [];
    const actions: EscMenuPlayerAction["actions"] = [];
    if (p.playerType === "spectator") actions.push("deal-in");
    else if (
      s?.phase === "submitting" &&
      p.userId !== s.judgeId &&
      !s.submissions?.[p.userId] &&
      !skipped.includes(p.userId)
    )
      actions.push("skip");
    actions.push("remove");
    return [{ id: p.userId, name: p.name, actions }];
  });
});
const { removePlayer } = useRemovePlayer();
function handleRemovePlayer(userId: string) {
  const target = props.players.find((p) => p.userId === userId);
  if (target) removePlayer(props.lobby.id, target);
}

// ESC key toggles the menu (chat overlay handles its own ESC via capture phase)
function handleGlobalEsc(e: KeyboardEvent) {
  if (e.key === "Escape") {
    // The chat sheet and any dialog on top (confirm, report, settings) close
    // themselves on this same ESC; don't open the menu behind them. Their
    // data-state is still "open" here — Vue hasn't re-rendered yet.
    if (chatOpen.value) return;
    if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'))
      return;
    escMenuOpen.value = !escMenuOpen.value;
  }
}

onMounted(() => window.addEventListener("keydown", handleGlobalEsc));
onUnmounted(() => window.removeEventListener("keydown", handleGlobalEsc));

// ── Phase-reactive table lighting ──
const tableLightingClass = computed(() => {
  if (isComplete.value) return "table-light--gold";
  if (isRoundEnd.value) return "table-light--green";
  if (isJudging.value) return "table-light--amber";
  return "table-light--violet";
});

// Helper function to get player name from ID
const getPlayerName = (playerId: string): string => {
  const playerByUserId = props.players.find((p) => p.userId === playerId);
  if (playerByUserId?.name) return playerByUserId.name;
  const playerById = props.players.find((p) => p.$id === playerId);
  if (playerById?.name) return playerById.name;
  if (state.value?.players && state.value.players[playerId]) {
    return state.value.players[playerId];
  }
  return t("lobby.unknown_player");
};

// Track which cards have been revealed — synced via gameState
const revealedCards = computed<Record<string, boolean>>(() => {
  return state.value?.revealedCards || {};
});

function handleCardSubmit(cardIds: string[]) {
  const custom = blank.customFor(cardIds);
  const result = custom
    ? engine.playCard(cardIds, undefined, custom)
    : engine.playCard(cardIds);
  if (result.success) blank.reset();
  else {
    console.error("Failed to play card:", result.reason);
    notify({
      title: t("game.play_card_failed"),
      color: "error",
      icon: "i-mdi-alert-circle",
    });
  }
}

// ── Winner Flow ─────────────────────────────────────────────────
const winnerSelected = ref(false);
const localRoundWinner = ref<string | null>(null);
// Snapshot of the winner at the moment the server confirms.
// Immune to reactive state changes during the 2-second celebration delay.
const confirmedRoundWinner = ref<string | null>(null);
let nextRoundTimeout: NodeJS.Timeout | null = null;
let hasTriggeredNextRound = false;

// ── Next round via Y.Doc engine (synchronous, no retry needed) ──────
function tryStartNextRound(): boolean {
  const result = engine.nextRound();
  if (result.success) {
    playSfx(SFX.cardShuffle, { volume: 0.4 });
  } else {
    console.warn("[GameBoard] next-round failed:", result.reason);
  }
  return result.success;
}

// Schedules the auto-advance to the next round after `delayMs`. Shared by
// the winner-celebration flow and the no-winner (judge skipped) flow so
// both paths always leave roundEnd instead of soft-locking.
function scheduleNextRound(delayMs: number) {
  hasTriggeredNextRound = false;
  if (nextRoundTimeout) clearTimeout(nextRoundTimeout);

  nextRoundTimeout = setTimeout(() => {
    if (isHost.value && !hasTriggeredNextRound && !isComplete.value) {
      hasTriggeredNextRound = true;
      const ok = tryStartNextRound();
      if (ok) {
        if (!isComplete.value) winnerSelected.value = false;
      } else {
        hasTriggeredNextRound = false;
        startStalePhaseWatchdog();
      }
    } else if (!isComplete.value) {
      // Non-host: schedule a fallback attempt in case host is unavailable.
      // nextRound() is idempotent — first client to succeed transitions the
      // phase; subsequent calls return { success: false } harmlessly.
      winnerSelected.value = false;
      if (!hasTriggeredNextRound) {
        setTimeout(() => {
          if (isRoundEnd.value && !isComplete.value && !hasTriggeredNextRound) {
            console.info(
              "[GameBoard] Non-host fallback: advancing stuck round",
            );
            hasTriggeredNextRound = true;
            const ok = tryStartNextRound();
            if (ok) {
              if (!isComplete.value) winnerSelected.value = false;
            } else {
              hasTriggeredNextRound = false;
            }
          }
        }, 3000);
      }
    }
  }, delayMs);
}

// ── Phase staleness watchdog ────────────────────────────────
// If the game stays stuck in roundEnd (all retries exhausted during a
// transient outage that later resolves), periodically re-attempt.
let stalePhaseInterval: NodeJS.Timeout | null = null;

function startStalePhaseWatchdog() {
  stopStalePhaseWatchdog();
  stalePhaseInterval = setInterval(() => {
    if (
      isHost.value &&
      isRoundEnd.value &&
      !isComplete.value &&
      !hasTriggeredNextRound
    ) {
      console.info("[GameBoard] Watchdog: retrying stuck next-round…");
      hasTriggeredNextRound = true;
      const ok = tryStartNextRound();
      if (ok) {
        stopStalePhaseWatchdog();
        if (!isComplete.value) winnerSelected.value = false;
      } else {
        hasTriggeredNextRound = false;
      }
    } else if (!isRoundEnd.value) {
      stopStalePhaseWatchdog();
    }
  }, 10_000);
}

function stopStalePhaseWatchdog() {
  if (stalePhaseInterval) {
    clearInterval(stalePhaseInterval);
    stalePhaseInterval = null;
  }
}

const effectiveRoundWinner = computed(() => {
  return localRoundWinner.value || state.value?.roundWinner || null;
});

// The active game phase for the GameTable component
// During roundEnd, keep showing as "judging" so the cards/celebration stay visible.
// IMPORTANT: "submitting-complete" must stay as "submitting" — it's a brief 500ms
// window after the last card is submitted. If we switch to "judging" prematurely,
// the GameTable's pile cards disappear before the FLIP animation can capture their
// positions, causing a blank screen instead of the pile→grid spread animation.
const activePhase = computed<"submitting" | "judging">(() => {
  const phase = state.value?.phase;
  if (isJudging.value || isRoundEnd.value || isComplete.value) return "judging";
  return "submitting";
});

// The RAW phase, for controls the engine will validate against it. `activePhase`
// deliberately reports "submitting" through the brief "submitting-complete"
// window (see above), but the engine rejects a skip there — so gating the skip
// button on the display phase made it fly the pile home and then error.
const canSkipPrompt = computed(() => state.value?.phase === "submitting");

// Watch for roundWinner from the server, together with the round: a phone
// that resyncs from one round's end straight into the next's can see the same
// winner twice, which a watch on the winner alone would not fire for. The
// round's reset lives here too, so it always runs before the new winner is
// recorded rather than after (a separate watcher would wipe the snapshot).
watch(
  [() => state.value?.round, () => state.value?.roundWinner],
  ([round, newWinner], [prevRound, prevWinner]) => {
    const newRound = round !== prevRound;
    if (newRound) {
      winnerSelected.value = false;
      localRoundWinner.value = null;
      confirmedRoundWinner.value = null;
      hasTriggeredNextRound = false;
      stopStalePhaseWatchdog();
    }
    if (newWinner && (newRound || newWinner !== prevWinner)) {
      // Clear local optimistic winner since server confirmed
      localRoundWinner.value = null;

      // Snapshot the winner ID so the celebration overlay is immune
      // to reactive state changes during the 2-second delay.
      confirmedRoundWinner.value = newWinner;

      // Play sound effect (skip for judge — they already heard it in handleSelectWinner)
      if (!isJudge.value) {
        playSfx(SFX.selectWinner, { pitch: [0.95, 1.05], volume: 0.75 });
      }

      // Show the celebration after a brief delay to let winning card highlight
      setTimeout(() => {
        winnerSelected.value = true;

        // Sweep cards off table on game win
        if (isComplete.value) {
          sweepCardsOffTable();
        }

        // Play round-win fanfare when the celebration overlay appears
        playSfx(SFX.winRound, { volume: 0.25 });

        // Auto-start next round after 5 seconds
        scheduleNextRound(5000);
      }, 2000); // 2s delay to show winning card highlight before celebration
    }
  },
);

// Watch for entering roundEnd with no winner — this happens when the host
// skips the judge (useYjsGameEngine.skipJudge sets phase to roundEnd but
// roundWinner stays null). The roundWinner watch above only fires the
// auto-advance for a truthy winner, so without this the game would soft-lock
// in roundEnd forever: no timer gets scheduled and (on desktop) the
// celebration/continue UI never appears since it's gated on winnerSelected.
watch(
  () => state.value?.phase,
  (newPhase) => {
    if (newPhase === "roundEnd" && !state.value?.roundWinner) {
      scheduleNextRound(5000);
    }
  },
);

function sweepCardsOffTable() {
  const cards = document.querySelectorAll(".unified-card-container .unified-card");
  cards.forEach((card, i) => {
    const direction = i % 2 === 0 ? -1 : 1;
    gsap.to(card, {
      x: direction * (window.innerWidth + 200),
      rotation: direction * (30 + Math.random() * 60),
      opacity: 0,
      duration: 0.6 + Math.random() * 0.3,
      delay: i * 0.05,
      ease: "power2.in",
    });
  });
}

function handleSelectWinner(playerId: string) {
  // First mark the winner locally for immediate feedback
  localRoundWinner.value = playerId;

  // Mutate Y.Doc — triggers the watch above for all players via sync
  const result = engine.selectWinner(playerId);
  if (!result.success) {
    console.error("Failed to select winner:", result.reason);
    localRoundWinner.value = null;
    return;
  }

  // Play sound effect for the judge only
  playSfx(SFX.selectWinner, { pitch: [0.95, 1.05], volume: 0.75 });
}

// Skip the current black card (judge-only) — direct Y.Doc mutation
function handleSkipPrompt() {
  const result = engine.skipBlackCard();
  if (!result.success) {
    notify({ title: t("game.skip_prompt_failed"), color: "error" });
  }
}

// The skip button sits under the prompt card, but GameTable owns the pile and
// has to fly the submitted cards home BEFORE the engine clears `submissions`
// and unmounts them. So route the click through GameTable, which does that and
// emits `skip-prompt` straight back to handleSkipPrompt above. If the table
// isn't mounted there is no pile to animate, so calling the engine is correct.
const gameTableRef = ref<{ skipPrompt: () => void } | null>(null);

function requestSkipPrompt() {
  if (gameTableRef.value) gameTableRef.value.skipPrompt();
  else handleSkipPrompt();
}

// Reveal a card — direct Y.Doc mutation
function revealCard(playerId: string) {
  if (revealedCards.value[playerId]) return;
  const result = engine.revealCard(playerId);
  if (!result.success) {
    console.error("Failed to reveal card:", result.reason);
  }
}

// Clean up on unmount
onUnmounted(() => {
  if (nextRoundTimeout) clearTimeout(nextRoundTimeout);
  stopStalePhaseWatchdog();
});

// Convert spectator to player — direct Y.Doc mutation
function convertToPlayer(playerId: string) {
  // A latecomer may deal themselves in; only the host deals in someone else
  // (same rule as POST /api/players/convert).
  if (!isHost.value && playerId !== myId) return;

  const result = engine.convertToPlayer(playerId);
  if (result.success) {
    notify({
      title: t("game.player_dealt_in"),
      description: t("game.player_dealt_in_description", {
        name: getPlayerName(playerId),
      }),
      color: "success",
      icon: "i-mdi-account-plus",
    });
  } else {
    console.error("Failed to convert spectator:", result.reason);
    notify({
      title: t("game.error_player_dealt_in"),
      color: "error",
      icon: "i-mdi-alert",
    });
  }
}

/** Compact "Next round" — host skips the 5s auto-advance wait. */
function handleNextRound() {
  if (!isHost.value || isComplete.value) return;
  if (nextRoundTimeout) clearTimeout(nextRoundTimeout);
  hasTriggeredNextRound = true;
  const ok = tryStartNextRound();
  if (ok) {
    winnerSelected.value = false;
  } else {
    hasTriggeredNextRound = false;
    startStalePhaseWatchdog();
  }
}
</script>
<template>
  <div class="game-table-root" :class="tableLightingClass">
    <!-- Felt texture overlay -->
    <div v-if="!isCompactGame" class="game-table-felt"></div>
    <!-- Vignette -->
    <div v-if="!isCompactGame" class="game-table-vignette"></div>

    <!-- Ambient floating particles -->
    <div v-if="!isCompactGame" class="ambient-particles" aria-hidden="true" />

    <!-- One writer for both layouts: only one of them is ever mounted, and
         the writer teleports to the body either way. -->
    <BlankCardWriter />

    <!-- FPS-style Chat Overlay (desktop only) -->
    <GameChatOverlay v-if="!isCompactGame" ref="gameChatRef" />

    <!-- Corner HUD Controls (desktop only) -->
    <CornerControls
      v-if="!isCompactGame"
      :unread-count="gameChatRef?.unreadCount ?? 0"
      @toggle-chat="gameChatRef?.toggleChat()"
      @toggle-settings="escMenuOpen = true"
      @open-menu="escMenuOpen = true"
    />

    <!-- ESC Menu Overlay -->
    <GameEscMenu
      :open="escMenuOpen"
      :sheet="isCompactGame"
      :lobby-code="props.lobby?.code"
      :is-host="isHost"
      :game-settings="lobbyReactive.settings.value"
      :player-actions="playerActions"
      @close="escMenuOpen = false"
      @leave="emit('leave')"
      @toggle-chat="handleMenuChat"
      @skip-judge="emit('skip-judge'); escMenuOpen = false"
      @reset-game="emit('reset-game'); escMenuOpen = false"
      @skip-player="emit('skip-player', $event)"
      @convert-spectator="convertToPlayer"
      @remove-player="handleRemovePlayer"
    />

    <!-- Compact (phone) layout -->
    <template v-if="isCompactGame">
      <CompactGameLayout
        class="relative z-10"
        :phase="state?.phase || 'submitting'"
        :black-card="blackCard"
        :my-hand="myHand"
        :my-submission="mySubmission"
        :submissions="submissions"
        :revealed-cards="revealedCards"
        :scores="state?.scores || {}"
        :goal="lobbyReactive.settings.value?.maxPoints || 10"
        :round="state?.round || 1"
        :my-id="myId"
        :is-judge="isJudge"
        :is-host="isHost"
        :is-spectator="isSpectator"
        :players="props.players"
        :judge-id="judgeId"
        :card-texts="handCardTexts"
        :effective-round-winner="effectiveRoundWinner"
        :confirmed-round-winner="confirmedRoundWinner"
        :winner-selected="winnerSelected"
        :winning-cards="state?.winningCards || []"
        :reading-aloud="readingAloud"
        :prompt-serial="state?.promptSerial"
        :black-skip-used="state?.blackSkipUsed"
        :skipped-players="state?.skippedPlayers || []"
        :needs-manual-draw="!!needsManualDraw"
        :draw-count="drawCount"
        :chat-unread="chatUnread"
        @select-cards="handleCardSubmit"
        @reveal-card="revealCard"
        @select-winner="handleSelectWinner"
        @read-aloud="handleReadAloud"
        @next-round="handleNextRound"
        @skip-prompt="handleSkipPrompt"
        @draw="handleDeckDraw"
        @deal-in="convertToPlayer(myId)"
        @open-menu="escMenuOpen = true"
        @open-chat="openChat"
      />
      <CompactChatSheet
        v-model:open="chatOpen"
        :messages="lobbyReactive.chat.value"
      />
    </template>

    <!-- Desktop Layout -->
    <div v-else class="min-h-dvh flex flex-col relative z-10">
      <GameHeader
        :state="state as any"
        :is-submitting="isSubmitting"
        :is-judging="isJudging"
        :is-round-end="isRoundEnd"
        :is-complete="isComplete"
        :judge-id="judgeId ?? undefined"
        :players="props.players"
        :submissions="submissions"
        :scores="state?.scores || {}"
        :max-points="lobbyReactive.settings.value?.maxPoints || 10"
        :host-user-id="props.lobby?.hostUserId || ''"
        :my-id="myId"
        :round-winner="effectiveRoundWinner"
        :skipped-players="state?.skippedPlayers || []"
        @skip-player="emit('skip-player', $event)"
      />

      <main class="flex-1 p-2 md:p-6 flex flex-col overflow-hidden relative">
        <!-- Card Decks — black left, white right -->
        <div class="deck-zone deck-zone--black">
          <BlackCardDeck :black-card="blackCard ?? undefined" :scale="75" />
          <!-- Under the prompt rather than in the bottom judge banner: the
               judge is reading the card when they decide it is a dud, and
               that is where they look for the way out of it. -->
          <UButton
            v-if="blackCard && isJudge && isParticipant && canSkipPrompt"
            class="deck-skip-btn"
            size="sm"
            color="warning"
            variant="soft"
            icon="i-mdi-debug-step-over"
            block
            :disabled="state?.blackSkipUsed"
            @click="requestSkipPrompt"
          >
            {{
              state?.blackSkipUsed
                ? t("game.skip_prompt_used")
                : t("game.skip_prompt")
            }}
          </UButton>
        </div>
        <div class="deck-zone deck-zone--white">
          <WhiteCardDeck
            :scale="75"
            :interactive="needsManualDraw"
            :needs-draw="needsManualDraw"
            :draw-count="drawCount"
            @draw="handleDeckDraw"
          />
        </div>

        <!-- Unified Game Table (submission + judging + winner celebration) -->
        <GameTable
          ref="gameTableRef"
          v-if="isSubmitting || isJudging || isRoundEnd || isComplete"
          :is-judge="isJudge"
          :submissions="submissions"
          :my-id="myId"
          :black-card="blackCard"
          :my-hand="myHand"
          :is-participant="isParticipant"
          :is-spectator="isSpectator"
          :is-host="isHost"
          :players="props.players"
          :phase="activePhase"
          :prompt-serial="state?.promptSerial"
          :black-skip-used="state?.blackSkipUsed"
          :revealed-cards="revealedCards"
          :effective-round-winner="effectiveRoundWinner"
          :confirmed-round-winner="confirmedRoundWinner"
          :winner-selected="winnerSelected"
          :winning-cards="state?.winningCards || []"
          :scores="state?.scores || {}"
          :judge-id="judgeId"
          :reading-aloud="readingAloud"
          :card-texts="handCardTexts"
          :draw-slots="drawCount"
          @select-cards="handleCardSubmit"
          @convert-to-player="convertToPlayer"
          @select-winner="handleSelectWinner"
          @reveal-card="revealCard"
          @read-aloud="handleReadAloud"
          @skip-player="emit('skip-player', $event)"
          @skip-prompt="handleSkipPrompt"
          @draw="handleDeckDraw"
        />

        <!-- Waiting State -->
        <div
          v-else-if="!isComplete"
          class="text-center italic text-gray-500 mt-10"
        >
          {{ t("game.waiting") }}
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
/* ─── Game Table Surface ──────────────────────────────────── */
.game-table-root {
  position: relative;
  width: 100%;
  min-height: 100vh;
  min-height: 100dvh;
  overscroll-behavior: none;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  perspective: 1200px;
  transition: background 1s ease;
}

/* Phase-reactive lighting via radial gradient */
.table-light--violet {
  background: radial-gradient(
    ellipse at 50% 40%,
    rgba(99, 102, 241, 0.08) 0%,
    #0f1729 50%,
    #0a0e1a 100%
  );
}

.table-light--amber {
  background: radial-gradient(
    ellipse at 50% 40%,
    rgba(245, 158, 11, 0.08) 0%,
    #0f1729 50%,
    #0a0e1a 100%
  );
}

.table-light--green {
  background: radial-gradient(
    ellipse at 50% 40%,
    rgba(34, 197, 94, 0.08) 0%,
    #0f1729 50%,
    #0a0e1a 100%
  );
}

.table-light--gold {
  background: radial-gradient(
    ellipse at 50% 40%,
    rgba(234, 179, 8, 0.12) 0%,
    #0f1729 50%,
    #0a0e1a 100%
  );
}

/* Felt texture */
.game-table-felt {
  position: fixed;
  inset: 0;
  background-image: url("/img/textures/noise.png");
  opacity: 0.06;
  pointer-events: none;
  z-index: 0;
}

/* Edge vignette */
.game-table-vignette {
  position: fixed;
  inset: 0;
  background: radial-gradient(
    ellipse at 50% 50%,
    transparent 40%,
    rgba(0, 0, 0, 0.55) 100%
  );
  pointer-events: none;
  z-index: 0;
}

/* ─── Deck Zones (flanking left/right) ────────────────────── */
.deck-zone {
  position: absolute;
  z-index: 10;
  top: 50%;
  transform: translateY(-50%);
}

.deck-zone--black {
  left: 1rem;
}

/* Anchored below the prompt card and deliberately OUT of the flow.
   `.deck-zone` is centred with `top: 50%; transform: translateY(-50%)`, so a
   button that contributes height makes the card jump up when it mounts and
   drop back when it unmounts — which is exactly what a once-per-round control
   does. Absolute positioning keeps the card still.

   `left: 0; right: 0` spans the zone, whose width is the card's, so the label
   can wrap instead of growing past the card and off the left edge. The extra
   offset past 100% clears the stacked deck layers, which sit ~10px below the
   top card without adding to its height. */
.deck-skip-btn {
  position: absolute;
  top: calc(100% + 2rem);
  left: 0;
  right: 0;
  justify-content: center;
  white-space: normal;
  line-height: 1.2;
}

.deck-zone--white {
  right: 1rem;
}

@media (min-width: 768px) {
  .deck-zone--black {
    left: 1.5rem;
  }

  .deck-zone--white {
    right: 1.5rem;
  }
}

@media (min-width: 1280px) {
  .deck-zone--black {
    left: 2.5rem;
  }

  .deck-zone--white {
    right: 2.5rem;
  }
}
</style>
