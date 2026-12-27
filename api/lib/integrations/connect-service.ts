import { assertBusinessOperational } from "../account-access";
// ABOUTME: First-party Fina Connect protocol for mutual app pairing (FinaFlow <-> FinaBill).
// ABOUTME: Creates short-lived sessions, exchanges API keys, and upserts sibling connections.
import crypto from "crypto";
import { and, eq, gt, isNull, inArray, sql } from "drizzle-orm";
import { getDb } from "../../queries/connection";
import {
  apiKeys,
  integrationConnections,
  integrationConnectSessions,
  users,
  userBusinesses,
  businesses,
  webhooks,
} from "@db/schema";
import { env } from "../env";
import { encryptString, decryptString } from "../crypto";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../api-key-auth";
import { DEFAULT_CONNECT_SCOPES } from "../api-scopes";

const SESSION_TTL_MS = 10 * 60 * 1000;
const SYSTEM = "finaflow" as const;

// An approval this app gave as partner, waiting for the initiator to complete it.
const AWAITING_COMPLETION = "awaiting_complete";
type ConnectionDb = Pick<ReturnType<typeof getDb>, "select" | "insert" | "update">;

function originOf(url: string): string {
  const parsed = new URL(url);
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.href !== `${parsed.origin}/`) {
    throw new Error("Expected an API origin");
  }
  return parsed.origin;
}

function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

function generatePairingCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i++) out += alphabet[bytes[i]! % alphabet.length];
  return `FINA-${out.slice(0, 4)}-${out.slice(4)}`;
}

