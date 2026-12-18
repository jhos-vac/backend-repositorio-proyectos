import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { PrismaService } from 'src/prisma/prisma.service';
import { DriveService } from './drive.service';
import { docPath } from './storage';

export type MigrationOptions = { aplicar: boolean; borrarDisco: boolean };
export type MigrationSummary = {
  enDisco: number;        // documentos solo en disco al empezar
  migrados: number;       // copiados a Drive y verificados en esta ejecución
  copiaDoble: number;     // en Drive y todavía en disco (al terminar)
  discoBorrado: number;   // copias en disco borradas en esta ejecución
  bytes: number;          // tamaño de lo que hay (o había) que migrar
  errores: string[];
};

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * BE-15: pasa a Google Drive los PDF que se subieron al disco antes de activar Drive (BE-10).
 *
 * Paso 1 (--aplicar): sube cada PDF, lo vuelve a descargar y compara su huella; solo entonces
 * guarda el id de Drive. La copia en disco se conserva (storedName sigue apuntando a ella).
 * Paso 2 (--borrar-disco): para los que ya están en Drive y en disco, verifica otra vez la copia
 * de Drive y recién entonces borra el archivo del disco.
 * Sin opciones solo informa. Se puede repetir: lo ya migrado no se vuelve a subir.
 */
@Injectable()
export class DriveMigrationService {
  constructor(private readonly prisma: PrismaService, private readonly drive: DriveService) {}

  private async verifiedInDrive(fileId: string, hash: string): Promise<boolean> {
    try { return sha(await this.drive.download(fileId)) === hash; } catch { return false; }
  }

  async run(opts: MigrationOptions, log: (m: string) => void = () => undefined): Promise<MigrationSummary> {
    if ((opts.aplicar || opts.borrarDisco) && !this.drive.enabled) {
      throw new Error('Drive no está configurado: faltan DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET o DRIVE_REFRESH_TOKEN.');
    }
    const s: MigrationSummary = { enDisco: 0, migrados: 0, copiaDoble: 0, discoBorrado: 0, bytes: 0, errores: [] };
    const fail = (m: string) => { s.errores.push(m); log(`ERROR ${m}`); };

    const enDisco = await this.prisma.projectDocument.findMany({
      where: { driveFileId: null, storedName: { not: null } },
      select: { id: true, storedName: true, originalName: true, sha256: true, size: true },
      orderBy: { createdAt: 'asc' },
    });
    s.enDisco = enDisco.length;
    s.bytes = enDisco.reduce((t, d) => t + d.size, 0);
    log(`${enDisco.length} documento(s) solo en disco (${(s.bytes / 1024 / 1024).toFixed(1)} MB).`);

    if (opts.aplicar) {
      for (const d of enDisco) {
        const tag = `${d.id} «${d.originalName}»`;
        let buf: Buffer;
        try { buf = await fs.readFile(docPath(d.storedName!)); } catch { fail(`${tag}: no está en el disco`); continue; }
        if (sha(buf) !== d.sha256) { fail(`${tag}: la huella en disco no coincide; no se migra`); continue; }
        let fileId: string;
        try { fileId = await this.drive.upload(buf, d.originalName, d.sha256); } catch (e: any) { fail(`${tag}: no se pudo subir (${e?.message ?? e})`); continue; }
        if (!(await this.verifiedInDrive(fileId, d.sha256))) {
          await this.drive.remove(fileId); fail(`${tag}: la copia en Drive no pasó la verificación`); continue;
        }
        // Solo si nadie lo migró o borró mientras tanto
        const r = await this.prisma.projectDocument.updateMany({ where: { id: d.id, driveFileId: null }, data: { driveFileId: fileId } });
        if (r.count !== 1) { await this.drive.remove(fileId); fail(`${tag}: el documento cambió durante la migración`); continue; }
        s.migrados++; log(`OK ${tag} -> Drive ${fileId}`);
      }
    }

    const dobles = await this.prisma.projectDocument.findMany({
      where: { driveFileId: { not: null }, storedName: { not: null } },
      select: { id: true, storedName: true, driveFileId: true, originalName: true, sha256: true },
    });
    if (opts.borrarDisco) {
      for (const d of dobles) {
        const tag = `${d.id} «${d.originalName}»`;
        if (!(await this.verifiedInDrive(d.driveFileId!, d.sha256))) { fail(`${tag}: la copia en Drive no se pudo verificar; se conserva el disco`); continue; }
        const r = await this.prisma.projectDocument.updateMany({ where: { id: d.id, storedName: d.storedName }, data: { storedName: null } });
        if (r.count !== 1) continue;
        await fs.unlink(docPath(d.storedName!)).catch(() => undefined);
        s.discoBorrado++; log(`Disco borrado ${tag}`);
      }
    }
    s.copiaDoble = dobles.length - s.discoBorrado;
    return s;
  }
}
