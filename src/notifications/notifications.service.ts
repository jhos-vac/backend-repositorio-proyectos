import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { activePeriodId } from 'src/common/active-period';
import { NotificationQueryDto } from './dto/notification-query.dto';

export type NotificationType =
  | 'assignment'
  | 'project_created'
  | 'project_branched'
  | 'project_status'
  | 'project_deleted';

export type NewNotification = {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  projectId?: string | null;
};

const DEFAULT_LIMIT = 20;

/**
 * BE-05: avisos para docentes y ADMIN. Crear un aviso nunca hace fallar la
 * acción que lo origina: si falla, solo se registra en el log.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- para el usuario

  /** Las notificaciones del propio usuario, las más recientes primero, y cuántas no ha leído. */
  async list(userId: string, q: NotificationQueryDto) {
    const where = { userId, ...(q.unread ? { readAt: null } : {}) };
    const [data, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: q.limit ?? DEFAULT_LIMIT,
        select: { id: true, type: true, title: true, body: true, projectId: true, readAt: true, createdAt: true },
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { data, unread };
  }

  /** Marca una como leída. Si no es del usuario, responde como si no existiera. */
  async markRead(userId: string, id: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId }, select: { id: true, readAt: true } });
    if (!n) throw new NotFoundException('Notificación no encontrada.');
    if (n.readAt) return { id, readAt: n.readAt };
    return this.prisma.notification.update({ where: { id }, data: { readAt: new Date() }, select: { id: true, readAt: true } });
  }

  async markAllRead(userId: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }

  // ---------------------------------------------------------------- para otros servicios

  /** Crea avisos; quita los dirigidos a quien hizo la acción (actorId). */
  async notify(items: NewNotification[], actorId?: string | null) {
    const data = items.filter((n) => n.userId && n.userId !== actorId);
    if (!data.length) return;
    try {
      await this.prisma.notification.createMany({ data });
    } catch (err) {
      this.logger.warn(`No se pudieron crear ${data.length} notificaciones: ${(err as Error)?.message}`);
    }
  }

  /** Docente asignado a la carrera y nivel en el período activo (o null). */
  async cohortTeacher(careerId: string, level: number | null | undefined): Promise<string | null> {
    if (!level) return null;
    try {
      const periodId = await activePeriodId(this.prisma);
      if (!periodId) return null;
      const a = await this.prisma.teacherAssignment.findUnique({
        where: { periodId_careerId_level: { periodId, careerId, level } },
        select: { teacherId: true },
      });
      return a?.teacherId ?? null;
    } catch {
      return null;
    }
  }
}
