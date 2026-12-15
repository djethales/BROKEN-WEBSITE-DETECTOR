import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RulesService } from './rules.service';

@ApiTags('API métier')
@ApiCookieAuth('session')
@Controller('default-rules')
export class DefaultRulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  @ApiOperation({
    summary: 'Règles par défaut, communes à toutes les organisations (lecture seule)',
    description:
      'Une règle créée avec le même identifiant (POST /rules) remplace la règle par défaut ; ' +
      'si elle est inactive, la règle par défaut est désactivée.',
  })
  listDefaultRules() {
    return { data: this.rules.getDefaultRules() };
  }
}
