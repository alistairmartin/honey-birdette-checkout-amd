import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { omneoConfigured, omneoManagerProfileUrl } from "../lib/omneo.server";
import { loadCustomerTransactions } from "../lib/omneo-transactions.server";

// Backs the "boutique-orders-admin" admin block on the customer details page:
// lets staff see a customer's in-store (POS) purchases from Omneo without
// leaving Shopify admin. Read-only.
//
// Auth: authenticate.admin verifies the staff member's ID token (sent by the
// extension as a Bearer token), so only logged-in admin users of the shop can
// call this. The shop comes from the session, the customer from the query.
//
// Query: ?customerId=<gid or numeric id>, ?page=N (1-based),
// ?scope=store|all (default store = in-store only).

// authenticate.admin handles the CORS preflight; cors() adds the headers.
export const loader = async ({ request }) => {
  const { session, cors } = await authenticate.admin(request);

  const url = new URL(request.url);
  // Accepts gid://shopify/Customer/123 or 123.
  const customerId = String(url.searchParams.get("customerId") || "")
    .split("/")
    .pop()
    .replace(/[^0-9]/g, "");
  if (!customerId) {
    return cors(json({ error: "Missing customerId" }, { status: 400 }));
  }
  if (!omneoConfigured()) {
    return cors(json({ error: "Omneo not configured" }, { status: 503 }));
  }

  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const storeOnly = url.searchParams.get("scope") !== "all";

  try {
    const result = await loadCustomerTransactions(session.shop, customerId, { page, storeOnly });
    return cors(
      json({
        ...result,
        // Deep link to the profile in Omneo, null when not linked.
        profileUrl: result.profileId ? omneoManagerProfileUrl(result.profileId) : null,
      }),
    );
  } catch (err) {
    console.error("admin omneo-transactions read failed", err);
    return cors(json({ error: "Failed to load transactions" }, { status: 502 }));
  }
};
