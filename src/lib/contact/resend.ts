/**
 * Sends the owner email through the Resend API (https://resend.com/docs/api-reference/emails/send-email).
 * Used instead of the Email Routing binding when RESEND_API_KEY is set (src/pages/api/contact.ts).
 *
 * Without a verified domain, Resend only sends from onboarding@resend.dev, and only to the
 * address the Resend account was created with: the store inbox, which is all this form needs.
 */
import type { EmailAddressLike } from './email';
import type { OutgoingEmail } from './handler';

export const RESEND_URL = 'https://api.resend.com/emails';

/** "Ana Lee" <ana@example.com>, with nothing in the name that could break the header. */
export function formatAddress(address: EmailAddressLike): string {
  const name = address.name.replace(/[\r\n"\\<>]/g, '').trim();
  return name ? `"${name}" <${address.email}>` : address.email;
}

/** Throws on any failure, with a `code` the handler can log (never the response body). */
export async function sendWithResend(
  apiKey: string,
  email: OutgoingEmail,
  fetchFn: typeof fetch,
): Promise<void> {
  const response = await fetchFn(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: email.from,
      to: [email.to],
      reply_to: formatAddress(email.replyTo),
      subject: email.subject,
      text: email.text,
      html: email.html,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw Object.assign(new Error('Resend refused the email'), {
      code: `resend_${response.status}`,
    });
  }
}
