import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { getMemberAccessIdentity } from '../auth/request-identity-override';
import { OptionalV1AuthGuard } from '../auth/optional-v1-auth.guard';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import {
  AcceptManagedTermsDto,
  AcknowledgePrivacyNoticeDto,
  CurrentManagedTermsQueryDto,
} from './dto/managed-terms-runtime.dto';
import { ManagedTermsRuntimeService } from './managed-terms-runtime.service';
import { PolicyNoticeService } from './policy-notice.service';

@Controller('terms')
export class TermsController {
  constructor(
    private readonly managedTerms: ManagedTermsRuntimeService,
    private readonly policyNotice: PolicyNoticeService,
  ) {}

  @Get('current')
  @UseGuards(OptionalV1AuthGuard)
  current(
    @CurrentUser() user: V1AuthUser | undefined,
    @Query() query: CurrentManagedTermsQueryDto,
  ) {
    return this.managedTerms.currentTerms(query.context, user?.id);
  }

  @Post('consents')
  @UseGuards(V1AuthGuard)
  accept(@CurrentUser() user: V1AuthUser, @Body() dto: AcceptManagedTermsDto) {
    return this.managedTerms.acceptSignupTerms(user.id, dto.documentIds);
  }

  @Get('privacy-notice')
  @UseGuards(V1AuthGuard)
  privacyNotice(@CurrentUser() user: V1AuthUser, @Req() request?: Request) {
    // An admin viewing a member's screen must not see (or answer) the member's notice.
    if (request && getMemberAccessIdentity(request)) return { required: false, notice: null };
    return this.policyNotice.privacyNotice(user.id);
  }

  @Post('privacy-notice/acknowledge')
  @HttpCode(HttpStatus.OK)
  @UseGuards(V1AuthGuard)
  acknowledgePrivacyNotice(@CurrentUser() user: V1AuthUser, @Body() dto: AcknowledgePrivacyNoticeDto) {
    return this.policyNotice.acknowledgePrivacyNotice(user.id, dto.documentId);
  }
}
