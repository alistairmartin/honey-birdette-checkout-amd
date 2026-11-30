import {
  CartInput,
  CartLinesDiscountsGenerateRunResult,
  DiscountClass,
  ProductDiscountSelectionStrategy,
} from '../generated/api';

// One Gift With Purchase offer, as written by the Gift With Purchase admin
// page (app/lib/gwpAppV1.shared.js -> buildFunctionConfigs).
interface OfferConfig {
  enabled?: boolean;
  // "min_spend" | "subscription" | "buy_x_get_y" | "buy_x_and_min_spend".
  // Every trigger is enforced here, not only in the checkout extension: the gift
  // product can reach the cart from its product page or the cart drawer, so the
  // function must never assume the extension vetted the cart.
  trigger_type?: string;
  // "percentage" (default) or "fixed_amount".
  discount_type?: string;
  // Percentage off the gift line. 100 = free gift; 50 = half price, etc.
  discount_percentage?: number;
  // fixed_amount only: amount off the gift per ISO currency code, in that
  // currency (e.g. { AUD: 30, GBP: 20 }). No amount for the cart's currency =
  // no discount in that market.
  discount_amounts?: Record<string, number>;
  // Minimum cart subtotal per ISO currency code (AUD, NZD, USD, CAD, GBP, EUR, AED).
  thresholds?: Record<string, number>;
  // buy_x_get_y / buy_x_and_min_spend: the products that satisfy the "buy X"
  // half of the trigger. The admin resolves the config's `product_tag` (plus any
  // hand-picked products) to Product gids on every sync, because functions can't
  // read product tags from the cart. An empty list fails the gate closed - see
  // the trigger check below.
  // min_spend: present only when the offer narrows its spend to qualifying
  // products; then only those lines count toward the threshold.
  qualifying_product_ids?: string[];
  // ISO country codes the gift ships to. Present only when the offer is
  // restricted; a known delivery country outside the list gets no discount.
  allowed_countries?: string[];
  // one_per_customer only: the customer tag that marks the offer as redeemed.
  redeemed_tag?: string;
  // The gift product. Any variant of this product in the cart is discounted.
  // Kept for backward-compat with older configs; `productIds` is the full set.
  productId?: string | null;
  // All gift products this offer can hand out (the customer-picks-one set). Any
  // variant of any of these in the cart is discounted. Only one is ever present.
  productIds?: string[];
  // Optional explicit variant allow-list (used when only a variant gid is known).
  variantIds?: string[];
  // Discount label shown in checkout/order summaries.
  message?: string;
}

// The discount metafield holds { configs: [...] }. Tolerate a bare array or a
// single object too, so older/hand-edited values still parse.
// Tags from the customer's `custom.tags` metafield, lowercased. Mirrors the
// checkout extension: a JSON array, or a comma/space delimited string.
function parseCustomerTags(raw: string | null | undefined): string[] {
  const value = String(raw ?? '').trim();
  if (!value) return [];
  let list: string[] | null = null;
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) list = parsed.map((v) => String(v));
  } catch {
    list = null;
  }
  return (list ?? value.split(/[\s,]+/))
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);
}

function parseConfigs(raw: string | undefined): OfferConfig[] {
  if (!raw) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return [];
  }
  if (Array.isArray(payload)) return payload as OfferConfig[];
  if (payload && typeof payload === 'object') {
    const configs = (payload as {configs?: unknown}).configs;
    if (Array.isArray(configs)) return configs as OfferConfig[];
    return [payload as OfferConfig];
  }
  return [];
}

