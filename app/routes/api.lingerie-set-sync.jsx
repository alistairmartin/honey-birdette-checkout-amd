import { json } from "@remix-run/node";
import prisma from "../db.server";
import { unauthenticated } from "../shopify.server";
import { runLingerieSetSyncBatch } from "../lib/lingerieSetSync.server";

// Cron-driven lingerie set parent sync across every region the app is
// installed on. Same work as the "Apply - sync parents" button on the
// app.lingerie-set-sync page, called once a day by the Render cron
// `lingerie-set-sync` (scripts/lingerie-set-sync-cron.mjs).
//
// Runs with no admin session, so it is guarded by a shared secret and loads
// each shop's offline session from storage.
//
//   POST {}                       -> { shops: [...] } every installed shop
//   POST { shop, cursor, apply }  -> one ~25 second batch for that shop; the
//                                    caller repeats with nextCursor until done
//
// `apply` defaults to true. Send false for a dry run that writes nothing.
export async function action({ request }) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, { status: 405 });
  }

  const secret = process.env.LINGERIE_SET_SYNC_SECRET;
  if (!secret || request.headers.get("x-lingerie-set-sync-secret") !== secret) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    // no JSON body
  }

  // Offline sessions are one per installed shop, and are deleted on uninstall.
  const installed = (
    await prisma.session.findMany({
      where: { isOnline: false },
      select: { shop: true },
      distinct: ["shop"],
      orderBy: { shop: "asc" },
    })
  ).map((s) => s.shop);

  if (!body.shop) {
    return json({ ok: true, shops: installed });
  }

  if (!installed.includes(body.shop)) {
    return json(
      { ok: false, error: `App is not installed on ${body.shop}` },
      { status: 404 },
    );
  }

  try {
    const { admin } = await unauthenticated.admin(body.shop);
    const result = await runLingerieSetSyncBatch({
      admin,
      apply: body.apply !== false,
      cursor: body.cursor || null,
    });
    return json({ ok: !result.fatalError, shop: body.shop, ...result });
  } catch (err) {
    return json(
      { ok: false, shop: body.shop, error: err?.message || String(err) },
      { status: 500 },
    );
  }
}

// GET is a lightweight "is this wired up" check (no work, no secret leak).
export async function loader() {
  return json({
    ok: true,
    hint: "POST with x-lingerie-set-sync-secret to run the sync.",
  });
}
