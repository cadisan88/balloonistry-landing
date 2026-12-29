import { describe, expect, it, vi } from 'vitest';
import type { OutgoingEmail } from '../../src/lib/contact/handler';
import { RESEND_URL, formatAddress, sendWithResend } from '../../src/lib/contact/resend';

const email: OutgoingEmail = {
  from: 'Balloonistry website <onboarding@resend.dev>',
  to: 'balloonistry@outlook.com',
  replyTo: { name: 'Ana Lee', email: 'ana@example.com' },
  subject: '[Website] Order: Hot Air Balloon from Ana Lee',
  text: 'Order from the website.',
  html: '<p>Order from the website.</p>',
};

describe('formatAddress', () => {
  it('puts the name in quotes', () => {
    expect(formatAddress({ name: 'Ana Lee', email: 'ana@example.com' })).toBe(
      '"Ana Lee" <ana@example.com>',
    );
  });

  it('drops characters that could break the header', () => {
    expect(formatAddress({ name: 'Ana "x" <y>\r\nBcc: z', email: 'a@b.co' })).toBe(
      '"Ana x yBcc: z" <a@b.co>',
    );
    expect(formatAddress({ name: '""', email: 'a@b.co' })).toBe('a@b.co');
  });
});

describe('sendWithResend', () => {
  it('posts the email with the key, the store address and the customer as reply-to', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ id: 'abc' }));
    await sendWithResend('re_key', email, fetchFn);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(RESEND_URL);
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer re_key');
    expect(JSON.parse(String(init?.body))).toEqual({
      from: email.from,
      to: ['balloonistry@outlook.com'],
      reply_to: '"Ana Lee" <ana@example.com>',
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  });

  it('throws with the status as the code when Resend refuses', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response('{}', { status: 403 }));
    await expect(sendWithResend('re_key', email, fetchFn)).rejects.toMatchObject({
      code: 'resend_403',
    });
  });
});
