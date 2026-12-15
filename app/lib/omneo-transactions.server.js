// Shared loader for a Shopify customer's Omneo transactions. Used by:
//   - api.omneo-transactions.jsx        (customer account: the customer's own)
//   - api.admin.omneo-transactions.jsx  (admin block: any customer, staff only)
//
// Shopify's native order list only shows Shopify orders; in-store (POS)
// purchases live in Omneo.

import { findOmneoProfile, getOmneoTransactions, omneoShopConfig } from "./omneo.server";

const PAGE_SIZE = 10;
// Omneo may return fewer store transactions per page than requested once
// online ones are filtered out, so fetch wider pages when storeOnly.
const STORE_SCOPE_PAGE_SIZE = 25;

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function systemHandles(transaction) {
  return (transaction.systems || [])
    .map((s) => (typeof s === "string" ? s : s?.handle))
    .filter(Boolean)
    .map((h) => String(h).toLowerCase());
}

// Online = came from a Shopify store (system handle shopify-au etc.) or an
// online location. Everything else is treated as an in-store purchase.
// Verified 2026-12-15 against a real retail profile: POS transactions come
// back with systems [] and location.type "store".
function channelOf(transaction) {
  if (systemHandles(transaction).some((h) => h.startsWith("shopify"))) return "online";
  const locationType = String(transaction.location?.type || "").toLowerCase();
  if (locationType === "online" || locationType === "web" || locationType === "ecommerce") {
    return "online";
  }
  return "store";
}

// product_images is typed as an array in the SDK but an object in the API docs.
function itemImage(item) {
  const images = item.product_images;
  const first = Array.isArray(images) ? images[0] : images && (images.url ? images : Object.values(images)[0]);
  const url = typeof first === "string" ? first : first?.url;
  return url || item.product_variant?.images?.[0]?.url || null;
}

function toTransaction(t, fallbackCurrency) {
  const total = toNumber(t.total) ?? 0;
  const type = String(t.type || "").toLowerCase();
  return {
    id: String(t.id),
    date: t.transacted_at || t.created_at || null,
    total,
    currency: typeof t.currency === "string" && t.currency.length === 3 ? t.currency : fallbackCurrency,
    channel: channelOf(t),
    location: t.location?.name || null,
    receipt: t.receipt_ref || t.order_number || null,
    isReturn: total < 0 || type.includes("return") || type.includes("refund"),
    items: (t.items || [])
      .filter((item) => !item.is_void)
      .map((item) => {
        // Returned lines come back as quantity -1 with a positive unit price,
        // so the line total carries the sign (e.g. exchanges total $0).
        const quantity = toNumber(item.quantity) ?? 1;
        const unitPrice = toNumber(item.price_sell) ?? toNumber(item.price_current);
        const size = item.product_variant?.title;
        return {
          name: item.name || item.product?.title || "",
          size: size && size !== "Default Title" ? size : null,
          quantity,
          isReturn: !!item.is_return || quantity < 0,
          price: unitPrice === null ? null : unitPrice * quantity,
          image: itemImage(item),
        };
      }),
  };
}

// One page of a Shopify customer's Omneo transactions.
//   customerId: numeric Shopify customer id
//   storeOnly:  true = in-store only (online orders already show natively)
// profileId is null when the customer has no linked Omneo profile.
export async function loadCustomerTransactions(shop, customerId, { page = 1, storeOnly = true } = {}) {
  const currency = omneoShopConfig(shop)?.currency ?? "AUD";

  const profile = await findOmneoProfile(shop, customerId);
  if (!profile) return { profileId: null, transactions: [], hasMore: false, page, currency };

  const pageSize = storeOnly ? STORE_SCOPE_PAGE_SIZE : PAGE_SIZE;
  const result = await getOmneoTransactions(profile.id, { page, pageSize });
  const raw = Array.isArray(result?.data) ? result.data : [];
  // Use Omneo's pagination meta if present, else a full page means there may
  // be more.
  const lastPage = toNumber(result?.meta?.last_page);
  const hasMore = lastPage !== null ? page < lastPage : raw.length >= pageSize;

  const transactions = raw
    .filter((t) => !t.is_void)
    .map((t) => toTransaction(t, currency))
    .filter((t) => !storeOnly || t.channel === "store");

  return { profileId: String(profile.id), transactions, hasMore, page, currency };
}
