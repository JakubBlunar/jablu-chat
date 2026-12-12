-- AlterEnum
ALTER TYPE "InAppNotificationKind" ADD VALUE 'reminder';

ALTER TABLE "server_members" ADD COLUMN "note" VARCHAR(280),
                             ADD COLUMN "timezone" VARCHAR(64),
                             ADD COLUMN "sentence" VARCHAR(200),
                             ADD COLUMN "avatar_url" TEXT;

-- Existing members have already passed the chance to be asked. New joins start unanswered.
ALTER TABLE "server_members" ADD COLUMN "intro_dismissed" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "server_members" ALTER COLUMN "intro_dismissed" SET DEFAULT false;

ALTER TABLE "messages" ADD COLUMN "answer_message_id" TEXT;
CREATE UNIQUE INDEX "messages_answer_message_id_key" ON "messages"("answer_message_id");
ALTER TABLE "messages"
  ADD CONSTRAINT "messages_answer_message_id_fkey"
  FOREIGN KEY ("answer_message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "saved_replies" (
    "id" TEXT NOT NULL,
    "server_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_replies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "saved_replies_server_id_name_key" ON "saved_replies"("server_id", "name");
ALTER TABLE "saved_replies"
  ADD CONSTRAINT "saved_replies_server_id_fkey"
  FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "personal_reminders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "message_id" TEXT,
    "event_id" TEXT,
    "fire_at" TIMESTAMP(3) NOT NULL,
    "fired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "personal_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "personal_reminders_one_target" CHECK (("message_id" IS NOT NULL) <> ("event_id" IS NOT NULL))
);

CREATE INDEX "personal_reminders_fired_at_fire_at_idx" ON "personal_reminders"("fired_at", "fire_at");
CREATE UNIQUE INDEX "personal_reminders_user_message_key" ON "personal_reminders"("user_id", "message_id") WHERE "message_id" IS NOT NULL;
CREATE UNIQUE INDEX "personal_reminders_user_event_key" ON "personal_reminders"("user_id", "event_id") WHERE "event_id" IS NOT NULL;

ALTER TABLE "personal_reminders"
  ADD CONSTRAINT "personal_reminders_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "personal_reminders"
  ADD CONSTRAINT "personal_reminders_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "personal_reminders"
  ADD CONSTRAINT "personal_reminders_event_id_fkey"
  FOREIGN KEY ("event_id") REFERENCES "server_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
