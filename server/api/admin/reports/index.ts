import { desc, eq, getTableColumns } from "drizzle-orm";
import { useDb } from "~~/server/db/client";
import { reports, whiteCards, blackCards, cardPacks } from "~~/server/db/schema";
import { requireAdmin } from "~~/server/utils/session";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const db = useDb();
  const allReports = await db.select().from(reports).orderBy(desc(reports.createdAt));

  const enriched = await Promise.all(
    allReports.map(async (report) => {
      // A written card has no row in either card table; its text is on the report.
      if (report.cardType === "custom") {
        return {
          ...report,
          cardText: report.customText,
          cardPack: null,
          cardActive: null,
          cardPick: null,
        };
      }
      // cardId is only null for custom reports, handled above.
      const cardId = report.cardId as string;
      const primary = report.cardType === "black" ? blackCards : whiteCards;
      const fallback = report.cardType === "black" ? whiteCards : blackCards;

      for (const [table, correctedType] of [
        [primary, report.cardType],
        [fallback, report.cardType === "black" ? "white" : "black"],
      ] as const) {
        const [card] = await db
          .select({ ...getTableColumns(table), packName: cardPacks.name })
          .from(table)
          .leftJoin(cardPacks, eq(table.packId, cardPacks.id))
          .where(eq(table.id, cardId))
          .limit(1);
        if (card) {
          return {
            ...report,
            cardType: correctedType,
            cardText: card.text,
            cardPack: card.packName ?? null,
            cardActive: card.active,
            cardPick: "pick" in card ? card.pick : null,
          };
        }
      }
      return { ...report, cardText: null, cardPack: null, cardActive: null, cardPick: null };
    }),
  );

  return { reports: enriched };
});
