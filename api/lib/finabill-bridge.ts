// ABOUTME: The FinaBill bridge — where this FinaFlow instance stores FinaBill's
// ABOUTME: feedback URL and signing secret, and how it sends signed account
// ABOUTME: events back. Config and the capped delivery log live in app_settings,
// ABOUTME: so the bridge needs no migration and survives restarts.

import crypto from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { appSettings } from "@db/schema";
import { getDb } from "../queries/connection";
import { decryptString, encryptString } from "./crypto";

const CONFIG_KEY = "finabill_bridge_config";
const DELIVERIES_KEY = "finabill_bridge_deliveries";
/** Newest first; the log is an operator aid, not an audit trail. */
const MAX_DELIVERIES = 25;
const TIMEOUT_MS = 10_000;
const DETAIL_MAX = 500;

export const FINABILL_SIGNATURE_HEADER = "x-fina-software-signature";

type StoredConfig = {
  url: string;
  secretEncrypted: string | null;
  enabled: boolean;
};

export type FinabillBridgeConfig = {
  url: string;
  enabled: boolean;
  hasSecret: boolean;
  updatedAt: string | null;
};

export type FinabillDelivery = {
  at: string;
  event: string;
  ok: boolean;
  status: number | null;
  detail: string | null;
};

function parseStored(value: string | null | undefined): StoredConfig {
  if (!value) return { url: "", secretEncrypted: null, enabled: false };
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") throw new Error("shape");
    const row = parsed as Record<string, unknown>;
    return {
      url: typeof row.url === "string" ? row.url : "",
      secretEncrypted:
        typeof row.secretEncrypted === "string" ? row.secretEncrypted : null,
      enabled: row.enabled === true,
    };
  } catch {
    return { url: "", secretEncrypted: null, enabled: false };
  }
}

async function readSetting(key: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(and(eq(appSettings.key, key), sql`${appSettings.businessId} IS NULL`))
    .limit(1);
  return row?.value ?? null;
}

/** app_settings has no unique (businessId, key), so writes are select-then-update. */
async function writeSetting(key: string, value: string): Promise<void> {
  const db = getDb();
  const [existing] = await db
    .select({ id: appSettings.id })
    .from(appSettings)
    .where(and(eq(appSettings.key, key), sql`${appSettings.businessId} IS NULL`))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ value, updatedAt: new Date() })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db.insert(appSettings).values({
      businessId: null,
      key,
      value,
    } as typeof appSettings.$inferInsert);
  }
}

/** What the panel may see. The secret itself never leaves the server. */
export async function getFinabillBridgeConfig(): Promise<FinabillBridgeConfig> {
  const stored = parseStored(await readSetting(CONFIG_KEY));
  return {
    url: stored.url,
    enabled: stored.enabled,
    hasSecret: Boolean(stored.secretEncrypted),
    updatedAt: null,
  };
}

export async function saveFinabillBridgeConfig(input: {
  url: string;
  secret?: string | null;
  enabled?: boolean;
  clearSecret?: boolean;
}): Promise<FinabillBridgeConfig> {
  const url = input.url.trim();
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("Enter the full feedback URL FinaBill shows you");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("The feedback URL must be http or https");
    }
  }

  const current = parseStored(await readSetting(CONFIG_KEY));
  const secret =
    input.secret && input.secret.trim()
      ? input.secret.trim()
      : input.clearSecret
        ? null
        : current.secretEncrypted;

  if (secret && !secret.startsWith("swhsec_")) {
    throw new Error("The signing secret starts with swhsec_");
  }

  const next: StoredConfig = {
    url,
    // Encrypted at rest with APP_SECRET, exactly like stored API keys.
    secretEncrypted: secret
      ? secret === current.secretEncrypted
        ? secret
        : encryptString(secret)
      : null,
    enabled: input.enabled ?? (url.length > 0 && Boolean(secret)),
  };
  await writeSetting(CONFIG_KEY, JSON.stringify(next));
  return {
    url: next.url,
    enabled: next.enabled,
    hasSecret: Boolean(next.secretEncrypted),
    updatedAt: null,
  };
}

export async function listFinabillDeliveries(): Promise<FinabillDelivery[]> {
  const raw = await readSetting(DELIVERIES_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FinabillDelivery[]) : [];
  } catch {
    return [];
  }
}

async function recordDelivery(delivery: FinabillDelivery): Promise<void> {
  try {
    const previous = await listFinabillDeliveries();
    const next = [delivery, ...previous].slice(0, MAX_DELIVERIES);
    await writeSetting(DELIVERIES_KEY, JSON.stringify(next));
  } catch (error) {
    // A failed log write must never turn an accepted send into an error.
    console.error("[finabill-bridge] could not record delivery:", error);
  }
}

export async function clearFinabillDeliveries(): Promise<void> {
  await writeSetting(DELIVERIES_KEY, JSON.stringify([]));
}

function sign(secret: string, body: string, timestamp: number): string {
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(`${timestamp}.${body}`, "utf8");
  return `t=${timestamp},v1=${hmac.digest("hex")}`;
}

/**
 * Sends one signed event to the configured FinaBill feedback URL. Never throws:
 * an account creation must succeed even when FinaBill is unreachable, and the
 * delivery log is where the failure is reported instead.
 */
export async function sendFinabillFeedback(input: {
  event: string;
  data: Record<string, unknown>;
  externalId?: string;
}): Promise<FinabillDelivery> {
  const at = new Date().toISOString();
  const stored = parseStored(await readSetting(CONFIG_KEY));

  const refuse = async (detail: string): Promise<FinabillDelivery> => {
    const delivery: FinabillDelivery = {
      at,
      event: input.event,
      ok: false,
      status: null,
      detail,
    };
    await recordDelivery(delivery);
    return delivery;
  };

  if (!stored.url) return refuse("FinaBill bridge URL is not configured");
  if (!stored.enabled) return refuse("FinaBill bridge is disabled");
  if (!stored.secretEncrypted) return refuse("FinaBill signing secret is missing");

  let secret: string;
  try {
    secret = decryptString(stored.secretEncrypted);
  } catch {
    return refuse("Stored signing secret cannot be decrypted (APP_SECRET?)");
  }

  const body = JSON.stringify({
    id: input.externalId ?? crypto.randomUUID(),
    event: input.event,
    data: input.data,
    timestamp: at,
  });
  const timestamp = Math.floor(Date.now() / 1000);

  let status: number | null = null;
  let detail: string | null = null;
  try {
    const response = await fetch(stored.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        [FINABILL_SIGNATURE_HEADER]: sign(secret, body, timestamp),
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      detail = `FinaBill answered HTTP ${response.status}${text ? `: ${text.slice(0, DETAIL_MAX)}` : ""}`;
    }
  } catch (error) {
    detail =
      error instanceof Error
        ? error.message.slice(0, DETAIL_MAX)
        : "FinaBill could not be reached";
  }

  const delivery: FinabillDelivery = {
    at,
    event: input.event,
    ok: status !== null && status >= 200 && status < 300,
    status,
    detail,
  };
  await recordDelivery(delivery);
  return delivery;
}

/** Sends a harmless test event so an operator can prove the bridge end to end. */
export function testFinabillBridge(): Promise<FinabillDelivery> {
  return sendFinabillFeedback({
    event: "finaflow.bridge.test",
    data: {
      message: "FinaFlow bridge test",
      product: "finaflow",
      at: new Date().toISOString(),
    },
  });
}
