import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as Y from "yjs";
import { shallowRef, ref } from "vue";
import { useYjsGameEngine } from "~/composables/useYjsGameEngine";
import type { LobbyDocResult } from "~/composables/useLobbyDoc";
import { readSubmissions } from "~/utils/submissions";
import { BLANK_SLOT_ID, readCustomCards } from "~/utils/customCards";
import {
  watchDoc,
  expectTrackedDocsUnwedged,
} from "../helpers/gameInvariants";

function wrapDoc(ydoc: Y.Doc): LobbyDocResult {
  return watchDoc({
    doc: shallowRef(ydoc),
    connect: async () => {},
    disconnect: () => {},
    awareness: shallowRef(null),
    synced: ref(false),
    connected: ref(false),
    lobbyCode: ref("ABCD"),
    getMeta: () => ydoc.getMap("meta"),
    getSettings: () => ydoc.getMap("settings"),
    getGameState: () => ydoc.getMap("gameState"),
    getSubmissions: () => ydoc.getMap("submissions"),
    getCustomCards: () => ydoc.getMap("customCards"),
    getCards: () => ydoc.getMap("cards"),
    getHands: () => ydoc.getMap("hands"),
    getPlayers: () => ydoc.getMap("players"),
    getChat: () => ydoc.getArray("chat"),
  } as unknown as LobbyDocResult);
}

const PLAYERS = ["judge-1", "p-2", "p-3"];
const CID = "custom:11111111-1111-4111-8111-111111111111";
const CID2 = "custom:22222222-2222-4222-8222-222222222222";

/** A round in `submitting`, every hand full, nobody submitted yet. */
function seedSubmitting(
  stub: LobbyDocResult,
  opts: { blankCards?: boolean; pick?: number } = {},
) {
  stub.getMeta().set("hostUserId", "judge-1");

  const settings = stub.getSettings();
  settings.set("cardsPerPlayer", 10);
  settings.set("maxPick", 3);
  settings.set("manualDraw", false);
  if (opts.blankCards !== undefined) settings.set("blankCards", opts.blankCards);

  const players = stub.getPlayers();
  for (const id of PLAYERS) {
    players.set(
      id,
      JSON.stringify({ userId: id, name: id, playerType: "player" }),
    );
  }

  const hands = stub.getHands();
  for (const id of PLAYERS) {
    hands.set(
      id,
      JSON.stringify(Array.from({ length: 10 }, (_, i) => `${id}-c${i}`)),
    );
  }

  const cards = stub.getCards();
  cards.set("whiteDeck", JSON.stringify(["w1", "w2", "w3"]));
  cards.set("discardWhite", "[]");
  cards.set("discardBlack", "[]");
  cards.set("blackDeck", "[]");

  const gs = stub.getGameState();
  gs.set("phase", "submitting");
  gs.set("round", 5);
  gs.set("judgeId", "judge-1");
  gs.set("playerOrder", JSON.stringify(PLAYERS));
  gs.set("scores", JSON.stringify({ "judge-1": 0, "p-2": 0, "p-3": 0 }));
  gs.set("blackCard", JSON.stringify({ id: "black-1", pick: opts.pick ?? 1 }));
  gs.set("submissions", "{}");
  gs.set("revealedCards", "{}");
  gs.set("skippedPlayers", "[]");
}

function setup(opts: { blankCards?: boolean; pick?: number } = {}) {
  const ydoc = new Y.Doc();
  const stub = wrapDoc(ydoc);
  seedSubmitting(stub, { blankCards: true, ...opts });
  return { ydoc, stub };
}

function engineFor(stub: LobbyDocResult, userId: string) {
  vi.stubGlobal("useUserStore", () => ({ user: { id: userId } }));
  return useYjsGameEngine(stub);
}

function readSubs(stub: LobbyDocResult): Record<string, string[]> {
  return readSubmissions(stub.getGameState(), stub.getSubmissions());
}

