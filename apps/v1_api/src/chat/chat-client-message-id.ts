import { BadRequestException } from '@nestjs/common';

/** The sender's id for one send attempt. A header, not a body field: the global ValidationPipe rejects unknown body fields. */
export const CLIENT_MESSAGE_ID_HEADER = 'x-client-message-id';

const CLIENT_MESSAGE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Returns the header value, null when absent, or throws 400 when it is not 1-64 letters, digits or hyphens. */
export function parseClientMessageId(header: string | undefined): string | null {
  if (header === undefined) return null;
  if (!CLIENT_MESSAGE_ID_PATTERN.test(header)) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'X-Client-Message-Id must be 1-64 letters, digits or hyphens',
      details: { field: 'X-Client-Message-Id' },
    });
  }
  return header;
}
