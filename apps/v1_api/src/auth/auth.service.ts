import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Prisma, V1AccountStatus, V1AuthProvider } from '@prisma/client';
import { NotificationsService, type DeliveredNotification } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildOnboardingSummary, hasAcceptedRequiredTerms } from '../onboarding/onboarding-summary';
import { analyticsUserId } from './analytics-user-id';
import { AppleLoginDto } from './dto/apple-login.dto';
import { AppleIdentityService } from './apple-identity.service';
import type { AppleIdentityClaims } from './apple-identity-token';
import { AppleTokenService } from './apple-token.service';
import { KakaoLoginDto, KakaoTokenLoginDto } from './dto/kakao-login.dto';
import {
  buildKakaoSignupPrefill,
  normalizeKakaoBirthDate,
  readKakaoSignupPrefill,
  withoutSocialPrefill,
  type KakaoSignupPrefill,
} from './kakao-profile';
import { generateSocialNickname } from './social-nickname';
import { canDeferSocialSignup, isExpiredSocialSignup, isPendingSocialSignup } from './social-signup-access';
import { isOperatorAccount, linkCallerRestriction, operatorLinkRefusal } from './link-caller-guards';
import { normalizeEmail } from './normalize-email';
import {
  pendingAccountLinkClaims,
  signInThenLinkConflict,
  signInThenLinkHint,
  SOCIAL_PROVIDER_LABELS,
  socialProviderExists,
} from './social-link-conflict';
import type { LinkableSocialProvider, SocialLinkClaims } from './social-link-token';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import {
  SIGNUP_AGE_RESTRICTED_RESPONSE,
  isSignupAgeEligible,
  isValidBirthDateDigits,
  normalizeSignupDisplayName,
} from './dto/required-signup-profile.dto';
import { SocialProfileDto, SocialTermsDto } from './dto/social-profile.dto';
import { recordSignupConsent } from './signup-record-consent';
import { hashPassword, verifyPasswordConstantCost } from './password-hash';
import { loginAttemptKeys, loginIpKey, type LoginAttemptKeys } from './login-security/login-security.policy';
import { LoginSecurityService } from './login-security/login-security.service';
import { LoginStepUpService } from './login-security/login-step-up.service';
import type { LoginStepUpVerifyDto } from './dto/login-step-up.dto';
import { ManagedTermsRuntimeService } from '../terms/managed-terms-runtime.service';
import {
  applyMarketingConsentChange,
  deliverMarketingConsentNotice,
  type PendingMarketingConsentNotice,
} from '../marketing-consent/marketing-consent.service';
import { PhoneVerificationService } from '../verification/phone-verification.service';
import { verifyPhoneProofToken } from '../verification/phone-proof-token';
import { isPhoneRegistered, isPhoneUniqueViolation } from '../verification/phone-registered';
import { withdrawalPendingUntil } from '../users/withdrawal-grace';
import { withdrawalPendingException } from './withdrawal-cancel-token';
import { releaseExpiredSignupPhone, releaseSignupPhone } from './empty-signup-account';

/**
 * Providers whose signup goes through the terms step rather than the email form.
 *
 * The two gates below used to name Kakao alone — true while it was the only social login,
 * and silently wrong the moment a second one existed: an Apple signup could not have
 * finished onboarding at all.
 */
// `as const` 를 붙이지 않는다 — Prisma 의 `in` 은 mutable 배열을 요구해서 readonly 튜플은
// 타입이 맞지 않고, 그 자리에서 select 전체의 추론이 무너져 관계 필드까지 사라진다.
const SOCIAL_AUTH_PROVIDERS: V1AuthProvider[] = [V1AuthProvider.kakao, V1AuthProvider.apple];

/**
 * 소셜 로그인이 이메일만 보고 기존 계정을 흡수할 때 우리 쪽 이메일 인증까지 요구한다.
 *
 * 제공자가 "이 이메일은 확인된 것" 이라고 말해도, 그 말은 **제공자 쪽 소유**만 증명한다.
 * 이메일 가입은 메일함을 확인하지 않으므로(프로필의 이메일 변경은 인증번호를 거치지만 가입은
 * 아니다) `emailVerifiedAt` 이 null 인 주소는 입력만 된 것이다. 그래서 우리가 검증한 적 없는
 * 이메일을 신뢰하면 이런 순서가 성립한다:
 *
 *   1. 공격자가 피해자의 Apple ID 주소로 이메일 가입을 해 둔다
 *   2. 피해자가 **처음으로** Apple 로그인을 한다
 *   3. 그 계정이 이메일로 매칭돼 공격자 계정에 피해자의 Apple identity 가 붙는다
 *   4. 피해자는 공격자의 계정으로 들어가고, 공격자는 계속 그 계정에 들어갈 수 있다
 *
 * 흔히 account pre-hijacking 이라 부르는 모양이다. 막는 방법은 **우리가 인증한 이메일일
 * 때만** 흡수하는 것 하나뿐이다.
 *
 * 매칭 실패로 떨어뜨리지 않고 명시적으로 끊는 이유: `V1User.email` 은 unique 라, 그냥
 * 못 찾은 척하면 아래 create 가 P2002 로 터져 500 이 된다. 사용자에게는 무엇을 해야
 * 하는지 말해 주는 편이 낫다.
 */
function assertLinkableByEmail(user: { id: string; emailVerifiedAt: Date | null }, claims: SocialLinkClaims): void {
  if (user.emailVerifiedAt) return;
  throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL', claims, [user.id]);
}

function kakaoLinkClaims(profile: KakaoProfile): SocialLinkClaims {
  return {
    kind: 'verified_identity',
    provider: V1AuthProvider.kakao,
    providerUserKey: profile.providerUserKey,
    email: kakaoVerifiedEmail(profile),
  };
}

/** The address Kakao vouches for (valid and verified), normalized; null when it vouches for none. */
export function kakaoVerifiedEmail(profile: Pick<KakaoProfile, 'email' | 'emailValid' | 'emailVerified'>): string | null {
  return profile.email && profile.emailValid && profile.emailVerified ? normalizeEmail(profile.email) : null;
}

export type KakaoProfile = {
  providerUserKey: string;
  email: string | null;
  emailValid: boolean;
  emailVerified: boolean;
  /** 콘솔 동의항목이 승인된 앱에서만 값이 온다. 미승인이면 null. */
  signupPrefill: KakaoSignupPrefill | null;
};

export interface LoginRequestContext {
  /** Client IP as Express resolves it (`trust proxy` is set in main.ts). */
  ip?: string | null;
}

const EMAIL_LOGIN_IDENTITY_SELECT = {
  id: true,
  passwordHash: true,
  status: true,
  user: {
    select: {
      id: true,
      email: true,
      accountStatus: true,
      onboardingStatus: true,
      createdAt: true,
      updatedAt: true,
      sessionEpoch: true,
    },
  },
} satisfies Prisma.V1AuthIdentitySelect;

