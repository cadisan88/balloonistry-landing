import { describe, expect, it } from 'vitest';
import {
  buildMessage,
  buildProductMessage,
  channelLinks,
  syncMessage,
  productUrl,
  smsLink,
  whatsappLink,
} from '../src/lib/channels';

const product = { id: 'hot-air-balloon', name: 'Hot Air Balloon' };

describe('productUrl', () => {
  it('builds the full URL of the product page', () => {
    expect(productUrl('hot-air-balloon')).toBe(
      'https://www.balloonistry.ca/products/hot-air-balloon/',
    );
  });
});

describe('buildMessage', () => {
  it('builds the product message from the spec', () => {
    expect(buildMessage(product)).toBe(
      "Hi Balloonistry! I'd like to order the Hot Air Balloon " +
        '(https://www.balloonistry.ca/products/hot-air-balloon/).\n' +
        'Date: \n' +
        'Colours / theme: \n' +
        'Pickup or delivery: ',
    );
  });

  it('starts a general message with a question', () => {
    expect(buildMessage()).toBe('Hi Balloonistry! I have a question:');
  });
});

describe('channel links', () => {
  const message = buildMessage(product);

  it('adds the encoded message to WhatsApp', () => {
    const link = whatsappLink(message);
    expect(link.startsWith('https://wa.me/12269786720?text=')).toBe(true);
    expect(decodeURIComponent(link.split('?text=')[1] ?? '')).toBe(message);
  });

  it('encodes new lines, spaces and the apostrophe safely', () => {
    const link = whatsappLink(message);
    expect(link).toContain('%0A');
    expect(link).not.toMatch(/[\s\n]/);
  });

  it('adds the encoded message to SMS with "?&body="', () => {
    const link = smsLink(message);
    expect(link.startsWith('sms:+12269786720?&body=')).toBe(true);
    expect(decodeURIComponent(link.split('?&body=')[1] ?? '')).toBe(message);
  });

  it('keeps phone and Instagram links without a message', () => {
    const links = channelLinks(message);
    expect(links.phone).toBe('tel:+12269786720');
    expect(links.instagram).toBe('https://ig.me/m/theballoonistry');
    expect(links).not.toHaveProperty('messenger');
  });
});

describe('buildProductMessage', () => {
  it('is the plain product message without options', () => {
    expect(buildProductMessage(product)).toBe(buildMessage(product));
  });

  it('adds the chosen options, one line per group', () => {
    const message = buildProductMessage(product, {
      options: [
        { group: 'Flowers', choice: 'Natural fresh flowers', price: 15 },
        { group: 'Add-ons', choice: 'Chocolates', price: 10 },
        { group: 'Add-ons', choice: 'Card', price: 3 },
      ],
    });
    const first =
      "Hi Balloonistry! I'd like to order the Hot Air Balloon " +
      '(https://www.balloonistry.ca/products/hot-air-balloon/).';
    expect(message).toBe(
      `${first}\nFlowers: Natural fresh flowers\nAdd-ons: Chocolates, Card\n` +
        'Date: \nColours / theme: \nPickup or delivery: ',
    );
  });

  it('adds the quantity only above 1, right after the first line, and keeps it in range', () => {
    expect(buildProductMessage(product, { qty: 1 })).not.toContain('Quantity');
    expect(buildProductMessage(product, { qty: 3 }).split('\n')[1]).toBe('Quantity: 3');
    expect(buildProductMessage(product, { qty: 99 })).toContain('\nQuantity: 20\n');
  });

  it('fills the date and pickup or delivery lines', () => {
    const message = buildProductMessage(product, { date: '2027-01-09', fulfillment: 'delivery' });
    expect(message).toContain('\nDate: Saturday, January 9, 2027\n');
    expect(message).toContain('\nPickup or delivery: Delivery');
    expect(buildProductMessage(product, { date: 'soon' })).toContain('\nDate: \n');
  });
});

describe('syncMessage', () => {
  const size = (choice: string) => ({ group: 'Size', choice, price: 0 });
  const small = buildProductMessage(product, { options: [size('S')] });
  const medium = buildProductMessage(product, { options: [size('M')] });

  it('replaces the whole message while the visitor has not touched it', () => {
    expect(syncMessage(small, small, medium)).toBe(medium);
  });

  it('keeps what the visitor typed and changes only the page lines', () => {
    const typed = small.replace('Colours / theme: ', 'Colours / theme: pink and gold');
    const next = syncMessage(typed, small, medium);
    expect(next).toContain('\nSize: M\n');
    expect(next).toContain('Colours / theme: pink and gold');
  });

  it('adds new lines after the line before them', () => {
    const typed = `${small}\nThanks!`;
    const withQty = buildProductMessage(product, { options: [size('S')], qty: 2 });
    expect(syncMessage(typed, small, withQty)).toBe(`${withQty}\nThanks!`);
  });

  it('fills the date line', () => {
    const typed = `${small}\nThanks!`;
    const dated = buildProductMessage(product, { options: [size('S')], date: '2027-01-09' });
    expect(syncMessage(typed, small, dated)).toContain('Date: Saturday, January 9, 2027');
  });

  it('leaves the text alone when the visitor rewrote those lines', () => {
    const typed = small.replace('Size: S', 'Big one please');
    expect(syncMessage(typed, small, medium)).toBe(typed);
  });
});
