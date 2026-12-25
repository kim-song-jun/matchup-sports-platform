export type AuthRoute = 'login' | 'terms' | 'signup';

export type AuthAction = {
  label: string;
  href?: string;
  disabled?: boolean;
  tone?: 'primary' | 'neutral' | 'danger';
  /** 누르면 href 대신, 인증 흐름에 들어오기 전에 가려던 곳이 있으면 그곳으로 간다. */
  resumeDestination?: boolean;
};

export type LoginProvider = {
  label: string;
  href?: string;
  disabled?: boolean;
};

export type LoginViewModel = {
  heroTitle: string;
  heroSub: string;
  emailHref: string;
  guestHref: string;
  signupHref: string;
  providers: LoginProvider[];
};

export type EmailLoginViewModel = {
  backHref: string;
  title: string;
  sub: string;
  fields: Array<{ label: string; placeholder: string; type: 'email' | 'password'; helper?: string; state?: 'default' | 'error' | 'success' }>;
  primary: AuthAction;
  signupHref: string;
  notice?: { title: string; body: string };
};

export type AuthExceptionKind = 'provider-denied' | 'blocked' | 'location-denied';

export type AuthExceptionViewModel = {
  backHref: string;
  badge: string;
  title: string;
  body: string;
  tone: 'orange' | 'red';
  primary: AuthAction;
  secondary?: AuthAction;
};

export type TermsViewModel = {
  backHref: string;
  title: string;
  primary: AuthAction;
};

export type SignupCompleteViewModel = {
  title: string;
  sub: string;
  steps: Array<{ title: string; body: string; done: boolean }>;
  primary: AuthAction;
  secondary?: AuthAction;
};

export type OnboardingStep = 'sport' | 'level' | 'region' | 'confirm';

export type OnboardingOption = {
  label: string;
  meta?: string;
  selected?: boolean;
  disabled?: boolean;
};

export type OnboardingViewModel = {
  step: OnboardingStep;
  stepNo: number;
  totalSteps: number;
  title: string;
  sub: string;
  backHref?: string;
  skipHref?: string;
  options: OnboardingOption[];
  summary?: Array<{ label: string; value: string }>;
  notice?: { title: string; body: string; tone?: 'blue' | 'orange' | 'green' };
  primary: AuthAction;
  secondary?: AuthAction;
};
