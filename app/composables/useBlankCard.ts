import type { ComputedRef, InjectionKey, Ref } from "vue";
import type { CardTexts } from "~/types/gamecards";
import type { CustomCardInput } from "~/composables/useYjsGameEngine";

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
}

export const BLANK_CARD_KEY: InjectionKey<BlankCardApi> = Symbol("blankCard");

export function provideBlankCard(_src: BlankCardSource): BlankCardApi {
  throw new Error("not implemented");
}

export function useBlankCard(): BlankCardApi | null {
  return null;
}
