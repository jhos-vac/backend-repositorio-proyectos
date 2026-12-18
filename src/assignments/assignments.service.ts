import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { activePeriodId } from 'src/common/active-period';
import { SetAssignmentDto } from './dto/set-assignment.dto';
import { NotificationsService } from 'src/notifications/notifications.service';

const INCLUDE = {
  career: true,
  teacher: { select: { id: true, name: true, email: true, active: true } },
} as const;

/** Docente encargado por carrera + nivel, en cada período (por defecto, el activo). */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async periodOr(periodId?: string) {
    if (periodId) {
      if (!(await this.prisma.period.findUnique({ where: { id: periodId }, select: { id: true } }))) {
        throw new BadRequestException('El período indicado no existe.');
      }
      return periodId;
    }
    return activePeriodId(this.prisma);
  }

  /** Asignaciones de un período (panel admin). */
  async findAll(periodId?: string) {
    const id = await this.periodOr(periodId);
    if (!id) return [];
    return this.prisma.teacherAssignment.findMany({
      where: { periodId: id },
      include: INCLUDE,
      orderBy: [{ careerId: 'asc' }, { level: 'asc' }],
    });
  }

  /** Las carrera+nivel que atiende el docente en el período activo. */
  async findMine(teacherId: string) {
    const id = await activePeriodId(this.prisma);
    if (!id) return [];
    return this.prisma.teacherAssignment.findMany({
      where: { teacherId, periodId: id },
      include: INCLUDE,
      orderBy: [{ careerId: 'asc' }, { level: 'asc' }],
    });
  }

  /** Asigna (o reasigna / quita) el docente de una carrera+nivel en el período. */
  async set(dto: SetAssignmentDto) {
    const periodId = await this.periodOr(dto.periodId);
    if (!periodId) throw new BadRequestException('No hay un período activo: activa uno en «Períodos académicos».');
    const career = await this.prisma.career.findUnique({ where: { id: dto.careerId } });
    if (!career) throw new BadRequestException('La carrera indicada no existe.');

    const where = { periodId_careerId_level: { periodId, careerId: dto.careerId, level: dto.level } };
    const previous = await this.prisma.teacherAssignment.findUnique({ where, select: { teacherId: true } });
    const period = await this.prisma.period.findUnique({ where: { id: periodId }, select: { name: true } });
    const label = `${career.name}, nivel ${dto.level}${period ? ` (${period.name})` : ''}`;
    // BE-05: avisa al docente que deja la carrera y nivel
    const notifyRemoved = async () => {
      if (previous && previous.teacherId !== dto.teacherId) {
        await this.notifications.notify([{
          userId: previous.teacherId,
          type: 'assignment',
          title: `Ya no estás a cargo de ${label}`,
          body: 'El administrador cambió la asignación.',
        }]);
      }
    };

    if (!dto.teacherId) {
      await this.prisma.teacherAssignment.deleteMany({ where: { periodId, careerId: dto.careerId, level: dto.level } });
      await notifyRemoved();
      return { careerId: dto.careerId, level: dto.level, teacher: null };
    }

    const teacher = await this.prisma.user.findUnique({ where: { id: dto.teacherId }, include: { role: true } });
    if (!teacher || teacher.role.name !== 'TEACHER') {
      throw new BadRequestException('El usuario indicado no es un docente.');
    }
    if (!teacher.active) throw new BadRequestException('El docente está inactivo: actívalo antes de asignarlo.');
    const saved = await this.prisma.teacherAssignment.upsert({
      where,
      create: { periodId, careerId: dto.careerId, level: dto.level, teacherId: dto.teacherId },
      update: { teacherId: dto.teacherId },
      include: INCLUDE,
    });
    if (previous?.teacherId !== dto.teacherId) {
      await notifyRemoved();
      await this.notifications.notify([{
        userId: dto.teacherId,
        type: 'assignment',
        title: `Te asignaron ${label}`,
        body: 'Puedes registrar y gestionar los proyectos de esta carrera y nivel.',
      }]);
    }
    return saved;
  }
}
