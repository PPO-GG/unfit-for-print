import { describe, it, expect, vi, afterEach } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import * as Vue from "vue";
import { defineComponent, h, nextTick, ref } from "vue";

Object.assign(globalThis, Vue);
(globalThis as any).useI18n = () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${JSON.stringify(params)}` : key,
});
// jsdom has no layout or ResizeObserver; the fit itself is tested elsewhere.
const fitText = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("~/composables/useFitText", () => ({
  useFitText: (...args: unknown[]) => {
    fitText.calls.push(args);
    return { fontSize: ref(0), recalc: () => {} };
  },
}));
vi.unmock("vue");

import BlankCardWriter from "~/components/game/BlankCardWriter.vue";
import {
  provideBlankCard,
  type BlankCardApi,
} from "~/composables/useBlankCard";

const UButton = {
  props: ["disabled", "label"],
  emits: ["click"],
  template:
    '<button :disabled="disabled" @click="$emit(\'click\')">{{ label }}<slot /></button>',
};

let wrapper: VueWrapper | null = null;
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

async function setup() {
  let api!: BlankCardApi;
  const Host = defineComponent({
    setup() {
      api = provideBlankCard({
        settings: ref({ blankCards: true }),
        gameState: ref({ phase: "submitting", judgeId: "judge" }),
        myId: "me",
      });
      return () => h(BlankCardWriter);
    },
  });
  wrapper = mount(Host, {
    attachTo: document.body,
    global: { stubs: { teleport: true, UButton, Icon: true } },
  });
  api.open();
  await nextTick();
  await nextTick();
  return { api, wrapper };
}

const okButton = (w: VueWrapper) =>
  w.findAll("button").find((b) => b.text().includes("game.blank.ok"))!;
const cancelButton = (w: VueWrapper) =>
  w.findAll("button").find((b) => b.text().includes("game.blank.cancel"))!;

describe("BlankCardWriter", () => {
  it("renders nothing while the writer is closed", () => {
    const Host = defineComponent({
      setup() {
        provideBlankCard({
          settings: ref({ blankCards: true }),
          gameState: ref({ phase: "submitting", judgeId: "judge" }),
          myId: "me",
        });
        return () => h(BlankCardWriter);
      },
    });
    wrapper = mount(Host, { global: { stubs: { teleport: true, UButton } } });
    expect(wrapper.find("textarea").exists()).toBe(false);
  });

  it("opens with a focused 100-character textarea and the placeholder", async () => {
    const { wrapper } = await setup();
    const area = wrapper.get("textarea");
    expect(area.attributes("maxlength")).toBe("100");
    expect(area.attributes("placeholder")).toBe("game.blank.placeholder");
    expect(document.activeElement).toBe(area.element);
  });

  // iOS Safari zooms the page when it focuses a field under 16px, and the
  // viewport does not (and must not) forbid zooming.
  it("never fits the text below 16px, so iOS does not zoom on focus", async () => {
    fitText.calls.length = 0;
    await setup();
    const options = fitText.calls.at(-1)?.[3] as {
      minRem?: number;
      remScale?: () => number;
    };
    expect(options.minRem).toBeGreaterThanOrEqual(1);
  });

  // The 75% UI scale makes 1rem 12px, which would let iOS zoom again.
  it("keeps the 16px floor when the UI scale shrinks the root font", async () => {
    fitText.calls.length = 0;
    document.documentElement.style.fontSize = "12px";
    try {
      await setup();
      const options = fitText.calls.at(-1)?.[3] as {
        minRem?: number;
        remScale?: () => number;
      };
      const floorPx = (options.minRem ?? 0) * 12 * (options.remScale?.() ?? 1);
      expect(floorPx).toBeGreaterThanOrEqual(16);
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });

  it("disables OK while the text is empty or only spaces", async () => {
    const { wrapper } = await setup();
    expect(okButton(wrapper).attributes("disabled")).toBeDefined();
    await wrapper.get("textarea").setValue("   ");
    expect(okButton(wrapper).attributes("disabled")).toBeDefined();
    await wrapper.get("textarea").setValue("A haunted Roomba");
    expect(okButton(wrapper).attributes("disabled")).toBeUndefined();
  });

  it("commits on OK and closes", async () => {
    const { api, wrapper } = await setup();
    await wrapper.get("textarea").setValue("A haunted Roomba");
    await okButton(wrapper).trigger("click");
    expect(api.draft.value?.text).toBe("A haunted Roomba");
    expect(api.writerOpen.value).toBe(false);
  });

  it("commits on Enter, but Shift+Enter does not", async () => {
    const { api, wrapper } = await setup();
    const area = wrapper.get("textarea");
    await area.setValue("Unsupervised brunch");
    await area.trigger("keydown", { key: "Enter", shiftKey: true });
    expect(api.draft.value).toBeNull();
    await area.trigger("keydown", { key: "Enter" });
    expect(api.draft.value?.text).toBe("Unsupervised brunch");
  });

  it("does not commit on the Enter that confirms an IME composition", async () => {
    const { api, wrapper } = await setup();
    const area = wrapper.get("textarea");
    await area.setValue("nihongo");
    await area.trigger("keydown", { key: "Enter", isComposing: true });
    expect(api.draft.value).toBeNull();
    await area.trigger("keydown", { key: "Enter", keyCode: 229 });
    expect(api.draft.value).toBeNull();
    expect(api.writerOpen.value).toBe(true);
  });

  it("cancels on Escape", async () => {
    const { api, wrapper } = await setup();
    await wrapper.get("textarea").setValue("Nope");
    await wrapper.get("textarea").trigger("keydown", { key: "Escape" });
    expect(api.writerOpen.value).toBe(false);
    expect(api.draft.value).toBeNull();
  });

  it("cancels on Cancel", async () => {
    const { api, wrapper } = await setup();
    await cancelButton(wrapper).trigger("click");
    expect(api.writerOpen.value).toBe(false);
    expect(api.draft.value).toBeNull();
  });

  it("shows the counter only once 20 or fewer characters remain", async () => {
    const { wrapper } = await setup();
    const area = wrapper.get("textarea");
    await area.setValue("x".repeat(79));
    expect(wrapper.text()).not.toContain("game.blank.left");
    await area.setValue("x".repeat(80));
    expect(wrapper.text()).toContain('game.blank.left|{"n":20}');
  });

  it("keeps the writer open and says why when the text has markup", async () => {
    const { api, wrapper } = await setup();
    await wrapper.get("textarea").setValue("<b>bold</b>");
    await okButton(wrapper).trigger("click");
    expect(api.writerOpen.value).toBe(true);
    expect(api.draft.value).toBeNull();
    expect(wrapper.text()).toContain("game.blank.no_markup");
  });

  it("reopens with the text already written", async () => {
    const { api, wrapper } = await setup();
    api.commit("First try");
    await nextTick();
    api.open();
    await nextTick();
    await nextTick();
    expect(
      (wrapper.get("textarea").element as HTMLTextAreaElement).value,
    ).toBe("First try");
  });
});
