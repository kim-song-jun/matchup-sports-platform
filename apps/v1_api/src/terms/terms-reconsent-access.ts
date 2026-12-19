export function isTermsReconsentRequestAllowed(requestUrl: string) {
  const pathname = requestUrl.split('?')[0]?.replace(/\/+$/, '') ?? '';
  return (
    pathname.endsWith('/auth/me') ||
    pathname.endsWith('/auth/logout') ||
    pathname.endsWith('/terms/current') ||
    pathname.endsWith('/terms/consents') ||
    // Answers "no notice" to a member owing a re-consent; the acknowledge path stays blocked.
    pathname.endsWith('/terms/privacy-notice')
  );
}
