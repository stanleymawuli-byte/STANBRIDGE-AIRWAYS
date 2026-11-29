-- CreateTable
CREATE TABLE "SystemConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "maintenanceMode" BOOLEAN NOT NULL DEFAULT false,
    "allowPublicRegistration" BOOLEAN NOT NULL DEFAULT true,
    "enforceDictionaryCheck" BOOLEAN NOT NULL DEFAULT true,
    "requireStaffTwoFactor" BOOLEAN NOT NULL DEFAULT false,
    "bookingExpiryMinutes" INTEGER NOT NULL DEFAULT 30,
    "maxLoginAttemptsPerMin" INTEGER NOT NULL DEFAULT 5,
    "supportEmail" TEXT NOT NULL DEFAULT 'concierge@stanbridge-airways.com',
    "announcementBanner" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigRestorePoint" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "notes" TEXT,
    "configSnapshot" JSONB NOT NULL,
    "createdByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfigRestorePoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConfigRestorePoint_createdAt_idx" ON "ConfigRestorePoint"("createdAt");
