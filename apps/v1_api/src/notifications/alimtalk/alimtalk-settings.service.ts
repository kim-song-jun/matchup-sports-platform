import { Injectable } from '@nestjs/common';
import { V1PushEnvironment } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { maskPhoneTail } from '../../verification/sms-event-log.service';
import { resolvePushEnvironment } from '../push-environment';
import { alimtalkRecipientPhone } from './alimtalk-recipient';
import { SolapiAlimtalkSender } from './solapi-alimtalk-sender';

/** The alimtalk block of `GET /me/settings`. With alimtalk off, every field is its neutral value and nothing is queried. */
export interface AlimtalkSettings {
  /** Alimtalk is on for this member: configured, and on the allowlist when one applies. */
  readonly available: boolean;
  /** `010-****-1234`; null unless the member has a verified number on an account that can receive it. */
  readonly maskedPhone: string | null;
  /** A web subscription or a non-revoked app device exists, so a push is attempted before any alimtalk. */
  readonly hasPushDevice: boolean;
}

const OFF: AlimtalkSettings = { available: false, maskedPhone: null, hasPushDevice: false };

@Injectable()
export class AlimtalkSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: SolapiAlimtalkSender,
  ) {}

  async forUser(userId: string): Promise<AlimtalkSettings> {
    if (!this.sender.enabled) return OFF;
    const environment = this.pushEnvironment();
    const [user, subscription, device] = await Promise.all([
      this.prisma.v1User.findUnique({
        where: { id: userId },
        select: { phone: true, phoneVerifiedAt: true, accountStatus: true, deletedAt: true },
      }),
      this.prisma.v1PushSubscription.findFirst({ where: { userId }, select: { id: true } }),
      environment === null
        ? null
        : this.prisma.v1PushDevice.findFirst({ where: { userId, environment, revokedAt: null }, select: { id: true } }),
    ]);
    const phone = user === null ? null : alimtalkRecipientPhone(user);
    return {
      available: phone === null || this.sender.isRecipientAllowed(phone),
      maskedPhone: phone === null ? null : `${phone.replace(/\D/g, '').slice(0, 3)}-****-${maskPhoneTail(phone)}`,
      hasPushDevice: subscription !== null || device !== null,
    };
  }

  /** Without a usable environment the native push services cannot deliver either, so there is no app device to count. */
  private pushEnvironment(): V1PushEnvironment | null {
    try {
      return resolvePushEnvironment();
    } catch {
      return null;
    }
  }
}
