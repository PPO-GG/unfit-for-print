import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { IssueContext } from "~/types/issue";
import type { DecorationLayers } from "#shared/decorationLayers";
// Relative, not "#shared": drizzle-kit loads this file without Nuxt aliases,
// and unlike the type-only imports above this one is a runtime value.
import { FEEDBACK_SOURCES } from "../../shared/feedback";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  discordUserId: text("discord_user_id").unique(),
  isGuest: boolean("is_guest").notNull().default(true),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  activeDecoration: text("active_decoration"),
  isAdmin: boolean("is_admin").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const lobbies = pgTable("lobbies", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  hostUserId: uuid("host_user_id")
    .notNull()
    .references(() => users.id),
  status: text("status", { enum: ["waiting", "playing", "complete"] })
    .notNull()
    .default("waiting"),
  lobbyName: text("lobby_name"),
  discordInstanceId: text("discord_instance_id"),
  discordChannelId: text("discord_channel_id"),
  vcOnly: boolean("vc_only").notNull().default(false),
  isPrivate: boolean("is_private").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Lobby join passwords, kept in their own table rather than on `lobbies`.
 *
 * Eight routes select whole lobby rows (`select()` with no column list, plus
 * `.returning()` on create and join), so a hash on that row would ship to every
 * client through any of them — and through the next route someone writes. A
 * separate table cannot leak by accident: no existing query touches it.
 *
 * Cascades with the lobby, so a deleted lobby cannot strand its secret.
 */
export const lobbyPasswords = pgTable("lobby_passwords", {
  lobbyId: uuid("lobby_id")
    .primaryKey()
    .references(() => lobbies.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const players = pgTable("players", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  lobbyId: uuid("lobby_id")
    .notNull()
    .references(() => lobbies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  avatar: text("avatar"),
  isHost: boolean("is_host").notNull().default(false),
  playerType: text("player_type", { enum: ["spectator", "player", "bot"] })
    .notNull()
    .default("player"),
  joinedAt: timestamp("joined_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const whiteCards = pgTable(
  "white_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    text: text("text"),
    /** Retired by migration 0012_pack_ids — never read or written. Use `packId`. */
    pack: text("pack"),
    packId: uuid("pack_id").references(() => cardPacks.id),
    active: boolean("active").notNull().default(true),
    timesPlayed: integer("times_played").notNull().default(0),
    timesWon: integer("times_won").notNull().default(0),
    imageKey: text("image_key"),
    imageFormat: text("image_format"),
    attachment: jsonb("attachment").$type<Record<string, unknown> | null>(),
  },
  (table) => [index("white_cards_pack_id_idx").on(table.packId)],
);

export const blackCards = pgTable(
  "black_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    text: text("text"),
    /** Retired by migration 0012_pack_ids — never read or written. Use `packId`. */
    pack: text("pack"),
    packId: uuid("pack_id").references(() => cardPacks.id),
    active: boolean("active").notNull().default(true),
    pick: integer("pick").notNull().default(1),
    timesPlayed: integer("times_played").notNull().default(0),
    timesSkipped: integer("times_skipped").notNull().default(0),
    imageKey: text("image_key"),
    imageFormat: text("image_format"),
    attachment: jsonb("attachment").$type<Record<string, unknown> | null>(),
  },
  (table) => [index("black_cards_pack_id_idx").on(table.packId)],
);

/** Retired by migration 0012_pack_ids — replaced by `card_packs.is_default`. */
export const defaultCardPacks = pgTable("default_card_packs", {
  pack: text("pack").primaryKey(),
});

/**
 * The pack registry. A pack is this row: a stable uuid `id` and one unique
 * `name`. Cards point at it through `pack_id`, so renaming a pack is a
 * one-row update and anything holding the id (a lobby's pack selection, an
 * admin URL) survives it. Before 0012_pack_ids the name itself was the key on
 * every card row, which is why rename used to rewrite whole card tables and
 * break games in progress.
 */
export const cardPacks = pgTable("card_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  /** Retired by 0012_pack_ids: the old name key. Never read or written. */
  pack: text("pack"),
  /** Retired by 0012_pack_ids: folded into `name`. Never read or written. */
  displayName: text("display_name"),
  description: text("description"),
  icon: text("icon"),
  color: text("color"),
  sortOrder: integer("sort_order").notNull().default(0),
  official: boolean("official").notNull().default(false),
  nsfw: boolean("nsfw").notNull().default(false),
  /** Seeded into every new lobby's pack selection. */
  isDefault: boolean("is_default").notNull().default(false),
  /**
   * The brand/series a pack belongs to (e.g. "Cards Against Humanity",
   * "Unfit for Print"). When null the UI falls back to
   * `commonPackPrefix`/`splitPackName`'s guess from the name.
   */
  series: text("series"),
});

export const submissions = pgTable("submissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  submitterId: uuid("submitter_id")
    .notNull()
    .references(() => users.id),
  submitterName: text("submitter_name").notNull(),
  cardType: text("card_type", { enum: ["white", "black"] }).notNull(),
  text: text("text").notNull(),
  pick: integer("pick"),
  upvotes: integer("upvotes").notNull().default(0),
  upvoterIds: text("upvoter_ids").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const reports = pgTable("reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Null for a player-written card: it has no row to point at.
  cardId: uuid("card_id"),
  cardType: text("card_type", { enum: ["white", "black", "custom"] }).notNull(),
  // The only place written text is ever stored; no author id on purpose.
  customText: text("custom_text"),
  lobbyCode: text("lobby_code"),
  reason: text("reason").notNull(),
  reportedBy: uuid("reported_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const decorations = pgTable("decorations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  type: text("type").notNull(),
  rarity: text("rarity").notNull(),
  category: text("category"),
  enabled: boolean("enabled").notNull().default(true),
  freeForAll: boolean("free_for_all").notNull().default(false),
  discordSkuId: text("discord_sku_id"),
  price: numeric("price", { precision: 10, scale: 2 }).notNull().default("0"),
  sortOrder: integer("sort_order").notNull().default(0),
  imageKey: text("image_key"),
  imageFormat: text("image_format"),
  attachment: jsonb("attachment").$type<Record<string, unknown> | null>(),
  /**
   * The layer stack (see shared/decorationLayers.ts). Null on rows saved
   * before the studio; reads fall back to converting `attachment`/`imageKey`
   * via resolveLayers, so the legacy columns stay untouched.
   */
  layers: jsonb("layers").$type<DecorationLayers | null>(),
});

export const userDecorations = pgTable(
  "user_decorations",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    decorationId: text("decoration_id")
      .notNull()
      .references(() => decorations.id, { onDelete: "cascade" }),
    acquiredAt: timestamp("acquired_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    source: text("source").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.decorationId] })],
);

/**
 * Per-player gameplay counters, Discord users only. Written by
 * /api/game/record-round, read by /api/stats/me. A row is created on a user's
 * first counted round; win rate is derived on read, never stored.
 */
export const userStats = pgTable("user_stats", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  gamesPlayed: integer("games_played").notNull().default(0),
  gamesWon: integer("games_won").notNull().default(0),
  roundsPlayed: integer("rounds_played").notNull().default(0),
  roundsWon: integer("rounds_won").notNull().default(0),
  roundsJudged: integer("rounds_judged").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Dedupe ledger for record-round: one row per counted round. `round` restarts
 * at 1 every game, so the key is the per-game uuid the host stamps into the
 * Y.Doc at startGame. No FK to lobbies — the sweeper prunes lobbies, and a
 * random game id is already globally unique.
 */
export const statRounds = pgTable(
  "stat_rounds",
  {
    gameId: uuid("game_id").notNull(),
    round: integer("round").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.round] })],
);

// Issue tracking. Two tables rather than one so "alert me once per distinct
// problem" is a property of a row rather than a query: the webhook fires on
// group creation, and the admin page lists ~12 problems instead of 4,000
// events.
export const issueGroups = pgTable(
  "issue_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fingerprint: text("fingerprint").notNull().unique(),
    kind: text("kind", {
      enum: [
        "client-error",
        "api-error",
        "player-report",
        "anomaly",
        "server-error",
      ],
    }).notNull(),
    title: text("title").notNull(),
    status: text("status", { enum: ["open", "resolved", "muted"] })
      .notNull()
      .default("open"),
    eventCount: integer("event_count").notNull().default(0),
    firstSeen: timestamp("first_seen", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeen: timestamp("last_seen", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Written once at group creation, never updated — it answers "which
     *  release introduced this". */
    firstAppVersion: text("first_app_version"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (table) => [index("issue_groups_last_seen_idx").on(table.lastSeen.desc())],
);

export const issueEvents = pgTable(
  "issue_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => issueGroups.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    stack: text("stack"),
    // Plain text, NOT a reference to lobbies.id. The sweeper prunes lobbies;
    // an issue must outlive the lobby it happened in, and a cascade delete
    // would erase the evidence.
    lobbyCode: text("lobby_code"),
    // Bare uuid with no .references(), unlike reports.reportedBy. Ingest is
    // unauthenticated, so an FK turns a stale id into a 500 on the one
    // endpoint that must never fail loudly.
    userId: uuid("user_id"),
    appVersion: text("app_version").notNull(),
    platform: text("platform"),
    route: text("route"),
    context: jsonb("context").$type<IssueContext | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("issue_events_group_created_idx").on(
      table.groupId,
      table.createdAt.desc(),
    ),
    index("issue_events_lobby_code_idx").on(table.lobbyCode),
  ],
);

/**
 * Append-only activity log behind the admin "last 24 hours" counts. It exists
 * because nothing else can answer that: the sweeper deletes lobbies 1–2 hours
 * after they go stale, players cascade with them, and orphaned guest users go
 * after 15 minutes. So both ids are bare uuids with no .references() — an FK
 * would either block the prune or cascade the history away with it.
 *
 * One row per lobby created and per seat taken by a human (bots are not
 * logged). Rows age out after 30 days, in the lobby sweeper.
 */
export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["lobby_created", "player_joined"] }).notNull(),
    lobbyId: uuid("lobby_id").notNull(),
    userId: uuid("user_id").notNull(),
    /** Where the request came from. Null on rows recorded before 0014. */
    source: text("source", { enum: ["web", "discord"] }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("activity_events_kind_created_idx").on(table.kind, table.createdAt),
  ],
);

// Player feedback: one row per prompt or modal submission. Not folded into
// issue_groups, which dedupes by fingerprint — 200 identical "4 stars" would
// collapse into one group, and ratings need aggregates over time.
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Client-generated, random v4. The star tap and the later "Tell us more"
    // share it so the follow-up enriches the same row; knowing it is the only
    // way to touch the row, which is why the route needs no auth.
    clientRef: uuid("client_ref").notNull().unique(),
    rating: smallint("rating"),
    topics: text("topics").array().notNull().default([]),
    message: text("message"),
    source: text("source", { enum: FEEDBACK_SOURCES }).notNull(),
    // Bare uuid, no FK — same reasoning as issue_events.user_id: ingest is
    // unauthenticated and guests are pruned.
    userId: uuid("user_id"),
    // Plain text, not a lobbies reference: the sweeper prunes lobbies and
    // feedback must outlive them.
    lobbyCode: text("lobby_code"),
    gamesCompletedHint: integer("games_completed_hint"),
    platform: text("platform"),
    appVersion: text("app_version").notNull(),
    /** Set when the Discord ping is claimed; the claim is what makes it fire
     *  once per row however often the player resubmits. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("feedback_created_idx").on(table.createdAt.desc()),
    check(
      "feedback_rating_range",
      sql`${table.rating} IS NULL OR ${table.rating} BETWEEN 1 AND 5`,
    ),
  ],
);
