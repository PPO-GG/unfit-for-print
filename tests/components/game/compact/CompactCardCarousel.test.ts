import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import * as Vue from "vue";

// Nuxt auto-imports Vue APIs; plain vitest needs them on globalThis.
Object.assign(globalThis, Vue);
// i18n stub: returns "key" or "key|{json params}" so assertions can see params.
(globalThis as any).useI18n = () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${JSON.stringify(params)}` : key,
});
(globalThis as any).useSfx = () => ({ playSfx: vi.fn() });
vi.mock("gsap", () => ({
  gsap: { to: vi.fn(), set: vi.fn(), fromTo: vi.fn(), killTweensOf: vi.fn(),
          timeline: vi.fn(() => ({ to: vi.fn().mockReturnThis(), fromTo: vi.fn().mockReturnThis() })) },
}));
// jsdom has no ResizeObserver; the fit itself is tested elsewhere.
vi.mock("~/composables/useFitText", () => ({
  useFitText: () => ({ fontSize: Vue.ref(0), recalc: () => {} }),
}));
vi.unmock("vue");

import CompactCardCarousel from "~/components/game/compact/CompactCardCarousel.vue";
import BlankHandCard from "~/components/game/BlankHandCard.vue";
import {
  provideBlankCard,
  type BlankCardApi,
} from "~/composables/useBlankCard";
import { BLANK_SLOT_ID } from "~/utils/customCards";

const WhiteCard = {
  props: ["cardId", "text", "flipped"],
  template: '<div class="wc" :data-flipped="String(!!flipped)">{{ text }}</div>',
};
const stubs = { WhiteCard, Icon: true };
const texts = {
  w1: { text: "Haunted Roombas", pack: "core" },
  w2: { text: "Unsupervised brunch", pack: "core" },
  w3: { text: "A raccoon", pack: "core" },
} as any;

describe("CompactCardCarousel — select", () => {
  it("emits select and shows order badges for multi-pick", async () => {
    const w = mount(CompactCardCarousel, {
      props: { mode: "select", cardTexts: texts, cards: ["w1", "w2", "w3"], selected: ["w3", "w1"], showOrder: true },
      global: { stubs },
    });
    const slides = w.findAll("[data-slide]");
    expect(slides).toHaveLength(3);
    expect(slides[0]!.classes()).toContain("is-ringed");
    expect(slides[0]!.get(".compact-slide-badge").text()).toBe("2");
    expect(slides[2]!.get(".compact-slide-badge").text()).toBe("1");
    await slides[1]!.trigger("click");
    expect(w.emitted("select")).toEqual([["w2"]]);
  });

  // First, not last: a phone shows about one card at a time, and gaps at the
  // end of the track sat behind a swipe the player had no reason to make.
  it("leads with a dashed gap per drawable card, and tapping one draws", async () => {
    const w = mount(CompactCardCarousel, {
      props: { mode: "select", cardTexts: texts, cards: ["w1", "w2"], drawSlots: 2 },
      global: { stubs },
    });
    const track = w.get(".compact-carousel-track").element.children;
    expect(track[0]!.classList).toContain("compact-draw-slot");
    expect(track[1]!.classList).toContain("compact-draw-slot");
    expect(w.findAll("[data-slide]")).toHaveLength(2);

    await w.get(".compact-draw-slot").trigger("click");
    expect(w.emitted("draw")).toHaveLength(1);
    expect(w.emitted("select")).toBeUndefined();
  });

  it("shows no gaps in judge mode", () => {
    const w = mount(CompactCardCarousel, {
      props: { mode: "judge", cardTexts: texts, order: [], drawSlots: 3 },
      global: { stubs },
    });
    expect(w.find(".compact-draw-slot").exists()).toBe(false);
  });

  it("does nothing when not interactive", async () => {
    const w = mount(CompactCardCarousel, {
      props: { mode: "select", cardTexts: texts, cards: ["w1"], interactive: false },
      global: { stubs },
    });
    await w.get("[data-slide]").trigger("click");
    expect(w.emitted("select")).toBeUndefined();
  });
});

describe("CompactCardCarousel — judge", () => {
  const judgeProps = {
    mode: "judge" as const,
    cardTexts: texts,
    submissions: { p1: ["w1"], p2: ["w2"] },
    order: ["p1", "p2"],
  };

  it("reconnect mid-judging: revealed face-up, unrevealed face-down, nothing pre-picked", () => {
    const w = mount(CompactCardCarousel, {
      props: { ...judgeProps, revealed: { p1: true } },
      global: { stubs },
    });
    const [a, b] = w.findAll(".wc");
    expect(a!.attributes("data-flipped")).toBe("false");
    expect(b!.attributes("data-flipped")).toBe("true");
    expect(w.findAll(".is-ringed")).toHaveLength(0);
  });

  it("taps reveal a face-down card, then pick a face-up one", async () => {
    const w = mount(CompactCardCarousel, {
      props: { ...judgeProps, revealed: { p1: true } },
      global: { stubs },
    });
    const [a, b] = w.findAll("[data-slide]");
    await b!.trigger("click");
    expect(w.emitted("reveal")).toEqual([["p2"]]);
    await a!.trigger("click");
    expect(w.emitted("pick")).toEqual([["p1"]]);
  });

  it("tags the viewer's own submission and stays read-only for watchers", async () => {
    const w = mount(CompactCardCarousel, {
      props: { ...judgeProps, revealed: { p1: true, p2: true }, mine: "p2", interactive: false },
      global: { stubs },
    });
    const own = w.get('[data-slide="p2"]');
    expect(own.get(".compact-slide-mine").text()).toBe("compact.yours");
    await own.trigger("click");
    expect(w.emitted("pick")).toBeUndefined();
  });

  it("read-aloud button is only on face-up cards and does not also pick", async () => {
    const w = mount(CompactCardCarousel, {
      props: { ...judgeProps, revealed: { p1: true }, canReadAloud: true },
      global: { stubs },
    });
    expect(w.findAll(".compact-slide-speak")).toHaveLength(1);
    await w.get(".compact-slide-speak").trigger("click");
    expect(w.emitted("read-aloud")).toEqual([["p1"]]);
    expect(w.emitted("pick")).toBeUndefined();
  });

  it("face-down cards still receive their text so WhiteCard does not fetch it per card", () => {
    const w = mount(CompactCardCarousel, {
      props: { ...judgeProps, revealed: { p1: true } },
      global: { stubs },
    });
    const down = w.get('[data-slide="p2"] .wc');
    expect(down.attributes("data-flipped")).toBe("true");
    // WhiteCard fetches /api/cards/resolve on mount when `text` is missing.
    expect(down.text()).toBe("Unsupervised brunch");
  });
});

describe("CompactCardCarousel — blank card", () => {
  function mountWithBlank(
    opts: {
      blankCards?: boolean;
      selected?: string[];
      interactive?: boolean;
      cards?: string[];
    } = {},
  ) {
    let api!: BlankCardApi;
    const selected = Vue.ref<string[]>(opts.selected ?? []);
    const onSelect = vi.fn((id: string) => {
      selected.value = selected.value.includes(id)
        ? selected.value.filter((s) => s !== id)
        : [...selected.value, id];
    });
    const Host = Vue.defineComponent({
      setup() {
        api = provideBlankCard({
          settings: Vue.ref({ blankCards: opts.blankCards ?? true }),
          gameState: Vue.ref({ phase: "submitting", judgeId: "judge" }),
          myId: "me",
        });
        return () =>
          Vue.h(CompactCardCarousel, {
            mode: "select",
            cardTexts: texts,
            cards: opts.cards ?? ["w1", "w2"],
            selected: selected.value,
            showOrder: true,
            interactive: opts.interactive ?? true,
            onSelect,
          });
      },
    });
    const host = mount(Host, { global: { stubs } });
    return { host, api, onSelect, selected };
  }

  const lastSlide = (host: any) => host.findAll("[data-slide]").at(-1);

  it("adds one blank slide at the end in select mode", () => {
    const { host } = mountWithBlank();
    expect(host.findAll("[data-slide]")).toHaveLength(3);
    expect(host.findAllComponents(BlankHandCard)).toHaveLength(1);
    expect(lastSlide(host).attributes("data-slide")).toBe(BLANK_SLOT_ID);
  });

  it("hides a stray custom id an old client left in the hand", () => {
    const { host } = mountWithBlank({ cards: ["w1", "custom:stray", "w2"] });
    expect(host.findAll("[data-slide]")).toHaveLength(3);
    expect(host.findAllComponents(BlankHandCard)).toHaveLength(1);
  });

  it("adds no blank to a read-only carousel", () => {
    const { host } = mountWithBlank({ interactive: false });
    expect(host.findAllComponents(BlankHandCard)).toHaveLength(0);
  });

  it("opens the writer when the empty blank is tapped, and does not select it", async () => {
    const { host, api, onSelect } = mountWithBlank();
    await lastSlide(host).trigger("click");
    expect(api.writerOpen.value).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("selects the written card on commit, after the cards picked before it", async () => {
    const { host, api, onSelect } = mountWithBlank({ selected: ["w2"] });
    api.commit("A haunted Roomba");
    await Vue.nextTick();
    await Vue.nextTick();
    const id = api.draft.value!.id;
    expect(onSelect).toHaveBeenCalledWith(id);
    const slide = lastSlide(host);
    expect(slide.attributes("data-slide")).toBe(id);
    expect(slide.get(".compact-slide-badge").text()).toBe("2");
    expect(slide.findComponent(BlankHandCard).props("text")).toBe(
      "A haunted Roomba",
    );
  });

  it("reopens the writer when a written, unselected blank is tapped", async () => {
    const { host, api, onSelect } = mountWithBlank();
    api.commit("Unsupervised brunch");
    await Vue.nextTick();
    await Vue.nextTick();
    // Selected on commit; the first tap deselects it.
    await lastSlide(host).trigger("click");
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(api.writerOpen.value).toBe(false);
    await lastSlide(host).trigger("click");
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(api.writerOpen.value).toBe(true);
  });

  it("drops the written card from the selection on cancel", async () => {
    const { api, selected } = mountWithBlank();
    api.commit("Gone soon");
    await Vue.nextTick();
    await Vue.nextTick();
    expect(selected.value).toHaveLength(1);
    api.cancel();
    await Vue.nextTick();
    await Vue.nextTick();
    expect(selected.value).toHaveLength(0);
  });

  it("renders the same slides as before when the rule is off", () => {
    const { host } = mountWithBlank({ blankCards: false });
    const plain = mount(CompactCardCarousel, {
      props: { mode: "select", cardTexts: texts, cards: ["w1", "w2"], showOrder: true },
      global: { stubs },
    });
    expect(host.findAllComponents(BlankHandCard)).toHaveLength(0);
    expect(host.html()).toBe(plain.html());
  });
});
