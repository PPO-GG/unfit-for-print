// tests/components/game/UserHand.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import UserHand from "~/components/game/UserHand.vue";
import BlankHandCard from "~/components/game/BlankHandCard.vue";
import {
  provideBlankCard,
  type BlankCardApi,
} from "~/composables/useBlankCard";

(globalThis as any).useI18n = () => ({ t: (key: string) => key });
vi.mock("~/composables/useCompactLayout", () => ({
  useCompactLayout: () => ({
    isCompact: ref(false),
    orientation: ref("landscape"),
    width: ref(1280),
    height: ref(800),
  }),
}));

// Mock the useSfx composable
vi.mock("~/composables/useSfx", () => ({
  useSfx: () => ({
    playSfx: vi.fn(),
  }),
}));

// Mock GSAP
vi.mock("gsap", () => ({
  gsap: {
    to: vi.fn(),
    set: vi.fn(),
    fromTo: vi.fn(),
  },
}));

// jsdom has no ResizeObserver; the fit itself is tested elsewhere.
vi.mock("~/composables/useFitText", () => ({
  useFitText: () => ({ fontSize: ref(0), recalc: () => {} }),
}));

vi.unmock("vue");

describe("UserHand.vue", () => {
  let wrapper: any;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the correct number of cards", () => {
    const cards = ["card1", "card2", "card3"];
    wrapper = mount(UserHand, {
      props: { cards, disabled: false, cardsToSelect: 1 },
      global: { stubs: { WhiteCard: true, UButton: true } },
    });

    const cardElements = wrapper.findAll(".hand-card");
    expect(cardElements.length).toBe(cards.length);
  });

  it("selects a card and shows selection state", async () => {
    const cards = ["card1", "card2", "card3"];
    wrapper = mount(UserHand, {
      props: { cards, disabled: false, cardsToSelect: 2 },
      global: { stubs: { WhiteCard: true, UButton: true } },
    });

    wrapper.vm.toggleCardSelection("card1", 0);
    await wrapper.vm.$nextTick();

    const selected = wrapper.findAll(".hand-card--selected");
    expect(selected.length).toBe(1);
  });

  it("disables card selection when disabled prop is true", async () => {
    const cards = ["card1", "card2", "card3"];
    wrapper = mount(UserHand, {
      props: { cards, disabled: true, cardsToSelect: 1 },
      global: { stubs: { WhiteCard: true, UButton: true } },
    });

    wrapper.vm.onCardClick(new MouseEvent("click"), "card1", 0);
    await wrapper.vm.$nextTick();

    const selected = wrapper.findAll(".hand-card--selected");
    expect(selected.length).toBe(0);
  });

  describe("manual draw slots", () => {
    const stubs = { WhiteCard: true, UButton: true, Icon: true };

    it("shows one dashed slot per card the player can draw", () => {
      wrapper = mount(UserHand, {
        props: { cards: ["c1", "c2", "c3"], drawSlots: 7 },
        global: { stubs },
      });

      expect(wrapper.findAll(".hand-card").length).toBe(3);
      expect(wrapper.findAll(".hand-slot").length).toBe(7);
    });

    it("shows none when there is nothing to draw", () => {
      wrapper = mount(UserHand, {
        props: { cards: ["c1", "c2", "c3"] },
        global: { stubs },
      });

      expect(wrapper.findAll(".hand-slot").length).toBe(0);
    });

    it("draws when a slot is tapped, without selecting a card", async () => {
      wrapper = mount(UserHand, {
        props: { cards: ["c1", "c2"], drawSlots: 2 },
        global: { stubs },
      });

      await wrapper.find(".hand-slot").trigger("click");

      expect(wrapper.emitted("draw")).toHaveLength(1);
      expect(wrapper.findAll(".hand-card--selected").length).toBe(0);
    });

    // The fan is laid out for the full hand, so drawn cards land in the gaps
    // they fill instead of the whole fan reshuffling around them.
    it("lays the fan out for the full hand, gaps included", () => {
      const short = mount(UserHand, {
        props: { cards: ["c1", "c2", "c3"], drawSlots: 7 },
        global: { stubs },
      });
      const full = mount(UserHand, {
        props: { cards: Array.from({ length: 10 }, (_, i) => `c${i}`) },
        global: { stubs },
      });

      expect(short.vm.getBaseTransform(0)).toEqual(full.vm.getBaseTransform(0));
      expect(short.vm.getBaseTransform(9)).toEqual(full.vm.getBaseTransform(9));
    });
  });

  describe("blank card", () => {
    const stubs = { WhiteCard: true, UButton: true, Icon: true };

    function mountWithBlank(
      opts: { blankCards?: boolean; cardsToSelect?: number; cards?: string[] } = {},
    ) {
      let api!: BlankCardApi;
      const settings = ref({ blankCards: opts.blankCards ?? true });
      const Host = defineComponent({
        setup() {
          api = provideBlankCard({
            settings,
            gameState: ref({ phase: "submitting", judgeId: "judge" }),
            myId: "me",
          });
          return () =>
            h(UserHand, {
              cards: opts.cards ?? ["c1", "c2", "c3"],
              cardsToSelect: opts.cardsToSelect ?? 2,
            });
        },
      });
      const host = mount(Host, { global: { stubs } });
      return { host, api, settings };
    }

    const blankEl = (host: any) => host.findAll(".hand-card").at(-1);

    it("adds one blank card at the end of the hand when the rule is on", () => {
      const { host } = mountWithBlank();
      expect(host.findAll(".hand-card").length).toBe(4);
      expect(host.findAllComponents(BlankHandCard).length).toBe(1);
      expect(blankEl(host).findComponent(BlankHandCard).exists()).toBe(true);
    });

    it("hides a stray custom id an old client left in the hand", () => {
      const { host } = mountWithBlank({ cards: ["c1", "custom:stray", "c2"] });
      expect(host.findAll(".hand-card").length).toBe(3);
      expect(host.findAllComponents(BlankHandCard).length).toBe(1);
    });

    it("opens the writer when the empty blank is tapped, and does not select it", async () => {
      const { host, api } = mountWithBlank();
      await blankEl(host).trigger("click");
      expect(api.writerOpen.value).toBe(true);
      expect(host.findAll(".hand-card--selected").length).toBe(0);
    });

    it("selects the written card on commit, after the cards picked before it", async () => {
      const { host, api } = mountWithBlank({ cardsToSelect: 2 });
      await host.findAll(".hand-card")[1]!.trigger("click");
      await blankEl(host).trigger("click");
      api.commit("A haunted Roomba");
      await nextTick();
      await nextTick();
      const blank = blankEl(host);
      expect(blank.classes()).toContain("hand-card--selected");
      expect(blank.get(".selection-badge").text()).toBe("2");
      expect(blank.findComponent(BlankHandCard).props("text")).toBe(
        "A haunted Roomba",
      );
      expect(host.findAll(".hand-card").length).toBe(4);
    });

    it("does not select the written card past the pick limit", async () => {
      const { host, api } = mountWithBlank({ cardsToSelect: 1 });
      await host.findAll(".hand-card")[0]!.trigger("click");
      api.commit("Too many");
      await nextTick();
      await nextTick();
      expect(blankEl(host).classes()).not.toContain("hand-card--selected");
    });

    it("reopens the writer when a written, unselected blank is tapped", async () => {
      const { host, api } = mountWithBlank();
      api.commit("Unsupervised brunch");
      await nextTick();
      await nextTick();
      // Selected on commit; the first tap deselects it.
      await blankEl(host).trigger("click");
      expect(blankEl(host).classes()).not.toContain("hand-card--selected");
      expect(api.writerOpen.value).toBe(false);
      await blankEl(host).trigger("click");
      expect(api.writerOpen.value).toBe(true);
    });

    it("drops the written card from the selection on cancel", async () => {
      const { host, api } = mountWithBlank();
      api.commit("Gone soon");
      await nextTick();
      await nextTick();
      api.cancel();
      await nextTick();
      await nextTick();
      expect(host.findAll(".hand-card--selected").length).toBe(0);
      expect(blankEl(host).findComponent(BlankHandCard).props("text")).toBe(
        undefined,
      );
    });

    // Parity: with the rule off, the hand renders exactly as it does with no
    // blank card provided at all.
    it("renders the same hand as before when the rule is off", () => {
      const { host } = mountWithBlank({ blankCards: false });
      const plain = mount(UserHand, {
        props: { cards: ["c1", "c2", "c3"], cardsToSelect: 2 },
        global: { stubs },
      });
      expect(host.findAllComponents(BlankHandCard).length).toBe(0);
      expect(host.html()).toBe(plain.html());
    });
  });
});
