/** Id del período activo (null si el ADMIN aún no activa ninguno). Las asignaciones docentes son por período. */
export async function activePeriodId(prisma: { period: { findFirst: (args: any) => Promise<{ id: string } | null> } }) {
  const p = await prisma.period.findFirst({ where: { active: true }, select: { id: true } });
  return p?.id ?? null;
}
