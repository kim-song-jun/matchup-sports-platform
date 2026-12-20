import { Test } from '@nestjs/testing';
import request = require('supertest');
import { createGlobalValidationPipe } from '../common/global-validation-pipe';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../terms/managed-terms-runtime.service';
import { AuthController } from './auth.controller';
import { AppleIdentityService } from './apple-identity.service';
import { setMemberAccessIdentity } from './request-identity-override';
import type { V1AuthUser } from './v1-auth-user';
import { createV1SessionToken, V1_SESSION_COOKIE_NAME } from './v1-session';

/**
 * The controller only forwards to this service; what it actually does is covered by
 * apple-identity-token.spec.ts and apple-nonce.spec.ts.
 */
const appleIdentityDouble = () => ({
  issueNonce: jest.fn().mockReturnValue({ nonce: 'a1.value.9999999999.signature' }),
  verifyIdentityToken: jest.fn(),
});
import { AccountLinkService } from './account-link.service';
import { AuthService } from './auth.service';

const accountLinkDouble = () => ({ linkKakao: jest.fn(), linkApple: jest.fn(), linkPending: jest.fn() });

describe('AuthController', () => {
  it('returns the current v1 user summary', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            me: jest.fn().mockResolvedValue({
              user: { id: 'user-1', email: 'host@teameet.v1' },
            }),
            kakaoLogin: jest.fn(),
            completeSocialTerms: jest.fn(),
            completeSocialProfile: jest.fn(),
            login: jest.fn(),
            register: jest.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: {},
        },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);

    await expect(
      controller.me({
        id: 'user-1',
        email: 'host@teameet.v1',
        accountStatus: 'active',
        onboardingStatus: 'completed',
      }),
    ).resolves.toEqual({
      user: { id: 'user-1', email: 'host@teameet.v1' },
    });
  });

  it('reads the member view of /auth/me only for a request the member-access guard authorized', async () => {
    const me = jest.fn().mockResolvedValue({});
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: { me } },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();
    const controller = moduleRef.get(AuthController);
    const user: V1AuthUser = { id: 'user-1', email: 'member@teameet.v1', accountStatus: 'active', onboardingStatus: 'completed' };

    const plain = { headers: { cookie: 'teameet_member_access=forged' } };
    await controller.me(user, plain as never);
    expect(me).toHaveBeenLastCalledWith('user-1');

    const authorized = { headers: {} };
    setMemberAccessIdentity(authorized, { kind: 'user_id', userId: 'user-1', sessionEpoch: 0 });
    await controller.me(user, authorized as never);
    expect(me).toHaveBeenLastCalledWith('user-1', true);
  });

  it('starts a v1 email login session', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn(),
      completeSocialTerms: jest.fn(),
      completeSocialProfile: jest.fn(),
      login: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: 'user@example.com' },
      }),
      register: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const dto = { email: 'user@example.com', password: 'password123' };

    const response = { status: jest.fn() };
    await expect(controller.login(dto, '203.0.113.9', response)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: 'user@example.com' },
    });
    expect(authService.login).toHaveBeenCalledWith(dto, { ip: '203.0.113.9' });
    expect(response.status).not.toHaveBeenCalled();
  });

  it('mints a signed session for an already-guard-authenticated caller (dev-session)', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn(),
      completeSocialTerms: jest.fn(),
      completeSocialProfile: jest.fn(),
      login: jest.fn(),
      register: jest.fn(),
      devSession: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: 'host@teameet.v1' },
      }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const user = {
      id: 'user-1',
      email: 'host@teameet.v1',
      accountStatus: 'active' as const,
      onboardingStatus: 'completed' as const,
    };

    await expect(controller.devSession(user)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: 'host@teameet.v1' },
    });
    expect(authService.devSession).toHaveBeenCalledWith('user-1', 'host@teameet.v1');
  });

  it('registers a v1 email user session', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn(),
      completeSocialTerms: jest.fn(),
      completeSocialProfile: jest.fn(),
      login: jest.fn(),
      register: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: 'user@example.com' },
      }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const dto = {
      nickname: '민수',
      email: 'user@example.com',
      password: 'password123',
      gender: 'male' as const,
      realName: '김민수',
      phone: '01012345678',
      birthDate: '19900102',
      profileImageUrl: 'data:image/png;base64,profile',
      requiredTermsAccepted: true,
      ageConfirmed: true,
      acceptedTermsDocumentIds: ['11111111-1111-4111-8111-111111111111'],
    };

    await expect(controller.register(dto)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: 'user@example.com' },
    });
    expect(authService.register).toHaveBeenCalledWith(dto);
  });

  it('starts a v1 Kakao login session', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: 'user@example.com' },
      }),
      completeSocialTerms: jest.fn(),
      completeSocialProfile: jest.fn(),
      login: jest.fn(),
      register: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const dto = {
      code: 'kakao-code',
      redirectUri: 'https://teameet.co.kr/callback/kakao',
    };

    await expect(controller.kakaoLogin(dto)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: 'user@example.com' },
    });
    expect(authService.kakaoLogin).toHaveBeenCalledWith(dto);
  });

  it('forwards a native Kakao access token to the service', async () => {
    const authService = {
      kakaoTokenLogin: jest.fn().mockResolvedValue({ session: { userId: 'user-1', userEmail: null } }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const dto = { accessToken: 'native-access-token-value' };

    await expect(controller.kakaoTokenLogin(dto)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: null },
    });
    expect(authService.kakaoTokenLogin).toHaveBeenCalledWith(dto);
  });

  it('completes v1 social terms', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn(),
      completeSocialTerms: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: null },
        next: { route: '/signup/social' },
      }),
      completeSocialProfile: jest.fn(),
      login: jest.fn(),
      register: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const user = {
      id: 'user-1',
      email: null,
      accountStatus: 'active' as const,
      onboardingStatus: 'social_terms_required' as const,
    };
    const dto = {
      requiredTermsAccepted: true,
      ageConfirmed: true,
      acceptedTermsDocumentIds: ['11111111-1111-4111-8111-111111111111'],
    };

    await expect(controller.completeSocialTerms(user, dto)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: null },
      next: { route: '/signup/social' },
    });
    expect(authService.completeSocialTerms).toHaveBeenCalledWith('user-1', dto);
  });

  it('completes a v1 social profile', async () => {
    const authService = {
      me: jest.fn(),
      kakaoLogin: jest.fn(),
      completeSocialTerms: jest.fn(),
      completeSocialProfile: jest.fn().mockResolvedValue({
        session: { userId: 'user-1', userEmail: null },
        next: { route: '/onboarding/sport' },
      }),
      login: jest.fn(),
      register: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: PrismaService, useValue: {} },
        { provide: AppleIdentityService, useValue: appleIdentityDouble() },
        { provide: AccountLinkService, useValue: accountLinkDouble() },
      ],
    }).compile();

    const controller = moduleRef.get(AuthController);
    const user = {
      id: 'user-1',
      email: null,
      accountStatus: 'active' as const,
      onboardingStatus: 'social_profile_required' as const,
    };
    const dto = {
      nickname: '카카오러너',
      gender: 'female' as const,
      realName: '카카오 러너',
      phone: '01087654321',
      birthDate: '19950203',
      profileImageUrl: 'data:image/png;base64,social',
    };

    await expect(controller.completeSocialProfile(user, dto)).resolves.toEqual({
      session: { userId: 'user-1', userEmail: null },
      next: { route: '/onboarding/sport' },
    });
    expect(authService.completeSocialProfile).toHaveBeenCalledWith('user-1', dto);
  });

  describe('GET check-email / check-nickname query validation', () => {
    const buildApp = async () => {
      const authService = {
        checkEmail: jest.fn().mockResolvedValue({ available: true }),
        checkNickname: jest.fn().mockResolvedValue({ available: true }),
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: authService },
          { provide: PrismaService, useValue: {} },
          { provide: AppleIdentityService, useValue: appleIdentityDouble() },
          { provide: AccountLinkService, useValue: accountLinkDouble() },
        ],
      }).compile();
      const app = moduleRef.createNestApplication();
      app.useGlobalPipes(createGlobalValidationPipe());
      await app.init();
      return { app, authService };
    };

    it.each(['/auth/check-email', '/auth/check-email?email='])(
      'rejects %s with 400 before reaching the service',
      async (url) => {
        const { app, authService } = await buildApp();
        const res = await request(app.getHttpServer()).get(url).expect(400);
        expect(res.body.code).toBe('VALIDATION_ERROR');
        expect(authService.checkEmail).not.toHaveBeenCalled();
        await app.close();
      },
    );

    it.each(['/auth/check-nickname', '/auth/check-nickname?nickname='])(
      'rejects %s with 400 before reaching the service',
      async (url) => {
        const { app, authService } = await buildApp();
        const res = await request(app.getHttpServer()).get(url).expect(400);
        expect(res.body.code).toBe('VALIDATION_ERROR');
        expect(authService.checkNickname).not.toHaveBeenCalled();
        await app.close();
      },
    );

    it('forwards the raw query values and returns the service result unchanged', async () => {
      const { app, authService } = await buildApp();
      await request(app.getHttpServer())
        .get('/auth/check-email?email=A%40Example.com')
        .expect(200, { available: true });
      await request(app.getHttpServer())
        .get('/auth/check-nickname?nickname=%EA%B0%80%EB%82%98')
        .expect(200, { available: true });
      expect(authService.checkEmail).toHaveBeenCalledWith('A@Example.com');
      expect(authService.checkNickname).toHaveBeenCalledWith('가나', undefined);
      await app.close();
    });
  });

  describe('login step-up HTTP contract', () => {
    const SESSION_SECRET = 'login-step-up-controller-session-secret-0123456789';
    const savedSecret = process.env.V1_SESSION_SECRET;
    const SESSION = { session: { userId: 'user-1', userEmail: 'user@example.com' } };
    const STEP_UP = {
      stepUp: {
        challengeToken: 'c'.repeat(43),
        maskedEmail: 'us***@example.com',
        expiresAt: '2026-10-21T12:05:00.000Z',
        resendAvailableAt: '2026-10-21T12:00:30.000Z',
      },
    };

    beforeAll(() => {
      process.env.V1_SESSION_SECRET = SESSION_SECRET;
    });
    afterAll(() => {
      if (savedSecret === undefined) delete process.env.V1_SESSION_SECRET;
      else process.env.V1_SESSION_SECRET = savedSecret;
    });

    const buildApp = async () => {
      const authService = {
        login: jest.fn(),
        verifyLoginStepUp: jest.fn().mockResolvedValue(SESSION),
        resendLoginStepUp: jest.fn().mockResolvedValue({
          expiresAt: '2026-10-21T12:05:31.000Z',
          resendAvailableAt: '2026-10-21T12:01:01.000Z',
        }),
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: authService },
          // The session cookie interceptor signs the cookie with the user's epoch.
          { provide: PrismaService, useValue: { v1User: { findUniqueOrThrow: jest.fn().mockResolvedValue({ sessionEpoch: 0 }) } } },
          { provide: AppleIdentityService, useValue: appleIdentityDouble() },
          { provide: AccountLinkService, useValue: accountLinkDouble() },
        ],
      }).compile();
      const app = moduleRef.createNestApplication();
      app.useGlobalPipes(createGlobalValidationPipe());
      await app.init();
      return { app, authService };
    };

    const login = { email: 'user@example.com', password: 'password123' };

    it('keeps a completed login at 201 with the session cookie', async () => {
      const { app, authService } = await buildApp();
      authService.login.mockResolvedValue(SESSION);

      const res = await request(app.getHttpServer()).post('/auth/login').send(login).expect(201);

      expect(String(res.headers['set-cookie'])).toContain('teameet_v1_session=');
      expect(res.body).toEqual(SESSION);
      expect(authService.login).toHaveBeenCalledWith(login, { ip: expect.any(String) });
      await app.close();
    });

    it('answers a step-up challenge with 200 and no session cookie', async () => {
      const { app, authService } = await buildApp();
      authService.login.mockResolvedValue(STEP_UP);

      const res = await request(app.getHttpServer()).post('/auth/login').send(login).expect(200);

      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body).toEqual(STEP_UP);
      await app.close();
    });

    it('verify returns the login session with the cookie, as 200', async () => {
      const { app, authService } = await buildApp();
      const body = { challengeToken: 'c'.repeat(43), code: '123456' };

      const res = await request(app.getHttpServer()).post('/auth/login/step-up/verify').send(body).expect(200);

      expect(String(res.headers['set-cookie'])).toContain('teameet_v1_session=');
      expect(authService.verifyLoginStepUp).toHaveBeenCalledWith(body, { ip: expect.any(String) });
      await app.close();
    });

    it.each([
      { name: 'a 5-digit code', body: { challengeToken: 'c'.repeat(43), code: '12345' } },
      { name: 'a non-numeric code', body: { challengeToken: 'c'.repeat(43), code: '12345a' } },
      { name: 'a missing token', body: { code: '123456' } },
      { name: 'an unknown field', body: { challengeToken: 'c'.repeat(43), code: '123456', userId: 'someone-else' } },
    ])('verify rejects $name with 400 before reaching the service', async ({ body }) => {
      const { app, authService } = await buildApp();

      const res = await request(app.getHttpServer()).post('/auth/login/step-up/verify').send(body).expect(400);

      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(authService.verifyLoginStepUp).not.toHaveBeenCalled();
      await app.close();
    });

    it('resend forwards only the token and returns the service result as 200', async () => {
      const { app, authService } = await buildApp();

      const res = await request(app.getHttpServer())
        .post('/auth/login/step-up/resend')
        .send({ challengeToken: 'c'.repeat(43) })
        .expect(200);

      expect(res.body).toEqual({ expiresAt: '2026-10-21T12:05:31.000Z', resendAvailableAt: '2026-10-21T12:01:01.000Z' });
      expect(authService.resendLoginStepUp).toHaveBeenCalledWith('c'.repeat(43));
      await request(app.getHttpServer()).post('/auth/login/step-up/resend').send({}).expect(400);
      await app.close();
    });
  });
  describe('account link HTTP contract', () => {
    const SESSION_SECRET = 'account-link-controller-session-secret-0123456789';
    const savedSecret = process.env.V1_SESSION_SECRET;
    const KAKAO_BODY = { accessToken: 'native-sdk-token-0123456789' };
    const LINKED = { provider: 'kakao', alreadyLinked: false, mergedPendingAccount: false, authProviders: ['email', 'kakao'] };

    beforeAll(() => {
      process.env.V1_SESSION_SECRET = SESSION_SECRET;
    });
    afterAll(() => {
      if (savedSecret === undefined) delete process.env.V1_SESSION_SECRET;
      else process.env.V1_SESSION_SECRET = savedSecret;
    });

    const cookieIssuedAgo = (seconds: number) =>
      `${V1_SESSION_COOKIE_NAME}=${createV1SessionToken({
        userId: 'user-1',
        sessionEpoch: 0,
        secret: SESSION_SECRET,
        issuedAtMs: Date.now() - seconds * 1_000,
      })}`;

    const buildApp = async (onboardingStatus = 'completed') => {
      const accountLink = {
        linkKakao: jest.fn().mockResolvedValue(LINKED),
        linkApple: jest.fn().mockResolvedValue({ ...LINKED, provider: 'apple' }),
        linkPending: jest.fn().mockResolvedValue(LINKED),
      };
      const prisma = {
        v1User: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'user-1',
            email: 'user@example.com',
            accountStatus: 'active',
            onboardingStatus,
            phoneVerifiedAt: new Date(),
            adminUser: null,
          }),
        },
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: {} },
          { provide: PrismaService, useValue: prisma },
          { provide: ManagedTermsRuntimeService, useValue: { signupCompliance: jest.fn().mockResolvedValue({ compliant: true }) } },
          { provide: AppleIdentityService, useValue: appleIdentityDouble() },
          { provide: AccountLinkService, useValue: accountLink },
        ],
      }).compile();
      const app = moduleRef.createNestApplication();
      app.useGlobalPipes(createGlobalValidationPipe());
      await app.init();
      return { app, accountLink };
    };

    it('hands the signed-in user, the body and the session age to the service and answers 200', async () => {
      const { app, accountLink } = await buildApp();

      const res = await request(app.getHttpServer())
        .post('/auth/link/kakao')
        .set('Cookie', cookieIssuedAgo(40 * 60))
        .send(KAKAO_BODY)
        .expect(200);

      expect(res.body).toEqual(LINKED);
      const [userId, body, age] = accountLink.linkKakao.mock.calls[0];
      expect(userId).toBe('user-1');
      expect(body).toEqual(KAKAO_BODY);
      expect(age).toBeGreaterThanOrEqual(2_400);
      expect(age).toBeLessThan(2_460);
      await app.close();
    });

    it('does the same for Apple, with the Apple login body', async () => {
      const { app, accountLink } = await buildApp();
      const body = { identityToken: 'a'.repeat(40), nonce: 'nonce-0123456789', authorizationCode: 'apple-auth-code' };

      const res = await request(app.getHttpServer()).post('/auth/link/apple').set('Cookie', cookieIssuedAgo(5)).send(body).expect(200);

      expect(res.body).toMatchObject({ provider: 'apple' });
      expect(accountLink.linkApple).toHaveBeenCalledWith('user-1', body, expect.any(Number));
      await app.close();
    });

    it.each([
      { name: 'an empty body', body: {} },
      { name: 'a code without its redirect URI', body: { code: 'auth-code' } },
      { name: 'a field outside the contract', body: { ...KAKAO_BODY, userId: 'someone-else' } },
    ])('rejects $name with 400 before the service', async ({ body }) => {
      const { app, accountLink } = await buildApp();

      await request(app.getHttpServer()).post('/auth/link/kakao').set('Cookie', cookieIssuedAgo(5)).send(body).expect(400);

      expect(accountLink.linkKakao).not.toHaveBeenCalled();
      await app.close();
    });

    it('hands a pending link token and the session age to the service and answers 200', async () => {
      const { app, accountLink } = await buildApp();
      const body = { linkToken: 'l'.repeat(40) };

      const res = await request(app.getHttpServer()).post('/auth/link/pending').set('Cookie', cookieIssuedAgo(40 * 60)).send(body).expect(200);

      expect(res.body).toEqual(LINKED);
      const [userId, dto, age] = accountLink.linkPending.mock.calls[0];
      expect([userId, dto]).toEqual(['user-1', body]);
      expect(age).toBeGreaterThanOrEqual(2_400);
      expect(age).toBeLessThan(2_460);
      await app.close();
    });

    it.each([
      { name: 'no token', body: {} },
      { name: 'a token too short to be one', body: { linkToken: 'short' } },
      { name: 'a field outside the contract', body: { linkToken: 'l'.repeat(40), userId: 'someone-else' } },
    ])('rejects $name for a pending link with 400 before the service', async ({ body }) => {
      const { app, accountLink } = await buildApp();

      await request(app.getHttpServer()).post('/auth/link/pending').set('Cookie', cookieIssuedAgo(5)).send(body).expect(400);

      expect(accountLink.linkPending).not.toHaveBeenCalled();
      await app.close();
    });

    it('needs a session for a pending link too, and keeps an unfinished signup out', async () => {
      const anonymous = await buildApp();
      await request(anonymous.app.getHttpServer()).post('/auth/link/pending').send({ linkToken: 'l'.repeat(40) }).expect(401);
      await anonymous.app.close();

      const pending = await buildApp('social_profile_required');
      const res = await request(pending.app.getHttpServer())
        .post('/auth/link/pending').set('Cookie', cookieIssuedAgo(5)).send({ linkToken: 'l'.repeat(40) }).expect(403);
      expect(res.body.code).toBe('SIGNUP_INCOMPLETE');
      expect(pending.accountLink.linkPending).not.toHaveBeenCalled();
      await pending.app.close();
    });

    it('requires a session', async () => {
      const { app, accountLink } = await buildApp();

      await request(app.getHttpServer()).post('/auth/link/kakao').send(KAKAO_BODY).expect(401);
      await request(app.getHttpServer()).post('/auth/link/apple').send({}).expect(401);

      expect(accountLink.linkKakao).not.toHaveBeenCalled();
      await app.close();
    });

    it.each([
      ['social_terms_required', '/terms?mode=social'],
      ['social_profile_required', '/signup/social'],
    ])('keeps a caller whose signup is %s out with 403 SIGNUP_INCOMPLETE', async (onboardingStatus, route) => {
      const { app, accountLink } = await buildApp(onboardingStatus);

      const res = await request(app.getHttpServer()).post('/auth/link/kakao').set('Cookie', cookieIssuedAgo(5)).send(KAKAO_BODY).expect(403);

      expect(res.body).toMatchObject({ code: 'SIGNUP_INCOMPLETE', details: { next: { route } } });
      expect(accountLink.linkKakao).not.toHaveBeenCalled();
      await app.close();
    });
  });
});
