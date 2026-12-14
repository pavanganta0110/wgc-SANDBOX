-- Admin announcements. Additive and idempotent; `prisma db push` creates the same tables at build time.
CREATE TABLE IF NOT EXISTS "Announcement" (
  "id" TEXT NOT NULL, "subject" TEXT NOT NULL, "bodyText" TEXT NOT NULL, "audience" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT', "createdByEmail" TEXT, "sentByEmail" TEXT, "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "AnnouncementRecipient" (
  "id" TEXT NOT NULL, "announcementId" TEXT NOT NULL, "email" TEXT NOT NULL, "name" TEXT, "organizationId" TEXT,
  "organizationName" TEXT, "token" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING', "error" TEXT,
  "sentAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnnouncementRecipient_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AnnouncementRecipient_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "AnnouncementRecipient_token_key" ON "AnnouncementRecipient"("token");
CREATE UNIQUE INDEX IF NOT EXISTS "AnnouncementRecipient_announcementId_email_key" ON "AnnouncementRecipient"("announcementId", "email");
CREATE INDEX IF NOT EXISTS "AnnouncementRecipient_announcementId_status_idx" ON "AnnouncementRecipient"("announcementId", "status");
CREATE TABLE IF NOT EXISTS "AnnouncementOptOut" (
  "id" TEXT NOT NULL, "normalizedEmail" TEXT NOT NULL, "source" TEXT NOT NULL DEFAULT 'UNSUBSCRIBE_LINK',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnnouncementOptOut_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AnnouncementOptOut_normalizedEmail_key" ON "AnnouncementOptOut"("normalizedEmail");

-- Email campaign sequences. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "EmailSequence" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "audience" TEXT NOT NULL, "stopWhen" TEXT NOT NULL DEFAULT 'NONE',
  "status" TEXT NOT NULL DEFAULT 'DRAFT', "createdByEmail" TEXT, "startedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailSequence_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "EmailSequenceStep" (
  "id" TEXT NOT NULL, "sequenceId" TEXT NOT NULL, "position" INTEGER NOT NULL, "delayDays" INTEGER NOT NULL,
  "subject" TEXT NOT NULL, "bodyText" TEXT NOT NULL,
  CONSTRAINT "EmailSequenceStep_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailSequenceStep_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "EmailSequence"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "EmailSequenceStep_sequenceId_position_key" ON "EmailSequenceStep"("sequenceId", "position");
CREATE TABLE IF NOT EXISTS "EmailSequenceEnrollment" (
  "id" TEXT NOT NULL, "sequenceId" TEXT NOT NULL, "email" TEXT NOT NULL, "name" TEXT, "organizationId" TEXT,
  "organizationName" TEXT, "token" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'ACTIVE', "stopReason" TEXT,
  "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailSequenceEnrollment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailSequenceEnrollment_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "EmailSequence"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "EmailSequenceEnrollment_token_key" ON "EmailSequenceEnrollment"("token");
CREATE UNIQUE INDEX IF NOT EXISTS "EmailSequenceEnrollment_sequenceId_email_key" ON "EmailSequenceEnrollment"("sequenceId", "email");
CREATE INDEX IF NOT EXISTS "EmailSequenceEnrollment_sequenceId_status_idx" ON "EmailSequenceEnrollment"("sequenceId", "status");
CREATE TABLE IF NOT EXISTS "EmailSequenceSend" (
  "id" TEXT NOT NULL, "enrollmentId" TEXT NOT NULL, "stepId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'SENDING',
  "error" TEXT, "sentAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailSequenceSend_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailSequenceSend_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "EmailSequenceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "EmailSequenceSend_enrollmentId_stepId_key" ON "EmailSequenceSend"("enrollmentId", "stepId");
