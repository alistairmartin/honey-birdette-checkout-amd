import { json } from "@remix-run/node";
import { authenticate, unauthenticated } from "../shopify.server";
import { readLoyaltyMessages } from "../lib/loyaltyMessages.server";
import { readTierBenefits } from "../lib/tierBenefits.server";
import { resolveBenefits } from "../lib/tierBenefits.shared";

// Backs the loyalty messaging banners on the "honey-club-page" customer-account
// extension. Read-only; messages are edited at /app/loyalty/messaging.
//
// Auth: authenticate.public.customerAccount verifies the extension's signed
// session token, so the shop comes from the JWT (`dest`), never the request.
// Date and audience filtering happen in the extension (customer's local time,
// and it already knows whether they're a member).
//
// Also returns this store's tier benefit amounts (edited at
// /app/loyalty/benefits) with defaults filled in, so the page makes one call.

export const loader = async ({ request }) => {
  const { sessionToken, cors } = await authenticate.public.customerAccount(request);

  const shop = String(sessionToken?.dest || "").replace(/^https?:\/\//, "");
  if (!shop) {
    return cors(json({ error: "Unauthenticated" }, { status: 401 }));
  }

  try {
    const { admin } = await unauthenticated.admin(shop);
    const [{ messages }, benefits] = await Promise.all([
      readLoyaltyMessages(admin),
      readTierBenefits(admin)
        .then(({ benefits, currency }) => resolveBenefits(benefits, currency))
        .catch((err) => {
          // The page falls back to its built-in amounts; keep the banners.
          console.error("tier benefits read failed", err);
          return null;
        }),
    ]);
    return cors(json({ messages, benefits }));
  } catch (err) {
    console.error("loyalty-messages read failed", err);
    return cors(json({ error: "Failed to load loyalty messages" }, { status: 500 }));
  }
};
