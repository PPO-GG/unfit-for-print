// Blank cards — a player writes their own white card.
//
// The written text is never a row in the database, so it cannot travel as a
// card id the way a normal card does. A custom card is the id
// `custom:<uuid>`, and its text lives in a round-scoped `customCards` Y.Map
// keyed by that id (value: JSON `{ text, authorId }`). Per-key writes, like
// `submissions`, so two players writing at once cannot clobber each other.
// This module stays Yjs-free: it takes a Map-like so tests use a plain Map.

import type { CardTexts } from "~/types/gamecards";
import {
  CUSTOM_CARD_MAX_LENGTH,
  validateCardText,
  type CardTextResult,
} from "#shared/cardText";

export const CUSTOM_CARD_PREFIX = "custom:";
/** The placeholder a blank card holds in a hand until its text is written. */
export const BLANK_SLOT_ID = "blank:slot";

export interface CustomCard {
  text: string;
  authorId: string;
}

/** Minimal structural view of the `customCards` Y.Map. */
export interface CustomCardsMapLike {
  entries(): IterableIterator<[string, any]>;
  keys(): IterableIterator<string>;
  get(key: string): any;
  set(key: string, value: string): unknown;
  delete(key: string): void;
  has(key: string): boolean;
}

export function isCustomCardId(id: unknown): id is string {
  return typeof id === "string" && id.startsWith(CUSTOM_CARD_PREFIX);
}

export function newCustomCardId(): string {
  return `${CUSTOM_CARD_PREFIX}${crypto.randomUUID()}`;
}

export function validateCustomText(input: unknown): CardTextResult {
  return validateCardText(input, CUSTOM_CARD_MAX_LENGTH);
}

function parseCustomCard(raw: unknown): CustomCard | null {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      typeof value.text === "string" &&
      typeof value.authorId === "string"
    ) {
      return { text: value.text, authorId: value.authorId };
    }
  } catch {
    /* a malformed entry must not hide the others */
  }
  return null;
}

/** The one parser for raw map values; skips malformed and unprefixed keys. */
export function parseCustomCards(
  record: Record<string, unknown>,
): Record<string, CustomCard> {
  const result: Record<string, CustomCard> = {};
  for (const [id, raw] of Object.entries(record)) {
    if (!isCustomCardId(id)) continue;
    const card = parseCustomCard(raw);
    if (card) result[id] = card;
  }
  return result;
}

export function readCustomCards(
  map: CustomCardsMapLike,
): Record<string, CustomCard> {
  return parseCustomCards(Object.fromEntries(map.entries()));
}

export function writeCustomCard(
  map: CustomCardsMapLike,
  id: string,
  card: CustomCard,
): void {
  map.set(id, JSON.stringify(card));
}

export function clearCustomCards(map: CustomCardsMapLike): void {
  for (const key of [...map.keys()]) map.delete(key);
}

export function removeCustomCardsBy(
  map: CustomCardsMapLike,
  authorId: string,
): void {
  for (const [id, card] of Object.entries(readCustomCards(map))) {
    if (card.authorId === authorId) map.delete(id);
  }
}

export function withoutCustomIds(ids: string[]): string[] {
  return ids.filter((id) => !isCustomCardId(id));
}

/** Overlays written texts onto resolved card texts, without mutating either. */
export function withCustomTexts(
  texts: CardTexts,
  custom: Record<string, CustomCard>,
): CardTexts {
  const result: CardTexts = { ...texts };
  for (const [id, card] of Object.entries(custom)) {
    result[id] = { text: card.text, pack: "" };
  }
  return result;
}
