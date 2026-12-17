/**
 * BE-15: migra a Google Drive los PDF guardados en el disco del servidor.
 *
 *   node dist/cli/migrar-drive.js                 solo informa (no cambia nada)
 *   node dist/cli/migrar-drive.js --aplicar       copia a Drive y verifica; conserva el disco
 *   node dist/cli/migrar-drive.js --borrar-disco  borra del disco lo que ya está verificado en Drive
 *
 * En producción: docker exec semillero_backend node dist/cli/migrar-drive.js [opción]
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DriveMigrationService } from '../projects/files/drive-migration.service';

async function main() {
  const args = process.argv.slice(2);
  const aplicar = args.includes('--aplicar');
  const borrarDisco = args.includes('--borrar-disco');
  const desconocidas = args.filter((a) => !['--aplicar', '--borrar-disco'].includes(a));
  if (desconocidas.length) {
    console.error(`Opción desconocida: ${desconocidas.join(' ')}. Usa --aplicar o --borrar-disco.`);
    process.exit(2);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  let code = 0;
  try {
    const s = await app.get(DriveMigrationService).run({ aplicar, borrarDisco }, (m) => console.log(m));
    console.log('---');
    console.log(`Solo en disco al empezar: ${s.enDisco}`);
    if (aplicar) console.log(`Migrados a Drive y verificados: ${s.migrados}`);
    if (borrarDisco) console.log(`Copias en disco borradas: ${s.discoBorrado}`);
    console.log(`En Drive y todavía en disco: ${s.copiaDoble}`);
    console.log(`Errores: ${s.errores.length}`);
    if (!aplicar && !borrarDisco) console.log('Modo informe: no se cambió nada. Usa --aplicar para migrar.');
    code = s.errores.length ? 1 : 0;
  } catch (e: any) {
    console.error(e?.message ?? e);
    code = 2;
  } finally {
    await app.close();
  }
  process.exit(code);
}

void main();