function hashCode(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/** Events FinaBill subscribes to via Fina Connect pairing. */
const SIBLING_WEBHOOK_EVENTS = [
  "bill.paid",
  "expense.created",
  "coa.updated",
  "supplier.updated",
];

/**
 * Register (or refresh) the outgoing webhook subscription that delivers
 * FinaFlow events to the paired FinaBill instance. Idempotent by URL.
 */
export async function ensureSiblingWebhookSubscription(
  businessId: number,
  partnerApiUrl: string,
  webhookSecret: string,
  db: ConnectionDb = getDb(),
): Promise<void> {
  const url = `${partnerApiUrl.replace(/\/$/, "")}/api/webhooks/finaflow`;
  const [existing] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(
      and(
        eq(webhooks.businessId, businessId),
        eq(webhooks.url, url),
        isNull(webhooks.deletedAt)
      )
    )
    .limit(1);

  if (existing) {
    await db
      .update(webhooks)
      .set({
        events: SIBLING_WEBHOOK_EVENTS,
        secret: encryptString(webhookSecret),
        isActive: true,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
      .where(eq(webhooks.id, existing.id));
    return;
  }

  await db.insert(webhooks).values({
    businessId,
    name: "FinaBill (Fina Connect)",
    url,
    events: SIBLING_WEBHOOK_EVENTS,
    secret: encryptString(webhookSecret),
    isActive: true,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

async function createInboundApiKey(
  businessId: number,
  name: string,
  scopes: string[]
): Promise<{ id: number; key: string; prefix: string }> {
  const db = getDb();
  const rawKey = generateApiKey();
  const prefix = getKeyPrefix(rawKey);
  const keyHash = await hashApiKey(rawKey, env.bcryptRounds);
  const [row] = await db
    .insert(apiKeys)
    .values({
      businessId,
      name,
      keyHash,
      keyPrefix: prefix,
      scopes,
      isActive: true,
    } as any)
    .returning();
  return { id: row.id, key: rawKey, prefix };
}

export async function upsertSiblingConnection(input: {
  businessId: number;
  targetSystem: string;
  targetUrl: string;
  apiKey: string;
  webhookSecret?: string | null;
  scopes?: string[];
  targetBusinessId?: number | null;
  targetBusinessName?: string | null;
}, db: ConnectionDb = getDb()): Promise<{ id: number }> {
  const now = new Date();
  const [existing] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.businessId, input.businessId),
        eq(integrationConnections.targetSystem, input.targetSystem),
        isNull(integrationConnections.deletedAt)
      )
    )
    .limit(1);

  const authData: Record<string, unknown> = {
    url: input.targetUrl.replace(/\/$/, ""),
    apiKey: encryptString(input.apiKey),
    scopes: input.scopes ?? [...DEFAULT_CONNECT_SCOPES],
  };

  if (existing) {
    const [updated] = await db
      .update(integrationConnections)
      .set({
        authMode: "api_key",
        authData,
        webhookSecret: input.webhookSecret ? encryptString(input.webhookSecret) : existing.webhookSecret,
        isActive: true,
        updatedAt: now,
        deletedAt: null,
        targetBusinessId: input.targetBusinessId ?? existing.targetBusinessId,
        targetBusinessName: input.targetBusinessName ?? existing.targetBusinessName,
      })
      .where(eq(integrationConnections.id, existing.id))
      .returning();
    return { id: updated.id };
  }

  const [created] = await db
    .insert(integrationConnections)
    .values({
      businessId: input.businessId,
      targetSystem: input.targetSystem,
      authMode: "api_key",
      authData,
      webhookSecret: input.webhookSecret ? encryptString(input.webhookSecret) : null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      targetBusinessId: input.targetBusinessId ?? null,
      targetBusinessName: input.targetBusinessName ?? null,
    })
    .returning();
  return { id: created.id };
}

/** Per-partner origin URLs for Fina Connect pairing sessions. */
function partnerUrlsFor(targetSystem: string): { appUrl: string; apiUrl: string } {
  if (targetSystem === "glomish") {
    return {
      appUrl: env.glomishAppUrl.replace(/\/$/, ""),
      apiUrl: env.glomishApiUrl.replace(/\/$/, ""),
    };
  }
  return {
    appUrl: env.finabillAppUrl.replace(/\/$/, ""),
    apiUrl: env.finabillApiUrl.replace(/\/$/, ""),
  };
}

export async function createConnectSession(input: {
  businessId: number;
  userId: number;
  scopes?: string[];
  /** Partner system to pair with ("finabill" default, "glomish" supported). */
  targetSystem?: string;
  /**
   * Session lifetime in minutes (1-1440, default 10). A signup referral needs
   * longer than a browser redirect because the person still has to create an
   * account before approving.
   */
  ttlMinutes?: number;
}) {

  await assertBusinessOperational(input.businessId);
  const db = getDb();
  const targetSystem = input.targetSystem ?? "finabill";
  const pairingCode = generatePairingCode();
  const sessionPublicId = randomToken(18);
  const state = randomToken(24);
  const codeVerifier = randomToken(32);
  const codeChallenge = hashCode(codeVerifier);
  const scopes = input.scopes?.length ? input.scopes : [...DEFAULT_CONNECT_SCOPES];
  const ttlMinutes = Math.min(
    Math.max(input.ttlMinutes ?? SESSION_TTL_MS / 60_000, 1),
    1440
  );
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

  const { appUrl: partnerAppUrl, apiUrl: partnerApiUrl } =
    partnerUrlsFor(targetSystem);
  const initiatorAppUrl = env.appUrl.replace(/\/$/, "");
  const initiatorApiUrl = env.apiUrl.replace(/\/$/, "");

  // Prevent duplicate connections from the same business.
  const [existingConnection] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.businessId, input.businessId),
        eq(integrationConnections.targetSystem, targetSystem),
        isNull(integrationConnections.deletedAt)
      )
    )
    .limit(1);
  if (existingConnection?.isActive) {
    throw new Error(
      `This business is already connected to ${targetSystem}. Disconnect or switch businesses before connecting again.`
    );
  }

  await db.insert(integrationConnectSessions).values({
    sessionPublicId,
    initiatorSystem: SYSTEM,
    partnerSystem: targetSystem,
    initiatorBusinessId: input.businessId,
    partnerBusinessId: null,
    codeHash: hashCode(pairingCode),
    codePrefix: pairingCode.slice(0, 9),
    state,
    codeChallenge,
    redirectUri: `${initiatorAppUrl}/integrations/connect/callback`,
    scopes,
    status: "pending",
    initiatorApiUrl,
    initiatorAppUrl,
    partnerApiUrl,
    partnerAppUrl,
    exchangePayload: { codeVerifier },
    createdByUserId: input.userId,
    expiresAt,
  });

  const authorizeUrl =
    `${partnerAppUrl}/integrations/connect` +
    `?session=${encodeURIComponent(sessionPublicId)}` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(codeChallenge)}` +
    `&initiator_api=${encodeURIComponent(initiatorApiUrl)}` +
    `&initiator_app=${encodeURIComponent(initiatorAppUrl)}` +
    `&initiator_system=${SYSTEM}` +
    `&partner_system=${encodeURIComponent(targetSystem)}`;

  return {
    sessionPublicId,
    pairingCode,
    state,
    codeVerifier,
    authorizeUrl,
    expiresAt,
    partnerAppUrl,
    partnerApiUrl,
    targetSystem,
  };
}

export async function getConnectSessionPublic(sessionPublicId: string) {
  const db = getDb();
  const [session] = await db
    .select()
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.sessionPublicId, sessionPublicId))
    .limit(1);

  if (!session) return null;
  if (!session.initiatorBusinessId) throw new Error("Connect business is missing");
  await assertBusinessOperational(session.initiatorBusinessId);
  let status = session.status;
  if (session.expiresAt.getTime() < Date.now() && status === "pending") {
    await db
      .update(integrationConnectSessions)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(integrationConnectSessions.id, session.id));
    status = "expired";
  }

  return {
    sessionPublicId: session.sessionPublicId,
    initiatorSystem: session.initiatorSystem,
    partnerSystem: session.partnerSystem,
    status,
    scopes: session.scopes,
    expiresAt: session.expiresAt,
    initiatorApiUrl: session.initiatorApiUrl,
    initiatorAppUrl: session.initiatorAppUrl,
    partnerApiUrl: session.partnerApiUrl,
    partnerAppUrl: session.partnerAppUrl,
    codeChallenge: session.codeChallenge,
  };
}

/**
 * Full session shape INCLUDING `state` — only for callers that have proven
 * possession of the pairing code. The public session-id lookup must not leak
 * it (partner-approve authenticates with sessionPublicId + state, so exposing
 * state by id alone would collapse pairing security to the session id).
 */
export async function getConnectSessionWithState(sessionPublicId: string) {
  const session = await getConnectSessionPublic(sessionPublicId);
  if (!session) return null;
  const db = getDb();
  const [row] = await db
    .select({ state: integrationConnectSessions.state })
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.sessionPublicId, sessionPublicId))
    .limit(1);
  return { ...session, state: row?.state ?? null };
}

export async function getConnectSessionStatus(sessionPublicId: string, businessId: number) {
  const db = getDb();
  const [session] = await db
    .select()
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.sessionPublicId, sessionPublicId))
    .limit(1);
  if (!session) return null;
  if (session.initiatorBusinessId !== businessId) return null;
  return {
    sessionPublicId: session.sessionPublicId,
    status: session.status,
    expiresAt: session.expiresAt,
    partnerBusinessId: session.partnerBusinessId,
  };
}

export async function partnerApproveSession(input: {
  sessionPublicId: string;
  state: string;
  partnerBusinessId: number;
  partnerBusinessName?: string | null;
  partnerApiUrl: string;
  partnerAppUrl: string;
  partnerApiKey: string;
  webhookSecret: string;
  scopes?: string[];
  approvedByUserId?: number;
  /**
   * Complete the initiator side in this request instead of waiting for the
   * browser callback. The signup referral flow has no initiator tab to return
   * to, so it asks for this.
   */
  autoComplete?: boolean;
}) {
  const db = getDb();
  const [session] = await db
    .select()
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.sessionPublicId, input.sessionPublicId))
    .limit(1);

  if (!session) throw new Error("Connect session not found");
  if (session.status !== "pending") throw new Error(`Session is ${session.status}`);
  if (session.expiresAt.getTime() < Date.now()) {
    await db
      .update(integrationConnectSessions)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(integrationConnectSessions.id, session.id));
    throw new Error("Connect session expired");
  }
  if (session.state !== input.state) throw new Error("Invalid connect state");
  if (!session.initiatorBusinessId) throw new Error("Connect business is missing");
  await assertBusinessOperational(session.initiatorBusinessId);

  const authCode = randomToken(24);
  const existingPayload =
    session.exchangePayload && typeof session.exchangePayload === "object"
      ? (session.exchangePayload as Record<string, unknown>)
      : {};

  // Prefer the partner URL we already know (env/session) over a frontend origin the partner may mis-report.
  const resolvedPartnerApiUrl = (
    session.partnerApiUrl ||
    env.finabillApiUrl ||
    input.partnerApiUrl
  ).replace(/\/$/, "");
  const resolvedPartnerAppUrl = (
    session.partnerAppUrl ||
    env.finabillAppUrl ||
    input.partnerAppUrl
  ).replace(/\/$/, "");

  await db
    .update(integrationConnectSessions)
    .set({
      status: "approved",
      partnerBusinessId: input.partnerBusinessId,
      partnerApiUrl: resolvedPartnerApiUrl,
      partnerAppUrl: resolvedPartnerAppUrl,
      approvedByUserId: input.approvedByUserId ?? null,
      codeHash: hashCode(authCode),
      codePrefix: authCode.slice(0, 8),
      exchangePayload: {
        ...existingPayload,
        partnerApiKey: encryptString(input.partnerApiKey),
        webhookSecret: encryptString(input.webhookSecret),
        partnerScopes: input.scopes ?? session.scopes ?? [...DEFAULT_CONNECT_SCOPES],
        reportedPartnerApiUrl: input.partnerApiUrl.replace(/\/$/, ""),
        partnerBusinessName: input.partnerBusinessName ?? null,
      },
      updatedAt: new Date(),
    })
    .where(eq(integrationConnectSessions.id, session.id));

  if (input.autoComplete) {
    if (!session.initiatorBusinessId) {
      throw new Error("Connect business is missing");
    }
    if (!session.createdByUserId) {
      throw new Error("Connect session has no owner");
    }
    const codeVerifier =
      typeof existingPayload.codeVerifier === "string"
        ? existingPayload.codeVerifier
        : undefined;
    const completed = await exchangeConnectSession({
      sessionPublicId: session.sessionPublicId,
      authorizationCode: authCode,
      codeVerifier,
      businessId: session.initiatorBusinessId,
      userId: session.createdByUserId,
    });
    return {
      authorizationCode: authCode,
      redirectUri: null,
      state: session.state,
      sessionPublicId: session.sessionPublicId,
      completed: true,
      connectionId: completed.connectionId,
    };
  }

  return {
    authorizationCode: authCode,
    redirectUri: session.redirectUri,
    state: session.state,
    sessionPublicId: session.sessionPublicId,
    completed: false,
  };
}

export async function exchangeConnectSession(input: {
  sessionPublicId: string;
  authorizationCode: string;
  codeVerifier?: string;
  businessId: number;
  userId: number;
}) {

  await assertBusinessOperational(input.businessId);
  const db = getDb();
  const [session] = await db
    .select()
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.sessionPublicId, input.sessionPublicId))
    .limit(1);

  if (!session) throw new Error("Connect session not found");
  if (session.initiatorBusinessId !== input.businessId) {
    throw new Error("Session does not belong to this business");
  }
  if (session.status !== "approved") throw new Error(`Session is ${session.status}, expected approved`);
  if (session.expiresAt.getTime() < Date.now()) {
    await db
      .update(integrationConnectSessions)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(integrationConnectSessions.id, session.id));
    throw new Error("Connect session expired");
  }
  if (hashCode(input.authorizationCode) !== session.codeHash) {
    throw new Error("Invalid authorization code");
  }

  const payload =
    session.exchangePayload && typeof session.exchangePayload === "object"
      ? (session.exchangePayload as Record<string, unknown>)
      : {};

  if (session.codeChallenge && input.codeVerifier) {
    if (hashCode(input.codeVerifier) !== session.codeChallenge) {
      throw new Error("Invalid code verifier");
    }
  }

  const partnerApiKeyEnc = payload.partnerApiKey;
  const webhookSecretEnc = payload.webhookSecret;
  if (typeof partnerApiKeyEnc !== "string" || typeof webhookSecretEnc !== "string") {
    throw new Error("Partner credentials missing from session");
  }

  const partnerApiKey = decryptString(partnerApiKeyEnc);
  const webhookSecret = decryptString(webhookSecretEnc);
  const scopes = Array.isArray(payload.partnerScopes)
    ? (payload.partnerScopes as string[])
    : [...DEFAULT_CONNECT_SCOPES];

    const partnerSystem = session.partnerSystem;
  const partnerApiUrl = (
    session.partnerApiUrl || partnerUrlsFor(partnerSystem).apiUrl
  ).replace(/\/$/, "");
  if (!partnerApiUrl) throw new Error("Partner API URL missing");
  const selfApi = env.apiUrl.replace(/\/$/, "");
  if (partnerApiUrl === selfApi) {
    throw new Error(
      `Partner API URL points at this app (${partnerApiUrl}). Set the ${partnerSystem} API URL and this app's API_URL to the backend origins.`
    );
  }

  const inbound = await createInboundApiKey(
    input.businessId,
    `${partnerSystem === "finabill" ? "FinaBill" : partnerSystem} connect ${new Date().toISOString().slice(0, 10)}`,
    scopes
  );

  const [localBusiness] = await db
    .select({ name: businesses.name })
    .from(businesses)
    .where(eq(businesses.id, input.businessId))
    .limit(1);
  const initiatorBusinessName = localBusiness?.name ?? null;

  const connection = await upsertSiblingConnection({
    businessId: input.businessId,
    targetSystem: partnerSystem,
    targetUrl: partnerApiUrl,
    apiKey: partnerApiKey,
    webhookSecret,
    scopes,
    targetBusinessId: session.partnerBusinessId,
    targetBusinessName:
      typeof payload.partnerBusinessName === "string" ? payload.partnerBusinessName : null,
  });

  // Deliver bill.paid/expense.created/coa.updated/supplier.updated to FinaBill.
  try {
    await ensureSiblingWebhookSubscription(input.businessId, partnerApiUrl, webhookSecret);
  } catch (err) {
    console.error("[connect] webhook subscription setup failed:", err);
  }

  const completeRes = await fetch(`${partnerApiUrl}/api/connect/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionPublicId: session.sessionPublicId,
      partnerBusinessId: session.partnerBusinessId,
      initiatorSystem: SYSTEM,
      initiatorBusinessId: input.businessId,
      initiatorBusinessName,
      initiatorApiUrl: env.apiUrl.replace(/\/$/, ""),
      initiatorAppUrl: env.appUrl.replace(/\/$/, ""),
      initiatorApiKey: inbound.key,
      webhookSecret,
      scopes,
    }),
  });

  if (!completeRes.ok) {
    const text = await completeRes.text();
    throw new Error(`Partner complete failed: ${completeRes.status} ${text}`);
  }

  await db
    .update(integrationConnectSessions)
    .set({
      status: "exchanged",
      exchangePayload: {
        ...payload,
        partnerApiKey: "[redacted]",
        webhookSecret: "[redacted]",
        initiatorApiKeyId: inbound.id,
        connectionId: connection.id,
      },
      updatedAt: new Date(),
    })
    .where(eq(integrationConnectSessions.id, session.id));

  return {
    success: true,
    connectionId: connection.id,
    targetSystem: partnerSystem,
    bootstrap: { ok: true },
  };
}

export async function completeReverseConnection(input: {
  sessionPublicId: string;
  businessId: number;
  targetSystem: string;
  targetUrl: string;
  apiKey: string;
  webhookSecret: string;
  targetBusinessId?: number | null;
  targetBusinessName?: string | null;
}) {
  if (!input.sessionPublicId || !input.webhookSecret || !input.apiKey.trim()) {
    throw new Error("Missing pairing credentials");
  }
  const targetUrl = originOf(input.targetUrl);
  return getDb().transaction(async (tx) => {
    // Claim once, and keep the approval usable if a local write fails.
    const s = integrationConnectSessions;
    const [approval] = await tx.update(s)
      .set({ status: "exchanged", updatedAt: new Date() })
      .where(and(
        eq(s.status, AWAITING_COMPLETION),
        eq(s.partnerBusinessId, input.businessId),
        eq(s.state, hashCode(input.sessionPublicId)),
        eq(s.codeHash, hashCode(input.webhookSecret)),
        eq(s.initiatorSystem, input.targetSystem),
        eq(s.initiatorApiUrl, targetUrl),
        gt(s.expiresAt, new Date()),
      ))
      .returning({ scopes: s.scopes });
    if (!approval) throw new Error("No pending approval for this business");

    await assertBusinessOperational(input.businessId, tx);
    const connection = await upsertSiblingConnection({
      ...input,
      targetUrl,
      scopes: approval.scopes as string[],
    }, tx);
    if (input.targetSystem === "finabill" || input.targetSystem === "glomish") {
      await ensureSiblingWebhookSubscription(input.businessId, targetUrl, input.webhookSecret, tx);
    }
    return { success: true, connectionId: connection.id };
  });
}

export async function approveAsPartner(input: {
  initiatorApiUrl: string;
  initiatorSystem?: string;
  sessionPublicId: string;
  state: string;
  businessId: number;
  userId: number;
  scopes?: string[];
  /** Ask the initiator to complete the exchange without a browser callback. */
  autoComplete?: boolean;
}) {

  await assertBusinessOperational(input.businessId);
  const scopes = input.scopes?.length ? input.scopes : [...DEFAULT_CONNECT_SCOPES];
  const initiatorLabel = input.initiatorSystem ?? "finabill";
  // A new API key goes only to a configured partner, never to an address from the link.
  if (initiatorLabel !== "finabill" && initiatorLabel !== "glomish") {
    throw new Error("Unsupported pairing partner");
  }
  const initiatorApiUrl = originOf(input.initiatorApiUrl);
  const configuredApiUrl = partnerUrlsFor(initiatorLabel).apiUrl;
  if (!configuredApiUrl || initiatorApiUrl !== originOf(configuredApiUrl)) {
    throw new Error("Initiator does not match the configured partner");
  }
  const inbound = await createInboundApiKey(
    input.businessId,
    `${initiatorLabel === "finabill" ? "FinaBill" : initiatorLabel} connect ${new Date().toISOString().slice(0, 10)}`,
    scopes
  );
  const webhookSecret = randomToken(32);
  const partnerApiUrl = env.apiUrl.replace(/\/$/, "");
  const partnerAppUrl = env.appUrl.replace(/\/$/, "");
  const db = getDb();

  const [localBusiness] = await db
    .select({ name: businesses.name })
    .from(businesses)
    .where(eq(businesses.id, input.businessId))
    .limit(1);
  const partnerBusinessName = localBusiness?.name ?? null;

  // Recorded before the call: an auto-completing initiator calls back during it.
  await db.insert(integrationConnectSessions).values({
    sessionPublicId: randomToken(18),
    initiatorSystem: initiatorLabel,
    partnerSystem: SYSTEM,
    partnerBusinessId: input.businessId,
    codeHash: hashCode(webhookSecret),
    codePrefix: "",
    state: hashCode(input.sessionPublicId),
    scopes,
    status: AWAITING_COMPLETION,
    initiatorApiUrl,
    approvedByUserId: input.userId,
    // Completion follows approval while the initiator's session is still alive.
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });

  const res = await fetch(
    `${initiatorApiUrl}/api/connect/partner-approve`,
    {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionPublicId: input.sessionPublicId,
        state: input.state,
        partnerBusinessId: input.businessId,
        partnerBusinessName,
        partnerApiUrl,
        partnerAppUrl,
        partnerApiKey: inbound.key,
        webhookSecret,
        scopes,
        approvedByUserId: input.userId,
        autoComplete: input.autoComplete === true,
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Partner approve failed: ${res.status} ${text}`);
  }

  const data = (await res.json()) as {
    authorizationCode: string;
    redirectUri: string | null;
    state: string;
    sessionPublicId: string;
    completed?: boolean;
    connectionId?: number;
  };

  return {
    ...data,
    webhookSecret,
    localApiKeyId: inbound.id,
  };
}

