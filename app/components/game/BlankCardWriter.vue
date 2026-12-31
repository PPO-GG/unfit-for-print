<script setup lang="ts">
// The overlay where a player writes on their blank card. It brings a card
// forward with the caret centred on it; the text shrinks to fit as it grows.
// OK commits the draft (the hand then selects it, and the usual submit flow
// takes over); Cancel drops it. All state lives in useBlankCard().
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useBlankCard } from "~/composables/useBlankCard";
import { useFitText } from "~/composables/useFitText";
import { CUSTOM_CARD_MAX_LENGTH } from "#shared/cardText";

/** Show the counter once this many characters or fewer remain. */
const COUNTER_FROM = 20;
/** iOS Safari zooms the page when it focuses a field smaller than this. */
const FIELD_MIN_PX = 16;

const { t } = useI18n();
const blank = useBlankCard();

const open = computed(() => !!blank?.writerOpen.value);
const text = ref("");
const invalid = ref(false);
const bodyEl = ref<HTMLElement | null>(null);
const fieldEl = ref<HTMLTextAreaElement | null>(null);

// Never below 16px, or iOS zooms on focus; the viewport must stay zoomable,
// so the field keeps its size instead. remScale lifts the floor when a small
// UI scale makes 1rem less than 16px. 100 characters still fit at 16px.
function rootFontPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || FIELD_MIN_PX;
}
useFitText(bodyEl, fieldEl, text, {
  maxRatio: 0.16,
  minRem: 1,
  maxRem: 1.6,
  remScale: () => Math.max(1, FIELD_MIN_PX / rootFontPx()),
});

const canCommit = computed(() => text.value.trim().length > 0);
const remaining = computed(() => CUSTOM_CARD_MAX_LENGTH - text.value.length);

// Phones: centre the card in the part of the screen the keyboard leaves.
// iOS also scrolls the page under the keyboard, hence offsetTop and `scroll`.
const viewport = ref<{ top: number; height: number } | null>(null);
function measureViewport() {
  const vv = window.visualViewport;
  viewport.value = vv
    ? { top: vv.offsetTop, height: vv.height }
    : { top: 0, height: window.innerHeight };
}
function listenViewport(on: boolean) {
  const vv = window.visualViewport;
  if (!vv) return;
  const method = on ? "addEventListener" : "removeEventListener";
  vv[method]("resize", measureViewport);
  vv[method]("scroll", measureViewport);
}
const stageStyle = computed(() =>
  viewport.value
    ? {
        top: `${viewport.value.top}px`,
        height: `${viewport.value.height}px`,
        "--writer-h": `${viewport.value.height}px`,
      }
    : undefined,
);

// The writer always starts closed, so this only ever runs in the browser.
watch(open, async (isOpen) => {
  listenViewport(isOpen);
  if (!isOpen) return;
  text.value = blank?.draft.value?.text ?? "";
  invalid.value = false;
  measureViewport();
  await nextTick();
  fieldEl.value?.focus();
});
watch(text, () => {
  invalid.value = false;
});
onBeforeUnmount(() => listenViewport(false));

function commit() {
  if (!blank || !canCommit.value) return;
  // commit closes the writer itself when it accepts the text.
  if (!blank.commit(text.value).ok) invalid.value = true;
}

function cancel() {
  blank?.cancel();
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    // The Enter that confirms an IME candidate is not a submit.
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    commit();
  } else if (e.key === "Escape") {
    // GameBoard opens its menu on Escape; this one is ours.
    e.stopPropagation();
    cancel();
  }
}
</script>

<template>
  <Teleport v-if="open" to="body">
    <div
      class="blank-writer"
      role="dialog"
      aria-modal="true"
      data-state="open"
      :aria-label="t('game.blank.placeholder')"
    >
      <div class="blank-writer-stage" :style="stageStyle">
        <div class="blank-writer-card">
          <div class="blank-writer-spine" />
          <div ref="bodyEl" class="blank-writer-body">
            <textarea
              ref="fieldEl"
              v-model="text"
              class="blank-writer-field"
              rows="1"
              autofocus
              :maxlength="CUSTOM_CARD_MAX_LENGTH"
              :placeholder="t('game.blank.placeholder')"
              @keydown="onKeydown"
            />
          </div>
          <p v-if="remaining <= COUNTER_FROM" class="blank-writer-count">
            {{ t("game.blank.left", { n: remaining }) }}
          </p>
        </div>
        <p v-if="invalid" class="blank-writer-error" role="alert">
          {{ t("game.blank.no_markup") }}
        </p>
        <div class="blank-writer-actions">
          <UButton
            color="neutral"
            variant="soft"
            size="lg"
            :label="t('game.blank.cancel')"
            @click="cancel"
          />
          <UButton
            color="primary"
            size="lg"
            :label="t('game.blank.ok')"
            :disabled="!canCommit"
            @click="commit"
          />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.blank-writer {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(5, 8, 18, 0.72);
  backdrop-filter: blur(6px);
}

/* Fills the visual viewport, so with a phone keyboard up the card centres in
   what is left above it. */
.blank-writer-stage {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 0.75rem;
}

.blank-writer-card {
  /* WhiteCard proportions, as large as the space allows: the height left
     after the buttons and the gaps sets a ceiling on the width. */
  width: min(80vw, 20rem, calc((var(--writer-h, 100dvh) - 6rem) * 0.75));
  aspect-ratio: 3 / 4;
  flex-shrink: 0;
  container-type: inline-size;
  position: relative;
  border-radius: 14px;
  background: #f6f3ea;
  color: #0d0f1a;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
  animation: blank-writer-in 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.blank-writer-spine {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 5cqi;
  border-radius: 14px 0 0 14px;
  background: #c32c4c;
}

.blank-writer-body {
  position: absolute;
  left: 9cqi;
  right: 9cqi;
  top: 7cqi;
  bottom: 18cqi;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.blank-writer-field {
  width: 100%;
  height: 100%;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  color: inherit;
  caret-color: #c32c4c;
  /* Before useFitText measures: at least 16px, or iOS zooms on focus. */
  font-size: max(1rem, 16px);
  font-family: "Archivo Black", sans-serif;
  line-height: 1.08;
  letter-spacing: -0.015em;
  text-transform: uppercase;
  text-align: center;
  overflow: hidden;
  overflow-wrap: break-word;
}

/* Where the textarea can size to its text, flex centres it vertically too. */
@supports (field-sizing: content) {
  .blank-writer-field {
    field-sizing: content;
    height: auto;
    max-height: 100%;
  }
}

.blank-writer-field::placeholder {
  color: rgba(13, 15, 26, 0.35);
}

.blank-writer-count {
  position: absolute;
  left: 9cqi;
  right: 9cqi;
  bottom: 6cqi;
  margin: 0;
  text-align: center;
  font-family: "JetBrains Mono", monospace;
  font-size: 4.5cqi;
  color: #c32c4c;
}

.blank-writer-error {
  margin: 0;
  font-size: 0.9rem;
  color: rgb(252, 165, 165);
}

.blank-writer-actions {
  display: flex;
  gap: 0.75rem;
}

@keyframes blank-writer-in {
  from {
    opacity: 0;
    transform: scale(0.6) translateY(40px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .blank-writer-card {
    animation: none;
  }
}
</style>
