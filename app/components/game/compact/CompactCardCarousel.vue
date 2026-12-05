<script setup lang="ts">
import type { CardTexts } from "~/types/gamecards";
import BlankHandCard from "~/components/game/BlankHandCard.vue";
import { useBlankCard } from "~/composables/useBlankCard";
import { BLANK_SLOT_ID, withoutCustomIds } from "~/utils/customCards";

interface Slide {
  key: string;
  cardIds: string[];
  playerId: string | null;
  faceDown: boolean;
  order: number; // 1-based pick order, 0 = not selected
  ringed: boolean;
  mine: boolean;
}

const props = withDefaults(
  defineProps<{
    mode: "select" | "judge";
    cardTexts: CardTexts;
    cards?: string[];
    selected?: string[];
    showOrder?: boolean;
    submissions?: Record<string, string[]>;
    order?: string[];
    revealed?: Record<string, boolean>;
    interactive?: boolean;
    highlight?: string | null;
    mine?: string | null;
    canReadAloud?: boolean;
    readingAloud?: boolean;
    scale?: number;
    /** Select mode: empty slots the player can draw into under manual draw. */
    drawSlots?: number;
  }>(),
  {
    cards: () => [],
    selected: () => [],
    showOrder: false,
    submissions: () => ({}),
    order: () => [],
    revealed: () => ({}),
    interactive: true,
    highlight: null,
    mine: null,
    canReadAloud: false,
    readingAloud: false,
    scale: 100,
    drawSlots: 0,
  },
);

const emit = defineEmits<{
  draw: [];
  select: [cardId: string];
  reveal: [playerId: string];
  pick: [playerId: string];
  "read-aloud": [playerId: string];
}>();

const { t } = useI18n();

// Only the player's live hand gets the Blank cards rule's blank, not the
// read-only carousel of what they already played.
const blank = useBlankCard();
const withBlank = computed(
  () => !!blank && props.mode === "select" && props.interactive,
);
// A custom id other than this round's blank is a leftover from an old client.
const handCards = computed(() =>
  withBlank.value && blank
    ? blank.handWithBlank(withoutCustomIds(props.cards))
    : props.cards,
);
const draftText = computed(() => blank?.draft.value?.text);
function isBlankCard(id: string): boolean {
  return withBlank.value && (id === BLANK_SLOT_ID || (!!id && id === blank?.draft.value?.id));
}

// Committing a draft selects it; dropping or replacing it deselects the old
// id. The layout owns the selection (and the pick limit), so this emits.
if (blank) {
  watch(blank.draft, (next, prev) => {
    if (!withBlank.value) return;
    if (prev && prev.id !== next?.id && props.selected.includes(prev.id)) {
      emit("select", prev.id);
    }
    if (next && !props.selected.includes(next.id)) emit("select", next.id);
  });
}

const slides = computed<Slide[]>(() =>
  props.mode === "select"
    ? handCards.value.map((id) => {
        const order = props.selected.indexOf(id) + 1;
        return {
          key: id,
          cardIds: [id],
          playerId: null,
          faceDown: false,
          order,
          ringed: order > 0,
          mine: false,
        };
      })
    : props.order.map((pid) => ({
        key: pid,
        cardIds: props.submissions[pid] ?? [],
        playerId: pid,
        faceDown: !props.revealed[pid],
        order: 0,
        ringed: props.highlight === pid,
        mine: props.mine === pid,
      })),
);

// Draw gaps lead the track rather than trail it: a phone shows about one card
// at a time, and gaps at the end sat behind a swipe nobody had reason to make.
const gapCount = computed(() =>
  props.mode === "select" && props.interactive ? Math.max(0, props.drawSlots) : 0,
);
const dotKeys = computed(() => [
  ...Array.from({ length: gapCount.value }, (_, i) => `draw-slot-${i}`),
  ...slides.value.map((s) => s.key),
]);

function onTap(slide: Slide) {
  if (!props.interactive) return;
  if (props.mode === "select") {
    // An unselected blank, empty or written, opens the writer instead.
    if (blank && isBlankCard(slide.key) && slide.order === 0) blank.open();
    else emit("select", slide.key);
  } else if (slide.faceDown) {
    emit("reveal", slide.playerId!);
  } else {
    emit("pick", slide.playerId!);
  }
}

// ── Dots: which slide is centred ──
const trackEl = ref<HTMLElement | null>(null);
const activeIndex = ref(0);
function onScroll() {
  const el = trackEl.value;
  const count = dotKeys.value.length;
  if (!el || count === 0) return;
  const max = el.scrollWidth - el.clientWidth;
  activeIndex.value = max > 0 ? Math.round((el.scrollLeft / max) * (count - 1)) : 0;
}
</script>

