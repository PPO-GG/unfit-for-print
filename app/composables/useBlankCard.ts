// The blank card a player writes on before they submit. The draft is
// client-only: nothing reaches the doc until playCard carries it. GameBoard
// provides one instance; the hand and the writer inject it.
import {
  computed,
  inject,
  provide,
  ref,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from "vue";
import type { CardTexts } from "~/types/gamecards";
import type { CustomCardInput } from "~/composables/useYjsGameEngine";
import {
  BLANK_SLOT_ID,
  newCustomCardId,
  validateCustomText,
} from "~/utils/customCards";
import { isNewPrompt } from "~/utils/roundBoundary";

export interface BlankCardApi {
  enabled: ComputedRef<boolean>;
  draft: Readonly<Ref<{ id: string; text: string } | null>>;
  writerOpen: Ref<boolean>;
  handWithBlank(hand: string[]): string[];
  draftTexts: ComputedRef<CardTexts>;
  open(): void;
  commit(text: string): { ok: boolean; reason?: string };
  cancel(): void;
  customFor(cardIds: string[]): CustomCardInput | undefined;
  reset(): void;
}

export interface BlankCardSource {
  settings: Readonly<Ref<{ blankCards?: boolean } | null | undefined>>;
  gameState: Readonly<
    Ref<
      | {
          phase: string;
          judgeId: string | null;
          submissions?: Record<string, string[]>;
          skippedPlayers?: string[];
          promptSerial?: number;
        }
      | null
      | undefined
    >
  >;
  myId: string;
  /** False for a spectator, who has no hand to add a blank to. Missing = true. */
  isParticipant?: () => boolean;
}

export const BLANK_CARD_KEY: InjectionKey<BlankCardApi> = Symbol("blankCard");

export function provideBlankCard(src: BlankCardSource): BlankCardApi {
  const draft = ref<{ id: string; text: string } | null>(null);
  const writerOpen = ref(false);

  const enabled = computed(() => {
    const s = src.gameState.value;
    return (
      !!src.settings.value?.blankCards &&
      (src.isParticipant?.() ?? true) &&
      s?.phase === "submitting" &&
      s.judgeId !== src.myId &&
      !s.submissions?.[src.myId] &&
      !(s.skippedPlayers ?? []).includes(src.myId)
    );
  });

  function reset() {
    draft.value = null;
    writerOpen.value = false;
  }
  // Only a real move between two defined phases resets; a reconnect can show
  // the phase as missing for a moment, and that must not cost the draft.
  watch(
    () => src.gameState.value?.phase,
    (next, prev) => {
      if (next && prev && next !== prev) reset();
    },
  );
  // A skip swaps the prompt without a phase change.
  watch(
    () => src.gameState.value?.promptSerial,
    (next, prev) => {
      if (isNewPrompt(next, prev)) reset();
    },
  );
  watch(
    () => !!src.settings.value?.blankCards,
    (on) => {
      if (!on) reset();
    },
  );

  const api: BlankCardApi = {
    enabled,
    draft,
    writerOpen,
    handWithBlank: (hand) =>
      enabled.value ? [...hand, draft.value?.id ?? BLANK_SLOT_ID] : hand,
    draftTexts: computed<CardTexts>(() =>
      draft.value ? { [draft.value.id]: { text: draft.value.text, pack: "" } } : {},
    ),
    open: () => {
      writerOpen.value = true;
    },
    commit: (text) => {
      if (!enabled.value) return { ok: false, reason: "disabled" };
      const result = validateCustomText(text);
      if (!result.ok) return { ok: false, reason: result.reason };
      draft.value = { id: draft.value?.id ?? newCustomCardId(), text: result.text };
      writerOpen.value = false;
      return { ok: true };
    },
    cancel: reset,
    // playCard rejects a custom card whose id is not in the play.
    customFor: (cardIds) =>
      draft.value && cardIds.includes(draft.value.id)
        ? { id: draft.value.id, text: draft.value.text }
        : undefined,
    reset,
  };
  provide(BLANK_CARD_KEY, api);
  return api;
}

/** The board's blank card, or null outside GameBoard. */
export function useBlankCard(): BlankCardApi | null {
  return inject(BLANK_CARD_KEY, null);
}
