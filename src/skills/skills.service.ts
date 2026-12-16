import { 
  Injectable, 
  ForbiddenException, 
  NotFoundException, 
  ConflictException, 
  InternalServerErrorException 
} from '@nestjs/common';
import { CreateSkillDto } from './dto/create-skill.dto';
import { UpdateSkillDto } from './dto/update-skill.dto';
import { BaseService } from 'src/prisma/base.service';
import { SkillsModel } from 'src/prisma/generated/models';
import { PrismaService } from 'src/prisma/prisma.service';
import { UserModel as User } from 'src/prisma/generated/models/User'; 
import { Prisma } from 'src/prisma/generated/client';
import { isAdmin as isAdminUser } from 'src/common/access';
import { PaginationDto } from 'src/Libs/common';

@Injectable()
export class SkillsService extends BaseService<SkillsModel, CreateSkillDto, UpdateSkillDto> {
  constructor(private readonly prismaService: PrismaService) {
    super(prismaService, { name: 'skills' });
  }

  async createWithUser(createSkillDto: CreateSkillDto, user: User) {
    const { createdBy, ...rest } = createSkillDto;

    try {
      // Intentamos crear la habilidad
      return await this.prismaService.skills.create({
        data: {
          ...rest,
          details: rest.details as Prisma.InputJsonValue,
          createdById: user.id,
        },
      });
    } catch (error) {
      // Si falla, verificamos si es por duplicado (código P2002)
      if (error.code === 'P2002') {
        throw new ConflictException('Habilidad ya agregada');
      }
      // Si es otro error, lanzamos error interno
      throw new InternalServerErrorException('Error al crear la habilidad');
    }
  }

  /** Lista de tecnologías con cuántos proyectos usan cada una (pantalla de tecnologías). */
  async findAll(paginationDto?: PaginationDto) {
    return this.findManyPaginated(
      { include: { _count: { select: { projectSkills: true } } } },
      paginationDto,
    );
  }

  /** Búsqueda por nombre (`?search=`), sin distinguir mayúsculas. */
  protected async buildSearchWhere(baseWhere: any, searchTerm: string) {
    const term = searchTerm.trim();
    if (!term) return baseWhere;
    const byName = { name: { contains: term, mode: 'insensitive' as const } };
    return baseWhere ? { AND: [baseWhere, byName] } : byName;
  }

  async updateWithPermission(id: string, updateSkillDto: UpdateSkillDto, user: User) {
    const skill = await this.prismaService.skills.findUnique({ where: { id } });

    if (!skill) {
      throw new NotFoundException(`Skill con ID ${id} no encontrada`);
    }

    const isAdmin = isAdminUser(user as any);
    const isOwner = skill.createdById === user.id;

    if (!isAdmin && !isOwner) {
      throw new ForbiddenException('No tienes permiso para editar esta habilidad.');
    }

    const { createdBy, ...rest } = updateSkillDto;

    return this.prismaService.skills.update({
      where: { id },
      data: {
        ...rest,
        details: rest.details as Prisma.InputJsonValue,
      },
    });
  }

  async getSkillsByProjectId(projectId: string): Promise<SkillsModel[]> {
    try{
      const skills = await this.prismaService.skills.findMany({
        where: {
          projectSkills: {
            some: {
              projectId: projectId,
            }
          }
        },
      });
      return skills;
    }catch (error) {
      throw error;
    }
  }

  async removeWithPermission(id: string, user: User) {
    const skill = await this.prismaService.skills.findUnique({ where: { id } });
    if (!skill) throw new NotFoundException(`Skill con ID ${id} no encontrada`);
    if (!isAdminUser(user as any) && skill.createdById !== user.id) {
      throw new ForbiddenException('No tienes permiso para eliminar esta habilidad.');
    }
    return this.remove(id);
  }

  // --- NUEVO: Sobrescribimos el método remove para limpiar relaciones ---
  async remove(id: string): Promise<SkillsModel> {
    try {
      // 1. Primero eliminamos las referencias en la tabla intermedia (projectSkills)
      await this.prismaService.projectSkills.deleteMany({
        where: { skillId: id }
      });

      // 2. Luego llamamos al método remove original del BaseService para borrar la Skill
      return super.remove(id);
    } catch (error) {
      // Si ocurre algo inesperado, relanzamos el error
      throw error;
    }
  }
}