import {describe, expect, it} from 'vitest';
import {cartLinesDiscountsGenerateRun} from './cart_lines_discounts_generate_run';

const GIFT = 'gid://shopify/Product/999'; // the DND kit
const VICTORIANA = 'gid://shopify/Product/111'; // tagged gwp-dnd
const OTHER = 'gid://shopify/Product/222'; // untagged
const GIFTCARD = 'gid://shopify/Product/333';

function line(id: string, productId: string, amount: number, isGiftCard = false) {
  return {
    id,
    quantity: 1,
    cost: {subtotalAmount: {amount: String(amount)}},
    merchandise: {
      id: `gid://shopify/ProductVariant/${id}`,
      product: {id: productId, isGiftCard},
    },
  };
}

function run(lines: any[], config: any, cartExtras: any = {}) {
  const subtotal = lines.reduce((s, l) => s + Number(l.cost.subtotalAmount.amount), 0);
  return cartLinesDiscountsGenerateRun({
    cart: {
      cost: {subtotalAmount: {amount: String(subtotal), currencyCode: 'AUD'}},
      lines,
      deliveryGroups: [],
      ...cartExtras,
    },
    discount: {
      discountClasses: ['PRODUCT'],
      metafield: {value: JSON.stringify({configs: [config]})},
    },
  } as any);
}

const baseConfig = {
  enabled: true,
  trigger_type: 'buy_x_and_min_spend',
  discount_percentage: 100,
  thresholds: {AUD: 250},
  productIds: [GIFT],
  qualifying_product_ids: [VICTORIANA],
  message: 'Free DND kit',
};

const discounted = (r: any) => r.operations[0]?.productDiscountsAdd?.candidates ?? [];

describe('buy_x_and_min_spend', () => {
  it('gives the gift with a tagged product plus $250 of anything', () => {
    const r = run(
      [line('a', VICTORIANA, 60), line('b', OTHER, 190), line('g', GIFT, 50)],
      baseConfig,
    );
    expect(discounted(r)).toHaveLength(1);
    expect(discounted(r)[0].targets[0].cartLine.id).toBe('g');
  });

  it('withholds the gift when the tagged product is missing', () => {
    const r = run([line('b', OTHER, 300), line('g', GIFT, 50)], baseConfig);
    expect(discounted(r)).toHaveLength(0);
  });

  it('withholds the gift when spend is under the threshold', () => {
    const r = run([line('a', VICTORIANA, 249), line('g', GIFT, 50)], baseConfig);
    expect(discounted(r)).toHaveLength(0);
  });

  it("does not let the gift's own value reach the threshold", () => {
    // 210 tagged + 50 gift = 260 gross, but only 210 counts.
    const r = run([line('a', VICTORIANA, 210), line('g', GIFT, 50)], baseConfig);
    expect(discounted(r)).toHaveLength(0);
  });

  it('does not let a gift card reach the threshold', () => {
    const r = run(
      [line('a', VICTORIANA, 60), line('c', GIFTCARD, 200, true), line('g', GIFT, 50)],
      baseConfig,
    );
    expect(discounted(r)).toHaveLength(0);
  });

  it('fails closed when the qualifying list is empty (tag resolution failed)', () => {
    const r = run(
      [line('a', VICTORIANA, 300), line('g', GIFT, 50)],
      {...baseConfig, qualifying_product_ids: []},
    );
    expect(discounted(r)).toHaveLength(0);
  });

  it('does not count the gift line itself as the qualifying "buy X" product', () => {
    // Gift product is also in the qualifying set; only the gift is in the cart.
    const r = run(
      [line('b', OTHER, 300), line('g', GIFT, 50)],
      {...baseConfig, qualifying_product_ids: [VICTORIANA, GIFT]},
    );
    expect(discounted(r)).toHaveLength(0);
  });
});

describe('existing triggers are unchanged', () => {
  it('min_spend without a qualifying list counts the whole cart', () => {
    const {qualifying_product_ids: _omit, ...config} = baseConfig;
    const r = run([line('b', OTHER, 300), line('g', GIFT, 50)], {
      ...config,
      trigger_type: 'min_spend',
    });
    expect(discounted(r)).toHaveLength(1);
  });

  it('buy_x_get_y still applies without a spend gate', () => {
    const r = run([line('v', VICTORIANA, 10), line('g', GIFT, 50)], {
      ...baseConfig,
      trigger_type: 'buy_x_get_y',
      thresholds: {},
    });
    expect(discounted(r)).toHaveLength(1);
  });
});

