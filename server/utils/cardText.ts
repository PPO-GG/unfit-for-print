/**
 * Card text is rendered through `v-html` (a black card's blanks are styled
 * <span> elements, not literal underscores). `app/utils/cardTextHtml.ts`
 * escapes at that sink, which is what actually stops injection — including
 * for rows already in the table.
 *
 * This is the other half: keep markup out of the column in the first place.
 * The only sanitisation used to live in CardSubmissionForm.vue, in the
 * browser, so POSTing /api/submissions/create directly bypassed it entirely.
 *
 * Reject rather than strip. Card text is a joke someone wrote; silently
 * rewriting it produces a card they did not submit, and a 400 tells them
 * why. A lone `<` is punctuation ("I <3 deadlines"), so only a bracket that
 * opens a real tag counts as markup.
 */

export * from "#shared/cardText";
