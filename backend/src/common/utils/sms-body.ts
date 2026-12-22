import { withSmsSenderName } from './sms-sender-name'

/** En dash (U+2013) and em dash (U+2014). */
const DASHES = /[\u2013\u2014]/g

/**
 * Replace en and em dashes with a hyphen, so one dash doesn't push the message into UCS-2.
 * NOTE: mirrored in frontend/src/utils/smsSegments.ts.
 */
export function normalizeSmsBody(body: string | undefined): string | undefined {
  return body?.replace(DASHES, '-')
}

/** The SMS body as sent: sender name added, then dashes normalized. */
export function smsBodyAsSent(
  body: string | undefined,
  senderName: string | null,
): string | undefined {
  return normalizeSmsBody(withSmsSenderName(body, senderName))
}
