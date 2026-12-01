// Pure constants + helpers shared between the Gift With Purchase admin route
// (client bundle) and its server module. Kept out of `*.server.js` so Remix can
// include them client-side without tripping the "server-only module" guard.
//
// Two consumers read configs that originate here:
//   - the `gift-with-purchase` checkout extension reads the full config array
//     from a SHOP metafield ($app:gift-with-purchase / configs).
//   - the `gift-with-purchase-discount` Shopify Function reads a slimmed-down
//     array (built by buildFunctionConfigs) from the discount node metafield
//     ($app / function-configuration) and applies the price reduction.

export const SUPPORTED_CURRENCIES = [
  "AUD",
  "NZD",
  "USD",
  "CAD",
  "GBP",
  "EUR",
  "AED",
];

// Per-currency @inContext country used by the checkout extension to price cart
// lines. Kept here so the admin UI and extension agree on the supported set.
export const COUNTRY_BY_CURRENCY = {
  AUD: "AU",
  NZD: "NZ",
  USD: "US",
  CAD: "CA",
  GBP: "GB",
  EUR: "DE",
  AED: "AE",
};

// Sensible starting thresholds for the builder's min-spend fields.
export const DEFAULT_THRESHOLDS = {
  AUD: 250,
  NZD: 270,
  USD: 160,
  CAD: 220,
  GBP: 130,
  EUR: 150,
  AED: 590,
};

// Free gift by default. PWP offers set this lower (e.g. 50 for 50% off).
export const DEFAULT_DISCOUNT_PERCENTAGE = 100;

// How the gift line is discounted.
//   percentage   - `discount_percentage` off the gift (100 = free).
//   fixed_amount - a per-currency amount off the gift (`discount_amounts`, e.g.
//                  { AUD: 30, GBP: 20 }). A currency with no amount gets no
//                  discount, so the offer doesn't run in that market.
export const DISCOUNT_TYPES = [
  { label: "Percentage off", value: "percentage" },
  { label: "Amount off (per currency)", value: "fixed_amount" },
];

export function normalizeDiscountType(value) {
  return value === "fixed_amount" ? "fixed_amount" : "percentage";
}

// { AUD: 30, ... } with only positive numbers kept.
export function discountAmountsFromConfig(config) {
  const out = {};
  const src = config?.discount_amounts && typeof config.discount_amounts === "object"
    ? config.discount_amounts
    : {};
  for (const code of SUPPORTED_CURRENCIES) {
    const n = Number(src[code]);
    if (Number.isFinite(n) && n > 0) out[code] = n;
  }
  return out;
}

// The rules that can unlock a gift.
//   min_spend           - spend N on products carrying `product_tag` (whole cart
//                         when the tag is blank).
//   subscription        - any cart line with a selling plan.
//   buy_x_get_y         - at least one cart line carrying `product_tag`.
//   buy_x_and_min_spend - BOTH: one line carrying `product_tag`, AND N spent
//                         across the whole cart (the tag does not narrow the
//                         spend here, unlike min_spend). Gift cards never count.
export const TRIGGER_TYPES = [
  { label: "Min spend", value: "min_spend" },
  { label: "Subscription", value: "subscription" },
  { label: "Buy X get Y", value: "buy_x_get_y" },
  { label: "Buy X + min spend", value: "buy_x_and_min_spend" },
];

// Triggers whose gift is gated on a per-currency spend threshold.
export function triggerUsesMinSpend(triggerType) {
  const t = String(triggerType || "min_spend");
  return t === "min_spend" || t === "buy_x_and_min_spend";
}

// Hand-picked qualifying ("buy X") products, as numeric product id strings.
// A cart line qualifies when its product is one of these OR carries
// `product_tag` - either method, or both. Saved on the config as
// `buy_x_products: [{ product_id, title }]` (title is display-only).
export function buyXProductIdsFromConfig(config) {
  const list = Array.isArray(config?.buy_x_products) ? config.buy_x_products : [];
  const ids = list
    .map((p) => String((p && typeof p === "object" ? p.product_id : p) ?? "").trim())
    .map((id) => id.match(/(\d+)$/)?.[1] ?? "")
    .filter(Boolean);
  return Array.from(new Set(ids));
}

