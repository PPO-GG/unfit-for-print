ALTER TABLE "reports" ALTER COLUMN "card_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "custom_text" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "lobby_code" text;