function hand(stub: LobbyDocResult, id: string): string[] {
  return JSON.parse(stub.getHands().get(id) as string) as string[];
}

function expectNothingWritten(stub: LobbyDocResult) {
  expect(readSubs(stub)).toEqual({});
  expect(stub.getCustomCards().size).toBe(0);
  expect(hand(stub, "p-2")).toHaveLength(10);
}

function sync(a: Y.Doc, b: Y.Doc) {
  const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(b, fromA);
  Y.applyUpdate(a, fromB);
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.useFakeTimers();
});

// Registered first so it runs last: the wedge check needs fake timers on.
afterEach(() => {
  vi.useRealTimers();
});

afterEach(expectTrackedDocsUnwedged);

describe("playCard with a blank card", () => {
  it("plays a written card on a pick-1 prompt", () => {
    const { stub } = setup();

    const result = engineFor(stub, "p-2").playCard([CID], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({ success: true });
    expect(readSubs(stub)["p-2"]).toEqual([CID]);
    expect(readCustomCards(stub.getCustomCards())[CID]).toEqual({
      text: "hello",
      authorId: "p-2",
    });
    expect(hand(stub, "p-2")).toHaveLength(10);
  });

  it("keeps slot order with the custom id second", () => {
    const { stub } = setup({ pick: 2 });

    const result = engineFor(stub, "p-2").playCard(["p-2-c0", CID], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({ success: true });
    expect(readSubs(stub)["p-2"]).toEqual(["p-2-c0", CID]);
    expect(hand(stub, "p-2")).toEqual(
      Array.from({ length: 9 }, (_, i) => `p-2-c${i + 1}`),
    );
  });

  it.each([
    ["missing", undefined],
    ["off", false],
  ])("rejects a written card when the rule is %s", (_label, flag) => {
    const { stub } = setup({ blankCards: flag });

    const result = engineFor(stub, "p-2").playCard([CID], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({ success: false, reason: "Blank cards are off" });
    expectNothingWritten(stub);
  });

  it("rejects two written cards in one play", () => {
    const { stub } = setup({ pick: 2 });

    const result = engineFor(stub, "p-2").playCard([CID, CID2], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({
      success: false,
      reason: "Only one blank card per play",
    });
    expectNothingWritten(stub);
  });

  it.each([
    ["empty", ""],
    ["101 chars", "a".repeat(101)],
    ["markup", "<i>"],
  ])("rejects %s text", (_label, text) => {
    const { stub } = setup();

    const result = engineFor(stub, "p-2").playCard([CID], "p-2", {
      id: CID,
      text,
    });

    expect(result).toEqual({
      success: false,
      reason: "Blank card text is invalid",
    });
    expectNothingWritten(stub);
  });

  it("rejects an id already in customCards", () => {
    const { stub } = setup();
    stub
      .getCustomCards()
      .set(CID, JSON.stringify({ text: "earlier", authorId: "p-3" }));

    const result = engineFor(stub, "p-2").playCard([CID], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({
      success: false,
      reason: "Blank card already used",
    });
    expect(readSubs(stub)).toEqual({});
    expect(readCustomCards(stub.getCustomCards())[CID]).toEqual({
      text: "earlier",
      authorId: "p-3",
    });
  });

  it("rejects a play with the wrong number of cards", () => {
    const { stub } = setup({ pick: 2 });

    const result = engineFor(stub, "p-2").playCard([CID], "p-2", {
      id: CID,
      text: "hello",
    });

    expect(result).toEqual({ success: false, reason: "Wrong number of cards" });
    expectNothingWritten(stub);
  });

  it("rejects a custom id with no text argument", () => {
    const { stub } = setup();

    const result = engineFor(stub, "p-2").playCard([CID], "p-2");

    expect(result).toEqual({
      success: false,
      reason: "Blank card text is invalid",
    });
    expectNothingWritten(stub);
  });

  it("rejects text for an id that is not in the play", () => {
    const { stub } = setup({ pick: 2 });

    const result = engineFor(stub, "p-2").playCard(["p-2-c0", CID], "p-2", {
      id: CID2,
      text: "hello",
    });

    expect(result).toEqual({
      success: false,
      reason: "Blank card text is invalid",
    });
    expectNothingWritten(stub);
  });

  it("rejects the blank slot placeholder", () => {
    const { stub } = setup();

    const result = engineFor(stub, "p-2").playCard([BLANK_SLOT_ID], "p-2");

    expect(result).toEqual({ success: false, reason: "Cards not in hand" });
    expectNothingWritten(stub);
  });

  it("writes the play and the text in one update", () => {
    const { ydoc, stub } = setup();
    const engine = engineFor(stub, "p-2");
    const before = Y.encodeStateAsUpdate(ydoc);

    const updates: Uint8Array[] = [];
    const onUpdate = (u: Uint8Array) => updates.push(u);
    ydoc.on("update", onUpdate);
    engine.playCard([CID], "p-2", { id: CID, text: "hello" });
    ydoc.off("update", onUpdate);

    expect(updates).toHaveLength(1);

    // Replay that one update on a copy of the pre-play doc: it alone must
    // carry both the submission and the text.
    const replica = new Y.Doc();
    Y.applyUpdate(replica, before);
    Y.applyUpdate(replica, updates[0]!);
    expect(replica.getMap("submissions").has("p-2")).toBe(true);
    expect(replica.getMap("customCards").has(CID)).toBe(true);
  });

  it("two concurrent custom plays both survive", () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const stubA = wrapDoc(docA);
    const stubB = wrapDoc(docB);
    seedSubmitting(stubA, { blankCards: true });
    sync(docA, docB);

    engineFor(stubA, "p-2").playCard([CID], "p-2", { id: CID, text: "one" });
    engineFor(stubB, "p-3").playCard([CID2], "p-3", { id: CID2, text: "two" });

    sync(docA, docB);

    expect(readSubs(stubA)).toEqual({ "p-2": [CID], "p-3": [CID2] });
    expect(readCustomCards(stubA.getCustomCards())).toEqual({
      [CID]: { text: "one", authorId: "p-2" },
      [CID2]: { text: "two", authorId: "p-3" },
    });
  });
});

describe("blank cards off — parity", () => {
  it("a normal play leaves the same doc state as before", () => {
    const { stub } = setup({ blankCards: undefined });

    const result = engineFor(stub, "p-2").playCard(["p-2-c3"], "p-2");

    expect(result).toEqual({ success: true });
    expect(stub.getHands().toJSON()).toEqual({
      "judge-1": JSON.stringify(
        Array.from({ length: 10 }, (_, i) => `judge-1-c${i}`),
      ),
      "p-2": JSON.stringify(
        ["c0", "c1", "c2", "c4", "c5", "c6", "c7", "c8", "c9"].map(
          (c) => `p-2-${c}`,
        ),
      ),
      "p-3": JSON.stringify(Array.from({ length: 10 }, (_, i) => `p-3-c${i}`)),
    });
    expect(stub.getSubmissions().toJSON()).toEqual({
      "p-2": JSON.stringify(["p-2-c3"]),
    });
    expect(stub.getGameState().toJSON()).toEqual({
      phase: "submitting",
      round: 5,
      judgeId: "judge-1",
      playerOrder: JSON.stringify(PLAYERS),
      scores: JSON.stringify({ "judge-1": 0, "p-2": 0, "p-3": 0 }),
      blackCard: JSON.stringify({ id: "black-1", pick: 1 }),
      submissions: "{}",
      revealedCards: "{}",
      skippedPlayers: "[]",
    });
    expect(stub.getCustomCards().size).toBe(0);
  });

  it("still accepts a play with the wrong card count", () => {
    const { stub } = setup({ blankCards: undefined });

    const result = engineFor(stub, "p-2").playCard(
      ["p-2-c0", "p-2-c1"],
      "p-2",
    );

    expect(result).toEqual({ success: true });
    expect(readSubs(stub)["p-2"]).toEqual(["p-2-c0", "p-2-c1"]);
    expect(stub.getCustomCards().size).toBe(0);
  });
});

describe("blank card lifecycle", () => {
  const TEXT = { text: "hello", authorId: "p-2" };

  function cardsList(stub: LobbyDocResult, key: string): string[] {
    return JSON.parse(stub.getCards().get(key) as string) as string[];
  }

  function customIn(ids: string[]): string[] {
    return ids.filter((id) => id.startsWith("custom:"));
  }

  /** Adds a fourth player, so one leaving still leaves enough to play. */
  function addFourthPlayer(stub: LobbyDocResult) {
    stub
      .getPlayers()
      .set("p-4", JSON.stringify({ userId: "p-4", name: "p-4", playerType: "player" }));
    stub
      .getHands()
      .set("p-4", JSON.stringify(Array.from({ length: 10 }, (_, i) => `p-4-c${i}`)));
    stub
      .getGameState()
      .set("playerOrder", JSON.stringify([...PLAYERS, "p-4"]));
  }

  /** p-2 plays a written card, p-3 a printed one, then the round settles. */
  function toJudging(stub: LobbyDocResult) {
    engineFor(stub, "p-2").playCard([CID], "p-2", { id: CID, text: "hello" });
    engineFor(stub, "p-3").playCard(["p-3-c0"], "p-3");
    vi.advanceTimersByTime(1_000);
    expect(stub.getGameState().get("phase")).toBe("judging");
  }

  function toRoundEnd(stub: LobbyDocResult) {
    toJudging(stub);
    const result = engineFor(stub, "judge-1").selectWinner("p-2");
    expect(result.success).toBe(true);
  }

  it("selectWinner keeps the written card out of the discard pile", () => {
    const { stub } = setup();
    toRoundEnd(stub);

    const discard = cardsList(stub, "discardWhite");
    expect(customIn(discard)).toEqual([]);
    expect(discard).toContain("p-3-c0");
    expect(
      JSON.parse(stub.getGameState().get("winningCards") as string),
    ).toEqual([CID]);
  });

  it("judge leaving mid-round clears written cards", () => {
    const { stub } = setup();
    addFourthPlayer(stub);
    engineFor(stub, "p-2").playCard([CID], "p-2", { id: CID, text: "hello" });
    engineFor(stub, "p-3").playCard(["p-3-c0"], "p-3");

    engineFor(stub, "p-2").handlePlayerLeave("judge-1");

    expect(customIn(cardsList(stub, "discardWhite"))).toEqual([]);
    expect(cardsList(stub, "discardWhite")).toContain("p-3-c0");
    expect(stub.getCustomCards().size).toBe(0);
  });

  it("skipBlackCard returns printed cards but not the written one", () => {
    const { stub } = setup({ pick: 2 });
    stub.getCards().set("blackDeck", JSON.stringify(["black-2"]));
    engineFor(stub, "p-2").playCard(["p-2-c0", CID], "p-2", {
      id: CID,
      text: "hello",
    });

    const result = engineFor(stub, "judge-1").skipBlackCard();

    expect(result).toEqual({ success: true });
    expect(hand(stub, "p-2")).toHaveLength(10);
    expect(hand(stub, "p-2")).toContain("p-2-c0");
    expect(customIn(hand(stub, "p-2"))).toEqual([]);
    expect(stub.getCustomCards().size).toBe(0);
  });

  it("nextRound clears written cards and leaks no custom id", () => {
    const { stub } = setup();
    toRoundEnd(stub);
    expect(readCustomCards(stub.getCustomCards())[CID]).toEqual(TEXT);

    expect(engineFor(stub, "judge-1").nextRound()).toEqual({ success: true });

    expect(stub.getCustomCards().size).toBe(0);
    expect(customIn(cardsList(stub, "whiteDeck"))).toEqual([]);
    expect(customIn(cardsList(stub, "discardWhite"))).toEqual([]);
    for (const id of PLAYERS) expect(customIn(hand(stub, id))).toEqual([]);
  });

  it("nextRound strips stray custom ids an old client left behind", () => {
    const { stub } = setup();
    toRoundEnd(stub);
    const STRAY = "custom:99999999-9999-4999-8999-999999999999";
    stub
      .getHands()
      .set(
        "p-3",
        JSON.stringify([...Array.from({ length: 9 }, (_, i) => `p-3-k${i}`), STRAY]),
      );
    stub.getCards().set("discardWhite", JSON.stringify(["d1", STRAY]));
    stub
      .getCards()
      .set("whiteDeck", JSON.stringify([STRAY, "x1", "x2", "x3", "x4"]));

    expect(engineFor(stub, "judge-1").nextRound()).toEqual({ success: true });

    expect(customIn(hand(stub, "p-3"))).toEqual([]);
    expect(hand(stub, "p-3")).toHaveLength(10);
    expect(customIn(cardsList(stub, "discardWhite"))).toEqual([]);
    expect(customIn(cardsList(stub, "whiteDeck"))).toEqual([]);
  });

  it("nextRound leaves the decks unwritten when nothing was stripped", () => {
    const { stub } = setup();
    stub.getSettings().set("manualDraw", true);
    // No written card is played, so no custom id exists anywhere.
    engineFor(stub, "p-2").playCard(["p-2-c0"], "p-2");
    engineFor(stub, "p-3").playCard(["p-3-c0"], "p-3");
    vi.advanceTimersByTime(1_000);
    expect(engineFor(stub, "judge-1").selectWinner("p-2").success).toBe(true);

    // manualDraw skips the refill, so top the hands up by hand.
    for (const id of PLAYERS) {
      stub
        .getHands()
        .set(id, JSON.stringify(Array.from({ length: 10 }, (_, i) => `${id}-k${i}`)));
    }

    const changed: string[] = [];
    stub.getCards().observe((event) => {
      for (const key of event.keysChanged) changed.push(key);
    });

    expect(engineFor(stub, "judge-1").nextRound()).toEqual({ success: true });

    expect(changed).not.toContain("whiteDeck");
  });

  it("resetGame clears written cards", () => {
    const { stub } = setup();
    toRoundEnd(stub);

    engineFor(stub, "judge-1").resetGame();

    expect(stub.getCustomCards().size).toBe(0);
  });

  // Return to lobby is resetGame (useAutoReturn, useLobby.resetGameState).
  // markReturnedToLobby only flags one player: the others still see the
  // game-over screen, so the winning text must stay until the reset.
  it("return to lobby keeps the text until the reset, then clears it", () => {
    const { stub } = setup();
    stub.getSettings().set("maxPoints", 1);
    toRoundEnd(stub);
    const engine = engineFor(stub, "judge-1");

    engine.markReturnedToLobby("p-2");
    expect(readCustomCards(stub.getCustomCards())[CID]).toEqual(TEXT);

    engine.resetGame();
    expect(stub.getCustomCards().size).toBe(0);
  });

  it("game end keeps the winning text", () => {
    const { stub } = setup();
    stub.getSettings().set("maxPoints", 1);

    toRoundEnd(stub);

    expect(stub.getGameState().get("phase")).toBe("complete");
    expect(readCustomCards(stub.getCustomCards())[CID]).toEqual(TEXT);
  });

  it("player leave removes their custom entry", () => {
    const { stub } = setup();
    addFourthPlayer(stub);
    engineFor(stub, "p-2").playCard([CID], "p-2", { id: CID, text: "hello" });
    engineFor(stub, "p-3").playCard([CID2], "p-3", { id: CID2, text: "two" });

    engineFor(stub, "judge-1").handlePlayerLeave("p-2");

    expect(readSubs(stub)["p-2"]).toBeUndefined();
    expect(readCustomCards(stub.getCustomCards())).toEqual({
      [CID2]: { text: "two", authorId: "p-3" },
    });
  });
});
