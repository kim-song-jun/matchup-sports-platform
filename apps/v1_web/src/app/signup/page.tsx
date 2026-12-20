import type { Metadata } from 'next';
import { SignupClient } from '@/components/auth/signup-client';

export const metadata: Metadata = { title: '회원가입' };

export default function SignupPage() {
  return <SignupClient />;
}
