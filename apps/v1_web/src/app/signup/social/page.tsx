import type { Metadata } from 'next';
import { SocialSignupClient } from '@/components/auth/social-signup-client';

export const metadata: Metadata = { title: '회원가입' };

export default function SocialSignupPage() {
  return <SocialSignupClient />;
}
