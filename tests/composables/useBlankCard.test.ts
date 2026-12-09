import { describe, it, expect } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import {
  provideBlankCard,
  useBlankCard,
  type BlankCardApi,
} from "~/composables/useBlankCard";
import { BLANK_SLOT_ID, CUSTOM_CARD_PREFIX } from "~/utils/customCards";

type State = {
  phase: string;
  judgeId: string | null;
  submissions?: Record<string, string[]>;
  skippedPlayers?: string[];
  promptSerial?: number;
};

function setup(
  opts: {
    blankCards?: boolean;
    state?: Partial<State>;
    myId?: string;
    isParticipant?: () => boolean;
  } = {},
) {
  const settings = ref<{ blankCards?: boolean }>({
    blankCards: opts.blankCards ?? true,
  });
  const gameState = ref<State>({
    phase: "submitting",
    judgeId: "judge",
    submissions: {},
    skippedPlayers: [],
    promptSerial: 1,
    ...opts.state,
  });
  let provided: BlankCardApi | null = null;
  let injected: BlankCardApi | null = null;
  const Child = defineComponent({
    setup() {
      injected = useBlankCard();
      return () => h("div");
    },
  });
  const Host = defineComponent({
    setup() {
      provided = provideBlankCard({
        settings,
        gameState,
        myId: opts.myId ?? "me",
        isParticipant: opts.isParticipant,
      });
      return () => h(Child);
    },
  });
  const wrapper = mount(Host);
  return { wrapper, settings, gameState, api: provided!, injected: injected! };
}

describe("useBlankCard — injection", () => {
  it("gives the child the same api the board provides", () => {
    const { api, injected } = setup();
    expect(injected).toBe(api);
  });

  it("returns null when nothing is provided", () => {
    let got: BlankCardApi | null | undefined;
    mount(
      defineComponent({
        setup() {
          got = useBlankCard();
          return () => h("div");
        },
      }),
    );
    expect(got).toBeNull();
  });
});

describe("useBlankCard — enabled", () => {
  it("is true for a submitting player who has not played", () => {
    expect(setup().api.enabled.value).toBe(true);
  });

  it("is false when the rule is off", () => {
    expect(setup({ blankCards: false }).api.enabled.value).toBe(false);
  });

  it("is false for the judge", () => {
    expect(setup({ myId: "judge" }).api.enabled.value).toBe(false);
  });

  it("is false after submitting", () => {
    const { api } = setup({ state: { submissions: { me: ["a"] } } });
    expect(api.enabled.value).toBe(false);
  });

  it("is false when skipped", () => {
    const { api } = setup({ state: { skippedPlayers: ["me"] } });
    expect(api.enabled.value).toBe(false);
  });

  it("spectator gets no blank", () => {
    const participant = ref(false);
    const { api } = setup({ isParticipant: () => participant.value });
    expect(api.enabled.value).toBe(false);
    expect(api.handWithBlank(["a"])).toEqual(["a"]);
    participant.value = true;
    expect(api.enabled.value).toBe(true);
  });

  it("is false outside submitting", () => {
    expect(setup({ state: { phase: "judging" } }).api.enabled.value).toBe(
      false,
    );
  });
});

describe("useBlankCard — hand and draft", () => {
  it("adds the blank slot, then the draft id once written", () => {
    const { api } = setup();
    expect(api.handWithBlank(["a"])).toEqual(["a", BLANK_SLOT_ID]);
    api.commit("hello");
    expect(api.handWithBlank(["a"])).toEqual(["a", api.draft.value!.id]);
  });

  it("leaves the hand alone when not enabled", () => {
    const { api } = setup({ blankCards: false });
    expect(api.handWithBlank(["a"])).toEqual(["a"]);
  });

  it("commit trims the text, uses the custom prefix, and keeps the id", () => {
    const { api } = setup();
    expect(api.commit("  hi ")).toEqual({ ok: true });
    const first = api.draft.value!;
    expect(first.text).toBe("hi");
    expect(first.id.startsWith(CUSTOM_CARD_PREFIX)).toBe(true);
    api.commit("again");
    expect(api.draft.value).toEqual({ id: first.id, text: "again" });
    expect(api.draftTexts.value).toEqual({
      [first.id]: { text: "again", pack: "" },
    });
  });

  it("commit is a no-op while the blank is not enabled", () => {
    const { api } = setup({ blankCards: false });
    expect(api.commit("hello").ok).toBe(false);
    expect(api.draft.value).toBeNull();
  });

  it("commit rejects empty text and makes no draft", () => {
    const { api } = setup();
    const result = api.commit("");
    expect(result.ok).toBe(false);
    expect(result.reason).toBeTruthy();
    expect(api.draft.value).toBeNull();
    expect(api.draftTexts.value).toEqual({});
  });

  it("open opens the writer; commit closes it", () => {
    const { api } = setup();
    api.open();
    expect(api.writerOpen.value).toBe(true);
    api.commit("x");
    expect(api.writerOpen.value).toBe(false);
  });

  it("cancel closes the writer and drops the draft", () => {
    const { api } = setup();
    api.commit("x");
    api.open();
    api.cancel();
    expect(api.draft.value).toBeNull();
    expect(api.writerOpen.value).toBe(false);
  });

  it("customFor returns the draft only when its id is played", () => {
    const { api } = setup();
    expect(api.customFor(["a"])).toBeUndefined();
    api.commit("joke");
    const id = api.draft.value!.id;
    expect(api.customFor(["a", id])).toEqual({ id, text: "joke" });
    expect(api.customFor(["a"])).toBeUndefined();
  });
});

describe("useBlankCard — reset", () => {
  it("drops the draft when blankCards turns off", async () => {
    const { api, settings } = setup();
    api.commit("x");
    settings.value = { blankCards: false };
    await nextTick();
    expect(api.draft.value).toBeNull();
  });

  it("drops the draft when the phase changes", async () => {
    const { api, gameState } = setup();
    api.commit("x");
    api.open();
    gameState.value = { ...gameState.value, phase: "judging" };
    await nextTick();
    expect(api.draft.value).toBeNull();
    expect(api.writerOpen.value).toBe(false);
  });

  it("drops the draft when promptSerial changes (a skip)", async () => {
    const { api, gameState } = setup();
    api.commit("x");
    gameState.value = { ...gameState.value, promptSerial: 2 };
    await nextTick();
    expect(api.draft.value).toBeNull();
  });

  it("keeps the draft on unrelated state changes", async () => {
    const { api, gameState } = setup();
    api.commit("x");
    gameState.value = {
      ...gameState.value,
      submissions: { other: ["z"] },
    };
    await nextTick();
    expect(api.draft.value?.text).toBe("x");
  });

  it("keeps the draft through a transient missing phase (reconnect)", async () => {
    const { api, gameState } = setup();
    api.commit("kept");
    const before = gameState.value;
    gameState.value = undefined as any;
    await nextTick();
    gameState.value = before;
    await nextTick();
    expect(api.draft.value?.text).toBe("kept");
  });

  it("still drops the draft on a real change between defined phases", async () => {
    const { api, gameState } = setup();
    api.commit("gone");
    gameState.value = { ...gameState.value, phase: "judging" };
    await nextTick();
    expect(api.draft.value).toBeNull();
  });

  it("reset drops the draft", () => {
    const { api } = setup();
    api.commit("x");
    api.reset();
    expect(api.draft.value).toBeNull();
  });
});
