export interface AlimtalkRecipientRow {
  readonly phone: string | null;
  readonly phoneVerifiedAt: Date | null;
  readonly accountStatus: string;
  readonly deletedAt: Date | null;
}

/** The verified number an active account receives alimtalk on; null when the account cannot receive any. */
export function alimtalkRecipientPhone(user: AlimtalkRecipientRow): string | null {
  if (user.phone === null || user.phoneVerifiedAt === null) return null;
  if (user.accountStatus !== 'active' || user.deletedAt !== null) return null;
  return user.phone;
}