// Does a min_spend config narrow its spend to qualifying products (a tag and/or
// hand-picked products)? Mirrors the checkout extension's `narrowSpend`.
export function minSpendNarrowsToQualifying(config) {
  if (String(config?.trigger_type || "min_spend") !== "min_spend") return false;
  return (
    Boolean(String(config?.product_tag || "").trim()) ||
    buyXProductIdsFromConfig(config).length > 0
  );
}

// Country names the checkout extension also accepts in `shipping_countries`.
const COUNTRY_NAME_TO_ISO2 = {
  australia: "AU",
  "new zealand": "NZ",
  "united states": "US",
  "united kingdom": "GB",
};

// Resolve a config's `shipping_countries` ("AU,NZ", "Australia", "all", ...) to
// ISO codes for the discount function. Returns [] when the offer is unrestricted
// OR when any token can't be resolved to a code here (the "EU" market token, an
// unmapped country name): a partial list would wrongly withhold the gift, so
// those offers stay gated by the checkout extension only.
export function allowedCountryCodesFromConfig(config) {
  const tokens = String(config?.shipping_countries || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const codes = [];
  for (const raw of tokens) {
    const up = raw.toUpperCase();
    if (up === "ALL") return [];
    if (up === "EU") return [];
    const code = /^[A-Z]{2}$/.test(up) ? up : COUNTRY_NAME_TO_ISO2[raw.toLowerCase()];
    if (!code) return [];
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

// The customer tag that marks a one_per_customer offer as redeemed, or "".
// Same resolution as the checkout extension's normalizeConfig.
export function redeemedTagFromConfig(config) {
  const tag = String(config?.customer_redeemed_tag || "").trim();
  const type = String(
    config?.redemption_type || (tag ? "one_per_customer" : "one_per_order"),
  ).toLowerCase();
  return type === "one_per_customer" ? tag : "";
}

// "One per qualifying item": every qualifying ("buy X") unit in the cart earns
// one discounted gift unit (5 bras = 5 chains). Only the buy-X triggers have a
// qualifying product to count, so any other trigger stays one per order.
export const PER_QUALIFYING_ITEM = "one_per_qualifying_item";
export function triggerSupportsPerQualifyingItem(triggerType) {
  return triggerType === "buy_x_get_y" || triggerType === "buy_x_and_min_spend";
}
export function isPerQualifyingItem(config) {
  return (
    String(config?.redemption_type || "").toLowerCase() === PER_QUALIFYING_ITEM &&
    config?.kind !== "loyalty" &&
    triggerSupportsPerQualifyingItem(String(config?.trigger_type || "min_spend"))
  );
}

// Metafield wiring.
export const SHOP_METAFIELD_NAMESPACE = "$app:gift-with-purchase";
export const SHOP_METAFIELD_KEY = "configs";
// Slim, theme-facing copy of the configs ticked "Show in side cart". A plain
// (non-reserved) namespace so the Online Store theme can read it in Liquid as
// shop.metafields.amd_gwp.cart_offers without knowing this app's numeric id.
// Only public-safe fields go in here (no eligible emails / segment ids).
export const CART_METAFIELD_NAMESPACE = "amd_gwp";
export const CART_METAFIELD_KEY = "cart_offers";
export const FUNCTION_METAFIELD_NAMESPACE = "$app";
export const FUNCTION_METAFIELD_KEY = "function-configuration";

// Accepts a numeric id or a Product gid; returns a Product gid (or null).
export function toProductGid(value) {
  if (value == null || value === "") return null;
  const str = String(value).trim();
  if (str.startsWith("gid://shopify/Product/")) return str;
  if (str.startsWith("gid://shopify/ProductVariant/")) return null; // variant, not a product
  const numeric = str.replace(/[^0-9]/g, "");
  return numeric ? `gid://shopify/Product/${numeric}` : null;
}

// Returns a ProductVariant gid only when the input already is one.
export function toVariantGid(value) {
  if (value == null || value === "") return null;
  const str = String(value).trim();
  return str.startsWith("gid://shopify/ProductVariant/") ? str : null;
}

// Build the per-currency thresholds map from a raw config's min_spend_* fields.
// Only currencies with a positive number are included; the function treats a
// missing currency as "this offer doesn't run in that market".
export function thresholdsFromConfig(config) {
  const out = {};
  for (const code of SUPPORTED_CURRENCIES) {
    const raw = Number(config[`min_spend_${code}`]);
    if (Number.isFinite(raw) && raw > 0) out[code] = raw;
  }
  return out;
}

// Map raw saved configs (the same objects the checkout extension reads) into the
// slim shape the discount function needs. The function only cares about whether
// to discount the gift line and by how much, so it gets the gift product/variant,
// a per-currency threshold map (for min_spend), the trigger type, and the
// percentage, plus the qualifying products, allowed countries and redeemed tag
// it needs to enforce the offer's rules itself.
export function buildFunctionConfigs(rawConfigs) {
  return (Array.isArray(rawConfigs) ? rawConfigs : [])
    .filter((c) => c && typeof c === "object" && c.enabled !== false)
    .map((c) => buildFunctionConfig(c))
    .filter(Boolean);
}

// Collect every gift product/variant a config can hand out: the primary
// `product_id` plus any `gift_options[]` (the customer-picks-one set). Returns
// de-duplicated arrays of Product gids and ProductVariant gids. Only one option
// is ever in the cart at a time (the checkout extension adds the chosen one), so
// the discount function can safely target the whole set.
function collectGiftTargets(c) {
  const rawIds = [];
  if (c.product_id != null && c.product_id !== "") rawIds.push(c.product_id);
  if (Array.isArray(c.gift_options)) {
    for (const opt of c.gift_options) {
      const pid = opt && typeof opt === "object" ? opt.product_id : opt;
      if (pid != null && pid !== "") rawIds.push(pid);
    }
  }
  const productIds = [];
  const variantIds = [];
  for (const raw of rawIds) {
    const pgid = toProductGid(raw);
    if (pgid && !productIds.includes(pgid)) productIds.push(pgid);
    const vgid = toVariantGid(raw);
    if (vgid && !variantIds.includes(vgid)) variantIds.push(vgid);
  }
  return { productIds, variantIds };
}

// Build the slim function-config object for a single raw config, or null when it
// has no gift product/variant to target. Unlike buildFunctionConfigs this does
// NOT filter on `enabled` - in the per-config discount model the enable/disable
// state is carried by activating/deactivating the config's own discount, not by
// omitting it from the metafield.
//
// `qualifyingProductIds` is the config's `product_tag` already resolved to Product
// gids by the caller (see resolveQualifyingProductIds in gwpAppV1.server.js). The
// buy_x_get_y and buy_x_and_min_spend triggers use it for the "buy X" half, and
// a min_spend that narrows its spend uses it to count only qualifying lines: the
// function can't read product tags, so it needs the ids to enforce these itself.
export function buildFunctionConfig(c, qualifyingProductIds = []) {
  if (!c || typeof c !== "object") return null;
  const { productIds, variantIds } = collectGiftTargets(c);
  if (productIds.length === 0 && variantIds.length === 0) return null;
  const pct = Number(c.discount_percentage);
  const trigger_type = String(c.trigger_type || "min_spend");
  const discount_type = normalizeDiscountType(c.discount_type);
  const qualifyingIds = Array.isArray(qualifyingProductIds) ? qualifyingProductIds : [];
  const allowedCountries = allowedCountryCodesFromConfig(c);
  const redeemedTag = redeemedTagFromConfig(c);
  return {
    enabled: true,
    trigger_type,
    discount_type,
    ...(discount_type === "fixed_amount"
      ? { discount_amounts: discountAmountsFromConfig(c) }
      : {}),
    // Buy-X triggers always carry the list (empty = fail closed). A narrowed
    // min_spend carries it only when it resolved to something; without it the
    // function counts the whole cart, as it always has.
    ...(trigger_type === "buy_x_and_min_spend" || trigger_type === "buy_x_get_y"
      ? { qualifying_product_ids: qualifyingIds }
      : minSpendNarrowsToQualifying(c) && qualifyingIds.length > 0
        ? { qualifying_product_ids: qualifyingIds }
        : {}),
    ...(allowedCountries.length ? { allowed_countries: allowedCountries } : {}),
    ...(redeemedTag ? { redeemed_tag: redeemedTag } : {}),
    ...(isPerQualifyingItem(c) ? { per_qualifying_item: true } : {}),
    discount_percentage:
      Number.isFinite(pct) && pct > 0 && pct <= 100
        ? pct
        : DEFAULT_DISCOUNT_PERCENTAGE,
    thresholds: thresholdsFromConfig(c),
    // `productId` kept for backward-compat with older function bundles; `productIds`
    // carries the full set so any chosen gift option gets discounted.
    productId: productIds[0] || null,
    productIds,
    variantIds,
    message: String(c.label || c.admin_title || "Gift with purchase"),
  };
}
