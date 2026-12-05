// STUB — implemented in the green commit.
import type { CardTexts } from "~/types/gamecards";
import type { CardTextResult } from "#shared/cardText";

export const CUSTOM_CARD_PREFIX = "custom:";
export const BLANK_SLOT_ID = "blank:slot";
export interface CustomCard { text: string; authorId: string }
export interface CustomCardsMapLike {
  entries(): IterableIterator<[string, any]>;
  keys(): IterableIterator<string>;
  get(key: string): any;
  set(key: string, value: string): unknown;
  delete(key: string): void;
  has(key: string): boolean;
}
export function isCustomCardId(_id: unknown): _id is string { return false; }
export function newCustomCardId(): string { return ""; }
export function validateCustomText(_input: unknown): CardTextResult { return { ok: false, reason: "stub" }; }
export function parseCustomCards(_r: Record<string, unknown>): Record<string, CustomCard> { return {}; }
export function readCustomCards(_m: CustomCardsMapLike): Record<string, CustomCard> { return {}; }
export function writeCustomCard(_m: CustomCardsMapLike, _id: string, _c: CustomCard): void {}
export function clearCustomCards(_m: CustomCardsMapLike): void {}
export function removeCustomCardsBy(_m: CustomCardsMapLike, _a: string): void {}
export function withoutCustomIds(ids: string[]): string[] { return ids; }
export function withCustomTexts(texts: CardTexts, _c: Record<string, CustomCard>): CardTexts { return texts; }
