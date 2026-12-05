import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { useDb } from "~/server/db/client";
import { users, reports, whiteCards, blackCards, lobbies, players } from "~/server/db/schema";
import { insertCards } from "./helpers/cards";

const db = useDb();
let currentUserId: string;

vi.mock("~/server/utils/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/server/utils/session")>();
  return {
    ...actual,
    requireAuth: async () => currentUserId,
    requireAdmin: async () => currentUserId,
  };
});

function mockEvent(body?: unknown) {
  globalThis.readBody = async () => body;
  return {} as any;
}

beforeEach(async () => {
  await db.delete(reports);
  await db.delete(whiteCards);
  await db.delete(blackCards);
  // Also clear lobbies: leftover rows from other suites can reference users
  // via a NOT NULL FK, which would otherwise block deleting users below.
  await db.delete(lobbies);
  await db.delete(players);
  await db.delete(users);
  const [user] = await db.insert(users).values({ name: "Reporter" }).returning();
  currentUserId = user.id;
});

afterEach(async () => {
  // Guard against leaking a report/user into other test files that share
  // this database (run with --no-file-parallelism).
  await db.delete(reports);
  await db.delete(users);
});

describe("reports", () => {
  it("creates a report attributed to the caller", async () => {
    const [card] = await db.insert(whiteCards).values({ text: "Bad card" }).returning();
    const handler = (await import("~/server/api/reports/create.post")).default;
    const result = await handler(
      mockEvent({ cardId: card.id, cardType: "white", reason: "Offensive" }),
    );
    expect(result.reportedBy).toBe(currentUserId);
  });

  it("index enriches with card text, correcting cardType if found in the other table", async () => {
    const [card] = await insertCards(blackCards, { text: "Actually black?", pack: "Base" });
    await db.insert(reports).values({
      cardId: card.id,
      cardType: "white", // deliberately wrong, mirrors the historical bug
      reason: "test",
      reportedBy: currentUserId,
    });

    const handler = (await import("~/server/api/admin/reports/index")).default;
    const result = await handler({} as any);
    expect(result.reports[0].cardText).toBe("Actually black?");
    expect(result.reports[0].cardType).toBe("black");
    expect(result.reports[0].cardPack).toBe("Base");
  });

  it("index returns cardPack null when the card is not found in either table", async () => {
    await db.insert(reports).values({
      cardId: "00000000-0000-0000-0000-000000000000",
      cardType: "white",
      reason: "test",
      reportedBy: currentUserId,
    });

    const handler = (await import("~/server/api/admin/reports/index")).default;
    const result = await handler({} as any);
    expect(result.reports[0].cardText).toBeNull();
    expect(result.reports[0].cardPack).toBeNull();
  });

  it("card-action edits card text via cardTable helper", async () => {
    const [card] = await db.insert(whiteCards).values({ text: "old" }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    const result = await handler(
      mockEvent({ action: "edit", cardId: card.id, cardType: "white", text: "new" }),
    );
    expect(result.card.text).toBe("new");

    const [row] = await db.select().from(whiteCards).where(eq(whiteCards.id, card.id));
    expect(row.text).toBe("new");
  });

  it("card-action toggles card active flag", async () => {
    const [card] = await db.insert(blackCards).values({ text: "x?", active: true }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    const result = await handler(
      mockEvent({ action: "toggle", cardId: card.id, cardType: "black" }),
    );
    expect(result.card.active).toBe(false);
  });

  it("index includes a black card's pick", async () => {
    const [card] = await db.insert(blackCards).values({ text: "___ and ___.", pick: 2 }).returning();
    await db.insert(reports).values({
      cardId: card.id,
      cardType: "black",
      reason: "test",
      reportedBy: currentUserId,
    });

    const handler = (await import("~/server/api/admin/reports/index")).default;
    const result = await handler({} as any);
    expect(result.reports[0].cardPick).toBe(2);
  });

  it("card-action sets a black card's pick", async () => {
    const [card] = await db.insert(blackCards).values({ text: "___ and ___.", pick: 1 }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    const result = await handler(
      mockEvent({ action: "pick", cardId: card.id, cardType: "black", pick: 2 }),
    );
    expect(result.card.pick).toBe(2);
  });

  it("card-action refuses to set pick on a white card", async () => {
    const [card] = await db.insert(whiteCards).values({ text: "x" }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    await expect(
      handler(mockEvent({ action: "pick", cardId: card.id, cardType: "white", pick: 2 })),
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("black") });
  });

  it("card-action refuses a pick outside 1-3", async () => {
    const [card] = await db.insert(blackCards).values({ text: "x", pick: 1 }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    await expect(
      handler(mockEvent({ action: "pick", cardId: card.id, cardType: "black", pick: 4 })),
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("1 to 3") });
  });

  it("card-action deletes a card", async () => {
    const [card] = await db.insert(whiteCards).values({ text: "gone" }).returning();
    const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
    await handler(mockEvent({ action: "delete", cardId: card.id, cardType: "white" }));

    const rows = await db.select().from(whiteCards).where(eq(whiteCards.id, card.id));
    expect(rows).toHaveLength(0);
  });

  it("dismiss deletes a report", async () => {
    const [card] = await db.insert(whiteCards).values({ text: "x" }).returning();
    const [report] = await db
      .insert(reports)
      .values({ cardId: card.id, cardType: "white", reason: "x", reportedBy: currentUserId })
      .returning();

    const handler = (await import("~/server/api/admin/reports/dismiss.post")).default;
    await handler(mockEvent({ reportId: report.id }));

    const rows = await db.select().from(reports).where(eq(reports.id, report.id));
    expect(rows).toHaveLength(0);
  });
  describe("player-written (custom) cards", () => {
    const create = async (body: unknown) =>
      (await import("~/server/api/reports/create.post")).default(mockEvent(body));

    it("stores the text, lobby code and reporter, with no card id", async () => {
      await create({
        cardType: "custom",
        customText: "  A raccoon in a trench coat  ",
        lobbyCode: "ABCD",
        reason: "Offensive",
      });
      const [row] = await db.select().from(reports);
      expect(row.cardType).toBe("custom");
      expect(row.cardId).toBeNull();
      expect(row.customText).toBe("A raccoon in a trench coat");
      expect(row.lobbyCode).toBe("ABCD");
      expect(row.reportedBy).toBe(currentUserId);
    });

    it("rejects text over 100 characters", async () => {
      await expect(
        create({ cardType: "custom", customText: "x".repeat(101), reason: "r" }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects markup", async () => {
      await expect(
        create({ cardType: "custom", customText: "<b>hi</b>", reason: "r" }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects a card id on a custom report", async () => {
      await expect(
        create({
          cardType: "custom",
          cardId: "00000000-0000-0000-0000-000000000000",
          customText: "ok",
          reason: "r",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects a white or black report without a usable card id", async () => {
      for (const cardType of ["white", "black"]) {
        await expect(
          create({ cardType, reason: "r" }),
        ).rejects.toMatchObject({ statusCode: 400 });
        await expect(
          create({ cardType, cardId: "not-a-uuid", reason: "r" }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      expect(await db.select().from(reports)).toHaveLength(0);
    });

    it("rejects an unknown card type", async () => {
      await expect(
        create({ cardType: "purple", cardId: "00000000-0000-4000-8000-000000000000", reason: "r" }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(await db.select().from(reports)).toHaveLength(0);
    });

    it("still creates white and black reports with a card id", async () => {
      const [w] = await db.insert(whiteCards).values({ text: "w" }).returning();
      const [b] = await db.insert(blackCards).values({ text: "b?" }).returning();
      const rw = await create({ cardId: w.id, cardType: "white", reason: "r" });
      const rb = await create({ cardId: b.id, cardType: "black", reason: "r" });
      expect(rw.cardId).toBe(w.id);
      expect(rb.cardId).toBe(b.id);
      expect(rw.customText).toBeNull();
    });

    it("admin list returns the stored text with no card lookup", async () => {
      await db.insert(reports).values({
        cardType: "custom",
        customText: "Written live",
        lobbyCode: "ABCD",
        reason: "r",
        reportedBy: currentUserId,
      });
      const handler = (await import("~/server/api/admin/reports/index")).default;
      const result = await handler({} as any);
      expect(result.reports[0]).toMatchObject({
        cardType: "custom",
        cardText: "Written live",
        cardPack: null,
        cardActive: null,
        cardPick: null,
      });
    });

    it("card-action refuses custom reports", async () => {
      const handler = (await import("~/server/api/admin/reports/card-action.post")).default;
      await expect(
        handler(mockEvent({ action: "delete", cardId: "x", cardType: "custom" })),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "Player-written cards have no card actions",
      });
      await expect(
        handler(mockEvent({ action: "delete", cardType: "custom" })),
      ).rejects.toMatchObject({ message: "Player-written cards have no card actions" });
    });

    it("dismiss deletes a custom report", async () => {
      const [report] = await db
        .insert(reports)
        .values({ cardType: "custom", customText: "x", reason: "r", reportedBy: currentUserId })
        .returning();
      const handler = (await import("~/server/api/admin/reports/dismiss.post")).default;
      await handler(mockEvent({ reportId: report.id }));
      expect(await db.select().from(reports).where(eq(reports.id, report.id))).toHaveLength(0);
    });
  });
});
