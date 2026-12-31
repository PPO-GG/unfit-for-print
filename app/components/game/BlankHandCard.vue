<script setup lang="ts">
// The blank card at the end of a hand under the Blank cards rule. Empty, it
// asks to be written on; written, it shows the text like a printed card, with
// a pen to say it can still be changed. The hand owns taps and selection.
import { computed, ref } from "vue";
import { useFitText } from "~/composables/useFitText";

const props = withDefaults(
  defineProps<{
    text?: string;
    selected?: boolean;
    /** Same meaning as WhiteCard's `scale`, so the card matches its neighbours. */
    scale?: number;
  }>(),
  { text: undefined, selected: false, scale: 100 },
);

const { t } = useI18n();

const bodyEl = ref<HTMLElement | null>(null);
const textEl = ref<HTMLElement | null>(null);
useFitText(
  bodyEl,
  textEl,
  computed(() => props.text ?? ""),
  { minRatio: 0.035, maxRatio: 0.095 },
);
</script>

<template>
  <div
    class="blank-card"
    :class="{ 'blank-card--written': !!text }"
    :style="{ '--card-scale': scale / 100 }"
    :aria-pressed="selected"
    :aria-label="text || t('game.blank.hint')"
  >
    <div class="blank-card-spine" />
    <div v-if="text" ref="bodyEl" class="blank-card-body">
      <p ref="textEl" class="blank-card-text">{{ text }}</p>
    </div>
    <div v-else class="blank-card-empty">
      <Icon name="i-solar-pen-new-square-bold" class="blank-card-icon" />
      <span class="blank-card-hint">{{ t("game.blank.hint") }}</span>
    </div>
    <Icon
      v-if="text"
      name="i-solar-pen-bold"
      class="blank-card-pen"
      aria-hidden="true"
    />
  </div>
</template>

<style scoped>
.blank-card {
  /* Copies WhiteCard's .card-scaler width and 3:4 aspect, like DrawSlot.
     Keep them in step or the blank stops matching the cards beside it. */
  width: clamp(
    calc(10rem * var(--card-scale)),
    calc(12vw * var(--card-scale)),
    calc(18rem * var(--card-scale))
  );
  aspect-ratio: 3 / 4;
  container-type: inline-size;
  position: relative;
  overflow: hidden;
  border-radius: 14px;
  background: #f6f3ea;
  color: #0d0f1a;
  border: 2px dashed rgba(195, 44, 76, 0.55);
  box-shadow: 0 8px 16px rgba(0, 0, 0, 0.35);
  cursor: pointer;
  user-select: none;
}

.blank-card--written {
  border-style: solid;
  border-color: transparent;
}

/* WhiteCard's red spine, so a blank reads as one of the deck's cards. */
.blank-card-spine {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 5cqi;
  background: #c32c4c;
}

.blank-card-body {
  position: absolute;
  left: 9cqi;
  right: 9cqi;
  top: 7cqi;
  bottom: 22cqi;
  display: flex;
  align-items: center;
  overflow: hidden;
}

.blank-card-text {
  font-family: "Archivo Black", sans-serif;
  line-height: 1.08;
  letter-spacing: -0.015em;
  text-transform: uppercase;
  overflow-wrap: break-word;
  margin: 0;
  width: 100%;
}

.blank-card-empty {
  position: absolute;
  inset: 0 0 0 5cqi;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4cqi;
  color: #c32c4c;
}

.blank-card-icon {
  width: 30cqi;
  height: 30cqi;
}

.blank-card-hint {
  font-family: "Archivo Black", sans-serif;
  font-size: 7cqi;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  text-align: center;
  padding: 0 6cqi;
}

.blank-card-pen {
  position: absolute;
  right: 6cqi;
  bottom: 6cqi;
  width: 9cqi;
  height: 9cqi;
  color: #c32c4c;
}
</style>