export async function listBusinessConnectionStates(input: { userId: number; targetSystem: string }) {
  const db = getDb();

  const junctions = await db
    .select({ businessId: userBusinesses.businessId })
    .from(userBusinesses)
    .where(and(eq(userBusinesses.userId, input.userId), eq(userBusinesses.isActive, true)));
  const businessIds = junctions.map((j) => j.businessId);
  if (businessIds.length === 0) {
    return { currentBusinessId: null as number | null, states: [] as { businessId: number; businessName: string; isConnected: boolean; targetBusinessId: number | null; targetBusinessName: string | null }[] };
  }

  const businessRows = await db
    .select({ id: businesses.id, name: businesses.name })
    .from(businesses)
    .where(and(inArray(businesses.id, businessIds), isNull(businesses.deletedAt)));

  const connectionRows = await db
    .select({
      businessId: integrationConnections.businessId,
      isActive: integrationConnections.isActive,
      targetBusinessId: integrationConnections.targetBusinessId,
      targetBusinessName: integrationConnections.targetBusinessName,
    })
    .from(integrationConnections)
    .where(
      and(
        inArray(integrationConnections.businessId, businessIds),
        eq(integrationConnections.targetSystem, input.targetSystem),
        isNull(integrationConnections.deletedAt)
      )
    );
  const connectionByBusinessId = new Map(
    connectionRows.map((c) => [c.businessId, c])
  );

  const states = businessRows.map((b) => {
    const connection = connectionByBusinessId.get(b.id);
    return {
      businessId: b.id,
      businessName: b.name,
      isConnected: Boolean(connection?.isActive),
      targetBusinessId: connection?.targetBusinessId ?? null,
      targetBusinessName: connection?.targetBusinessName ?? null,
    };
  });

  const [user] = await db
    .select({ currentBusinessId: users.currentBusinessId })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);
  return { currentBusinessId: user?.currentBusinessId ?? null, states };
}

