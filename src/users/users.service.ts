import { 
  Injectable, 
  NotFoundException, 
  InternalServerErrorException, 
  ConflictException,
  ForbiddenException,
  BadRequestException 
} from '@nestjs/common';
import { AuthService } from 'src/auth/auth.service';
import { BaseService } from 'src/prisma/base.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { PaginationDto } from 'src/Libs/common';
import { UserQueryDto } from './dto/user-query.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { Prisma } from 'src/prisma/generated/client'; 
import { USER_OMIT } from 'src/common/sanitize';
import { DEFAULT_PASSWORD } from 'src/common/password';
import { activePeriodId } from 'src/common/active-period';
import { TeacherRowDto } from './dto/create-teachers.dto';
import * as deepEmailValidator from 'deep-email-validator';
import { promises as fs } from 'fs';
import { join } from 'path';
import { matchesImageSignature } from 'src/common/image-signature';
import { institutionalEmailMessage, isInstitutionalEmail } from 'src/common/institutional-email';

@Injectable()
export class UsersService extends BaseService<any, CreateUserDto, UpdateUserDto> {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly authService: AuthService,
  ) {
    super(prismaService, { name: 'user' });
  }

  private issueTokens(user: { id: string; tokenVersion: number }) {
    return this.authService.issueTokens(user);
  }

  private isDomainAllowed(email: string): boolean {
    if (!email.includes('@')) return false;
    const domain = email.split('@')[1].toLowerCase();
    
    const allowedDomains = [
      'sudamericano.edu.ec',
      'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 
      'yahoo.es', 'icloud.com', 'live.com', 'msn.com', 'me.com', 'zoho.com'
    ];

    const allowedExtensions = [
      '.edu.ec', '.gob.ec', '.org.ec', 
      '.ec',                          
      '.edu', '.gob', '.gov',          
    ];

    return allowedDomains.includes(domain) || allowedExtensions.some(ext => domain.endsWith(ext));
  }

  private async validateEmailDeep(email: string) {
    const isProduction = process.env.NODE_ENV === 'production';
    
    const res = await deepEmailValidator.validate({
      email: email,
      validateRegex: true,
      validateTypo: false,       
      validateDisposable: true,
      validateMx: isProduction,  
      validateSMTP: false,       
    });

    if (!res.valid) {
      const reason = res.reason || 'formato inválido';
      throw new BadRequestException(`El correo electrónico no es válido. Razón: ${reason}`);
    }
  }

  
  async create(createUserDto: CreateUserDto) {
    const { password, email, roleId, ...rest } = createUserDto;

    if (!this.isDomainAllowed(email)) {
      throw new BadRequestException('Dominio de correo no permitido.');
    }

    await this.validateEmailDeep(email);

    // El ADMIN elige el rol (ADMIN o TEACHER). Los estudiantes no tienen cuenta (BE-08)
    if (!roleId) throw new BadRequestException('El rol es obligatorio.');
    const role = await this.prismaService.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException('El rol indicado no existe.');
    if (role.name === 'USER') throw new BadRequestException('Los estudiantes no tienen cuenta: regístralos en Estudiantes.');

    const hashedPassword = await bcrypt.hash(password || DEFAULT_PASSWORD, 12);

    try {
      const user = await this.prismaService.user.create({
        data: {
          ...rest,
          email: email.toLowerCase(),
          password: hashedPassword,
          roleId: role.id,
          needsPasswordChange: true, // alta hecha por el admin: la clave inicial es temporal
        },
        include: { role: true, career: true },
        omit: USER_OMIT
      });
      

      return user;

    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  
  async createTeacher(createUserDto: CreateUserDto) {
    const { password, email, name, careerId } = createUserDto as any; 

    // RN-01: las cuentas de docentes solo con correo institucional
    if (!isInstitutionalEmail(email)) throw new BadRequestException(institutionalEmailMessage());
    await this.validateEmailDeep(email);

    if (!careerId) throw new BadRequestException('El ID de la carrera es obligatorio.');

    const role = await this.prismaService.role.findFirst({ where: { name: 'TEACHER' } });
    if (!role) throw new InternalServerErrorException('Error: El rol TEACHER no existe.');

    const hashedPassword = await bcrypt.hash(password || DEFAULT_PASSWORD, 12);

    try {
      const user = await this.prismaService.user.create({
        data: {
          name,
          email: email.toLowerCase(),
          password: hashedPassword,
          roleId: role.id,
          careerId: careerId,
          needsPasswordChange: true, // <--- AÑADIDO: Fuerza al docente a cambiar la clave
        },
        include: { role: true, career: true },
        omit: USER_OMIT
      });
      
      return user;

    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  /**
   * Carga masiva de docentes (plantilla: nombre, correo, carrera, niveles, estado).
   * Los correos nuevos se crean con la clave inicial; los que ya son docentes se
   * actualizan (sirve para reutilizar la plantilla exportada del período anterior).
   * Los niveles se asignan en el período activo. Todo o nada: primero se validan
   * todas las filas y, si alguna falla, no se aplica ninguna.
   */
  async createTeachers(rows: TeacherRowDto[]) {
    const role = await this.prismaService.role.findFirst({ where: { name: 'TEACHER' } });
    if (!role) throw new InternalServerErrorException('Error: El rol TEACHER no existe.');

    const emails = rows.map((r) => r.email.trim().toLowerCase());
    const periodId = await activePeriodId(this.prismaService);
    const [existing, careers, held] = await Promise.all([
      this.prismaService.user.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, role: { select: { name: true } } } }),
      this.prismaService.career.findMany({ where: { id: { in: rows.map((r) => r.careerId) } }, select: { id: true } }),
      periodId
        ? this.prismaService.teacherAssignment.findMany({ where: { periodId }, select: { careerId: true, level: true, teacher: { select: { email: true, name: true } } } })
        : Promise.resolve([]),
    ]);
    const byEmail = new Map(existing.map((u) => [u.email, u]));
    const careerIds = new Set(careers.map((c) => c.id));
    const inFile = new Set(emails);

    const errors: string[] = [];
    const seen = new Set<string>(); // correo|carrera: un docente puede tener una fila por carrera
    const first = new Map<string, number>(); // primera fila de cada correo (define nombre, carrera principal y estado)
    rows.forEach((_r, i) => { if (!first.has(emails[i])) first.set(emails[i], i); });
    const claimed = new Map<string, string>(); // carrera|nivel -> correo que lo pide en el archivo
    for (const [i, row] of rows.entries()) {
      const email = emails[i];
      const label = `Fila ${i + 1} (${email})`;
      const user = byEmail.get(email);
      if (!isInstitutionalEmail(email)) {
        errors.push(`${label}: ${institutionalEmailMessage()}`);
      } else if (!user && first.get(email) === i) {
        try {
          await this.validateEmailDeep(email);
        } catch (e: any) {
          errors.push(`${label}: ${[].concat(e?.response?.message ?? e?.message).join(', ')}`);
        }
      }
      if (seen.has(`${email}|${row.careerId}`)) errors.push(`${label}: el correo está repetido con la misma carrera.`);
      if (first.get(email) !== i && (rows[first.get(email)!].active !== false) !== (row.active !== false)) {
        errors.push(`${label}: el mismo docente aparece como activo e inactivo.`);
      }
      if (user && user.role.name !== 'TEACHER') errors.push(`${label}: ese correo es de un usuario que no es docente.`);
      if (!careerIds.has(row.careerId)) errors.push(`${label}: la carrera no existe.`);
      seen.add(`${email}|${row.careerId}`);

      const levels = row.active === false ? [] : Array.from(new Set(row.levels ?? []));
      if (levels.length && !periodId) errors.push(`${label}: no hay un período activo para asignar los niveles.`);
      for (const level of levels) {
        const key = `${row.careerId}|${level}`;
        const other = claimed.get(key);
        if (other) errors.push(`${label}: el nivel ${level} de esa carrera también lo tiene ${other} en el archivo.`);
        claimed.set(key, email);
        const h = held.find((a) => a.careerId === row.careerId && a.level === level);
        if (h && h.teacher.email !== email && !inFile.has(h.teacher.email)) {
          errors.push(`${label}: el nivel ${level} de esa carrera ya lo atiende ${h.teacher.name} en el período activo.`);
        }
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    const hashed = await bcrypt.hash(DEFAULT_PASSWORD, 12); // los nuevos, con la clave inicial
    let created = 0;
    let updated = 0;
    let assigned = 0;
    try {
      await this.prismaService.$transaction(async (tx) => {
        const ids: string[] = [];
        const done = new Map<string, string>();
        for (const [i, row] of rows.entries()) {
          const email = emails[i];
          if (done.has(email)) { ids.push(done.get(email)!); continue; } // fila extra (otra carrera)
          const active = row.active !== false;
          const user = byEmail.get(email);
          if (user) {
            await tx.user.update({
              where: { id: user.id },
              data: { name: row.name.trim(), careerId: row.careerId, active, ...(active ? {} : { tokenVersion: { increment: 1 } }) },
            });
            ids.push(user.id);
            done.set(email, user.id);
            updated++;
          } else {
            const u = await tx.user.create({
              data: {
                name: row.name.trim(), email, password: hashed, roleId: role.id, careerId: row.careerId,
                needsPasswordChange: true, active,
              },
              select: { id: true },
            });
            ids.push(u.id);
            done.set(email, u.id);
            created++;
          }
        }
        if (!periodId) return;
        // En el período activo, cada docente del archivo queda exactamente con los niveles de su fila
        await tx.teacherAssignment.deleteMany({ where: { periodId, teacherId: { in: [...new Set(ids)] } } });
        for (const [i, row] of rows.entries()) {
          if (row.active === false) continue;
          for (const level of Array.from(new Set(row.levels ?? []))) {
            await tx.teacherAssignment.deleteMany({ where: { periodId, careerId: row.careerId, level } });
            await tx.teacherAssignment.create({ data: { periodId, careerId: row.careerId, level, teacherId: ids[i] } });
            assigned++;
          }
        }
      });
      return { created, updated, assigned };
    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  /** Plantilla de docentes llena con los datos actuales (niveles del período activo), para el período siguiente. */
  async exportTeachers() {
    const periodId = await activePeriodId(this.prismaService);
    const teachers = await this.prismaService.user.findMany({
      where: { role: { name: 'TEACHER' } },
      select: {
        name: true, email: true, active: true, career: { select: { name: true } },
        teachingAssignments: { where: periodId ? { periodId } : { id: { in: [] } }, select: { careerId: true, level: true } },
        careerId: true,
      },
      orderBy: { name: 'asc' },
    });
    const careerNames = new Map(
      (await this.prismaService.career.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]),
    );
    return teachers.flatMap((t) => {
      const byCareer = new Map<string, number[]>([[t.careerId, []]]);
      for (const a of t.teachingAssignments) byCareer.set(a.careerId, [...(byCareer.get(a.careerId) ?? []), a.level]);
      return [...byCareer].map(([careerId, levels]) => ({
        nombre: t.name,
        correo: t.email,
        carrera: careerNames.get(careerId) ?? t.career.name,
        niveles: levels.sort().join(', '),
        estado: t.active ? 'activo' : 'inactivo',
      }));
    });
  }


  private userWhere(q: UserQueryDto) {
    const w: any = {};
    if (q.role) w.role = { name: q.role };
    if (q.careerId) w.careerId = q.careerId;
    if (q.level) w.level = q.level;
    if (q.search) {
      w.OR = [
        { name: { contains: q.search, mode: 'insensitive' } },
        { email: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    return w;
  }

  private async pageUsers(where: any, q: PaginationDto) {
    const { limit = 10, page = 1, order = 'desc' } = q || ({} as PaginationDto);
    const [total, data] = await Promise.all([
      this.prismaService.user.count({ where }),
      this.prismaService.user.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        include: { role: true, career: true, _count: { select: { createdProjects: true } } },
        omit: USER_OMIT,
        orderBy: { createdAt: order },
      }),
    ]);
    const totalPages = Math.ceil(total / limit);
    return {
      data,
      meta: { total, pagination: { page, limit, order: order as 'asc' | 'desc' }, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 },
    };
  }

  async findAll(q?: UserQueryDto) {
    return this.pageUsers(this.userWhere(q || ({} as UserQueryDto)), q as PaginationDto);
  }

  async findOne(id: string) {
    const user = await this.prismaService.user.findUnique({ 
      where: { id }, 
      include: { role: true, career: true },
        omit: USER_OMIT 
    });
    if (!user) throw new NotFoundException(`Usuario no encontrado`);
    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    const user = await this.prismaService.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException(`Usuario no encontrado`);

    // password (solo por change-password), roleId (nadie se auto-asigna rol) e
    // image (solo por PATCH :id/image) NO se aceptan aquí.
    const { password: _p, roleId: _r, image: _i, careerId: _c, level: _l, email, ...rest } = updateUserDto as any;

    const dataToUpdate: any = { ...rest };
    if (email) dataToUpdate.email = email.toLowerCase();

    try {
      return await this.prismaService.user.update({ 
        where: { id }, 
        data: dataToUpdate, 
        include: { role: true, career: true },
        omit: USER_OMIT 
      });
    } catch (error) { this.handleDBErrors(error); }
  }

  async updateImage(id: string, file: Express.Multer.File) {
    // El archivo ya está en disco: si no es una imagen real (magic bytes) o el usuario no existe, se borra
    if (!(await matchesImageSignature(file.path, file.mimetype))) {
      await fs.unlink(file.path).catch(() => undefined);
      throw new BadRequestException('El archivo no es una imagen JPG, PNG, WEBP o GIF válida.');
    }
    const user = await this.prismaService.user.findUnique({ where: { id } });
    if (!user) {
      await fs.unlink(file.path).catch(() => undefined);
      throw new NotFoundException(`Usuario no encontrado`);
    }

    const updated = await this.prismaService.user.update({
      where: { id },
      data: { image: `/uploads/${file.filename}` },
      include: { role: true, career: true },
        omit: USER_OMIT
    });

    // La foto anterior subida por el usuario ya no se usa: se elimina del disco
    const old = user.image?.match(/^\/uploads\/(user-[\w-]+\.(?:jpg|png|webp|gif))$/);
    if (old) await fs.unlink(join('./uploads', old[1])).catch(() => undefined);

    return updated;
  }

  // === NUEVO MÉTODO PARA CAMBIAR CONTRASEÑA ===
  async changePassword(id: string, oldPassword: string, newPassword: string) {
    const user = await this.prismaService.user.findUnique({ 
      where: { id } 
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    // Comparamos la contraseña enviada con la guardada en BD
    const isPasswordValid = await bcrypt.compare(oldPassword, user.password);
    
    if (!isPasswordValid) {
      throw new BadRequestException(['La contraseña antigua es incorrecta.']); 
    }

    // Encriptamos la nueva contraseña
    const hashedNewPassword = await bcrypt.hash(newPassword, 12);

    try {
      await this.prismaService.user.update({
        where: { id },
        data: {
          password: hashedNewPassword,
          needsPasswordChange: false,
          tokenVersion: { increment: 1 }, // cierra el resto de sesiones
        },
      });

      // Se devuelven tokens nuevos para que ESTA sesión siga activa.
      const fresh = await this.prismaService.user.findUniqueOrThrow({ where: { id }, select: { id: true, tokenVersion: true } });
      return { message: 'Contraseña actualizada con éxito', ...(await this.issueTokens(fresh)) };
    } catch (error) {
      this.handleDBErrors(error);
    }
  }
  // === FIN NUEVO MÉTODO ===

  private async countAdmins() {
    return this.prismaService.user.count({ where: { role: { name: 'ADMIN' } } });
  }

  /** Edición completa por el ADMIN: datos, rol, carrera, nivel y reinicio de clave. */
  async adminUpdate(id: string, dto: AdminUpdateUserDto, actor: { id: string }) {
    const user = await this.prismaService.user.findUnique({ where: { id }, include: { role: true } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const { password, email, roleId, resetPassword: _reset, ...rest } = dto;
    const data: any = { ...rest };
    if (email) data.email = email.toLowerCase();

    let newRoleName = user.role.name;
    if (roleId && roleId !== user.roleId) {
      const role = await this.prismaService.role.findUnique({ where: { id: roleId } });
      if (!role) throw new BadRequestException('El rol indicado no existe.');
      if (role.name === 'USER') throw new BadRequestException('Los estudiantes no tienen cuenta: regístralos en Estudiantes.');
      if (user.role.name === 'ADMIN' && (id === actor.id || (await this.countAdmins()) <= 1)) {
        throw new ConflictException('No puedes quitar el rol ADMIN al único administrador ni a tu propia cuenta.');
      }
      data.roleId = roleId;
      newRoleName = role.name;
    }
    if (newRoleName === 'USER') {
      const finalLevel = dto.level === undefined ? user.level : dto.level;
      if (!finalLevel) throw new BadRequestException('Un estudiante necesita nivel (1 a 4).');
    }
    if (newRoleName === 'TEACHER' || newRoleName === 'ADMIN') {
      // si deja de ser docente pierde sus asignaciones
    }
    const deactivating = dto.active === false && user.active;
    if (deactivating) {
      if (id === actor.id) throw new ConflictException('No puedes desactivar tu propia cuenta.');
      data.tokenVersion = { increment: 1 };
    }
    if (password || dto.resetPassword) {
      data.password = await bcrypt.hash(password || DEFAULT_PASSWORD, 12);
      data.needsPasswordChange = dto.needsPasswordChange ?? true;
      data.tokenVersion = { increment: 1 };
    }

    try {
      return await this.prismaService.$transaction(async (tx) => {
        if (data.roleId && user.role.name === 'TEACHER' && newRoleName !== 'TEACHER') {
          await tx.teacherAssignment.deleteMany({ where: { teacherId: id } });
        }
        if (deactivating) {
          const periodId = await activePeriodId(tx);
          if (periodId) await tx.teacherAssignment.deleteMany({ where: { teacherId: id, periodId } });
        }
        return tx.user.update({ where: { id }, data, include: { role: true, career: true }, omit: USER_OMIT });
      });
    } catch (error) { this.handleDBErrors(error); }
  }

  async remove(id: string, actor?: { id: string }) {
    const user = await this.prismaService.user.findUnique({ where: { id }, include: { role: true } });
    if (!user) throw new NotFoundException(`Usuario no encontrado`);
    if (actor && actor.id === id) throw new ConflictException('No puedes eliminar tu propia cuenta.');
    if (user.role.name === 'ADMIN' && (await this.countAdmins()) <= 1) {
      throw new ConflictException('No se puede eliminar al único administrador.');
    }

    try {
      // Los proyectos NO se borran: conservan su registro sin autor; se limpian solo los vínculos.
      return await this.prismaService.$transaction(async (tx) => {
        await tx.userProject.deleteMany({ where: { userId: id } });
        await tx.project.updateMany({ where: { createdBy: id }, data: { createdBy: null } });
        await tx.project.updateMany({ where: { reviewedById: id }, data: { reviewedById: null } });
        await tx.skills.updateMany({ where: { createdById: id }, data: { createdById: null } });
        return tx.user.delete({ where: { id }, omit: USER_OMIT });
      });
    } catch (error) { this.handleDBErrors(error); }
  }

  private handleDBErrors(error: any): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException('El correo electrónico ya se encuentra registrado');
      if (error.code === 'P2003') throw new BadRequestException('La carrera seleccionada no existe o datos relacionados inválidos.');
    }
    if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
    
    console.error("Error Database:", error);
    throw new InternalServerErrorException('Error inesperado en el servidor.');
  }
}