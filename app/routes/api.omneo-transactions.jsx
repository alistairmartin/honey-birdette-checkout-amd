import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { omneoConfigured, omneoShopConfig } from "../lib/omneo.server";
import { loadCustomerTransactions } from "../lib/omneo-transactions.server";

// Backs the "omneo-transactions" and "boutique-orders" customer-account UI
// extensions. Shopify's native order list only shows Shopify orders; in-store
// (POS) purchases live in Omneo, so this lists the customer's Omneo
// transactions. Read-only.
//
// Auth: authenticate.public.customerAccount verifies the extension's signed
// session token, so the customer and shop come from the JWT (`sub` / `dest`),
// never from the request. Same pattern as api.honey-club.jsx.
//
// Query: ?page=N (1-based), ?scope=store|all (default store = in-store only,
// since online orders already show in the native list).

function numericCustomerId(sub) {
  return String(sub || "").replace(/[^0-9]/g, "");
}

// authenticate.public.customerAccount handles the CORS preflight and headers.
export const loader = async ({ request }) => {
  const { sessionToken, cors } = await authenticate.public.customerAccount(request);

  const customerId = numericCustomerId(sessionToken?.sub);
  const shop = String(sessionToken?.dest || "").replace(/^https?:\/\//, "");
  if (!customerId || !shop) {
    return cors(json({ error: "Unauthenticated" }, { status: 401 }));
  }
  if (!omneoConfigured()) {
    return cors(json({ error: "Omneo not configured" }, { status: 503 }));
  }

  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const storeOnly = url.searchParams.get("scope") !== "all";

  try {
    const { transactions, hasMore, currency } = await loadCustomerTransactions(shop, customerId, {
      page,
      storeOnly,
    });
    return cors(json({ transactions, hasMore, page, currency }));
  } catch (err) {
    console.error("omneo-transactions read failed", err);
    const currency = omneoShopConfig(shop)?.currency ?? "AUD";
    return cors(json({ error: "Failed to load transactions", currency }, { status: 502 }));
  }
};
