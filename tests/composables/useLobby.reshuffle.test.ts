import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { createPinia, setActivePinia } from "pinia";

// Reshuffling hands clears the round's submissions, so it must clear the
// written (blank) card texts that belong to them too.

const state = vi.hoisted(() => ({ ydoc: null as any }));

vi.stubGlobal("useNuxtApp", () => ({ $activityFetch: vi.fn() }));

vi.mock("~/composables/useLobbyDoc", async () => {
  const Y = await import("yjs");
  state.ydoc = new Y.Doc();
  const d = state.ydoc;
  return {
    useLobbyDoc: () => ({
      connect: async () => {},
      disconnect: () => {},
      doc: { value: d },
      lobbyCode: { value: "ABCD" },
      synced: { value: true },
      getMeta: () => d.getMap("meta"),
      getSettings: () => d.getMap("settings"),
      getGameState: () => d.getMap("gameState"),
      getSubmissions: () => d.getMap("submissions"),
      getCustomCards: () => d.getMap("customCards"),
      getCards: () => d.getMap("cards"),
      getHands: () => d.getMap("hands"),
      getPlayers: () => d.getMap("players"),
      getChat: () => d.getArray("chat"),
    }),
  };
});
vi.mock("~/composables/useLobbyMutations", () => ({
  useLobbyMutations: () => ({}),
}));
vi.mock("~/composables/useYjsGameEngine", () => ({
  useYjsGameEngine: () => ({}),
}));
vi.mock("~/composables/usePlayers", () => ({
  usePlayers: () => ({ getUserAvatarUrl: () => "" }),
}));
vi.mock("~/composables/useLobbyReactive", async () => {
  const { ref } = await import("vue");
  return {
    useLobbyReactive: () => ({
      playerList: ref([]),
      gameState: ref(null),
      myHand: ref([]),
      customCards: ref(null),
    }),
  };
});
vi.mock("~/composables/useCardTexts", async () => {
  const { ref } = await import("vue");
  return { useCardTexts: () => ({ cardTexts: ref({}) }) };
});

import { useLobby } from "~/composables/useLobby";

describe("useLobby reshufflePlayerCards", () => {
  it("clears written cards with the submissions", async () => {
    setActivePinia(createPinia());
    vi.stubGlobal("useDiscordSDK", () => ({ isDiscordActivity: { value: false } }));
    const d = state.ydoc as Y.Doc;
    const CID = "custom:11111111-1111-4111-8111-111111111111";
    d.getMap("gameState").set("phase", "submitting");
    d.getMap("gameState").set("judgeId", "j");
    d.getMap("hands").set("j", "[]");
    d.getMap("hands").set("p", JSON.stringify(["w1", "w2"]));
    d.getMap("cards").set("whiteDeck", "[]");
    d.getMap("submissions").set("p", JSON.stringify([CID]));
    d.getMap("customCards").set(CID, JSON.stringify({ text: "hi", authorId: "p" }));

    await useLobby().reshufflePlayerCards("lobby-1");

    expect(d.getMap("submissions").size).toBe(0);
    expect(d.getMap("customCards").size).toBe(0);
  });
});