export async function resolvePairingCodeOnInitiator(pairingCode: string) {
  const db = getDb();
  const prefix = pairingCode.slice(0, 9);
  const candidates = await db
    .select()
    .from(integrationConnectSessions)
    .where(eq(integrationConnectSessions.codePrefix, prefix));

  for (const session of candidates) {
    if (session.status !== "pending") continue;
    if (session.expiresAt.getTime() < Date.now()) continue;
    if (hashCode(pairingCode) === session.codeHash) {
      // Pairing code proven — state is safe to expose now (partner-approve needs it).
      return getConnectSessionWithState(session.sessionPublicId);
    }
  }
  return null;
}

/**
 * Disconnect a sibling integration. Called either:
 * 1. Locally from the UI (user clicks Disconnect)
 * 2. Remotely via /api/connect/disconnect (partner sends revocation request)
 *
 * Deletes the connection row, revokes inbound API keys for the partner, and returns success.
 */
export async function disconnectSibling(input: {
  businessId: number;
  targetSystem: string;
  revokeInboundKeys?: boolean;
}): Promise<{ success: boolean; message: string }> {
  const db = getDb();
  const { businessId, targetSystem, revokeInboundKeys = true } = input;

  const [connection] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.businessId, businessId),
        eq(integrationConnections.targetSystem, targetSystem),
        isNull(integrationConnections.deletedAt)
      )
    )
    .limit(1);

  if (!connection) {
    return { success: true, message: "No active connection found" };
  }

  // 1. Delete (hard-delete) the connection row to allow fresh re-connect
  await db
    .delete(integrationConnections)
    .where(eq(integrationConnections.id, connection.id));

  // 2. Revoke inbound API keys created for the partner (named like "FinaBill connect ...")
  if (revokeInboundKeys) {
    const partnerLabel = targetSystem === "finabill" ? "FinaBill" : targetSystem;
    await db
      .update(apiKeys)
      .set({ isActive: false, deletedAt: new Date() })
      .where(
        and(
          eq(apiKeys.businessId, businessId),
          eq(apiKeys.isActive, true),
          sql`${apiKeys.name} ILIKE ${"%" + partnerLabel + " connect%"}`
        )
      );
  }

  return { success: true, message: `Disconnected from ${targetSystem}` };
}