export function cartLinesDiscountsGenerateRun(
  input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  const noOps: CartLinesDiscountsGenerateRunResult = {operations: []};

  if (!input.cart.lines.length) {
    return noOps;
  }

  // This is a product-class discount (percentage off the gift line).
  if (!input.discount.discountClasses.includes(DiscountClass.Product)) {
    return noOps;
  }

  const subtotal = input.cart.cost?.subtotalAmount;
  const currencyCode = subtotal?.currencyCode;
  if (!currencyCode) {
    return noOps;
  }
  const cartSubtotal = Number(subtotal.amount);

  // Gift cards must not count toward a min-spend threshold - a shopper shouldn't
  // unlock a free gift by buying a gift card. Subtract gift-card line subtotals
  // from the cart subtotal so this gate matches the checkout extension.
  const giftCardTotal = input.cart.lines.reduce((sum, line) => {
    const merchandise = line.merchandise;
    const isGiftCard =
      'product' in merchandise && Boolean(merchandise.product?.isGiftCard);
    if (!isGiftCard) return sum;
    const amount = Number(line.cost?.subtotalAmount?.amount || 0);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
  const qualifyingSubtotal = Number.isFinite(cartSubtotal)
    ? cartSubtotal - giftCardTotal
    : cartSubtotal;

  const configs = parseConfigs(input.discount?.metafield?.value);
  if (!configs.length) {
    return noOps;
  }

  // Tags of the identified customer (empty for guests), for one_per_customer.
  const customerTags = new Set(
    parseCustomerTags(input.cart.buyerIdentity?.customer?.tagsMetafield?.value),
  );

  // Delivery countries known so far. Empty before an address is entered.
  const deliveryCountries = (input.cart.deliveryGroups ?? [])
    .map((group) => String(group.deliveryAddress?.countryCode || '').toUpperCase())
    .filter(Boolean);

  const candidates: Array<{
    message: string;
    targets: Array<{cartLine: {id: string; quantity?: number}}>;
    value:
      | {percentage: {value: number}}
      | {fixedAmount: {amount: string; appliesToEachItem: boolean}};
  }> = [];

  for (const config of configs) {
    if (config.enabled === false) continue;

    const fixed = config.discount_type === 'fixed_amount';
    const percentage = Number(config.discount_percentage ?? 100);
    const fixedAmount = fixed ? Number(config.discount_amounts?.[currencyCode]) : NaN;
    if (fixed) {
      if (!Number.isFinite(fixedAmount) || fixedAmount <= 0) continue;
    } else if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      continue;
    }

    // Gift products this offer can hand out: the full `productIds` set, falling
    // back to the legacy single `productId` for older configs.
    const productIds = new Set(
      Array.isArray(config.productIds) && config.productIds.length
        ? config.productIds
        : config.productId
          ? [config.productId]
          : [],
    );
    const variantIds = new Set(
      Array.isArray(config.variantIds) ? config.variantIds : [],
    );
    if (productIds.size === 0 && variantIds.size === 0) continue;

    // Every cart line that is one of this offer's gifts.
    const giftLines = input.cart.lines.filter((line) => {
      const merchandise = line.merchandise;
      if (!('id' in merchandise)) return false;
      if (variantIds.has(merchandise.id)) return true;
      return Boolean(
        'product' in merchandise &&
          merchandise.product?.id &&
          productIds.has(merchandise.product.id),
      );
    });
    if (!giftLines.length) continue;
    const giftLineIds = new Set(giftLines.map((line) => line.id));

    const trigger = String(config.trigger_type || 'min_spend');

    // one_per_customer: a customer already carrying the redeemed tag gets no
    // discount. Guests have no tags here; the checkout extension's email lookup
    // remains the only check for them.
    const redeemedTag = String(config.redeemed_tag || '').trim().toLowerCase();
    if (redeemedTag && customerTags.has(redeemedTag)) continue;

    // Country restriction: once a delivery country is known it must be allowed.
    // With no address yet (cart stage) the discount still shows.
    const allowedCountries = Array.isArray(config.allowed_countries)
      ? config.allowed_countries.map((code) => String(code).toUpperCase())
      : [];
    if (
      allowedCountries.length > 0 &&
      deliveryCountries.length > 0 &&
      !deliveryCountries.some((code) => allowedCountries.includes(code))
    ) {
      continue;
    }

    // subscription: the cart must hold a non-gift line bought on a selling plan.
    if (trigger === 'subscription') {
      const hasSubscriptionLine = input.cart.lines.some(
        (line) => !giftLineIds.has(line.id) && Boolean(line.sellingPlanAllocation),
      );
      if (!hasSubscriptionLine) continue;
    }

    // "Buy X" half of buy_x_get_y and buy_x_and_min_spend: the cart must hold at
    // least one non-gift line whose product is in the resolved qualifying set.
    // Without this, a gift added straight from its product page is discounted
    // even though the cart never held the qualifying product. Functions can't
    // read product tags, so the admin resolves the config's `product_tag` to
    // Product gids on every sync. If that resolution produced nothing, the gate
    // can't be checked here - fail closed rather than give the gift away.
    //
    // buy_x_get_y payloads synced before this gate existed carry no
    // `qualifying_product_ids` key at all; those stay ungated until the offer is
    // re-saved in the admin, so deploying the function never switches off a live
    // offer.
    const legacyBuyXGetY =
      trigger === 'buy_x_get_y' && !Array.isArray(config.qualifying_product_ids);
    if (
      (trigger === 'buy_x_and_min_spend' || trigger === 'buy_x_get_y') &&
      !legacyBuyXGetY
    ) {
      const qualifyingIds = new Set(
        Array.isArray(config.qualifying_product_ids)
          ? config.qualifying_product_ids
          : [],
      );
      if (qualifyingIds.size === 0) continue;
      const hasQualifyingLine = input.cart.lines.some((line) => {
        if (giftLineIds.has(line.id)) return false;
        const merchandise = line.merchandise;
        return Boolean(
          'product' in merchandise &&
            merchandise.product?.id &&
            qualifyingIds.has(merchandise.product.id),
        );
      });
      if (!hasQualifyingLine) continue;
    }

    // Spend-gated offers check the per-currency subtotal threshold. If there is
    // no threshold for the buyer's currency, the offer doesn't run in that market.
    if (trigger === 'min_spend' || trigger === 'buy_x_and_min_spend') {
      const threshold = config.thresholds?.[currencyCode];
      if (typeof threshold !== 'number' || threshold <= 0) continue;
      // The gift's own value must NOT help unlock its discount: the customer has
      // to spend the threshold on other products first. Subtract this offer's
      // gift lines from the qualifying subtotal (gift cards are already removed).
      const giftLinesTotal = giftLines.reduce((sum, line) => {
        const amt = Number(line.cost?.subtotalAmount?.amount || 0);
        return sum + (Number.isFinite(amt) ? amt : 0);
      }, 0);
      let eligibleSpend = qualifyingSubtotal - giftLinesTotal;
      // min_spend narrowed to qualifying products: only those lines count.
      if (trigger === 'min_spend' && Array.isArray(config.qualifying_product_ids)) {
        const spendIds = new Set(config.qualifying_product_ids);
        eligibleSpend = input.cart.lines.reduce((sum, line) => {
          if (giftLineIds.has(line.id)) return sum;
          const merchandise = line.merchandise;
          if (!('product' in merchandise) || !merchandise.product?.id) return sum;
          if (merchandise.product.isGiftCard) return sum;
          if (!spendIds.has(merchandise.product.id)) return sum;
          const amt = Number(line.cost?.subtotalAmount?.amount || 0);
          return sum + (Number.isFinite(amt) ? amt : 0);
        }, 0);
      }
      if (!Number.isFinite(eligibleSpend) || eligibleSpend < threshold) continue;
    }

    // Discount only ONE unit of the gift, even if the customer added several
    // (or added more than one gift option). Pick the highest unit-price gift
    // line so they get the best value on the single discounted item.
    let bestLine = giftLines[0];
    let bestUnit = -Infinity;
    for (const line of giftLines) {
      const sub = Number(line.cost?.subtotalAmount?.amount || 0);
      const qty = Number(line.quantity || 1) || 1;
      const unit = sub / qty;
      if (Number.isFinite(unit) && unit > bestUnit) {
        bestUnit = unit;
        bestLine = line;
      }
    }

    if (fixed) {
      // Never take more off than one unit of the gift costs.
      const amount = Number.isFinite(bestUnit) && bestUnit > 0
        ? Math.min(fixedAmount, bestUnit)
        : fixedAmount;
      candidates.push({
        message: config.message || `${amount} off`,
        targets: [{cartLine: {id: bestLine.id, quantity: 1}}],
        // Decimal input: the amount in the cart's currency, as a string.
        value: {fixedAmount: {amount: amount.toFixed(2), appliesToEachItem: false}},
      });
    } else {
      candidates.push({
        message: config.message || `${percentage}% off`,
        targets: [{cartLine: {id: bestLine.id, quantity: 1}}],
        value: {percentage: {value: percentage}},
      });
    }
  }

  if (!candidates.length) {
    return noOps;
  }

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates,
          selectionStrategy: ProductDiscountSelectionStrategy.All,
        },
      },
    ],
  };
}
