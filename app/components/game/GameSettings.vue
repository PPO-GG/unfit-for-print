<template>
  <div class="settings-panel">
    <!-- ─── Header (always visible, toggles body) — hidden in inline mode ─── -->
    <button v-if="!inline" class="settings-header" @click="expanded = !expanded">
      <div class="settings-header-left">
        <Icon
          name="solar:settings-minimalistic-bold-duotone"
          class="settings-header-icon"
        />
        <span class="settings-header-title">{{ t("game.settings") }}</span>
        <span v-if="!isEditable" class="settings-readonly-badge"
          >VIEW ONLY</span
        >
      </div>
      <Icon
        name="solar:alt-arrow-down-bold"
        class="settings-chevron"
        :class="{ 'settings-chevron--open': expanded }"
      />
    </button>

    <!-- ─── Collapsible body (always visible in inline mode) ─── -->
    <Transition name="settings-body">
      <div v-if="expanded" class="settings-body">
        <!-- ── Edit mode ── -->
        <UForm
          v-if="isEditable"
          :state="localSettings"
          class="settings-form"
          @submit.prevent="saveSettings"
        >
          <!-- Lobby name -->
          <div class="field-group">
            <label class="field-label">{{
              t("game.settings.lobby_name")
            }}</label>
            <UInput
              v-model="localSettings.lobbyName"
              :placeholder="t('game.settings.lobby_name')"
              class="settings-input"
            />
          </div>

          <!-- Points + Cards per player -->
          <div class="field-row">
            <div class="field-group">
              <label class="field-label">{{
                t("game.settings.points_to_win")
              }}</label>
              <UInput
                v-model.number="localSettings.maxPoints"
                type="number"
                min="1"
                max="50"
                class="settings-input"
              />
            </div>
            <div class="field-group">
              <label class="field-label">{{
                t("game.settings.cards_per_player")
              }}</label>
              <UInput
                v-model.number="localSettings.cardsPerPlayer"
                type="number"
                min="5"
                max="20"
                class="settings-input"
              />
            </div>
          </div>

          <!-- Max Pick -->
          <div class="field-group">
            <label class="field-label">{{ t("game.settings.max_pick") }}</label>
            <div class="pick-selector">
              <button
                v-for="n in 3"
                :key="n"
                type="button"
                class="pick-btn"
                :class="{ 'pick-btn--active': localSettings.maxPick >= n }"
                @click="localSettings.maxPick = n"
              >
                {{ t("game.settings.pick_n", { n }) }}
              </button>
            </div>
            <p class="pick-hint">{{ pickHintText }}</p>
          </div>

          <!-- Private toggle -->
          <div class="field-group field-inline">
            <UCheckbox
              v-model="localSettings.isPrivate"
              :label="t('game.settings.is_private')"
            />
          </div>

          <!-- Manual Draw toggle -->
          <div class="field-group field-inline">
            <UCheckbox
              v-model="localSettings.manualDraw"
              :label="t('game.settings.manual_draw', 'Manual Card Draw')"
            />
            <p class="field-hint">
              {{ t('game.settings.manual_draw_hint', 'Players click the deck to draw cards each round') }}
            </p>
          </div>

          <!-- Blank cards toggle -->
          <div class="field-group field-inline">
            <UCheckbox
              v-model="localSettings.blankCards"
              :label="t('lobby.editor.blank_cards')"
            />
            <p class="field-hint">
              {{ t('lobby.editor.blank_cards_sub') }}
            </p>
          </div>

          <!-- Card packs -->
          <div class="field-group">
            <label class="field-label">{{
              t("game.settings.card_packs")
            }}</label>
            <USelectMenu
              v-model="localSettings.cardPacks"
              :items="availablePacks"
              value-key="value"
              :loading="loadingPacks"
              multiple
              class="w-full"
            />
            <div v-if="localPackLabels.length" class="pack-tags">
              <span
                v-for="label in localPackLabels"
                :key="label"
                class="pack-tag"
              >
                {{ label }}
              </span>
            </div>
          </div>

          <!-- Save -->
          <UButton
            type="submit"
            color="primary"
            class="save-btn"
            icon="i-solar-diskette-bold-duotone"
            block
          >
            {{ t("game.settings.save_settings") }}
          </UButton>
        </UForm>

        <!-- ── Read-only mode ── -->
        <div v-else class="settings-readonly">
          <div
            v-for="(label, key) in readOnlyMap"
            :key="key"
            class="readonly-row"
          >
            <span class="readonly-key">{{ label }}</span>
            <span class="readonly-val">{{ formatValue(key) }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script lang="ts" setup>
import { onMounted, ref, watch } from "vue";
import type { LobbySettings } from "~/composables/useLobbyReactive";
import { useNotifications } from "~/composables/useNotifications";
import { normalizePackSelection, packLabelsFor } from "~/utils/lobbyPackSelection";

const { t } = useI18n();
const { notify } = useNotifications();

const props = defineProps<{
  settings: LobbySettings;
  isEditable: boolean;
  /** Start expanded and hide the collapsible header */
  inline?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:settings", settings: LobbySettings): void;
}>();

const { mutations } = useLobby();
const localSettings = ref<LobbySettings>({ ...props.settings });
const expanded = ref(props.inline ?? false);

// The roster this component fetches: pack id + display name (+ the
// pre-0012_pack_ids key an old lobby may still hold), active cards only.
// `availablePacks` (the select's items) and `packNamesById` (for rendering ids
// back to names) both derive from it.
const packRoster = ref<{ id: string; name: string; legacyKey: string | null }[]>([]);
const availablePacks = computed(() =>
  packRoster.value.map((p) => ({ label: p.name, value: p.id })),
);
const packNamesById = computed(() =>
  Object.fromEntries(packRoster.value.map((p) => [p.id, p.name])),
);
const localPackLabels = computed(() =>
  packLabelsFor(localSettings.value.cardPacks ?? [], packNamesById.value),
);

// A pre-migration lobby's `cardPacks` holds raw pack keys; this upgrades them to ids
// in place (and drops anything the roster no longer knows) once the roster
// is loaded, so both the select's checked state and a later Save write ids.
function normalizeLocalCardPacks() {
  if (packRoster.value.length === 0) return;
  localSettings.value.cardPacks = normalizePackSelection(
    localSettings.value.cardPacks ?? [],
    packRoster.value,
  ).ids;
}

watch(
  () => props.settings,
  (newVal) => {
    localSettings.value = { ...newVal };
    normalizeLocalCardPacks();
  },
  { deep: true },
);

const loadingPacks = ref(false);

onMounted(async () => {
  loadingPacks.value = true;
  try {
    const { white, black, meta } = await $fetch<{
      white: { packId: string; pack: string; active: number }[];
      black: { packId: string; pack: string; active: number }[];
      meta?: { id: string; legacyKey?: string | null }[];
    }>("/api/cards/packs", { query: { activeOnly: 1 } });
    const legacyKeyById = new Map((meta ?? []).map((row) => [row.id, row.legacyKey ?? null]));

    // Only offer packs that still have at least one active card of either
    // type — a fully-disabled pack would otherwise sit in the picker and
    // silently produce an empty draw pool. activeOnly above already excludes
    // them server-side; this stays as a cheap invariant guard on a path where
    // an empty draw pool would break a live game.
    const byId = new Map<string, { name: string; count: number }>();
    for (const p of [...white, ...black]) {
      const entry = byId.get(p.packId) ?? { name: p.pack, count: 0 };
      entry.count += p.active;
      byId.set(p.packId, entry);
    }

    packRoster.value = [...byId.entries()]
      .filter(([, { count }]) => count > 0)
      .map(([id, { name }]) => ({ id, name, legacyKey: legacyKeyById.get(id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));

    normalizeLocalCardPacks();
  } catch {
    notify({
      title: t("game.settings.fetch_packs_error"),
      icon: "i-solar-danger-circle-bold-duotone",
      color: "error",
    });
  } finally {
    loadingPacks.value = false;
  }
});

const saveSettings = () => {
  try {
    mutations.updateSettings({
      maxPoints: localSettings.value.maxPoints,
      cardsPerPlayer: localSettings.value.cardsPerPlayer,
      maxPick: localSettings.value.maxPick,
      cardPacks: localSettings.value.cardPacks,
      isPrivate: localSettings.value.isPrivate,
      manualDraw: localSettings.value.manualDraw,
      blankCards: localSettings.value.blankCards,
      lobbyName: localSettings.value.lobbyName,
    });
    emit("update:settings", localSettings.value);
    notify({
      title: t("game.settings.updated"),
      icon: "i-solar-check-read-line-duotone",
      color: "success",
    });
  } catch (err) {
    console.error(err);
    notify({
      title: t("game.settings.update_failed"),
      icon: "i-solar-danger-circle-bold-duotone",
      color: "error",
    });
  }
};

const readOnlyMap = {
  lobbyName: t("game.settings.lobby_name"),
  maxPoints: t("game.settings.points_to_win"),
  cardsPerPlayer: t("game.settings.cards_per_player"),
  maxPick: t("game.settings.max_pick"),
  isPrivate: t("game.settings.is_private"),
  manualDraw: t("game.settings.manual_draw", "Manual Card Draw"),
  blankCards: t("lobby.editor.blank_cards"),
  cardPacks: t("game.settings.card_packs"),
};

const formatValue = (key: keyof LobbySettings) => {
  const value = props.settings[key];
  if (key === "manualDraw" || key === "blankCards" || key === "isPrivate") return value ? "YES" : "NO";
  if (key === "maxPick")
    return t("game.settings.up_to_pick_n", { n: value || 3 });
  if (key === "cardPacks" && Array.isArray(value)) {
    // Map a legacy raw key to its id first, so it reads as the pack's current
    // name rather than a key that name may have replaced.
    const entries = packRoster.value.length
      ? normalizePackSelection(value, packRoster.value).ids
      : value;
    return packLabelsFor(entries, packNamesById.value).join(", ") || "—";
  }
  return value || "—";
};

const pickHintText = computed(() => {
  const v = localSettings.value.maxPick ?? 3;
  if (v === 1) return t("game.settings.pick_hint_1");
  if (v === 2) return t("game.settings.pick_hint_2");
  return t("game.settings.pick_hint_3");
});
</script>

<style scoped>
/* ─── Panel shell ────────────────────────────────────────────── */
.settings-panel {
  background: rgba(10, 10, 24, 0.85);
  border: 1px solid rgba(139, 92, 246, 0.2);
  border-radius: 0.875rem;
  overflow: hidden;
}

/* ─── Collapsible header ─────────────────────────────────────── */
.settings-header {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 0.6rem 0.9rem;
  background: rgba(139, 92, 246, 0.05);
  border: none;
  border-bottom: 1px solid rgba(100, 116, 139, 0.12);
  cursor: pointer;
  gap: 0.5rem;
  transition: background 0.15s ease;
}

.settings-header:hover {
  background: rgba(139, 92, 246, 0.1);
}

.settings-header-left {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex: 1;
}

.settings-header-icon {
  color: #8b5cf6;
  font-size: 0.95rem;
}

.settings-header-title {
  font-size: 0.75rem;
  letter-spacing: 0.2em;
  color: #64748b;
}

.settings-readonly-badge {
  font-size: 0.6rem;
  letter-spacing: 0.12em;
  color: #64748b;
  background: rgba(100, 116, 139, 0.1);
  border: 1px solid rgba(100, 116, 139, 0.2);
  border-radius: 3px;
  padding: 1px 0.35rem;
}

.settings-chevron {
  font-size: 1rem;
  color: #475569;
  transition: transform 0.2s ease;
  flex-shrink: 0;
}

.settings-chevron--open {
  transform: rotate(180deg);
}

/* ─── Collapsible transition ─────────────────────────────────── */
.settings-body-enter-active,
.settings-body-leave-active {
  transition:
    max-height 0.25s ease,
    opacity 0.2s ease;
  max-height: 600px;
  overflow: hidden;
}

.settings-body-enter-from,
.settings-body-leave-to {
  max-height: 0;
  opacity: 0;
}

/* ─── Body ───────────────────────────────────────────────────── */
.settings-body {
  padding: 0.85rem;
}

/* ─── Form layout ────────────────────────────────────────────── */
.settings-form {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.6rem;
}

.field-inline {
  flex-direction: row;
  align-items: center;
}

.field-label {
  font-size: 0.65rem;
  letter-spacing: 0.15em;
  color: #64748b;
}

/* ─── Pick tags ──────────────────────────────────────────────── */
.pack-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.35rem;
}

.pack-tag {
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  color: #a78bfa;
  background: rgba(139, 92, 246, 0.12);
  border: 1px solid rgba(139, 92, 246, 0.25);
  border-radius: 4px;
  padding: 1px 0.4rem;
}

/* ─── Pick selector ──────────────────────────────────────────── */
.pick-selector {
  display: flex;
  gap: 0;
  border-radius: 0.5rem;
  overflow: hidden;
  border: 1px solid rgba(100, 116, 139, 0.25);
}

.pick-btn {
  flex: 1;
  padding: 0.4rem 0;
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: #64748b;
  background: rgba(15, 23, 42, 0.6);
  border: none;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}

.pick-btn + .pick-btn {
  border-left: 1px solid rgba(100, 116, 139, 0.15);
}

.pick-btn:hover {
  background: rgba(139, 92, 246, 0.08);
  color: #94a3b8;
}

.pick-btn--active {
  background: rgba(139, 92, 246, 0.18);
  color: #a78bfa;
  box-shadow: inset 0 0 12px rgba(139, 92, 246, 0.15);
}

.pick-hint {
  font-size: 0.6rem;
  color: #475569;
  margin-top: 0.25rem;
  letter-spacing: 0.04em;
}

/* ─── Save button ────────────────────────────────────────────── */
.save-btn {
  margin-top: 0.25rem;
}

/* ─── Read-only grid ─────────────────────────────────────────── */
.settings-readonly {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.readonly-row {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  padding: 0.3rem 0;
  border-bottom: 1px solid rgba(100, 116, 139, 0.08);
}

.readonly-row:last-child {
  border-bottom: none;
}

.readonly-key {
  font-size: 0.65rem;
  letter-spacing: 0.12em;
  color: #475569;
  flex: 0 0 40%;
}

.readonly-val {
  font-size: 0.78rem;
  color: #94a3b8;
  flex: 1;
  text-align: right;
  word-break: break-all;
}
</style>
