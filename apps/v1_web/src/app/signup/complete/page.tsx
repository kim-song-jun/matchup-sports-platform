import type { Metadata } from 'next';
import { SignupCompletePageView } from '@/components/auth/auth-page';
import { getSignupCompleteViewModel } from '@/components/auth/auth.view-model';
import { SignupPhotoNotice } from '@/components/auth/signup-photo-notice';

export const metadata: Metadata = { title: '회원가입 완료' };

export default function SignupCompletePage() {
  return <SignupCompletePageView model={getSignupCompleteViewModel()} notice={<SignupPhotoNotice />} />;
}