type EmailLoginIdentity = Prisma.V1AuthIdentityGetPayload<{ select: typeof EMAIL_LOGIN_IDENTITY_SELECT }>;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly appleIdentity: AppleIdentityService,
    private readonly prisma: PrismaService,
    private readonly managedTerms: ManagedTermsRuntimeService,
    private readonly phoneVerification: PhoneVerificationService,
    private readonly appleTokens: AppleTokenService,
    private readonly loginSecurity: LoginSecurityService,
    private readonly loginStepUp: LoginStepUpService,
    private readonly notifications: NotificationsService,
  ) {}

  async register(dto: RegisterDto) {
    if (!dto.requiredTermsAccepted) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Required terms must be accepted before registration',
      });
    }

    const email = normalizeEmail(dto.email);
    const nickname = dto.nickname.trim();
    const displayName = normalizeSignupDisplayName(dto.realName ?? dto.displayName ?? '');
    const realName = displayName;
    const phone = dto.phone.trim();
    const birthDate = dto.birthDate.trim();
    const profileImageUrl = dto.profileImageUrl?.trim() || null;

    if (isValidBirthDateDigits(birthDate) && !isSignupAgeEligible(birthDate)) {
      throw new BadRequestException(SIGNUP_AGE_RESTRICTED_RESPONSE);
    }

    if (!isValidBirthDateDigits(birthDate)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Birth date must be a valid YYYYMMDD value',
      });
    }

    const signupTermsDecisions = await this.managedTerms.assertSignupAcceptances(
      dto.acceptedTermsDocumentIds ?? [],
    );

    const existing = await this.prisma.v1User.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_CONFLICT',
        message: 'Email is already registered',
      });
    }

    const existingNickname = await this.prisma.v1UserProfile.findFirst({
      where: { nickname, deletedAt: null },
      select: { id: true },
    });

    if (existingNickname) {
      throw new ConflictException({
        code: 'NICKNAME_CONFLICT',
        message: 'Nickname is already registered',
      });
    }

    // Whether a number is taken is told only to a caller who proved they hold it, so a missing or lapsed proof
    // ends here, before anything is read about the number's holder.
    const phoneVerificationRequired = this.phoneVerification.enabled;
    const phoneProven = phoneVerificationRequired && !!dto.phoneProofToken && verifyPhoneProofToken(dto.phoneProofToken, phone);
    if (phoneVerificationRequired && !phoneProven) {
      throw new BadRequestException({
        code: 'PHONE_NOT_VERIFIED',
        message: '휴대폰 본인인증을 먼저 완료해 주세요.',
      });
    }

    // An expired, abandoned social signup stops holding the number.
    if (phone && phoneProven) await releaseExpiredSignupPhone(this.prisma, phone);

    if (phone && (await isPhoneRegistered(this.prisma, phone))) throw phoneConflict();

    const requiredTerms = await this.prisma.v1TermsDocument.findMany({
      where: { isRequired: true, status: 'published' },
      select: { id: true },
    });

    const passwordHash = await hashPassword(dto.password);
    let marketingNotice: PendingMarketingConsentNotice | null = null;
    const user = await this.prisma.$transaction(async (transaction) => {
      const created = await transaction.v1User.create({
      data: {
        email,
        phone,
        phoneVerifiedAt: phoneVerificationRequired ? new Date() : null,
        accountStatus: 'active',
        onboardingStatus: 'signup_done',
        lastLoginAt: new Date(),
        authIdentities: {
          create: {
            provider: V1AuthProvider.email,
            providerUserKey: email,
            email,
            passwordHash,
            status: 'active',
            lastLoginAt: new Date(),
          },
        },
        profile: {
          create: {
            nickname,
            displayName,
            realName,
            gender: dto.gender,
            birthDate,
            profileImageUrl,
            visibility: 'public',
          },
        },
        onboardingProgress: {
          create: {
            currentStep: 'sport',
          },
        },
        notificationPreference: {
          create: {
            importantEnabled: true,
            activityEnabled: true,
            marketingEnabled: false,
          },
        },
        ...(buildTermsConsentCreate(requiredTerms)),
      },
        select: { id: true, email: true },
      });
      await this.managedTerms.recordSignupDecisions(
        transaction,
        created.id,
        signupTermsDecisions,
      );
      marketingNotice = await this.recordSignupMarketingConsent(transaction, created.id, signupTermsDecisions);
      await recordSignupConsent(transaction, created.id, dto.recordConsent);
      return created;
    }).catch((error: unknown) => {
      // Two signups that proved the same number race to the unique index; the loser gets the lookup's answer.
      if (isPhoneUniqueViolation(error)) throw phoneConflict();
      throw error;
    });
    deliverMarketingConsentNotice(this.notifications, marketingNotice);

    return this.sessionResponse(user.id, user.email);
  }

  async checkEmail(emailValue: string) {
    const email = normalizeEmail(emailValue);
    if (!email || email.length < 3) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Email is required',
      });
    }

    const existing = await this.prisma.v1User.findUnique({
      where: { email },
      select: { id: true },
    });

    return { available: !existing };
  }

  async checkNickname(nicknameValue: string, callerUserId?: string) {
    const nickname = nicknameValue?.trim() ?? '';
    if (nickname.length < 2) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Nickname must be at least 2 characters',
      });
    }

    const existing = await this.prisma.v1UserProfile.findFirst({
      where: {
        nickname,
        deletedAt: null,
        ...(callerUserId ? { userId: { not: callerUserId } } : {}),
      },
      select: { id: true },
    });

    return { available: !existing };
  }

  /**
   * Once step-up applies (the email keeps failing, or a spray attack is active) every outcome — right
   * password, wrong password, unknown email — answers with the same `stepUp` challenge shape, and only a
   * right password mails a code. Nothing in the response, status or timing tells the three apart.
   */
  async login(dto: LoginDto, context: LoginRequestContext) {
    const email = normalizeEmail(dto.email);
    const keys = loginAttemptKeys(email, context.ip);
    const stepUpRequired = await this.loginSecurity.isStepUpRequired(keys.emailKey);
    const identity = await this.prisma.v1AuthIdentity.findUnique({
      where: {
        provider_providerUserKey: {
          provider: V1AuthProvider.email,
          providerUserKey: email,
        },
      },
      select: EMAIL_LOGIN_IDENTITY_SELECT,
    });

    const passwordMatches = await verifyPasswordConstantCost(dto.password, identity?.passwordHash);
    const verifiedIdentity = identity && passwordMatches ? identity : null;

    if (stepUpRequired) {
      await this.recordLoginAttempt(verifiedIdentity ? 'step_up_issued' : 'failed', keys);
      const stepUp = await this.loginStepUp.start({
        email,
        emailKey: keys.emailKey,
        userId: verifiedIdentity?.user.id ?? null,
      });
      return { stepUp };
    }

    if (!verifiedIdentity) {
      await this.recordLoginAttempt('failed', keys);
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Email or password is incorrect',
      });
    }

    return this.completeEmailLogin(verifiedIdentity, keys);
  }

  async verifyLoginStepUp(dto: LoginStepUpVerifyDto, context: LoginRequestContext) {
    const { userId, emailKey } = await this.loginStepUp.verify(dto.challengeToken, dto.code);
    const identity = await this.prisma.v1AuthIdentity.findFirst({
      where: { userId, provider: V1AuthProvider.email },
      select: EMAIL_LOGIN_IDENTITY_SELECT,
    });
    if (!identity) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Email or password is incorrect',
      });
    }
    return this.completeEmailLogin(identity, { emailKey, ipKey: loginIpKey(context.ip) });
  }

  resendLoginStepUp(challengeToken: string) {
    return this.loginStepUp.resend(challengeToken);
  }

  private async recordLoginAttempt(result: 'failed' | 'step_up_issued', keys: LoginAttemptKeys) {
    await this.loginSecurity.record(result, keys);
    if (result === 'failed') this.loginSecurity.scheduleSprayDetection();
  }

  /** Shared by the password path and the step-up verify path, so both end in the same session response. */
  private async completeEmailLogin(identity: EmailLoginIdentity, keys: LoginAttemptKeys) {
    if (identity.status !== 'active' || identity.user.accountStatus !== 'active') {
      this.assertNotWithdrawalPending(identity.user.accountStatus, identity.status === 'active' ? identity.user : undefined);
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'This account cannot sign in',
      });
    }

    // A password reset that lands between the password check and here changes the hash and bumps the epoch;
    // the hash condition refuses this login, and the epoch read with the identity keeps its cookie pre-reset.
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const touched = await tx.v1AuthIdentity.updateMany({
        where: { id: identity.id, passwordHash: identity.passwordHash },
        data: { lastLoginAt: now },
      });
      if (touched.count === 0) {
        throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Email or password is incorrect' });
      }
      await tx.v1User.update({ where: { id: identity.user.id }, data: { lastLoginAt: now } });
    });
    await this.loginSecurity.record('success', keys);

    return this.sessionResponse(identity.user.id, identity.user.email, { sessionEpoch: identity.user.sessionEpoch });
  }

  async kakaoLogin(dto: KakaoLoginDto) {
    return this.kakaoSession(await this.fetchKakaoProfileForCode(dto.code, dto.redirectUri));
  }

  async kakaoTokenLogin(dto: KakaoTokenLoginDto) {
    return this.kakaoSession(await this.fetchKakaoProfileForToken(dto.accessToken));
  }

  /** Web OAuth flow: exchanges the authorization code and returns the Kakao-asserted profile. Writes nothing. */
  async fetchKakaoProfileForCode(code: string, redirectUri?: string): Promise<KakaoProfile> {
    const accessToken = await this.exchangeKakaoCode(code, redirectUri);
    return this.fetchKakaoProfileByToken(accessToken);
  }

  /** Native SDK / token flow. The token must belong to our Kakao app, or any app's token would sign in. Writes nothing. */
  async fetchKakaoProfileForToken(accessToken: string): Promise<KakaoProfile> {
    const expectedAppId = process.env.KAKAO_APP_ID;
    if (!expectedAppId || !Number.isFinite(Number(expectedAppId))) {
      throw new BadRequestException({
        code: 'OAUTH_NOT_CONFIGURED',
        message: 'Kakao login is not configured',
      });
    }

    const info = (await this.kakaoApiGet(
      'https://kapi.kakao.com/v1/user/access_token_info',
      accessToken,
    )) as { id?: number | string; app_id?: number | string };
    if (!info.id || info.app_id === undefined || Number(info.app_id) !== Number(expectedAppId)) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao token is not valid for this app',
      });
    }

    const profile = await this.fetchKakaoProfileByToken(accessToken);
    if (profile.providerUserKey !== String(info.id)) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao token is not valid for this app',
      });
    }
    return profile;
  }

  private async kakaoSession(profile: KakaoProfile) {
    const now = new Date();
    const existingIdentity = await this.prisma.v1AuthIdentity.findUnique({
      where: {
        provider_providerUserKey: {
          provider: V1AuthProvider.kakao,
          providerUserKey: profile.providerUserKey,
        },
      },
      select: {
        id: true,
        status: true,
        user: {
          select: {
            id: true,
            email: true,
            accountStatus: true,
            onboardingStatus: true,
            createdAt: true,
            updatedAt: true,
            sessionEpoch: true,
          },
        },
      },
    });

    if (existingIdentity) {
      if (existingIdentity.status !== 'active' || existingIdentity.user.accountStatus !== 'active') {
        this.refuseInactiveSocialIdentity(existingIdentity);
      }

      await this.acceptExistingKakaoContacts(existingIdentity.user.id, profile, now);
      await this.touchExistingSocialIdentity(
        existingIdentity,
        now,
        {
          kakaoName: profile.signupPrefill?.name ?? null,
          kakaoPhone: profile.signupPrefill?.phone ?? null,
          kakaoGender: profile.signupPrefill?.gender ?? null,
          kakaoBirthDate: profile.signupPrefill?.birthDate ?? null,
        },
      );

      return this.sessionResponse(existingIdentity.user.id, existingIdentity.user.email, { social: true });
    }

    const providerEmail = profile.email ? normalizeEmail(profile.email) : null;
    const providerEmailVerified =
      providerEmail !== null && profile.emailValid === true && profile.emailVerified === true;
    // Kakao email is a linking key only when both provider assertions are
    // strict true. If email consent is absent, keep social signup available
    // without persisting an untrusted address.
    const email = providerEmailVerified ? providerEmail : null;
    const existingUser = providerEmail
      ? await this.prisma.v1User.findUnique({
          where: { email: providerEmail },
          select: {
            id: true,
            email: true,
            accountStatus: true,
            emailVerifiedAt: true,
            phone: true,
            phoneVerifiedAt: true,
          },
        })
      : null;

    const phone = profile.signupPrefill?.phone ?? null;
    const phoneOwner = phone ? await this.prisma.v1User.findFirst({
      where: { phone },
      select: { id: true, email: true, phone: true, accountStatus: true, emailVerifiedAt: true, phoneVerifiedAt: true },
    }) : null;
    if (existingUser && phoneOwner && existingUser.id !== phoneOwner.id) {
      throw this.kakaoContactConflict(profile, [existingUser.id, phoneOwner.id]);
    }
    const candidate = existingUser ?? phoneOwner;
    if (candidate) {
      if (existingUser && !providerEmailVerified && !phoneOwner?.phoneVerifiedAt) {
        throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL', kakaoLinkClaims(profile), [candidate.id]);
      }
      const linked = await this.linkExistingKakaoIdentity(candidate.id, profile, now);
      return this.sessionResponse(linked.id, linked.email, { social: true });
    }

    const user = await this.prisma.v1User.create({
      data: {
        email,
        emailVerifiedAt: email ? now : null,
        phone,
        phoneVerifiedAt: phone ? now : null,
        accountStatus: 'active',
        onboardingStatus: 'social_terms_required',
        lastLoginAt: now,
        authIdentities: {
          create: {
            provider: V1AuthProvider.kakao,
            providerUserKey: profile.providerUserKey,
            email,
            status: 'active',
            lastLoginAt: now,
          },
        },
        onboardingProgress: {
          create: {
            currentStep: 'terms',
            // 카카오가 준 값은 가입 완료 전까지 여기 보관했다가 프로필 입력 화면에서 자동 채움에 쓴다
            // (별도 테이블 없이 기존 draftJson 을 확장 — 동의항목 미승인이면 kakao* 키가 아예 없다).
            draftJson: profile.signupPrefill
              ? {
                  kakaoName: profile.signupPrefill.name,
                  kakaoPhone: profile.signupPrefill.phone,
                  kakaoGender: profile.signupPrefill.gender,
                  kakaoBirthDate: profile.signupPrefill.birthDate,
                }
              : {},
          },
        },
        notificationPreference: {
          create: {
            importantEnabled: true,
            activityEnabled: true,
            marketingEnabled: false,
          },
        },
      },
      select: { id: true, email: true },
    });

    return this.sessionResponse(user.id, user.email, { social: true });
  }

  private kakaoContactConflict(profile: KakaoProfile, candidateIds: readonly string[]) {
    return signInThenLinkConflict('SOCIAL_LINK_CONTACT_CONFLICT', kakaoLinkClaims(profile), candidateIds);
  }

  /** A concurrent edit moved the contact under an already-linked Kakao login; nothing to link, only to retry. */
  private kakaoContactChanged() {
    return new ConflictException({
      code: 'SOCIAL_LINK_CONTACT_CONFLICT',
      message: '계정 정보가 바뀌었어요. 잠시 후 다시 시도해 주세요.',
    });
  }

  /** Established Kakao identities also benefit from provider contact confirmation on their next login. */
  private async acceptExistingKakaoContacts(userId: string, profile: KakaoProfile, now: Date) {
    const email = kakaoVerifiedEmail(profile);
    const phone = profile.signupPrefill?.phone ?? null;
    if (!email && !phone) return;
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.v1User.findUnique({
        where: { id: userId },
        select: { email: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true },
      });
      if (!user) throw this.kakaoContactChanged();
      // Do not overwrite a separate service contact or claim a number belonging to another member.
      const acceptEmail = Boolean(email && user.email === email && !user.emailVerifiedAt);
      const acceptPhone = Boolean(phone && user.phone === phone && !user.phoneVerifiedAt);
      if (!acceptEmail && !acceptPhone) return;
      const updated = await tx.v1User.updateMany({
        where: { id: userId, accountStatus: 'active', email: user.email, phone: user.phone },
        data: { ...(acceptEmail ? { emailVerifiedAt: now } : {}), ...(acceptPhone ? { phoneVerifiedAt: now } : {}) },
      });
      if (updated.count !== 1) throw this.kakaoContactChanged();
      await tx.v1StatusChangeLog.create({
        data: { targetType: 'user_contact', targetId: userId, fromStatus: 'unverified', toStatus: 'confirmed', actorType: 'user', actorUserId: userId, reason: 'kakao_provided_contact' },
      });
    });
  }

  /** Provider assertions are fetched by the server, never accepted from the login request body. */
  private async linkExistingKakaoIdentity(userId: string, profile: KakaoProfile, now: Date) {
    const email = kakaoVerifiedEmail(profile);
    const phone = profile.signupPrefill?.phone ?? null;
    const linked = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.v1User.findUnique({
        where: { id: userId },
        select: {
          id: true, email: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true, accountStatus: true,
          adminUser: { select: { status: true } },
        },
      });
      if (!candidate) throw this.kakaoContactConflict(profile, [userId]);
      if (candidate.accountStatus !== 'active' && candidate.accountStatus !== 'withdrawal_pending') {
        throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'This account cannot sign in' });
      }
      if ((email && candidate.email && email !== candidate.email) || (phone && candidate.phone && phone !== candidate.phone)) {
        throw this.kakaoContactConflict(profile, [userId]);
      }
      if (candidate.accountStatus === 'withdrawal_pending') {
        // Only a contact Kakao vouches for reveals the withdrawal and its end date. A matching number counts: Kakao's
        // phone proves possession the way our SMS code does, and signup shows the same date after number verification.
        const vouched = Boolean((email && candidate.email === email) || (phone && candidate.phone === phone));
        if (!vouched) throw this.kakaoContactConflict(profile, [userId]);
        throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF', kakaoLinkClaims(profile), [userId], {
          withdrawalPendingUntil: await withdrawalPendingUntil(tx, candidate),
        });
      }
      const emailMatches = Boolean(email && candidate.email === email && candidate.emailVerifiedAt);
      // A historical phone verification cannot authenticate the current number owner as this member.
      // Attaching a new identity requires independent matching service/provider email proof.
      if (!emailMatches) {
        if (email && candidate.email === email) assertLinkableByEmail(candidate, kakaoLinkClaims(profile));
        if (phone && candidate.phone === phone && candidate.phoneVerifiedAt) {
          throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF', kakaoLinkClaims(profile), [userId]);
        }
        throw this.kakaoContactConflict(profile, [userId]);
      }
      // Only past the email proof above: a phone-only match must not tell the caller who holds the account.
      if (isOperatorAccount(candidate.adminUser)) throw operatorLinkRefusal('social');
      // Lock and recheck the verified contact. A concurrent profile edit must invalidate this claim.
      const claimed = await tx.v1User.updateMany({
        where: {
          id: candidate.id, accountStatus: 'active',
          email: candidate.email, phone: candidate.phone,
          emailVerifiedAt: { not: null },
        },
        data: {
          lastLoginAt: now,
          ...(email ? { email, emailVerifiedAt: now } : {}),
          ...(phone ? { phone, phoneVerifiedAt: now } : {}),
        },
      });
      if (claimed.count !== 1) throw this.kakaoContactConflict(profile, [userId]);
      await this.assertNoActiveLoginOf(tx, userId, V1AuthProvider.kakao);
      const identity = await tx.v1AuthIdentity.create({
        data: { userId, provider: V1AuthProvider.kakao, providerUserKey: profile.providerUserKey, email, status: 'active', lastLoginAt: now },
      });
      await tx.v1StatusChangeLog.create({
        data: { targetType: 'auth_identity', targetId: identity.id, fromStatus: 'unlinked', toStatus: 'linked', actorType: 'user', actorUserId: userId, reason: 'kakao_verified_contact:email' },
      });
      const notification = await this.createLinkedNotice(tx, userId, V1AuthProvider.kakao, identity.id);
      return { id: userId, email: email ?? candidate.email, notification };
    });
    this.deliverLinkedNotice(linked.id, linked.notification);
    return { id: linked.id, email: linked.email };
  }

  /**
   * Sign in with Apple, from the identity token the iOS shell collected.
   *
   * Required by App Store Review Guideline 4.8: an app that offers Kakao — a third-party
   * social login — must offer an equivalent login that limits collection to name and email
   * and lets the reader keep the address private. Apple's private relay is exactly that, so
   * a `@privaterelay.appleid.com` address arriving here is the normal case, not a degraded one.
   *
   * The account is keyed on Apple's `sub`, never on the email: the reader can change or hide
   * the relay address, and `sub` is the only value Apple promises stays stable for our team.
   */
  async appleSignIn(dto: AppleLoginDto) {
    const claims = await this.appleIdentity.verifyIdentityToken(dto.identityToken, dto.nonce);
    const session = await this.appleSession(dto, claims);
    // Only after the sign-in succeeded: a refused sign-in must not leave a token behind, and
    // the code is single-use and expires in minutes, so it cannot be exchanged later.
    if (dto.authorizationCode) {
      await this.appleTokens.storeFromAuthorizationCode({
        subject: claims.subject,
        clientId: claims.audience,
        authorizationCode: dto.authorizationCode,
      });
    }
    return session;
  }

  private async appleSession(dto: AppleLoginDto, claims: AppleIdentityClaims) {
    const now = new Date();
    // Only a verified address may match an existing account. Linking on an unverified one
    // would hand the account that owns the mailbox to whoever can mint that claim.
    const email = claims.email && claims.emailVerified ? normalizeEmail(claims.email) : null;

    const existingIdentity = await this.prisma.v1AuthIdentity.findUnique({
      where: {
        provider_providerUserKey: {
          provider: V1AuthProvider.apple,
          providerUserKey: claims.subject,
        },
      },
      select: {
        id: true,
        status: true,
        user: {
          select: {
            id: true,
            email: true,
            accountStatus: true,
            onboardingStatus: true,
            createdAt: true,
            updatedAt: true,
            sessionEpoch: true,
          },
        },
      },
    });

    if (existingIdentity) {
      if (existingIdentity.status !== 'active' || existingIdentity.user.accountStatus !== 'active') {
        this.refuseInactiveSocialIdentity(existingIdentity);
      }

      // Apple sends the name on the first authorization only; later logins carry none.
      const appleName = dto.fullName?.trim();
      await this.touchExistingSocialIdentity(existingIdentity, now, appleName ? { appleName } : null);

      return this.sessionResponse(existingIdentity.user.id, existingIdentity.user.email, { social: true });
    }

    const existingUser = email
      ? await this.prisma.v1User.findUnique({
          where: { email },
          select: { id: true, email: true, accountStatus: true, emailVerifiedAt: true },
        })
      : null;

    if (existingUser && email !== null) {
      const linked = await this.linkExistingSocialIdentity({
        provider: V1AuthProvider.apple,
        providerUserKey: claims.subject,
        email,
        existingUserId: existingUser.id,
        now,
      });
      return this.sessionResponse(linked.id, linked.email, { social: true });
    }

    const displayName = dto.fullName?.trim();
    const user = await this.prisma.v1User.create({
      data: {
        email,
        accountStatus: 'active',
        onboardingStatus: 'social_terms_required',
        lastLoginAt: now,
        authIdentities: {
          create: {
            provider: V1AuthProvider.apple,
            providerUserKey: claims.subject,
            email,
            status: 'active',
            lastLoginAt: now,
          },
        },
        onboardingProgress: {
          create: {
            currentStep: 'terms',
            // Apple sends the name on the **first** authorization only and never again — not
            // even after a delete and reinstall. Storing it here is the only chance to have
            // it; drop it and the reader retypes their own name during onboarding.
            draftJson: displayName ? { appleName: displayName } : {},
          },
        },
        notificationPreference: {
          create: {
            importantEnabled: true,
            activityEnabled: true,
            marketingEnabled: false,
          },
        },
      },
      select: { id: true, email: true },
    });

    return this.sessionResponse(user.id, user.email, { social: true });
  }

  /**
   * Login bookkeeping for an already-linked social identity. A pending signup (and an abandoned,
   * expired one, which restarts at the terms step) gets the provider seed merged into its onboarding
   * draft. The draft is read and written in the same transaction so concurrent logins cannot
   * overwrite each other's keys; completed users' drafts are never touched.
   */
  private async touchExistingSocialIdentity(
    identity: {
      id: string;
      user: { id: string; onboardingStatus: string; createdAt: Date; updatedAt: Date };
    },
    now: Date,
    seed: Record<string, string | null> | null,
  ): Promise<void> {
    const { user } = identity;
    const expired = isExpiredSocialSignup(user);
    const pending =
      user.onboardingStatus === 'social_terms_required' || user.onboardingStatus === 'social_profile_required' || user.onboardingStatus === 'social_profile_deferred';

    await this.prisma.$transaction(async (tx) => {
      await tx.v1AuthIdentity.update({
        where: { id: identity.id },
        // The provider user key is the established identity; keep its stored email untouched.
        data: { lastLoginAt: now },
      });
      await tx.v1User.update({
        where: { id: user.id },
        data: expired ? { onboardingStatus: 'social_terms_required', lastLoginAt: now } : { lastLoginAt: now },
      });
      if (expired) await releaseSignupPhone(tx, user.id, 'expired_signup');

      const mergeSeed = pending && seed !== null;
      if (!expired && !mergeSeed) return;

      let draftJson: Prisma.InputJsonObject | undefined;
      if (mergeSeed) {
        const progress = await tx.v1UserOnboardingProgress.findUnique({
          where: { userId: user.id },
          select: { draftJson: true },
        });
        draftJson = { ...draftObject(progress?.draftJson), ...seed };
      }
      await tx.v1UserOnboardingProgress.upsert({
        where: { userId: user.id },
        update: { ...(expired ? { currentStep: 'terms' } : {}), ...(draftJson ? { draftJson } : {}) },
        create: { userId: user.id, currentStep: 'terms', ...(draftJson ? { draftJson } : {}) },
      });
    });
  }

  /**
   * Re-reads and conditionally locks the candidate in the same transaction as
   * the provider identity insert. Profile email changes also lock this user
   * row, so a changed email or cleared verification makes the guarded update
   * affect zero rows and no identity is created.
   */
  private async linkExistingSocialIdentity(input: {
    provider: LinkableSocialProvider;
    providerUserKey: string;
    email: string;
    existingUserId: string;
    now: Date;
  }): Promise<{ id: string; email: string }> {
    const claims: SocialLinkClaims = {
      kind: 'verified_identity',
      provider: input.provider,
      providerUserKey: input.providerUserKey,
      email: input.email,
    };
    const linked = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.v1User.findUnique({
        where: { id: input.existingUserId },
        select: { id: true, email: true, accountStatus: true, emailVerifiedAt: true, adminUser: { select: { status: true } } },
      });

      if (!candidate || candidate.email !== input.email) {
        throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL', claims, [input.existingUserId]);
      }
      if (candidate.accountStatus === 'withdrawal_pending') {
        // The address is the one the provider vouches for (it just matched `candidate.email`), so the date may be told.
        throw signInThenLinkConflict(
          'SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF',
          claims,
          [candidate.id],
          { withdrawalPendingUntil: await withdrawalPendingUntil(tx, candidate) },
        );
      }
      if (candidate.accountStatus !== 'active') {
        throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'This account cannot sign in' });
      }
      assertLinkableByEmail(candidate, claims);
      if (isOperatorAccount(candidate.adminUser)) throw operatorLinkRefusal('social');

      const claimed = await tx.v1User.updateMany({
        where: {
          id: candidate.id,
          email: input.email,
          accountStatus: 'active',
          emailVerifiedAt: { not: null },
        },
        data: { lastLoginAt: input.now },
      });
      if (claimed.count !== 1) {
        throw signInThenLinkConflict('SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL', claims, [input.existingUserId]);
      }
      await this.assertNoActiveLoginOf(tx, candidate.id, input.provider);

      const identity = await tx.v1AuthIdentity.create({
        data: {
          userId: candidate.id,
          provider: input.provider,
          providerUserKey: input.providerUserKey,
          email: input.email,
          status: 'active',
          lastLoginAt: input.now,
        },
        select: { id: true },
      });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'auth_identity', targetId: identity.id, fromStatus: 'unlinked', toStatus: 'linked',
          actorType: 'user', actorUserId: candidate.id, reason: `${input.provider}_verified_email`,
        },
      });
      const notification = await this.createLinkedNotice(tx, candidate.id, input.provider, identity.id);
      return { id: candidate.id, email: candidate.email, notification };
    });
    this.deliverLinkedNotice(linked.id, linked.notification);
    return { id: linked.id, email: linked.email };
  }

  /**
   * One active login per provider on an account. Call it after the guarded update that locks the user row: a login
   * another transaction attached to the account meanwhile is then committed and visible here. The partial unique index
   * on (user_id, provider) is the backstop, not this check.
   */
  private async assertNoActiveLoginOf(tx: Prisma.TransactionClient, userId: string, provider: LinkableSocialProvider) {
    const held = await tx.v1AuthIdentity.findFirst({ where: { userId, provider, status: 'active' }, select: { id: true } });
    if (held) throw socialProviderExists(provider);
  }

  /** The security notice an explicit link leaves; it ignores notification settings and is stored with the link or not at all. */
  private createLinkedNotice(tx: Prisma.TransactionClient, userId: string, provider: LinkableSocialProvider, identityId: string) {
    return this.notifications.createInTransaction(tx, userId, 'social_identity_linked', {
      vars: { name: SOCIAL_PROVIDER_LABELS[provider] },
      businessKey: `social-link:${identityId}`,
    });
  }

  /** Realtime and push go out only once the link has committed. */
  private deliverLinkedNotice(userId: string, notification: DeliveredNotification | null) {
    if (notification) this.notifications.deliverCreated(userId, 'social_identity_linked', notification);
  }

  async completeSocialTerms(userId: string, dto: SocialTermsDto) {
    if (!dto.requiredTermsAccepted) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Required terms must be accepted before registration',
      });
    }

    if (!dto.ageConfirmed) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Age confirmation is required before registration',
      });
    }

    const user = await this.prisma.v1User.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        accountStatus: true,
        onboardingStatus: true,
        createdAt: true,
        updatedAt: true,
        authIdentities: {
          where: { provider: { in: SOCIAL_AUTH_PROVIDERS }, status: 'active' },
          select: { id: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'V1 user was not found',
      });
    }

    if (user.accountStatus !== 'active' || user.authIdentities.length === 0) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'This account cannot complete social terms',
      });
    }

    if (user.onboardingStatus !== 'social_terms_required') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Social terms can only be completed from the required terms state',
      });
    }

    if (isExpiredSocialSignup(user)) {
      await this.resetExpiredSocialSignup(userId);
      throw new UnauthorizedException({
        code: 'SOCIAL_SIGNUP_EXPIRED',
        message: 'Social signup session expired. Please sign in again.',
      });
    }

    const signupTermsDecisions = await this.managedTerms.assertSignupAcceptances(
      dto.acceptedTermsDocumentIds ?? [],
      userId,
    );

    // Picked now so the review screen can show the nickname the account will get (shown as read-only, editable later).
    const autoNickname = await this.resolveAutoNickname(userId, null);

    let marketingNotice: PendingMarketingConsentNotice | null = null;
    await this.prisma.$transaction(async (transaction) => {
      const transition = await transaction.v1User.updateMany({
        where: { id: userId, onboardingStatus: 'social_terms_required' },
        data: { onboardingStatus: 'social_profile_required' },
      });
      if (transition.count !== 1) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Social signup state changed before terms completion',
        });
      }

      const requiredTerms = await transaction.v1TermsDocument.findMany({
        where: { isRequired: true, status: 'published' },
        select: { id: true },
      });
      // Read inside the transaction: a concurrent login may have merged a provider seed since the outer read.
      const progress = await transaction.v1UserOnboardingProgress.findUnique({
        where: { userId },
        select: { draftJson: true },
      });
      const draft = {
        ...draftObject(progress?.draftJson),
        ageConfirmedAt: new Date().toISOString(),
        autoNickname,
      };
      await transaction.v1UserOnboardingProgress.upsert({
        where: { userId },
        update: { currentStep: 'signup', draftJson: draft },
        create: { userId, currentStep: 'signup', draftJson: draft },
      });
      if (requiredTerms.length > 0) {
        await transaction.v1UserTermsConsent.createMany({
          data: requiredTerms.map((termsDocument) => ({
            userId,
            termsDocumentId: termsDocument.id,
          })),
          skipDuplicates: true,
        });
      }
      await this.managedTerms.recordSignupDecisions(
        transaction,
        userId,
        signupTermsDecisions,
      );
      marketingNotice = await this.recordSignupMarketingConsent(transaction, userId, signupTermsDecisions);
    });
    deliverMarketingConsentNotice(this.notifications, marketingNotice);

    return this.sessionResponse(user.id, user.email, { social: true });
  }

  /** Marketing consent is optional: only an accepted marketing document turns it on (unchecked leaves the default off). */
  private recordSignupMarketingConsent(
    transaction: Prisma.TransactionClient,
    userId: string,
    decisions: { acceptedMarketingDocumentId?: string | null },
  ): Promise<PendingMarketingConsentNotice | null> {
    if (!decisions.acceptedMarketingDocumentId) return Promise.resolve(null);
    return applyMarketingConsentChange(transaction, this.notifications, {
      userId,
      enabled: true,
      source: 'signup',
      termsDocumentId: decisions.acceptedMarketingDocumentId,
      at: new Date(),
    });
  }

  /** A random nickname nobody else uses; `preferred` (the one already previewed to the user) wins while it is still free. */
  private async resolveAutoNickname(userId: string, preferred: string | null): Promise<string> {
    const isTaken = async (candidate: string) =>
      Boolean(
        await this.prisma.v1UserProfile.findFirst({
          where: { nickname: candidate, deletedAt: null, userId: { not: userId } },
          select: { id: true },
        }),
      );
    if (preferred && !(await isTaken(preferred))) return preferred;
    return generateSocialNickname(isTaken);
  }

  async completeSocialProfile(userId: string, dto: SocialProfileDto) {
    const displayName = normalizeSignupDisplayName(dto.realName ?? dto.displayName ?? '');
    const realName = displayName;
    const phone = dto.phone.trim();
    const birthDate = dto.birthDate.trim();
    const profileImageUrl = dto.profileImageUrl?.trim() || null;
    const profileImageOmitted = dto.profileImageUrl === undefined;

    if (isValidBirthDateDigits(birthDate) && !isSignupAgeEligible(birthDate)) {
      throw new BadRequestException(SIGNUP_AGE_RESTRICTED_RESPONSE);
    }

    if (!isValidBirthDateDigits(birthDate)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Birth date must be a valid YYYYMMDD value',
      });
    }

    const user = await this.prisma.v1User.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        accountStatus: true,
        onboardingStatus: true,
        createdAt: true,
        updatedAt: true,
        profile: { select: { nickname: true } },
        onboardingProgress: { select: { draftJson: true } },
        authIdentities: {
          where: { provider: { in: SOCIAL_AUTH_PROVIDERS }, status: 'active' },
          select: { id: true, provider: true, providerUserKey: true },
        },
        termsConsents: {
          where: {
            revokedAt: null,
            termsDocument: {
              isRequired: true,
              status: 'published',
            },
          },
          select: { id: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'V1 user was not found',
      });
    }

    if (user.accountStatus !== 'active' || user.authIdentities.length === 0) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'This account cannot complete social signup',
      });
    }

    if (user.onboardingStatus === 'social_terms_required') {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'Required terms must be accepted before social profile registration',
      });
    }

    const previousStatus = user.onboardingStatus;
    if (previousStatus !== 'social_profile_required' && previousStatus !== 'social_profile_deferred') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Social profile can only be completed from the required or deferred profile state',
      });
    }
    const wasDeferred = previousStatus === 'social_profile_deferred';

    if (isExpiredSocialSignup(user)) {
      await this.resetExpiredSocialSignup(userId);
      throw new UnauthorizedException({
        code: 'SOCIAL_SIGNUP_EXPIRED',
        message: 'Social signup session expired. Please sign in again.',
      });
    }

    // The nickname is never typed in: a deferred account keeps the one it already has (it may have changed it in
    // the profile), a fresh signup takes the one shown on the review screen unless somebody took it meanwhile.
    const nickname = wasDeferred && user.profile?.nickname
      ? user.profile.nickname
      : await this.resolveAutoNickname(userId, readAutoNickname(user.onboardingProgress?.draftJson));

    const kakaoPhone = user.authIdentities.some((identity) => identity.provider === V1AuthProvider.kakao)
      ? readKakaoSignupPrefill(user.onboardingProgress?.draftJson)?.phone
      : null;
    if (!wasDeferred && kakaoPhone && phone !== kakaoPhone) {
      throw new BadRequestException({
        code: 'KAKAO_PHONE_CHANGE_FORBIDDEN',
        message: '카카오에서 받은 번호는 가입 중에 변경할 수 없어요.',
      });
    }
    const acceptedKakaoPhone = Boolean(phone && kakaoPhone === phone);

    // A typed number is proven by its SMS code before anything is said about who holds it; a number Kakao handed over
    // was proven by Kakao. Answering "already registered" earlier would let anyone probe numbers without holding them.
    let phoneProven = acceptedKakaoPhone;
    if (this.phoneVerification.enabled && !acceptedKakaoPhone) {
      const verified = await this.prisma.v1User.findUnique({
        where: { id: userId },
        select: { phone: true, phoneVerifiedAt: true },
      });
      if (!verified?.phoneVerifiedAt || verified.phone !== phone) {
        throw new BadRequestException({
          code: 'PHONE_NOT_VERIFIED',
          message: '휴대폰 본인인증을 먼저 완료해 주세요.',
        });
      }
      phoneProven = true;
    }

    if (phone && phoneProven) await releaseExpiredSignupPhone(this.prisma, phone, userId);

    if (phone) {
      const existingPhone = await this.prisma.v1User.findFirst({
        where: {
          phone,
          id: { not: userId },
        },
        select: { id: true, accountStatus: true },
      });

      if (existingPhone) {
        // Only a proven number may carry a link token for its holder's account; otherwise the advice stands alone.
        const claims = pendingAccountLinkClaims(userId, user.authIdentities);
        if (claims && phoneProven) {
          const pendingWithdrawal =
            existingPhone.accountStatus === 'withdrawal_pending'
              ? { withdrawalPendingUntil: await withdrawalPendingUntil(this.prisma, existingPhone) }
              : undefined;
          throw signInThenLinkConflict('PHONE_CONFLICT', claims, [existingPhone.id], pendingWithdrawal);
        }
        if (claims) throw signInThenLinkHint('PHONE_CONFLICT', claims.provider);
        throw new ConflictException({
          code: 'PHONE_CONFLICT',
          message: 'Phone is already registered',
        });
      }
    }

    await this.prisma.$transaction(async (transaction) => {
      const transition = await transaction.v1User.updateMany({
        where: { id: userId, accountStatus: 'active', onboardingStatus: previousStatus },
        data: {
          onboardingStatus: wasDeferred ? 'deferred' : 'signup_done', phone,
          signupEmailLoginRequired: false,
          ...(acceptedKakaoPhone ? { phoneVerifiedAt: new Date() } : {}),
        },
      });
      if (transition.count !== 1) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Social signup state changed before profile completion',
        });
      }

      if (acceptedKakaoPhone) {
        await transaction.v1StatusChangeLog.create({
          data: { targetType: 'user_phone', targetId: userId, fromStatus: 'signup', toStatus: 'confirmed', actorType: 'user', actorUserId: userId, reason: 'kakao_provided_phone' },
        });
      }

      await transaction.v1UserProfile.upsert({
        where: { userId },
        update: {
          ...(wasDeferred ? {} : { nickname }),
          displayName,
          realName,
          gender: dto.gender,
          birthDate,
          // A deferred caller may have uploaded an avatar from profile edit; omission must not clear it.
          ...(wasDeferred && profileImageOmitted ? {} : { profileImageUrl }),
          visibility: 'public',
        },
        create: {
          userId,
          nickname,
          displayName,
          realName,
          gender: dto.gender,
          birthDate,
          profileImageUrl,
          visibility: 'public',
        },
      });
      // What the provider handed over served the form; the confirmed values now live on the profile. Re-read inside the
      // transaction so a login that merged a seed since the outer read is cleared too, and other draft keys survive.
      const progress = await transaction.v1UserOnboardingProgress.findUnique({
        where: { userId },
        select: { draftJson: true },
      });
      const draftJson = withoutSocialPrefill(progress?.draftJson) as Prisma.InputJsonObject;
      const currentStep = wasDeferred ? 'confirm' : 'sport';
      await transaction.v1UserOnboardingProgress.upsert({
        where: { userId },
        update: { currentStep, draftJson },
        create: { userId, currentStep, draftJson },
      });
      await recordSignupConsent(transaction, userId, dto.recordConsent);
    });

    return this.sessionResponse(user.id, user.email, { social: true });
  }

  async deferSocialProfile(userId: string) {
    const user = await this.prisma.v1User.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        accountStatus: true,
        onboardingStatus: true,
        createdAt: true,
        updatedAt: true,
        onboardingProgress: { select: { draftJson: true } },
        authIdentities: {
          where: { provider: { in: SOCIAL_AUTH_PROVIDERS }, status: 'active' },
          select: { id: true, provider: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'V1 user was not found',
      });
    }

    if (user.accountStatus !== 'active' || user.authIdentities.length === 0) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'This account cannot defer social signup',
      });
    }

    if (user.onboardingStatus === 'social_terms_required') {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'Required terms must be accepted before social profile registration',
      });
    }

    if (user.onboardingStatus !== 'social_profile_required') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Social profile can only be deferred from the required profile state',
      });
    }

    if (isExpiredSocialSignup(user)) {
      await this.resetExpiredSocialSignup(userId);
      throw new UnauthorizedException({
        code: 'SOCIAL_SIGNUP_EXPIRED',
        message: 'Social signup session expired. Please sign in again.',
      });
    }

    // Accounts parked in social_profile_required before the 14+ confirmation moved to the
    // terms step have no ageConfirmedAt; they must pass the terms step again.
    if (!draftObject(user.onboardingProgress?.draftJson).ageConfirmedAt) {
      await this.resetExpiredSocialSignup(userId);
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'Required terms must be accepted before social profile registration',
      });
    }

    if (!canDeferSocialSignup({ onboardingStatus: user.onboardingStatus, identities: user.authIdentities })) {
      throw new ConflictException({
        code: 'SOCIAL_PROFILE_DEFER_UNAVAILABLE',
        message: '카카오로 가입할 때는 나중에 입력할 수 없어요. 필수 정보를 입력해 주세요.',
      });
    }

    const nickname = await this.resolveAutoNickname(userId, readAutoNickname(user.onboardingProgress?.draftJson));

    await this.prisma.$transaction(async (transaction) => {
      const transition = await transaction.v1User.updateMany({
        where: { id: userId, onboardingStatus: 'social_profile_required' },
        data: { onboardingStatus: 'social_profile_deferred', signupEmailLoginRequired: false },
      });
      if (transition.count !== 1) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Social signup state changed before profile deferral',
        });
      }

      await transaction.v1UserProfile.upsert({
        where: { userId },
        update: { nickname, visibility: 'public' },
        create: { userId, nickname, visibility: 'public' },
      });
      await transaction.v1UserOnboardingProgress.upsert({
        where: { userId },
        update: { currentStep: 'confirm' },
        create: { userId, currentStep: 'confirm' },
      });
      // Deferral completes signup too; it must use the same visibility default.
      await recordSignupConsent(transaction, userId, undefined);
    });

    return this.sessionResponse(user.id, user.email, { social: true });
  }

  async me(userId: string, readOnly = false) {
    const user = await this.prisma.v1User.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        adminUser: { select: { status: true } },
        onboardingProgress: true,
        sportPreferences: {
          include: {
            sport: true,
            sportLevel: true,
          },
        },
        regions: {
          include: { region: true },
        },
        reputationSummary: true,
        authIdentities: {
          where: { status: 'active' },
          select: { provider: true, passwordHash: true },
        },
        termsConsents: {
          where: {
            revokedAt: null,
            termsDocument: {
              isRequired: true,
              status: 'published',
            },
          },
          select: { id: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'V1 user was not found',
      });
    }

    if (user.accountStatus === 'deleted') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Deleted account cannot access v1 API',
      });
    }

    // Retire the old Alpha-only gate for members already waiting in email setup.
    // Keep the column for rolling-deploy compatibility with the previous release.
    if (user.signupEmailLoginRequired && !readOnly) {
      await this.prisma.v1User.updateMany({
        where: { id: user.id, signupEmailLoginRequired: true },
        data: { signupEmailLoginRequired: false },
      });
    }

    const onboarding = buildOnboardingSummary({
      onboardingStatus: user.onboardingStatus,
      currentStep: user.onboardingProgress?.currentStep ?? null,
      sportPreferences: user.sportPreferences,
      regions: user.regions,
      hasRequiredTerms: hasAcceptedRequiredTerms(user.onboardingStatus, user.termsConsents.length),
      hasProfile: Boolean(user.profile?.nickname),
    });
    const termsCompliance = await this.managedTerms.signupCompliance(user.id);
    // 소셜 가입이 진행 중일 때만 내려준다 — 가입이 끝나면 같은 값이 프로필/유저에 저장되므로
    // 이 필드를 계속 실어 보낼 이유가 없고, 노출 범위도 필요한 순간으로 좁힌다.
    const socialSignupPrefill = (isPendingSocialSignup(user.onboardingStatus) || user.onboardingStatus === 'social_profile_deferred')
      ? readKakaoSignupPrefill(user.onboardingProgress?.draftJson)
      : null;
    // The nickname picked at the terms step, shown read-only on the review screen while signup is still pending.
    const socialSignupNickname = isPendingSocialSignup(user.onboardingStatus)
      ? readAutoNickname(user.onboardingProgress?.draftJson)
      : null;

    return {
      socialSignupPrefill,
      socialSignupNickname,
      socialSignupCanDefer: canDeferSocialSignup({ onboardingStatus: user.onboardingStatus, identities: user.authIdentities }),
      // `readOnly` is an operator viewing the member through member access: that browsing is not the member's.
      analyticsUserId: readOnly ? null : analyticsUserId(user.id),
      // The member-access cookie is httpOnly: this is how the web learns the session is an operator's member view.
      memberAccess: readOnly,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        accountStatus: user.accountStatus,
        onboardingStatus: user.onboardingStatus,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        authProvider: user.authIdentities[0]?.provider ?? null,
        authProviders: user.authIdentities.map((identity) => identity.provider),
        canLinkLoginMethods: linkCallerRestriction(user) === null,
        canLinkAfterSignup: linkCallerRestriction({ ...user, onboardingStatus: 'signup_done' }) === null,
        signupEmailLoginRequired: false,
        hasPassword: user.authIdentities.some((identity) => Boolean(identity.passwordHash)),
      },
      verification: {
        emailVerified: Boolean(user.emailVerifiedAt),
        phoneVerified: Boolean(user.phoneVerifiedAt),
      },
      profile: {
        displayName: user.profile?.nickname ?? 'Teameet user',
        nickname: user.profile?.nickname ?? null,
        avatarUrl: user.profile?.profileImageUrl ?? null,
        regionSummary: user.profile?.displayRegion ?? user.regions[0]?.region.name ?? null,
      },
      onboarding,
      termsCompliance,
      reputation: {
        mannerScore: user.reputationSummary?.mannerScore
          ? Number(user.reputationSummary.mannerScore)
          : null,
        reviewCount: user.reputationSummary?.reviewCount ?? 0,
        trustState: user.reputationSummary?.trustState ?? 'none',
      },
    };
  }

  private async resetExpiredSocialSignup(userId: string) {
    // Only a still-pending social signup goes back to terms — a completion that won a race stays.
    await this.prisma.$transaction(async (tx) => {
      const reset = await tx.v1User.updateMany({
        where: { id: userId, onboardingStatus: { in: ['social_terms_required', 'social_profile_required'] } },
        data: { onboardingStatus: 'social_terms_required' },
      });
      if (reset.count === 0) return;
      await tx.v1UserOnboardingProgress.upsert({
        where: { userId },
        update: { currentStep: 'terms' },
        create: { userId, currentStep: 'terms' },
      });
      await releaseSignupPhone(tx, userId, 'expired_signup');
    });
  }

  /**
   * `/auth/dev-session` — mints a real signed session cookie for a caller who is
   * ALREADY authenticated by `V1AuthGuard` (production refuses header/email
   * identity there, so this reaches Prisma only when a valid signed cookie was
   * already presented, or outside production). It grants no capability beyond
   * what `V1AuthGuard` already granted the caller — it only upgrades an
   * already-established identity into the same signed cookie `login()` issues,
   * via the same `sessionResponse()` + `V1SessionCookieInterceptor` path. Exists
   * so E2E can obtain a production-shaped session (rather than relying solely on
   * dev header auth) without a password, which most seeded personas don't have.
   */
  async devSession(userId: string, userEmail: string | null) {
    return this.sessionResponse(userId, userEmail);
  }

  /** `proven` is passed only by a sign-in that verified this account's own credentials; it adds the cancel token to the refusal. */
  private assertNotWithdrawalPending(accountStatus: V1AccountStatus, proven?: { id: string; sessionEpoch: number }) {
    if (accountStatus === 'withdrawal_pending') throw withdrawalPendingException(proven);
  }

  /**
   * Refuses a Kakao/Apple sign-in whose identity row or account is not active. A login method its owner removed gets its
   * own code, so the client can say how to get back in instead of showing the suspended-account screen.
   */
  private refuseInactiveSocialIdentity(identity: {
    status: string;
    user: { id: string; accountStatus: V1AccountStatus; sessionEpoch: number };
  }): never {
    this.assertNotWithdrawalPending(identity.user.accountStatus, identity.status === 'active' ? identity.user : undefined);
    if (identity.status === 'unlinked' && identity.user.accountStatus === 'active') {
      throw new ForbiddenException({
        code: 'LOGIN_METHOD_UNLINKED',
        message: '연결을 해제한 로그인 수단이에요. 원래 방법으로 로그인한 뒤 설정 > 로그인 방법에서 다시 연결해 주세요.',
      });
    }
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'This account cannot sign in',
    });
  }

  async sessionResponse(
    userId: string,
    userEmail: string | null,
    options?: { social?: boolean; sessionEpoch?: number },
  ) {
    const snapshot = await this.me(userId);
    const onboardingRoute = getAuthNextRoute(snapshot.onboarding, options);
    const termsRoute = snapshot.termsCompliance?.compliant === false
      ? snapshot.termsCompliance.nextRoute ?? '/terms?mode=renewal' : null;
    // Pending social signup must reach its own terms/profile steps; after signup,
    // renewed required terms take precedence before any onboarding work.
    const nextRoute = isPendingSocialSignup(snapshot.user.onboardingStatus)
      ? onboardingRoute ?? termsRoute
      : termsRoute ?? onboardingRoute;

    return {
      session: {
        userId,
        userEmail,
        // Read with the credentials it vouches for; V1SessionCookieInterceptor signs it and drops it from the body.
        ...(options?.sessionEpoch === undefined ? {} : { sessionEpoch: options.sessionEpoch }),
      },
      next: nextRoute ? { route: nextRoute } : undefined,
      ...snapshot,
    };
  }

  private async exchangeKakaoCode(code: string, redirectUri?: string): Promise<string> {
    const clientId = process.env.KAKAO_CLIENT_ID;
    const clientSecret = process.env.KAKAO_CLIENT_SECRET;
    const redirect = redirectUri ?? process.env.KAKAO_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirect) {
      throw new BadRequestException({
        code: 'OAUTH_NOT_CONFIGURED',
        message: 'Kakao login is not configured',
      });
    }

    let tokenRes: Response;
    try {
      tokenRes = await fetch('https://kauth.kakao.com/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirect,
          code,
        }),
        signal: AbortSignal.timeout(KAKAO_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`Kakao token exchange unreachable: ${(error as Error).name}`);
      throw kakaoUnavailable();
    }

    if (!tokenRes.ok) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao token exchange failed',
      });
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao token response is invalid',
      });
    }
    return tokenData.access_token;
  }

  /** GET against kapi with the user's token. Logs only Kakao's error code / HTTP status, never the token. */
  private async kakaoApiGet(url: string, accessToken: string): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(KAKAO_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`Kakao API unreachable: ${(error as Error).name}`);
      throw kakaoUnavailable();
    }

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { code?: number } | null;
      const kakaoCode = body?.code;
      this.logger.warn(`Kakao API rejected: http=${res.status} code=${kakaoCode ?? 'n/a'}`);
      if (kakaoCode === -1 || res.status >= 500) throw kakaoUnavailable();
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao profile fetch failed',
      });
    }
    return res.json();
  }

  private async fetchKakaoProfileByToken(accessToken: string): Promise<KakaoProfile> {
    const userData = (await this.kakaoApiGet('https://kapi.kakao.com/v2/user/me', accessToken)) as {
      id?: number | string;
      kakao_account?: {
        email?: string;
        is_email_valid?: boolean;
        is_email_verified?: boolean;
        // 이름/전화번호/성별은 카카오 콘솔 동의항목이 승인된 앱에만 내려온다(미승인 시 필드 자체가 없음).
        // 따라서 전부 optional 로 두고, 없으면 프리필을 포기한다.
        name?: string;
        phone_number?: string;
        gender?: string;
        birthday?: string;
        birthyear?: string;
        birthday_type?: string;
      };
    };

    if (!userData.id) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Kakao profile response is invalid',
      });
    }


    return {
      providerUserKey: String(userData.id),
      email: userData.kakao_account?.email ?? null,
      emailValid: userData.kakao_account?.is_email_valid === true,
      emailVerified: userData.kakao_account?.is_email_verified === true,
      signupPrefill: buildKakaoSignupPrefill({
        name: userData.kakao_account?.name,
        phone: userData.kakao_account?.phone_number,
        gender: userData.kakao_account?.gender,
        birthDate: normalizeKakaoBirthDate(userData.kakao_account?.birthyear, userData.kakao_account?.birthday, userData.kakao_account?.birthday_type),
      }),
    };
  }

}

