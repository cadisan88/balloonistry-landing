/**
 * The buy box of a product page (src/components/ProductBuy.astro):
 * - the live price follows the chosen options
 * - "Add to quote list" and "Ask on WhatsApp" always describe the current choice
 *
 * Adding to the list itself is src/scripts/quote.ts, which reads the `data-quote-add` attributes
 * this script keeps up to date before any click (the analytics read the same attributes).
 */
import { buildMessage, buildProductMessage, syncMessage, whatsappLink } from '../lib/channels';
import { FULFILLMENT, type Fulfillment } from '../lib/contact/rules';
import { CONTACT_SENT_EVENT } from './contact-form';
import { formatPrice } from '../lib/price';
import { clampQty, type QuoteOption } from '../lib/quote';

function setup(root: HTMLElement): void {
  const priceText = root.querySelector<HTMLElement>('[data-buy-price]');
  const qtyInput = root.querySelector<HTMLInputElement>('[data-buy-qty]');
  const addButton = root.querySelector<HTMLElement>('[data-quote-add]');
  const ask = root.querySelector<HTMLAnchorElement>('[data-buy-ask]');
  const product = { id: root.dataset.productId ?? '', name: root.dataset.productName ?? '' };
  const copyLinks = document.querySelectorAll<HTMLElement>('[data-product-copy]');
  const basePrice = root.dataset.basePrice ? Number(root.dataset.basePrice) : undefined;
  const inputs = [...root.querySelectorAll<HTMLInputElement>('[data-option-input]')];
  // The order form further down the page: its message follows the choice too
  const orderForm = document.querySelector<HTMLFormElement>(
    '[data-contact-form][data-form-type="order"][data-product] form',
  );
  const field = (name: string) => orderForm?.elements.namedItem(name);
  const messageBox = field('message');
  const dateInput = field('orderDate');
  const fulfillmentSelect = field('fulfillment');
  let formMessage = buildMessage(product);

  const chosenFulfillment = (): Fulfillment | undefined => {
    const value = fulfillmentSelect instanceof HTMLSelectElement ? fulfillmentSelect.value : '';
    return (FULFILLMENT as readonly string[]).includes(value) ? (value as Fulfillment) : undefined;
  };
  const stickyPrices = document.querySelectorAll<HTMLElement>('[data-buy-sticky-price]');

  const chosen = (): QuoteOption[] =>
    inputs
      .filter((input) => input.checked)
      .map((input) => ({
        group: input.dataset.group ?? '',
        choice: input.dataset.choice ?? '',
        price: Number(input.dataset.price ?? 0),
      }));

  const update = () => {
    const options = chosen();
    const qty = clampQty(Number(qtyInput?.value ?? 1));
    const unit =
      basePrice === undefined
        ? undefined
        : basePrice + options.reduce((sum, option) => sum + option.price, 0);

    if (priceText) priceText.textContent = formatPrice(unit);
    for (const copy of stickyPrices) copy.textContent = formatPrice(unit);

    if (addButton) {
      addButton.dataset.qty = String(qty);
      addButton.dataset.options = String(options.length);
      addButton.dataset.quoteOptions = JSON.stringify(options);
      if (unit === undefined) delete addButton.dataset.unitPrice;
      else addButton.dataset.unitPrice = String(unit);
    }

    const message = buildProductMessage(product, {
      options,
      qty,
      date: dateInput instanceof HTMLInputElement ? dateInput.value : undefined,
      fulfillment: chosenFulfillment(),
    });
    if (ask) ask.href = whatsappLink(message);
    // Only the lines the page wrote change; what the visitor typed stays
    if (messageBox instanceof HTMLTextAreaElement) {
      messageBox.value = syncMessage(messageBox.value, formMessage, message);
      formMessage = message;
    }
    // Every product page Instagram button copies the same message as "Ask on WhatsApp"
    for (const link of copyLinks) link.dataset.copyMessage = message;
  };

  for (const input of inputs) input.addEventListener('change', update);
  for (const control of [dateInput, fulfillmentSelect]) {
    if (control instanceof HTMLElement) control.addEventListener('change', update);
  }
  // After a send the form is cleared back to the plain message: write the choice in again
  orderForm?.closest('[data-contact-form]')?.addEventListener(CONTACT_SENT_EVENT, () => {
    formMessage = buildMessage(product);
    update();
  });

  if (qtyInput) {
    qtyInput.addEventListener('input', update);
    // Leaving the field puts a valid number back in it
    qtyInput.addEventListener('change', () => {
      qtyInput.value = String(clampQty(Number(qtyInput.value)));
      update();
    });
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-buy-step]')) {
      button.addEventListener('click', () => {
        qtyInput.value = String(clampQty(Number(qtyInput.value) + Number(button.dataset.buyStep)));
        update();
      });
    }
  }

  update();
}

/**
 * Shows the sticky name and price once the real price has scrolled up behind the header,
 * so the price stays in sight while the customer picks options further down.
 */
function setupSticky(price: HTMLElement, sticky: HTMLElement): void {
  // A scroll check, not an IntersectionObserver: a fast fling or a jump can carry the price
  // from below the screen to above it without ever crossing it, and the observer misses that.
  let queued = false;
  const check = () => {
    queued = false;
    // The sticky `top` is the header height (taller on wide screens)
    const headerHeight = parseFloat(getComputedStyle(sticky).top) || 0;
    sticky.classList.toggle('is-shown', price.getBoundingClientRect().bottom < headerHeight);
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(check);
  };

  check();
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
}

export function initProductOptions(): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-buy]')) setup(root);

  const price = document.querySelector<HTMLElement>('[data-buy-price]');
  const sticky = document.querySelector<HTMLElement>('[data-buy-sticky]');
  if (price && sticky) setupSticky(price, sticky);
}
