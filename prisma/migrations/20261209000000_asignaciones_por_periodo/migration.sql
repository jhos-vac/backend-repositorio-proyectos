-- Docente activo / inactivo
ALTER TABLE "User" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

-- Continuidad: objetivos de etapas anteriores
ALTER TABLE "Project" ADD COLUMN "previousObjectives" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Documentos con título y descripción
ALTER TABLE "ProjectDocument" ADD COLUMN "title" TEXT;
ALTER TABLE "ProjectDocument" ADD COLUMN "description" TEXT;

-- Asignaciones por período: las actuales pasan al período activo (o al más reciente)
ALTER TABLE "TeacherAssignment" ADD COLUMN "periodId" TEXT;
UPDATE "TeacherAssignment" SET "periodId" = (
  SELECT "id" FROM "Period"
  ORDER BY "active" DESC, "startYear" DESC NULLS LAST, "startMonth" DESC NULLS LAST, "createdAt" DESC
  LIMIT 1
);
-- Sin ningún período no se puede registrar nada: esas asignaciones no aplican
DELETE FROM "TeacherAssignment" WHERE "periodId" IS NULL;
ALTER TABLE "TeacherAssignment" ALTER COLUMN "periodId" SET NOT NULL;

DROP INDEX IF EXISTS "TeacherAssignment_careerId_level_key";
CREATE UNIQUE INDEX "TeacherAssignment_periodId_careerId_level_key" ON "TeacherAssignment"("periodId", "careerId", "level");
CREATE INDEX "TeacherAssignment_teacherId_idx" ON "TeacherAssignment"("teacherId");
ALTER TABLE "TeacherAssignment" ADD CONSTRAINT "TeacherAssignment_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "Period"("id") ON DELETE CASCADE ON UPDATE CASCADE;
