import { Body, Controller, Param, Patch, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator';
import { V1AuthGuard } from '../../auth/v1-auth.guard';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { UpdateSubstitutionRulesDto } from './substitution-rules.dto';
import { SubstitutionRulesService } from './substitution-rules.service';

@Controller('admin/tournaments')
@UseGuards(V1AuthGuard)
export class SubstitutionRulesController {
  constructor(private readonly service: SubstitutionRulesService) {}

  @Patch(':tournamentId/substitution-rules')
  update(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: UpdateSubstitutionRulesDto,
  ) {
    return this.service.update(user, tournamentId, dto);
  }
}
