import { json } from "@remix-run/node";
import { useFetcher } from "@remix-run/react";
import { useEffect, useRef, useState } from "react";
import {
  Page,
  Card,
  Button,
  Text,
  BlockStack,
  InlineStack,
  Banner,
  List,
  Box,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { runLingerieSetSyncBatch } from "../lib/lingerieSetSync.server";
import {
  ELIGIBLE_CHILD_TYPES,
  PARENT_HANDLE_ORDER,
  PARENT_PRODUCT_TYPE,
  PARENT_REF_KEY,
  PARENT_REF_NAMESPACE,
  SET_ITEMS_KEY,
  SET_ITEMS_NAMESPACE,
} from "../lib/lingerieSetSync.shared";

export async function action({ request }) {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const apply = form.get("apply") === "true";
  const cursor = form.get("cursor") || null;
  return json(await runLingerieSetSyncBatch({ admin, apply, cursor }));
}

export default function LingerieSetSync() {
  const fetcher = useFetcher();
  const lastData = useRef(null);
  const [running, setRunning] = useState(false);
  const [apply, setApply] = useState(false);
  const [finished, setFinished] = useState(false);
  const [batches, setBatches] = useState(0);
  const [totals, setTotals] = useState({
    parents: 0,
    children: 0,
    eligible: 0,
    planned: 0,
    applied: 0,
    reordered: 0,
  });
  const [errors, setErrors] = useState([]);
  const [fatal, setFatal] = useState(null);

  useEffect(() => {
    if (fetcher.state !== "idle") return;
    const data = fetcher.data;
    if (!data || data === lastData.current) return;
    lastData.current = data;

    setTotals((t) => ({
      parents: t.parents + data.pageParents,
      children: t.children + data.pageChildren,
      eligible: t.eligible + data.pageEligible,
      planned: t.planned + data.pagePlanned,
      applied: t.applied + data.pageApplied,
      reordered: t.reordered + (data.pageReordered || 0),
    }));
    setBatches((b) => b + 1);
    if (data.errors?.length) setErrors((e) => [...e, ...data.errors]);
    if (data.fatalError) setFatal(data.fatalError);

    if (data.done) {
      setRunning(false);
      setFinished(true);
    } else {
      fetcher.submit(
        { apply: String(data.apply), cursor: data.nextCursor },
        { method: "post" },
      );
    }
  }, [fetcher.state, fetcher.data]);

  function start(applyMode) {
    lastData.current = null;
    setRunning(true);
    setFinished(false);
    setApply(applyMode);
    setBatches(0);
    setTotals({
      parents: 0,
      children: 0,
      eligible: 0,
      planned: 0,
      applied: 0,
      reordered: 0,
    });
    setErrors([]);
    setFatal(null);
    fetcher.submit(
      { apply: String(applyMode), cursor: "" },
      { method: "post" },
    );
  }

  return (
    <Page>
      <TitleBar title="Sync lingerie set parents to children" />
      <BlockStack gap="400">
        <Card>
          <BlockStack gap="400">
            <Text as="p" variant="bodyMd">
              Finds every product whose product type is{" "}
              <code>{PARENT_PRODUCT_TYPE}</code>, reads its{" "}
              <code>
                {SET_ITEMS_NAMESPACE}.{SET_ITEMS_KEY}
              </code>{" "}
              metafield, and adds the parent set to each child's{" "}
              <code>
                {PARENT_REF_NAMESPACE}.{PARENT_REF_KEY}
              </code>{" "}
              list. Only children whose product type is one of:{" "}
              {[...ELIGIBLE_CHILD_TYPES].join(", ")} are updated. Existing
              entries are preserved.
            </Text>
            <Text as="p" variant="bodyMd">
              The list is sorted by parent handle so the first entry is the most
              complete set: {PARENT_HANDLE_ORDER.map((h) => `*-${h}`).join(", ")},
              then anything else. Children whose parents are already correct but
              in the wrong order get rewritten.
            </Text>
            <Text as="p" variant="bodyMd" tone="subdued">
              This sync also runs automatically once a day on every region, so
              the buttons below are only needed to push a change through
              straight away.
            </Text>
            <InlineStack gap="300">
              <Button
                onClick={() => start(false)}
                disabled={running}
                loading={running && !apply}
              >
                Dry run
              </Button>
              <Button
                onClick={() => start(true)}
                disabled={running}
                loading={running && apply}
                variant="primary"
              >
                Apply - sync parents
              </Button>
            </InlineStack>
          </BlockStack>
        </Card>

        {(running || finished) && (
          <Card>
            <BlockStack gap="200">
              <Text as="h2" variant="headingMd">
                {running
                  ? apply
                    ? "Syncing..."
                    : "Scanning..."
                  : apply
                    ? "Done"
                    : "Dry run complete"}
              </Text>
              <Text as="p" variant="bodyMd">
                {totals.parents} parent set(s) scanned across {batches}{" "}
                batch(es).
              </Text>
              <Text as="p" variant="bodyMd">
                {totals.children} child reference(s) seen,{" "}
                {totals.eligible} of an eligible product type.
              </Text>
              <Text as="p" variant="bodyMd">
                {totals.planned} child metafield(s) to update, of which{" "}
                {totals.reordered} are re-ordering only
                {apply ? ` - ${totals.applied} written.` : " (dry run - nothing changed)."}
              </Text>
            </BlockStack>
          </Card>
        )}

        {fatal && (
          <Banner tone="critical" title="The run stopped early">
            <Text as="p" variant="bodyMd">
              {fatal}
            </Text>
          </Banner>
        )}

        {errors.length > 0 && (
          <Banner
            tone="warning"
            title={`${errors.length} write(s) reported errors`}
          >
            <Box paddingBlockStart="200">
              <List>
                {errors.map((e, i) => (
                  <List.Item key={i}>{e}</List.Item>
                ))}
              </List>
            </Box>
          </Banner>
        )}
      </BlockStack>
    </Page>
  );
}
