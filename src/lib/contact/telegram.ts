/**
 * Optional Telegram alert (docs/ARCHITECTURE.md section 5, "Telegram").
 * Plain text only: no parse mode, so nothing needs escaping.
 * Normally a short alert next to the email. When the email fails, the full request instead.
 */
import {
  EVENT_TYPE_LABELS,
  FULFILLMENT_LABELS,
  formatLongDate,
  type EventType,
  type FormType,
  type Fulfillment,
} from './rules';
import { fullName } from './email';
import type { ContactRequest } from './validation';

export const TELEGRAM_MESSAGE_PREVIEW = 200;
/** Telegram refuses longer messages. */
export const TELEGRAM_MAX_LENGTH = 4096;

const TYPE_LABELS: Record<FormType, string> = {
  order: 'Order',
  contact: 'Question',
  event_quote: 'Event quote',
};

export function buildTelegramText(
  request: ContactRequest,
  productName?: string,
  { full = false }: { full?: boolean } = {},
): string {
  const lines = full
    ? [
        `New ${TYPE_LABELS[request.type]} from the website (the email failed: full request below)`,
        fullName(request),
        request.phone,
        request.email,
      ]
    : [`New ${TYPE_LABELS[request.type]} from the website`, fullName(request), request.phone];
  if (request.product) lines.push(`Product: ${productName ?? request.product}`);
  if (request.orderDate) lines.push(`Date: ${formatLongDate(request.orderDate)}`);
  if (request.fulfillment) {
    lines.push(`Pickup or delivery: ${FULFILLMENT_LABELS[request.fulfillment as Fulfillment]}`);
  }
  if (request.eventType) {
    lines.push(`Event type: ${EVENT_TYPE_LABELS[request.eventType as EventType]}`);
  }
  if (full) {
    if (request.eventDate) lines.push(`Event date: ${formatLongDate(request.eventDate)}`);
    if (request.venueCity) lines.push(`Venue city: ${request.venueCity}`);
    lines.push('', request.message);
    const text = lines.join('\n');
    return text.length > TELEGRAM_MAX_LENGTH ? `${text.slice(0, TELEGRAM_MAX_LENGTH - 1)}…` : text;
  }
  const message =
    request.message.length > TELEGRAM_MESSAGE_PREVIEW
      ? `${request.message.slice(0, TELEGRAM_MESSAGE_PREVIEW)}…`
      : request.message;
  lines.push('', message);
  return lines.join('\n');
}

/** Sends the alert. Throws on any failure; the caller only logs it. */
export async function sendTelegram(
  token: string,
  chatId: string,
  text: string,
  fetchFn: typeof fetch,
): Promise<void> {
  const response = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Telegram answered ${response.status}`);
}
