// Admin action (popup) on the customer details page: every in-store (POS)
// purchase from Omneo with its items. Opened from the boutique-orders-admin
// block's "View details" button. Preact + Polaris web components (s-*) and the
// global `shopify` object.
//
// The fetch/format helpers mirror boutique-orders-admin/src/BoutiqueOrdersBlock.jsx
// (extensions bundle separately, so they can't share a module).
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

// The target is bound in shopify.extension.toml
// (admin.customer-details.action.render -> this module).
export default async () => {
  render(<BoutiqueOrdersDetails />, document.body);
};

// The AMD Checkout app backend (Render). Same for every store.
const API_URL = "https://honey-birdette-checkout-amd.onrender.com";

function t(key, replacements) {
  return shopify.i18n.translate(key, replacements);
}

function money(amount, currency) {
  return shopify.i18n.formatCurrency(amount, { currency });
}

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

function BoutiqueOrdersDetails() {
  // gid://shopify/Customer/123 of the customer being viewed.
  const customerId = shopify.data?.selected?.[0]?.id;

  // undefined = loading, null = failed, object = loaded first page.
  const [first, setFirst] = useState(undefined);
  const [transactions, setTransactions] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!customerId) {
      setFirst(null);
      return;
    }
    let cancelled = false;
    setFirst(undefined);
    fetchPage(customerId, 1)
      .then((data) => {
        if (cancelled) return;
        setFirst(data);
        setTransactions(data.transactions || []);
        setHasMore(!!data.hasMore);
        setPage(1);
      })
      .catch((e) => {
        console.error("BoutiqueOrdersDetails: failed to load", e);
        if (!cancelled) setFirst(null);
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, attempt]);

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(false);
    try {
      const data = await fetchPage(customerId, page + 1);
      setTransactions((prev) => [...prev, ...(data.transactions || [])]);
      setHasMore(!!data.hasMore);
      setPage(page + 1);
    } catch (e) {
      console.error("BoutiqueOrdersDetails: failed to load more", e);
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  let body;
  if (first === undefined) {
    body = null; // s-admin-action shows its own loading state.
  } else if (first === null) {
    body = (
      <s-stack gap="small-300">
        <s-text color="subdued">{t("loadError")}</s-text>
        <s-stack direction="inline">
          <s-button onClick={() => setAttempt(attempt + 1)}>{t("retry")}</s-button>
        </s-stack>
      </s-stack>
    );
  } else if (!first.profileId) {
    body = <s-text color="subdued">{t("notLinked")}</s-text>;
  } else {
    body = (
      <s-stack gap="large">
        {transactions.length === 0 && !hasMore && <s-text color="subdued">{t("empty")}</s-text>}

        {transactions.map((tx, i) => (
          <s-stack key={tx.id} gap="large">
            {i > 0 && <s-divider />}
            <Transaction tx={tx} />
          </s-stack>
        ))}

        {moreError && <s-text color="subdued">{t("loadMoreError")}</s-text>}

        {hasMore && (
          <s-stack direction="inline">
            <s-button loading={loadingMore} onClick={loadMore}>
              {t("showMore")}
            </s-button>
          </s-stack>
        )}
      </s-stack>
    );
  }

  return (
    <s-admin-action heading={t("heading")} loading={first === undefined}>
      {body}
      <s-button slot="primary-action" onClick={() => shopify.close()}>
        {t("close")}
      </s-button>
      {first?.profileUrl && (
        <s-button slot="secondary-actions" href={first.profileUrl} target="_blank">
          {t("openInOmneo")}
        </s-button>
      )}
    </s-admin-action>
  );
}

// One purchase with every item listed.
function Transaction({ tx }) {
  const details = [tx.location, tx.receipt && t("receipt", { ref: tx.receipt })].filter(Boolean);

  return (
    <s-stack gap="base">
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

      {tx.items.map((item, i) => (
        <s-stack
          key={`${tx.id}-${i}`}
          direction="inline"
          gap="small-300"
          alignItems="center"
          justifyContent="space-between"
        >
          <s-stack direction="inline" gap="small-300" alignItems="center">
            <s-thumbnail src={item.image || ""} alt={item.name} size="small" />
            <s-stack gap="none">
              <s-stack direction="inline" gap="small-300" alignItems="center">
                <s-text>{item.name}</s-text>
                {item.isReturn && <s-badge tone="critical">{t("return")}</s-badge>}
              </s-stack>
              <ItemDetails item={item} />
            </s-stack>
          </s-stack>
          {item.price != null && <s-text>{money(item.price, tx.currency)}</s-text>}
        </s-stack>
      ))}
    </s-stack>
  );
}

// "10 / DD · Qty 2". Returned lines have a negative quantity.
function ItemDetails({ item }) {
  const quantity = Math.abs(item.quantity);
  const parts = [item.size, quantity > 1 && t("quantity", { quantity })].filter(Boolean);
  if (parts.length === 0) return null;
  return <s-text color="subdued">{parts.join(" · ")}</s-text>;
}
