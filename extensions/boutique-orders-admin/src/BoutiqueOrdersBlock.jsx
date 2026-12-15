// Admin block on the customer details page: the customer's in-store (POS)
// purchases from Omneo. Preact + Polaris web components (s-*) and the global
// `shopify` object. This is a summary; item-level detail lives in the
// boutique-orders-details popup, opened by the "View details" button.
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

// The target is bound in shopify.extension.toml
// (admin.customer-details.block.render -> this module).
export default async () => {
  render(<BoutiqueOrdersBlock />, document.body);
};

// The AMD Checkout app backend (Render). Same for every store.
const API_URL = "https://honey-birdette-checkout-amd.onrender.com";

function t(key, replacements) {
  return shopify.i18n.translate(key, replacements);
}

function money(amount, currency) {
  return shopify.i18n.formatCurrency(amount, { currency });
}

// "01 Sep 2027", matching the customer-facing Boutique Orders page.
function formatDate(iso) {
  // Omneo sends "2026-12-11 22:55:08"; make it ISO so every engine parses it.
  const date = new Date(String(iso || "").replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return "";
  return shopify.i18n.formatDate(date, { day: "2-digit", month: "short", year: "numeric" });
}

async function fetchPage(customerId, page) {
  // The staff member's ID token; the backend verifies it with authenticate.admin.
  const token = await shopify.auth.idToken();
  const params = new URLSearchParams({ customerId, page: String(page), scope: "store" });
  const resp = await fetch(`${API_URL}/api/admin/omneo-transactions?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error(`GET failed: ${resp.status}`);
  return resp.json();
}

// How many purchases the block lists; the popup shows everything.
const BLOCK_LIMIT = 5;

// Opens the boutique-orders-details admin action (popup) on this customer.
function openDetails() {
  shopify.navigation.navigate("extension://boutique-orders-details");
}

function BoutiqueOrdersBlock() {
  // gid://shopify/Customer/123 of the customer being viewed.
  const customerId = shopify.data?.selected?.[0]?.id;

  // undefined = loading, null = failed, object = loaded.
  const [data, setData] = useState(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!customerId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setData(undefined);
    fetchPage(customerId, 1)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e) => {
        console.error("BoutiqueOrdersBlock: failed to load", e);
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, attempt]);

  let body;
  if (data === undefined) {
    body = <s-spinner />;
  } else if (data === null) {
    body = (
      <s-stack gap="small-300">
        <s-text color="subdued">{t("loadError")}</s-text>
        <s-stack direction="inline">
          <s-button onClick={() => setAttempt(attempt + 1)}>{t("retry")}</s-button>
        </s-stack>
      </s-stack>
    );
  } else if (!data.profileId) {
    body = <s-text color="subdued">{t("notLinked")}</s-text>;
  } else {
    const transactions = data.transactions || [];
    const shown = transactions.slice(0, BLOCK_LIMIT);
    const more = transactions.length > shown.length || !!data.hasMore;

    body = (
      <s-stack gap="base">
        {transactions.length === 0 && !data.hasMore && <s-text color="subdued">{t("empty")}</s-text>}

        {shown.map((tx, i) => (
          <s-stack key={tx.id} gap="base">
            {i > 0 && <s-divider />}
            <Transaction tx={tx} />
          </s-stack>
        ))}

        <s-stack direction="inline" gap="base" alignItems="center">
          {(transactions.length > 0 || data.hasMore) && (
            <s-button onClick={openDetails}>{more ? t("viewAll") : t("viewDetails")}</s-button>
          )}
          {data.profileUrl && (
            <s-link href={data.profileUrl} target="_blank">
              {t("openInOmneo")}
            </s-link>
          )}
        </s-stack>
      </s-stack>
    );
  }

  return <s-admin-block heading={t("heading")}>{body}</s-admin-block>;
}

// One purchase as a summary row: date, total, store, receipt and item count.
// Items themselves are in the popup, since the block has a height cap.
function Transaction({ tx }) {
  const details = [
    tx.location,
    tx.receipt && t("receipt", { ref: tx.receipt }),
    tx.items.length > 0 && t("itemCount", { count: tx.items.length }),
  ].filter(Boolean);

  return (
    <s-stack gap="small-300">
      <s-stack direction="inline" gap="small-300" alignItems="center" justifyContent="space-between">
        <s-stack direction="inline" gap="small-300" alignItems="center">
          <s-text type="strong">{formatDate(tx.date)}</s-text>
          {tx.isReturn && <s-badge tone="critical">{t("return")}</s-badge>}
        </s-stack>
        <s-text type="strong">{money(tx.total, tx.currency)}</s-text>
      </s-stack>

      {details.length > 0 && <s-text color="subdued">{details.join(" · ")}</s-text>}
    </s-stack>
  );
}