describe('buy_x_get_y', () => {
  const bxgy = {...baseConfig, trigger_type: 'buy_x_get_y', thresholds: {}};

  it('withholds the discount when the gift is in the cart without the qualifying product', () => {
    expect(run([line('g', GIFT, 50)], bxgy).operations).toHaveLength(0);
    expect(run([line('o', OTHER, 300), line('g', GIFT, 50)], bxgy).operations).toHaveLength(0);
  });

  it('fails closed when the qualifying list is empty', () => {
    const r = run([line('v', VICTORIANA, 10), line('g', GIFT, 50)], {
      ...bxgy,
      qualifying_product_ids: [],
    });
    expect(r.operations).toHaveLength(0);
  });

  it('stays ungated for payloads synced before the gate existed (no key)', () => {
    const {qualifying_product_ids: _omit, ...legacy} = bxgy;
    expect(discounted(run([line('g', GIFT, 50)], legacy))).toHaveLength(1);
  });
});

describe('fixed amount discount type', () => {
  const fixedConfig = {
    enabled: true,
    trigger_type: 'buy_x_get_y',
    discount_type: 'fixed_amount',
    discount_amounts: {AUD: 30, GBP: 20},
    productIds: [GIFT],
    message: 'Sparkle neck chain',
  };

  it('takes the cart-currency amount off one gift unit', () => {
    const result = run([line('1', VICTORIANA, 160), line('2', GIFT, 110)], fixedConfig);
    const candidate = (result.operations[0] as any).productDiscountsAdd.candidates[0];

    expect(candidate.value).toEqual({fixedAmount: {amount: '30.00', appliesToEachItem: false}});
    expect(candidate.targets).toEqual([{cartLine: {id: '2', quantity: 1}}]);
  });

  it('caps the amount at the gift unit price', () => {
    const result = run([line('2', GIFT, 25)], fixedConfig);
    const candidate = (result.operations[0] as any).productDiscountsAdd.candidates[0];

    expect(candidate.value.fixedAmount.amount).toBe('25.00');
  });

  it('gives no discount when the cart currency has no amount', () => {
    const result = run([line('2', GIFT, 110)], {...fixedConfig, discount_amounts: {GBP: 20}});

    expect(result.operations).toEqual([]);
  });
});

describe('min_spend narrowed to qualifying products', () => {
  const narrowed = {...baseConfig, trigger_type: 'min_spend'};

  it('ignores spend on non-qualifying products', () => {
    const r = run([line('b', OTHER, 300), line('g', GIFT, 50)], narrowed);
    expect(r.operations).toHaveLength(0);
  });

  it('applies once qualifying spend reaches the threshold', () => {
    const r = run([line('v', VICTORIANA, 250), line('g', GIFT, 50)], narrowed);
    expect(discounted(r)).toHaveLength(1);
  });

  it('does not count gift cards or the gift itself', () => {
    const r = run(
      [line('v', VICTORIANA, 100), line('c', VICTORIANA, 200, true), line('g', GIFT, 50)],
      narrowed,
    );
    expect(r.operations).toHaveLength(0);
  });
});

describe('subscription', () => {
  const sub = {...baseConfig, trigger_type: 'subscription', thresholds: {}};
  const subscribed = (l: any) => ({...l, sellingPlanAllocation: {sellingPlan: {id: 'sp1'}}});

  it('withholds the discount with no subscription line', () => {
    expect(run([line('o', OTHER, 300), line('g', GIFT, 50)], sub).operations).toHaveLength(0);
  });

  it('does not count a subscription on the gift line itself', () => {
    expect(run([subscribed(line('g', GIFT, 50))], sub).operations).toHaveLength(0);
  });

  it('applies with a subscription line in the cart', () => {
    const r = run([subscribed(line('o', OTHER, 30)), line('g', GIFT, 50)], sub);
    expect(discounted(r)).toHaveLength(1);
  });
});

describe('country restriction', () => {
  const restricted = {
    ...baseConfig,
    trigger_type: 'buy_x_get_y',
    thresholds: {},
    allowed_countries: ['AU', 'NZ'],
  };
  const lines = () => [line('v', VICTORIANA, 10), line('g', GIFT, 50)];
  const shipTo = (countryCode: string) => ({
    deliveryGroups: [{deliveryAddress: {countryCode}}],
  });

  it('applies before a delivery address is known', () => {
    expect(discounted(run(lines(), restricted))).toHaveLength(1);
  });

  it('applies for an allowed country', () => {
    expect(discounted(run(lines(), restricted, shipTo('NZ')))).toHaveLength(1);
  });

  it('withholds the discount for another country', () => {
    expect(run(lines(), restricted, shipTo('US')).operations).toHaveLength(0);
  });
});

