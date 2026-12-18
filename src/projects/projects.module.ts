import { Module } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { AuthModule } from 'src/auth/auth.module';
import { ProjectFilesController } from './files/project-files.controller';
import { ProjectFilesService } from './files/project-files.service';
import { ClamavService } from './files/clamav.service';
import { DriveService } from './files/drive.service';
import { DriveMigrationService } from './files/drive-migration.service';
import { PublicProjectsController } from './public-projects.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { NotificationsModule } from 'src/notifications/notifications.module';

@Module({
  controllers: [ProjectsController, ProjectFilesController, PublicProjectsController],
  providers: [ProjectsService, ProjectFilesService, ClamavService, DriveService, DriveMigrationService],
  imports: [AuthModule, PrismaModule, NotificationsModule],
  exports: [ProjectsService],
})
export class ProjectsModule {}
