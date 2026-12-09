import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { activePeriodId } from 'src/common/active-period';
import { SetAssignmentDto } from './dto/set-assignment.dto';

const INCLUDE = {
  career: true,
  teacher: { select: { id: true, name: true, email: true, active: true } },
} as const;

/** Docente encargado por carrera + nivel, en cada período (por defecto, el activo). */
@Injectable()
export class AssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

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

    if (!dto.teacherId) {
      await this.prisma.teacherAssignment.deleteMany({ where: { periodId, careerId: dto.careerId, level: dto.level } });
      return { careerId: dto.careerId, level: dto.level, teacher: null };
    }

    const teacher = await this.prisma.user.findUnique({ where: { id: dto.teacherId }, include: { role: true } });
    if (!teacher || teacher.role.name !== 'TEACHER') {
      throw new BadRequestException('El usuario indicado no es un docente.');
    }
    if (!teacher.active) throw new BadRequestException('El docente está inactivo: actívalo antes de asignarlo.');
    return this.prisma.teacherAssignment.upsert({
      where: { periodId_careerId_level: { periodId, careerId: dto.careerId, level: dto.level } },
      create: { periodId, careerId: dto.careerId, level: dto.level, teacherId: dto.teacherId },
      update: { teacherId: dto.teacherId },
      include: INCLUDE,
    });
  }
}