const KAKAO_FETCH_TIMEOUT_MS = 8_000;

function kakaoUnavailable() {
  return new ServiceUnavailableException({
    code: 'KAKAO_UNAVAILABLE',
    message: 'Kakao is temporarily unavailable',
  });
}

function getAuthNextRoute(onboarding: { status: string; missing: string[]; currentStep: string }, options?: { social?: boolean }) {
  if (onboarding.status === 'social_terms_required') {
    return '/terms?mode=social';
  }

  if (onboarding.status === 'deferred' || onboarding.status === 'social_profile_deferred') {
    return null;
  }

  if (onboarding.status === 'social_profile_required' || onboarding.missing.includes('profile')) {
    return '/signup/social';
  }

  if (onboarding.status !== 'completed' && onboarding.currentStep !== 'done') {
    return `/onboarding/${onboarding.currentStep}`;
  }

  return null;
}

function phoneConflict() {
  return new ConflictException({ code: 'PHONE_CONFLICT', message: 'Phone is already registered' });
}

function readAutoNickname(draftJson: unknown): string | null {
  const value = draftObject(draftJson).autoNickname;
  return typeof value === 'string' && value.trim().length >= 2 ? value : null;
}

function draftObject(draftJson: unknown): Prisma.InputJsonObject {
  return draftJson && typeof draftJson === 'object' && !Array.isArray(draftJson)
    ? (draftJson as Prisma.InputJsonObject)
    : {};
}

function buildTermsConsentCreate(requiredTerms: Array<{ id: string }>) {
  if (requiredTerms.length === 0) return {};

  return {
    termsConsents: {
      create: requiredTerms.map((termsDocument) => ({
        termsDocumentId: termsDocument.id,
      })),
    },
  };
}
