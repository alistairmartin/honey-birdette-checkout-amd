import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useFetcher } from "@remix-run/react";
import { Banner, BlockStack, Button, Card, InlineStack, Layout, Page, Text, TextField } from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { readTierBenefits, writeTierBenefits } from "../lib/tierBenefits.server";
import {
  BENEFIT_FIELDS,
  defaultBenefits,
  normalizeBenefits,
  validateBenefits,
} from "../lib/tierBenefits.shared";

// Tier benefit amounts on the "The Honey Club" customer account page
// (extensions/honey-club-page). Saved to this store's
// $app:honey_club.tier_benefits shop metafield; the page reads them through
// /api/loyalty-messages, so changes show without a deploy. Each store is one
// region, so "per region" = open this page in that region's store.

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const { benefits, currency } = await readTierBenefits(admin);
  return json({ shop: session.shop, currency, benefits, defaults: defaultBenefits(currency) });
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const formData = await request.formData();

  let raw;
  try {
    raw = JSON.parse(String(formData.get("benefits") || "{}"));
  } catch (_e) {
    return json({ ok: false, error: "Couldn't read the amounts." }, { status: 400 });
  }

  const errors = validateBenefits(raw);
  if (errors.length) return json({ ok: false, error: errors.join(" ") }, { status: 400 });
  const benefits = normalizeBenefits(raw);

  const { shopId } = await readTierBenefits(admin);
  if (!shopId) return json({ ok: false, error: "Couldn't load the shop id." }, { status: 500 });

  const userErrors = await writeTierBenefits(admin, shopId, benefits);
  if (userErrors.length) return json({ ok: false, error: userErrors.join("; ") }, { status: 400 });

  return json({ ok: true, benefits });
};

// Form state is strings ("" = use the default); saved state is numbers / null.
function toForm(benefits) {
  return Object.fromEntries(BENEFIT_FIELDS.map(({ key }) => [key, benefits[key] == null ? "" : String(benefits[key])]));
}

export default function LoyaltyBenefitsPage() {
  const { shop, currency, benefits: savedBenefits, defaults } = useLoaderData();
  const fetcher = useFetcher();
  const saving = fetcher.state !== "idle";
  const result = fetcher.data;

  const [form, setForm] = useState(() => toForm(savedBenefits));
  const [saved, setSaved] = useState(() => toForm(savedBenefits));
  const [showSaved, setShowSaved] = useState(false);

  useEffect(() => {
    if (result?.ok && result.benefits) {
      setShowSaved(true);
      setForm(toForm(result.benefits));
      setSaved(toForm(result.benefits));
    }
  }, [result]);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  function money(amount) {
    try {
      return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
    } catch (_e) {
      return `${amount} ${currency}`;
    }
  }
  function save() {
    fetcher.submit({ benefits: JSON.stringify(form) }, { method: "post" });
  }

  return (
    <Page>
      <TitleBar title="Tier benefits" />
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="200">
                <Text as="p" variant="bodyMd">
                  The amounts shown in the tier benefit lists on <b>The Honey Club</b> page in customer
                  accounts on {shop}, in {currency}. Changes show as soon as you save, no deploy needed.
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  Each store has its own amounts: to change another region, open this page in that
                  region's store. Leave a field blank to use the default for this store.
                </Text>
              </BlockStack>
            </Card>

            {result && !result.ok ? <Banner tone="critical">{result.error}</Banner> : null}
            {showSaved && !saving ? (
              <Banner tone="success" onDismiss={() => setShowSaved(false)}>
                Saved. The Honey Club page shows the new amounts on next load.
              </Banner>
            ) : null}

            <Card>
              <BlockStack gap="400">
                {BENEFIT_FIELDS.map(({ key, label, help, preview }) => {
                  const value = form[key].trim();
                  const shown = value !== "" && Number.isFinite(Number(value)) ? Number(value) : defaults[key];
                  return (
                    <TextField
                      key={key}
                      label={label}
                      type="number"
                      min={0}
                      step={1}
                      value={form[key]}
                      onChange={(v) => setForm((prev) => ({ ...prev, [key]: v }))}
                      autoComplete="off"
                      suffix={currency}
                      placeholder={`${defaults[key]} (default)`}
                      helpText={`${help} Customers see: "${preview(money(shown))}"`}
                    />
                  );
                })}
              </BlockStack>
            </Card>

            <InlineStack gap="200">
              <Button variant="primary" onClick={save} loading={saving} disabled={!dirty}>
                Save
              </Button>
              <Button onClick={() => setForm(toForm({}))} disabled={saving}>
                Reset to defaults
              </Button>
            </InlineStack>
          </BlockStack>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