<template>
  <div
    class="compact-carousel"
    :class="`compact-carousel--${mode}`"
  >
    <div ref="trackEl" class="compact-carousel-track" @scroll.passive="onScroll">
      <DrawSlot
        v-for="key in dotKeys.slice(0, gapCount)"
        :key="key"
        class="compact-draw-slot"
        :scale="scale"
        @click="emit('draw')"
      />
      <div
        v-for="slide in slides"
        :key="slide.key"
        class="compact-slide"
        :class="{
          'is-ringed': slide.ringed,
          'is-mine': slide.mine,
          'is-facedown': slide.faceDown,
          'is-interactive': interactive,
        }"
        :data-slide="slide.key"
        role="button"
        :tabindex="interactive ? 0 : -1"
        :aria-pressed="slide.ringed"
        @click="onTap(slide)"
        @keydown.enter.self.prevent="onTap(slide)"
      >
        <div class="compact-slide-stack">
          <template v-for="cardId in slide.cardIds" :key="cardId">
            <BlankHandCard
              v-if="isBlankCard(cardId)"
              class="compact-slide-card"
              :text="draftText"
              :selected="slide.ringed"
              :scale="scale"
            />
            <WhiteCard
              v-else
              class="compact-slide-card"
              :class="{ 'is-loading': !slide.faceDown && !cardTexts[cardId]?.text }"
              :card-id="cardId"
              :text="cardTexts[cardId]?.text"
              :card-pack="cardTexts[cardId]?.pack"
              :flipped="slide.faceDown"
              :flat="mode === 'select'"
              :disable-hover="true"
              :scale="scale"
            />
          </template>
        </div>
        <span v-if="showOrder && slide.order > 0" class="compact-slide-badge">
          {{ slide.order }}
        </span>
        <span v-if="slide.mine" class="compact-slide-mine">{{ t("compact.yours") }}</span>
        <span v-if="slide.faceDown && interactive" class="compact-slide-hint">
          {{ t("compact.tap_to_reveal") }}
        </span>
        <button
          v-if="canReadAloud && !slide.faceDown"
          type="button"
          class="compact-slide-speak"
          :disabled="readingAloud"
          :aria-label="t('compact.read_aloud')"
          @click.stop="emit('read-aloud', slide.playerId!)"
        >
          <span class="compact-slide-speak-dot"><Icon name="i-solar-volume-loud-bold" /></span>
        </button>
      </div>
    </div>
    <div v-if="dotKeys.length > 1" class="compact-carousel-dots" aria-hidden="true">
      <i
        v-for="(key, i) in dotKeys"
        :key="key"
        :class="{ on: i === activeIndex }"
      />
    </div>
  </div>
</template>

<style scoped>
.compact-carousel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.compact-carousel-track {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  overflow-y: visible;
  scroll-snap-type: x mandatory;
  scroll-padding-inline: 16px;
  /* Headroom for the selected card: 8px lift + 6px outline + the 10px
     "Yours"/order badges that sit above it. overflow-x: auto forces
     overflow-y to clip, so anything above this padding is cut off. */
  padding: 24px 16px 10px;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.compact-carousel-track::-webkit-scrollbar {
  display: none;
}
.compact-slide {
  position: relative;
  flex: none;
  scroll-snap-align: center;
  border-radius: 12px;
  transition: transform 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}
.compact-draw-slot {
  flex: none;
  scroll-snap-align: center;
}
.compact-slide.is-interactive {
  cursor: pointer;
}
.compact-slide.is-ringed {
  z-index: 1;
  transform: translateY(-8px);
  outline: 3px solid var(--lb-accent);
  outline-offset: 3px;
}
.compact-carousel--judge .compact-slide.is-ringed {
  outline-color: var(--lb-accent-yellow);
}
.compact-slide-stack {
  display: flex;
  gap: 6px;
}
.compact-slide-card.is-loading {
  animation: compact-shimmer 1.2s ease-in-out infinite;
}
@keyframes compact-shimmer {
  50% { opacity: 0.6; }
}
.compact-slide-badge {
  position: absolute;
  top: -10px;
  right: -10px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--lb-accent);
  color: var(--lb-bg-0);
  font-family: "Archivo Black", sans-serif;
  font-size: 13px;
}
.compact-slide-mine {
  position: absolute;
  top: -9px;
  left: 14px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--lb-accent);
  color: var(--lb-bg-0);
  font-family: "JetBrains Mono", monospace;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.compact-slide-hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 18%;
  text-align: center;
  font-family: "Archivo Black", sans-serif;
  font-size: 0.8rem;
  text-transform: uppercase;
  color: var(--lb-accent-yellow);
  pointer-events: none;
}
/* Bottom-right, over the watermark: the card's text runs top-down from the
   top-right, so a button there covered words on the small landscape cards.
   A full 44px tap area around a smaller visible dot. */
.compact-slide-speak {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  background: transparent;
}
.compact-slide-speak-dot {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: #0d0f1a;
  color: #f6f3ea;
  font-size: 15px;
}
.compact-slide-speak:disabled {
  opacity: 0.5;
}
.compact-carousel-dots {
  display: flex;
  justify-content: center;
  gap: 5px;
  padding-bottom: 4px;
}
.compact-carousel-dots i {
  width: 6px;
  height: 6px;
  border-radius: 3px;
  background: var(--lb-ink-muted);
  transform-origin: center;
  transition: transform 0.2s ease, opacity 0.2s ease;
}
.compact-carousel-dots i.on {
  background: var(--lb-accent);
  transform: scaleX(2.6);
}
.compact-carousel--judge .compact-carousel-dots i.on {
  background: var(--lb-accent-yellow);
}
@media (prefers-reduced-motion: reduce) {
  .compact-slide { transition: none; }
  .compact-slide-card.is-loading { animation: none; }
  .compact-carousel-dots i { transition: none; }
}
</style>
