import { Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, GetUser } from 'src/auth/decorators';
import { UserModel as User } from 'src/prisma/generated/models/User';
import { NotificationQueryDto } from './dto/notification-query.dto';
import { NotificationsService } from './notifications.service';

/** BE-05: cada usuario solo ve y marca sus propias notificaciones. */
@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  @Auth()
  list(@Query() q: NotificationQueryDto, @GetUser() user: User) {
    return this.service.list(user.id, q);
  }

  @Patch('read-all')
  @Auth()
  readAll(@GetUser() user: User) {
    return this.service.markAllRead(user.id);
  }

  @Patch(':id/read')
  @Auth()
  read(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.service.markRead(user.id, id);
  }
}
