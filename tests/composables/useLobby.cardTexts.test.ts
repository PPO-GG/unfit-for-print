import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { createPinia, setActivePinia } from "pinia";

// Written (custom) card texts must reach reactive.cardTexts alongside the
// printed ones, so no component needs to know a card was written.

const state = vi.hoisted(() => ({ customCards: null as any, resolved: null as any }));

vi.stubGlobal("useNuxtApp", () => ({ $activityFetch: vi.fn() }));

vi.mock("~/composables/useLobbyDoc", () => ({
  useLobbyDoc: () => ({
    connect: async () => {},
    disconnect: () => {},
    doc: { value: null },
    lobbyCode: { value: "ABCD" },
    synced: { value: true },
  }),
}));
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
  state.customCards = ref(null);
  return {
    useLobbyReactive: () => ({
      playerList: ref([]),
      gameState: ref(null),
      myHand: ref([]),
      customCards: state.customCards,
    }),
  };
});
vi.mock("~/composables/useCardTexts", async () => {
  const { ref } = await import("vue");
  state.resolved = ref({ "white-1": { text: "Printed", pack: "base" } });
  return { useCardTexts: () => ({ cardTexts: state.resolved }) };
});

import { useLobby } from "~/composables/useLobby";

describe("useLobby reactive.cardTexts", () => {
  it("overlays written texts and keeps the printed ones", () => {
    setActivePinia(createPinia());
    vi.stubGlobal("useDiscordSDK", () => ({ isDiscordActivity: { value: false } }));
    const { reactive } = useLobby();

    expect(reactive.cardTexts.value["custom:x"]).toBeUndefined();

    state.customCards.value = { "custom:x": { text: "X", authorId: "u1" } };

    expect(reactive.cardTexts.value["custom:x"].text).toBe("X");
    expect(reactive.cardTexts.value["white-1"].text).toBe("Printed");
  });
});