describe('one per customer', () => {
  const once = {
    ...baseConfig,
    trigger_type: 'buy_x_get_y',
    thresholds: {},
    redeemed_tag: 'Redeemed_Holiday_Bag',
  };
  const lines = () => [line('v', VICTORIANA, 10), line('g', GIFT, 50)];
  const customer = (value: string) => ({
    buyerIdentity: {customer: {tagsMetafield: {value}}},
  });

  it('applies for a guest or a customer without the tag', () => {
    expect(discounted(run(lines(), once))).toHaveLength(1);
    expect(discounted(run(lines(), once, customer('["vip"]')))).toHaveLength(1);
  });

  it('withholds the discount when the tag is present (JSON list)', () => {
    const r = run(lines(), once, customer('["vip","redeemed_holiday_bag"]'));
    expect(r.operations).toHaveLength(0);
  });

  it('withholds the discount when the tag is present (delimited string)', () => {
    const r = run(lines(), once, customer('vip, redeemed_holiday_bag'));
    expect(r.operations).toHaveLength(0);
  });
});

describe('per_qualifying_item', () => {
  const perItem = {
    enabled: true,
    trigger_type: 'buy_x_get_y',
    discount_percentage: 50,
    productIds: [GIFT],
    qualifying_product_ids: [VICTORIANA],
    per_qualifying_item: true,
  };
  const qty = (l: any, quantity: number) => ({
    ...l,
    quantity,
    cost: {subtotalAmount: {amount: String(Number(l.cost.subtotalAmount.amount) * quantity)}},
  });
  const targets = (r: any) =>
    discounted(r).flatMap((c: any) => c.targets.map((t: any) => t.cartLine));

  it('discounts one gift per qualifying unit', () => {
    const r = run([qty(line('a', VICTORIANA, 60), 5), qty(line('g', GIFT, 50), 5)], perItem);
    expect(targets(r)).toEqual([{id: 'g', quantity: 5}]);
  });

  it('caps the discounted gifts at the number of qualifying units', () => {
    const r = run([qty(line('a', VICTORIANA, 60), 2), qty(line('g', GIFT, 50), 5)], perItem);
    expect(targets(r)).toEqual([{id: 'g', quantity: 2}]);
  });

  it('counts qualifying units across lines and spreads over gift lines', () => {
    const r = run(
      [
        line('a', VICTORIANA, 60),
        qty(line('b', VICTORIANA, 70), 2),
        line('g1', GIFT, 40),
        qty(line('g2', GIFT, 50), 3),
      ],
      perItem,
    );
    expect(targets(r)).toEqual([{id: 'g2', quantity: 3}]);
    const r2 = run(
      [qty(line('a', VICTORIANA, 60), 3), qty(line('g1', GIFT, 40), 2), line('g2', GIFT, 50)],
      perItem,
    );
    expect(targets(r2)).toEqual([
      {id: 'g2', quantity: 1},
      {id: 'g1', quantity: 2},
    ]);
  });

  it('gives nothing without a qualifying product', () => {
    const r = run([line('b', OTHER, 300), qty(line('g', GIFT, 50), 2)], perItem);
    expect(discounted(r)).toHaveLength(0);
  });

  it('stays one per order when the flag is off', () => {
    const r = run(
      [qty(line('a', VICTORIANA, 60), 5), qty(line('g', GIFT, 50), 5)],
      {...perItem, per_qualifying_item: false},
    );
    expect(targets(r)).toEqual([{id: 'g', quantity: 1}]);
  });

  it('takes a fixed amount off each discounted gift', () => {
    const r = run([qty(line('a', VICTORIANA, 60), 3), qty(line('g', GIFT, 50), 3)], {
      ...perItem,
      discount_type: 'fixed_amount',
      discount_amounts: {AUD: 30},
    });
    expect(discounted(r)).toHaveLength(1);
    expect(discounted(r)[0].targets[0].cartLine).toEqual({id: 'g', quantity: 3});
    expect(discounted(r)[0].value.fixedAmount).toEqual({amount: '30.00', appliesToEachItem: true});
  });
});
