/**
 * Ordering channels (docs/SPEC.md section 7): pre-filled messages and channel links.
 * The base links come from src/config/site.ts.
 */
import { site } from '../config/site';
import { FULFILLMENT_LABELS, formatLongDate, isValidDate, type Fulfillment } from './contact/rules';
import { clampQty, optionLines, type QuoteOption } from './quote';

/** The lines of the product message that the date and pickup or delivery choices fill. */
const DATE_LINE = 'Date: ';
const FULFILLMENT_LINE = 'Pickup or delivery: ';

export const CHANNELS = ['whatsapp', 'instagram', 'sms', 'phone', 'form'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Where a channel button is shown. Sent with the `order_channel_clicked` event. */
export type ChannelLocation =
  | 'product_panel'
  | 'channel_sheet'
  | 'contact_section'
  | 'footer'
  | 'events'
  | 'category_empty'
  | 'quote_drawer'
  | 'corporate';

export interface ProductRef {
  id: string;
  name: string;
}

/** Full URL of a product page, for the message. */
export function productUrl(productId: string): string {
  return new URL(`/products/${productId}/`, site.url).href;
}

/** The pre-filled message: about a product, or a general question. */
export function buildMessage(product?: ProductRef): string {
  if (!product) return `Hi ${site.name}! I have a question:`;
  return [
    `Hi ${site.name}! I'd like to order the ${product.name} (${productUrl(product.id)}).`,
    DATE_LINE,
    'Colours / theme: ',
    FULFILLMENT_LINE,
  ].join('\n');
}

/** What the visitor has chosen on a product page so far. */
export interface ProductChoice {
  options?: QuoteOption[];
  qty?: number;
  /** Pickup or delivery date, YYYY-MM-DD. */
  date?: string;
  fulfillment?: Fulfillment;
}

/**
 * The product message with the visitor's current choice: the options (one line per group),
 * the quantity above 1, the date and pickup or delivery. Used by "Ask on WhatsApp",
 * the product page Instagram copy and the order form message.
 */
export function buildProductMessage(product: ProductRef, choice: ProductChoice = {}): string {
  const { options = [], qty = 1, date, fulfillment } = choice;
  const lines = optionLines(options);
  const count = clampQty(qty);
  if (count > 1) lines.push(`Quantity: ${count}`);
  // The choice goes right after the first line, then the lines the customer fills in
  const [first = '', ...rest] = buildMessage(product).split('\n');
  const filled = rest.map((line) => {
    if (line === DATE_LINE && date && isValidDate(date)) return `${line}${formatLongDate(date)}`;
    if (line === FULFILLMENT_LINE && fulfillment)
      return `${line}${FULFILLMENT_LABELS[fulfillment]}`;
    return line;
  });
  return [first, ...lines, ...filled].join('\n');
}

/**
 * Moves a message the page wrote (`before`) to its new version (`after`) inside `text`,
 * the message box as the visitor left it. Only the lines that changed between the two
 * versions are replaced, so anything the visitor typed elsewhere stays. When those lines
 * are no longer in the text (the visitor edited them), the text is left as it is.
 */
export function syncMessage(text: string, before: string, after: string): string {
  if (text === before) return after;
  const old = before.split('\n');
  const next = after.split('\n');
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end += 1;
  }
  const removed = old.slice(start, old.length - end);
  const added = next.slice(start, next.length - end);
  if (removed.length === 0 && added.length === 0) return text;

  const lines = text.split('\n');
  let at: number;
  if (removed.length > 0) {
    // Where the old lines sit, together, in the text
    at = lines.findIndex((_, index) =>
      removed.every((line, offset) => lines[index + offset] === line),
    );
  } else {
    // Only new lines: put them after the line that came before them
    const anchor = old[start - 1];
    const index = anchor === undefined ? -1 : lines.indexOf(anchor);
    at = index === -1 ? -1 : index + 1;
  }
  if (at === -1) return text;
  lines.splice(at, removed.length, ...added);
  return lines.join('\n');
}

export function whatsappLink(message: string): string {
  return `${site.channels.whatsapp}?text=${encodeURIComponent(message)}`;
}

/** "?&body=" works on both iPhone and Android. */
export function smsLink(message: string): string {
  return `${site.channels.sms}?&body=${encodeURIComponent(message)}`;
}

export interface ChannelLinks {
  whatsapp: string;
  sms: string;
  phone: string;
  instagram: string;
}

/** WhatsApp and SMS carry the message. Phone and Instagram cannot. */
export function channelLinks(message: string): ChannelLinks {
  return {
    whatsapp: whatsappLink(message),
    sms: smsLink(message),
    phone: site.channels.phone,
    instagram: site.channels.instagram,
  };
}
