import { createHash } from 'crypto';
import { mkdtempSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DriveMigrationService } from './drive-migration.service';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const pdf = (t: string) => Buffer.from(`%PDF-1.4\n${t}\n%%EOF\n`);
const name = (n: number) => `00000000-0000-0000-0000-00000000000${n}.pdf`;

/** BD en memoria con lo mínimo que usa el servicio. */
function fakePrisma(docs: any[]) {
  const match = (d: any, w: any) => Object.entries(w).every(([k, v]: [string, any]) =>
    v && typeof v === 'object' && 'not' in v ? d[k] !== v.not : d[k] === v);
  return {
    docs,
    projectDocument: {
      findMany: async ({ where }: any) => docs.filter((d) => match(d, where)).map((d) => ({ ...d })),
      updateMany: async ({ where, data }: any) => {
        const hit = docs.filter((d) => match(d, where)); hit.forEach((d) => Object.assign(d, data)); return { count: hit.length };
      },
    },
  };
}

function fakeDrive(enabled = true) {
  const files: Record<string, Buffer> = {}; let n = 0;
  return {
    files, enabled, corrupt: false, failUpload: false, trashed: [] as string[],
    async upload(buf: Buffer) { if (this.failUpload) throw new Error('caído'); const id = `f${++n}`; files[id] = this.corrupt ? Buffer.concat([buf, Buffer.from('x')]) : buf; return id; },
    async download(id: string) { if (!files[id]) throw new Error('404'); return files[id]; },
    async remove(id: string) { this.trashed.push(id); },
  };
}

describe('DriveMigrationService (BE-15)', () => {
  let dir: string;
  let docs: any[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'migra-'));
    process.env.DOCS_DIR = dir;
    docs = [1, 2].map((i) => {
      const b = pdf(`doc ${i}`); writeFileSync(join(dir, name(i)), b);
      return { id: `d${i}`, storedName: name(i), driveFileId: null, originalName: `doc${i}.pdf`, sha256: sha(b), size: b.length, createdAt: i };
    });
  });

  it('sin opciones solo informa y no toca nada', async () => {
    const drive = fakeDrive(false);
    const s = await new DriveMigrationService(fakePrisma(docs) as any, drive as any).run({ aplicar: false, borrarDisco: false });
    expect(s.enDisco).toBe(2);
    expect(s.migrados).toBe(0);
    expect(Object.keys(drive.files)).toHaveLength(0);
    expect(docs.every((d) => d.driveFileId === null)).toBe(true);
  });

  it('sin credenciales de Drive no migra', async () => {
    await expect(new DriveMigrationService(fakePrisma(docs) as any, fakeDrive(false) as any).run({ aplicar: true, borrarDisco: false }))
      .rejects.toThrow('Drive no está configurado');
  });

  it('--aplicar copia y verifica, y conserva el disco', async () => {
    const drive = fakeDrive();
    const s = await new DriveMigrationService(fakePrisma(docs) as any, drive as any).run({ aplicar: true, borrarDisco: false });
    expect(s.migrados).toBe(2);
    expect(s.copiaDoble).toBe(2);
    expect(s.errores).toEqual([]);
    for (const d of docs) {
      expect(d.driveFileId).toMatch(/^f\d$/);
      expect(d.storedName).not.toBeNull();
      expect(existsSync(join(dir, d.storedName))).toBe(true);
      expect(sha(drive.files[d.driveFileId])).toBe(d.sha256);
    }
  });

  it('es repetible: lo ya migrado no se vuelve a subir', async () => {
    const drive = fakeDrive(); const prisma = fakePrisma(docs);
    await new DriveMigrationService(prisma as any, drive as any).run({ aplicar: true, borrarDisco: false });
    const s = await new DriveMigrationService(prisma as any, drive as any).run({ aplicar: true, borrarDisco: false });
    expect(s.enDisco).toBe(0);
    expect(Object.keys(drive.files)).toHaveLength(2);
  });

  it('no migra un archivo alterado en disco ni uno que falta', async () => {
    writeFileSync(join(dir, name(1)), pdf('cambiado'));
    docs[1].storedName = name(9);
    const s = await new DriveMigrationService(fakePrisma(docs) as any, fakeDrive() as any).run({ aplicar: true, borrarDisco: false });
    expect(s.migrados).toBe(0);
    expect(s.errores).toHaveLength(2);
    expect(docs.every((d) => d.driveFileId === null)).toBe(true);
  });

  it('si la copia en Drive no coincide, la manda a la papelera y no guarda el id', async () => {
    const drive = fakeDrive(); drive.corrupt = true;
    const s = await new DriveMigrationService(fakePrisma(docs) as any, drive as any).run({ aplicar: true, borrarDisco: false });
    expect(s.migrados).toBe(0);
    expect(drive.trashed).toHaveLength(2);
    expect(docs.every((d) => d.driveFileId === null)).toBe(true);
  });

  it('si Drive falla al subir, sigue con los demás y lo informa', async () => {
    const drive = fakeDrive(); drive.failUpload = true;
    const s = await new DriveMigrationService(fakePrisma(docs) as any, drive as any).run({ aplicar: true, borrarDisco: false });
    expect(s.errores).toHaveLength(2);
    expect(s.errores[0]).toContain('no se pudo subir');
  });

  it('--borrar-disco borra la copia local solo si Drive está verificado', async () => {
    const drive = fakeDrive(); const prisma = fakePrisma(docs);
    await new DriveMigrationService(prisma as any, drive as any).run({ aplicar: true, borrarDisco: false });
    const perdido = docs[1].driveFileId; delete drive.files[perdido];
    const s = await new DriveMigrationService(prisma as any, drive as any).run({ aplicar: false, borrarDisco: true });
    expect(s.discoBorrado).toBe(1);
    expect(docs[0].storedName).toBeNull();
    expect(existsSync(join(dir, name(1)))).toBe(false);
    expect(docs[1].storedName).toBe(name(2));
    expect(existsSync(join(dir, name(2)))).toBe(true);
    expect(s.copiaDoble).toBe(1);
    expect(s.errores).toHaveLength(1);
  });
});
