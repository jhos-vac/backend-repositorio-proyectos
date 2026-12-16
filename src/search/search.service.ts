import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { ProjectsService } from 'src/projects/projects.service';
import { isAdmin } from 'src/common/access';
import { SearchQueryDto } from './dto/search-query.dto';
import { likePattern } from './search-term';

type AuthUser = { id: string; careerId: string; role?: { name?: string } };

const DEFAULT_LIMIT = 5;

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * BE-04: proyectos y tecnologías para todos; usuarios solo para ADMIN.
   * Sin tildes ni mayúsculas. Primero los que coinciden en el nombre.
   */
  async search(dto: SearchQueryDto, user: AuthUser) {
    const take = dto.limit ?? DEFAULT_LIMIT;
    const pattern = likePattern(dto.q);
    const [projects, skills, users] = await Promise.all([
      this.searchProjects(pattern, take, user),
      this.searchSkills(pattern, take),
      isAdmin(user) ? this.searchUsers(pattern, take) : Promise.resolve(undefined),
    ]);
    return { q: dto.q, projects, skills, ...(users ? { users } : {}) };
  }

  private async searchProjects(pattern: string, take: number, user: AuthUser) {
    // Candidatos por nombre o descripción; la visibilidad se aplica después con visibleWhere
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Project"
      WHERE translate(lower(name), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}
         OR translate(lower(coalesce(description, '')), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}
      ORDER BY (translate(lower(name), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}) DESC, "createdAt" DESC
      LIMIT 200`;
    if (!rows.length) return [];
    const order = new Map(rows.map((r, i) => [r.id, i]));
    const found = await this.prisma.project.findMany({
      where: { AND: [await this.projects.visibleWhere(user as any), { id: { in: rows.map((r) => r.id) } }] },
      select: {
        id: true, name: true, status: true, academic_period: true, level: true,
        career: { select: { name: true } },
      },
    });
    return found.sort((a, b) => order.get(a.id)! - order.get(b.id)!).slice(0, take);
  }

  private async searchSkills(pattern: string, take: number) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Skills"
      WHERE translate(lower(name), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}
         OR translate(lower(coalesce(description, '')), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}
      ORDER BY (translate(lower(name), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}) DESC, lower(name)
      LIMIT ${take}`;
    if (!rows.length) return [];
    const order = new Map(rows.map((r, i) => [r.id, i]));
    const found = await this.prisma.skills.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: { id: true, name: true, _count: { select: { projectSkills: true } } },
    });
    return found
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .map((s) => ({ id: s.id, name: s.name, projects: s._count.projectSkills }));
  }

  private async searchUsers(pattern: string, take: number) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User"
      WHERE translate(lower(name), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}
         OR lower(email) LIKE ${pattern}
      ORDER BY lower(name)
      LIMIT ${take}`;
    if (!rows.length) return [];
    const order = new Map(rows.map((r, i) => [r.id, i]));
    const found = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: { id: true, name: true, email: true, role: { select: { name: true } } },
    });
    return found.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }
}
