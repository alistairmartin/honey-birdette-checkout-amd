// Honey Club tier benefit amounts, per store. Edited in the app admin at
// /app/loyalty/benefits, read by the customer-account "The Honey Club" page
// (extensions/honey-club-page) through /api/loyalty-messages.
//
// Stored as one JSON shop metafield in the app-reserved namespace, next to the
// loyalty messages, so it needs no metafield definition.

import { normalizeBenefits } from "./tierBenefits.shared";

const NAMESPACE = "$app:honey_club";
const KEY = "tier_benefits";

export async function readTierBenefits(admin) {
  const resp = await admin.graphql(
    `#graphql
    query TierBenefits {
      shop {
        id
        currencyCode
        metafield(namespace: "${NAMESPACE}", key: "${KEY}") {
          value
        }
      }
    }`,
  );
  const { data } = await resp.json();
  let parsed = {};
  try {
    parsed = JSON.parse(data?.shop?.metafield?.value || "{}");
  } catch (err) {
    console.error("tier benefits: bad JSON in metafield", err);
  }
  return {
    shopId: data?.shop?.id ?? null,
    currency: data?.shop?.currencyCode ?? "AUD",
    benefits: normalizeBenefits(parsed),
  };
}

export async function writeTierBenefits(admin, shopId, benefits) {
  const resp = await admin.graphql(
    `#graphql
    mutation SetTierBenefits($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors {
          message
        }
      }
    }`,
    {
      variables: {
        metafields: [
          { ownerId: shopId, namespace: NAMESPACE, key: KEY, type: "json", value: JSON.stringify(benefits) },
        ],
      },
    },
  );
  const { data } = await resp.json();
  return (data?.metafieldsSet?.userErrors ?? []).map((e) => e.message);
}
