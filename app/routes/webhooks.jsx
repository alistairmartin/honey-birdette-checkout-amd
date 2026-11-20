import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  syncBundleAcrossDiscounts,
  syncBundleIndexToCartTransform,
} from "../lib/lubricantBundle.server";
import {
  MONITORED_TOPICS,
  enqueueWebhookEvent,
  readWebhookHeaders,
  topicKey,
  verifyWebhookHmac,
} from "../lib/webhookMonitor.server";
import { tagGiftRedemptions } from "../lib/loyaltyExclusives.server";

export const action = async ({ request }) => {
  // Observation-only inputs for the webhook monitor, read before the body is
  // consumed.
  const monitorHeaders = readWebhookHeaders(request);
  const rawBody = await request.text();
  const payloadBytes =
    Buffer.byteLength(rawBody) ||
    Number(request.headers.get("content-length")) ||
    0;
  const headerTopic = topicKey(request.headers.get("X-Shopify-Topic"));

  // Fast path for monitor-only topics: check the HMAC here and answer without
  // touching the database. authenticate.webhook loads the shop's session from
  // SQLite, and during a burst (a bulk product edit sends ~70 a second) that
  // read queued behind the monitor's own writes until Shopify gave up at 5
  // seconds. ORDERS_CREATE is excluded because it needs the admin client.
  if (MONITORED_TOPICS.has(headerTopic) && headerTopic !== "ORDERS_CREATE") {
    const valid = verifyWebhookHmac(
      rawBody,
      request.headers.get("X-Shopify-Hmac-Sha256"),
      process.env.SHOPIFY_API_SECRET,
    );
    if (!valid) return new Response(null, { status: 401 });
    enqueueWebhookEvent({
      shop: request.headers.get("X-Shopify-Shop-Domain") || "",
      topic: headerTopic,
      headers: monitorHeaders,
      payloadBytes,
      rawBody,
    });
    return new Response();
  }

  // Everything else goes through the library. The body was read above, so
  // hand it a fresh request carrying the same bytes.
  const { topic, shop, session, admin, payload } = await authenticate.webhook(
    new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: rawBody,
    }),
  );

  // Webhook monitor: record and return, never process. Runs even when the
  // shop has uninstalled (no admin) so the record is complete. The write is
  // queued, not awaited: Shopify fails a delivery that takes over 5 seconds.
  // See WEBHOOK_MONITOR_HANDOFF.md.
  if (MONITORED_TOPICS.has(topic)) {
    enqueueWebhookEvent({
      shop,
      topic,
      headers: monitorHeaders,
      payloadBytes,
      rawBody,
      payload,
    });
    // One-per-customer gifts (GWP and loyalty exclusives): tag the customer with
    // each redeemed gift's tag. Also not awaited, for the same 5-second reason.
    if (topic === "ORDERS_CREATE" && admin) {
      tagGiftRedemptions(admin, shop, payload)
        .then(({ tagged }) => {
          if (tagged.length) console.log(`[gwp-redeemed] ${shop} order ${payload?.name}: tagged ${tagged.join(", ")}`);
        })
        .catch((err) => {
          console.error(`[gwp-redeemed] ${shop} order ${payload?.name} failed:`, err?.message || err);
        });
    }
    throw new Response();
  }

  if (!admin) {
    // The admin context isn't returned if the webhook fired after a shop was uninstalled.
    throw new Response();
  }

  switch (topic) {
    case "APP_UNINSTALLED":
      if (session) {
        await db.session.deleteMany({ where: { shop } });
      }
      break;

    case "METAOBJECTS_UPDATE": {
      const { touched } = await syncBundleAcrossDiscounts(admin, {
        payload,
        deleted: false,
      });
      const cartTransform = await syncBundleIndexToCartTransform(admin);
      console.log(
        `[lubricant_bundle] update ${payload?.id} on ${shop} → ${touched} discount(s) re-synced; cart-transform: ${JSON.stringify(cartTransform)}`,
      );
      break;
    }

    case "METAOBJECTS_DELETE": {
      const { touched } = await syncBundleAcrossDiscounts(admin, {
        payload,
        deleted: true,
      });
      const cartTransform = await syncBundleIndexToCartTransform(admin);
      console.log(
        `[lubricant_bundle] delete ${payload?.id} on ${shop} → ${touched} discount(s) cleaned; cart-transform: ${JSON.stringify(cartTransform)}`,
      );
      break;
    }

    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
    case "SHOP_REDACT":
    default:
      throw new Response("Unhandled webhook topic", { status: 404 });
  }

  throw new Response();
};
