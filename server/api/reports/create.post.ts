import { useDb } from "~~/server/db/client";
import { reports } from "~~/server/db/schema";
import { CUSTOM_CARD_MAX_LENGTH, validateCardText } from "~~/server/utils/cardText";
import { isCardId } from "~~/server/utils/cardIds";
import { requireAuth } from "~~/server/utils/session";

const MAX_LOBBY_CODE_LENGTH = 16;

export default defineEventHandler(async (event) => {
  const userId = await requireAuth(event);
  const { cardId, cardType, customText, lobbyCode, reason } = await readBody<{
    cardId?: string;
    cardType: "white" | "black" | "custom";
    customText?: string;
    lobbyCode?: string;
    reason: string;
  }>(event);

  if (cardType !== "white" && cardType !== "black" && cardType !== "custom") {
    throw createError({ statusCode: 400, message: "Unknown card type" });
  }

  if (cardType === "custom") {
    // A written card has no row to point at, so a cardId can only be a mistake.
    if (cardId) {
      throw createError({
        statusCode: 400,
        message: "Player-written cards have no cardId",
      });
    }
    const validated = validateCardText(customText, CUSTOM_CARD_MAX_LENGTH);
    if (!validated.ok) {
      throw createError({ statusCode: 400, message: validated.reason });
    }
    // Authorship cannot be verified, so no author id is stored.
    const [created] = await useDb()
      .insert(reports)
      .values({
        cardType,
        customText: validated.text,
        lobbyCode:
          typeof lobbyCode === "string" && lobbyCode.trim()
            ? lobbyCode.trim().slice(0, MAX_LOBBY_CODE_LENGTH)
            : null,
        reason,
        reportedBy: userId,
      })
      .returning();
    return created;
  }

  if (!isCardId(cardId)) {
    throw createError({ statusCode: 400, message: "A valid cardId is required" });
  }
  const [created] = await useDb()
    .insert(reports)
    .values({ cardId, cardType, reason, reportedBy: userId })
    .returning();
  return created;
});
