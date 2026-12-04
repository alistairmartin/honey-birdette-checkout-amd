// Render cron entrypoint: runs the lingerie set parent sync on every region,
// once a day. Same work as the "Apply - sync parents" button in the app.
//
// Runs as a separate Render service, so it talks to the web service over HTTP:
// asks /api/lingerie-set-sync which shops the app is installed on, then drives
// each shop through ~25 second batches (resuming from the returned cursor)
// until that shop reports done. One shop failing does not stop the others, but
// the job exits non-zero so Render marks the run as failed.
//
// Required env: APP_URL, LINGERIE_SET_SYNC_SECRET.
// Optional env: DRY_RUN=true scans and reports without writing anything.

const appUrl = process.env.APP_URL;
const secret = process.env.LINGERIE_SET_SYNC_SECRET;
const apply = process.env.DRY_RUN !== "true";

if (!appUrl || !secret) {
  console.error("Missing env: APP_URL and LINGERIE_SET_SYNC_SECRET are required.");
  process.exit(1);
}

const url = `${appUrl.replace(/\/$/, "")}/api/lingerie-set-sync`;
const RETRY_DELAYS_MS = [10_000, 20_000, 40_000];
const RETRYABLE_STATUS = new Set([502, 503, 504]);
// A shop that never reports done would otherwise loop until Render kills the job.
const MAX_BATCHES_PER_SHOP = 500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// POSTs one request, retrying transient failures (DNS/network errors,
// 502/503/504, e.g. while the web service restarts mid-deploy). Re-sending a
// batch is safe: the sync only writes children whose list is not already right.
async function post(payload) {
  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < RETRY_DELAYS_MS.length;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lingerie-set-sync-secret": secret,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      if (!canRetry) throw err;
      const reason = err?.cause?.code || err?.message || String(err);
      console.warn(
        `[lingerie-set-sync] request failed (${reason}), retrying in ${RETRY_DELAYS_MS[attempt] / 1000}s`,
      );
      await sleep(RETRY_DELAYS_MS[attempt]);
      continue;
    }

    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    if (RETRYABLE_STATUS.has(res.status) && canRetry) {
      console.warn(
        `[lingerie-set-sync] ${res.status}, retrying in ${RETRY_DELAYS_MS[attempt] / 1000}s`,
      );
      await sleep(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    throw new Error(`${res.status} ${text.slice(0, 500)}`);
  }
}

async function syncShop(shop) {
  const totals = { parents: 0, eligible: 0, planned: 0, applied: 0, reordered: 0 };
  const errors = [];
  let cursor = null;

  for (let batch = 1; batch <= MAX_BATCHES_PER_SHOP; batch++) {
    const data = await post({ shop, cursor, apply });
    totals.parents += data.pageParents;
    totals.eligible += data.pageEligible;
    totals.planned += data.pagePlanned;
    totals.applied += data.pageApplied;
    totals.reordered += data.pageReordered;
    errors.push(...(data.errors || []));
    if (data.fatalError) throw new Error(data.fatalError);
    if (data.done) return { totals, errors, batches: batch };
    cursor = data.nextCursor;
  }
  throw new Error(`Not finished after ${MAX_BATCHES_PER_SHOP} batches`);
}

let failed = false;
let shops;
try {
  ({ shops } = await post({}));
} catch (err) {
  console.error("[lingerie-set-sync] could not list shops:", err?.message || err);
  process.exit(1);
}

console.log(
  `[lingerie-set-sync] ${apply ? "syncing" : "dry run on"} ${shops.length} shop(s): ${shops.join(", ")}`,
);

for (const shop of shops) {
  try {
    const { totals, errors, batches } = await syncShop(shop);
    console.log(
      `[lingerie-set-sync] ${shop}: ${totals.parents} parent set(s), ` +
        `${totals.eligible} eligible child reference(s), ${totals.planned} to update ` +
        `(${totals.reordered} re-order only), ${totals.applied} written, ${batches} batch(es)`,
    );
    if (errors.length) {
      failed = true;
      console.error(`[lingerie-set-sync] ${shop}: ${errors.length} write error(s)`);
      for (const e of errors) console.error(`  ${e}`);
    }
  } catch (err) {
    failed = true;
    console.error(`[lingerie-set-sync] ${shop}: FAILED - ${err?.message || err}`);
  }
}

process.exit(failed ? 1 : 0);
