import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { getDb, schema } from "../db/index.js";
import type { CustomProviderRow } from "../db/schema.js";
import {
  fetchModels,
  forgetModels,
} from "../services/providers/openaiCompatible.js";
import { decryptSecret, encryptSecret } from "../services/secrets.js";
import {
  allUpdateStatuses,
  goBackToBuiltIn,
  isProgramId,
  startUpdate,
  updateStatus,
} from "../services/updates.js";

/**
 * Settings → AI Providers. Keys come in over loopback once and are encrypted
 * immediately; responses only ever say whether a key is set.
 */
export const providersRoute = new Hono();

const serialize = (r: CustomProviderRow) => ({
  id: `custom:${r.id}`,
  name: r.name,
  base_url: r.baseUrl,
  badge: r.badge,
  has_key: !!r.apiKeyEncrypted,
  created_at: r.createdAt.toISOString(),
});

function normaliseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HTTPException(400, { message: "That is not a valid URL" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HTTPException(400, { message: "The URL must start with http:// or https://" });
  }
  return url.toString().replace(/\/+$/, "");
}

/** Anything on this machine keeps material local; everything else is cloud. */
function badgeFor(baseUrl: string): "local" | "cloud" {
  const host = new URL(baseUrl).hostname;
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) || host.endsWith(".local")
    ? "local"
    : "cloud";
}

async function rowById(id: string) {
  const [row] = await getDb()
    .select()
    .from(schema.customProviders)
    .where(eq(schema.customProviders.id, id.replace(/^custom:/, "")));
  if (!row) throw new HTTPException(404, { message: "Provider not found" });
  return row;
}

providersRoute.get("/custom", async (c) => {
  const rows = await getDb().select().from(schema.customProviders);
  return c.json({ providers: rows.map(serialize) });
});

/**
 * Check an endpoint before (or after) saving it. With `id` and no new key, the
 * stored key is used, so the renderer never needs to hold it.
 */
providersRoute.post("/test", async (c) => {
  const body = await c.req.json<{ base_url: string; api_key?: string; id?: string }>();
  const baseUrl = normaliseUrl(body.base_url);
  let key = body.api_key?.trim() || null;
  if (!key && body.id) key = decryptSecret((await rowById(body.id)).apiKeyEncrypted);

  try {
    const models = await fetchModels(baseUrl, key);
    return c.json({
      ok: models.length > 0,
      model_count: models.length,
      sample: models.slice(0, 5).map((m) => m.id),
      error: models.length ? undefined : "Connected, but the endpoint lists no models",
    });
  } catch (err) {
    return c.json({ ok: false, model_count: 0, sample: [], error: (err as Error).message });
  }
});

providersRoute.post("/custom", async (c) => {
  const body = await c.req.json<{ name: string; base_url: string; api_key?: string }>();
  const name = body.name?.trim();
  if (!name) throw new HTTPException(400, { message: "Give the provider a name" });
  const baseUrl = normaliseUrl(body.base_url);

  const [row] = await getDb()
    .insert(schema.customProviders)
    .values({
      id: randomUUID(),
      name,
      baseUrl,
      apiKeyEncrypted: body.api_key?.trim() ? encryptSecret(body.api_key.trim()) : null,
      badge: badgeFor(baseUrl),
    })
    .returning();
  return c.json(serialize(row));
});

providersRoute.patch("/custom/:id", async (c) => {
  const row = await rowById(c.req.param("id"));
  const body = await c.req.json<{ name?: string; base_url?: string; api_key?: string }>();

  const patch: Partial<CustomProviderRow> = {};
  if (body.name?.trim()) patch.name = body.name.trim();
  if (body.base_url) {
    patch.baseUrl = normaliseUrl(body.base_url);
    patch.badge = badgeFor(patch.baseUrl);
  }
  // an omitted key keeps the stored one; an empty string clears it
  if (body.api_key !== undefined) {
    patch.apiKeyEncrypted = body.api_key.trim() ? encryptSecret(body.api_key.trim()) : null;
  }

  const [updated] = await getDb()
    .update(schema.customProviders)
    .set(patch)
    .where(eq(schema.customProviders.id, row.id))
    .returning();
  forgetModels(row.id);
  return c.json(serialize(updated));
});

providersRoute.delete("/custom/:id", async (c) => {
  const row = await rowById(c.req.param("id"));
  await getDb().delete(schema.customProviders).where(eq(schema.customProviders.id, row.id));
  forgetModels(row.id);
  return c.json({ ok: true });
});

// ───────── updating Claude and Codex ─────────

providersRoute.get("/updates", async (c) =>
  c.json({ programs: await allUpdateStatuses() }),
);

function programId(id: string) {
  if (!isProgramId(id)) throw new HTTPException(404, { message: "Unknown program" });
  return id;
}

/** Starts the download and returns; poll `/updates` for progress. */
providersRoute.post("/updates/:id", async (c) => {
  const id = programId(c.req.param("id"));
  startUpdate(id);
  return c.json(await updateStatus(id));
});

/** Go back to the version that came with OpenBook. */
providersRoute.delete("/updates/:id", async (c) => {
  const id = programId(c.req.param("id"));
  try {
    await goBackToBuiltIn(id);
  } catch (err) {
    throw new HTTPException(409, { message: (err as Error).message });
  }
  return c.json(await updateStatus(id));
});
