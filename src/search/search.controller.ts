import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, GetUser } from 'src/auth/decorators';
import { UserModel as User } from 'src/prisma/generated/models/User';
import { SearchQueryDto } from './dto/search-query.dto';
import { SearchService } from './search.service';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  /** BE-04: buscador de la barra superior (proyectos, tecnologías y, para ADMIN, usuarios). */
  @Get()
  @Auth()
  search(@Query() q: SearchQueryDto, @GetUser() user: User) {
    return this.searchService.search(q, user as any);
  }
}
