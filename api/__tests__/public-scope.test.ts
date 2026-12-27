// ABOUTME: Guards the boundary between unauthenticated callers, signed-in tenants and another account's data.
// ABOUTME: Covers demo seeding, demo businesses, connection completion, sessions and public lookups.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import {
  businesses,
  integrationConnections,
  integrationConnectSessions,
  userBusinesses,
  userSessions,
  webhooks,
} from "@db/schema";
import { appRouter } from "../router";
import { createContext } from "../context";
import { getDb } from "../queries/connection";
import { approveAsPartner, createConnectSession, exchangeConnectSession, resolvePairingCodeOnInitiator } from "../lib/integrations/connect-service";
import { env } from "../lib/env";

let app: typeof import("../boot").default;

const run = Date.now().toString(36).toUpperCase();

function caller(headers: Record<string, string> = {}) {
  return appRouter.createCaller({
    req: new Request("http://localhost/api/trpc", { headers }),
    resHeaders: new Headers(),
  });
}

async function signedIn(token: string) {
  const req = new Request("http://localhost/api/trpc", { headers: { authorization: `Bearer ${token}` } });
  return appRouter.createCaller(await createContext({ req, resHeaders: new Headers() } as never));
}

async function signUp(tag: string, createDemo = false) {
  const accountName = `PS${tag}${run}`;
  const password = "password123";
  const username = `ps-${tag}-${run}`.toLowerCase();
  const result = await caller().localAuth.register({
    name: `Scope ${tag}`,
    username,
    email: `${username}@example.com`,
    password,
    accountName,
    createDemo,
  });
  return {
    userId: result.user.id,
    businessId: result.user.currentBusinessId!,
    accountId: result.user.accountId!,
    token: result.token,
    username,
    password,
  };
}

function post(path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function outboundState(businessId: number) {
  const db = getDb();
  return {
    connections: await db.select().from(integrationConnections).where(eq(integrationConnections.businessId, businessId)),
    webhooks: await db.select().from(webhooks).where(eq(webhooks.businessId, businessId)),
  };
}

beforeAll(async () => {
  app = (await import("../boot")).default;
}, 30_000);

describe("demo data", () => {
  it("serves no demo seeding route", async () => {
    expect(Object.keys(appRouter._def.procedures)).not.toContain("localAuth.seedDefaults");
    const response = await post("/api/trpc/localAuth.seedDefaults", {});
    expect(response.status).toBe(404);
  });

  it("keeps sign-up with demo ticked and normal login working", async () => {
    const tenant = await signUp("LOGIN", true);
    const [business] = await getDb().select().from(businesses).where(eq(businesses.id, tenant.businessId));
    expect(business.isDemo).toBe(true);

    const login = await caller().localAuth.login({
      accountId: tenant.accountId,
      username: tenant.username,
      password: tenant.password,
    });
    expect(login.user.currentBusinessId).toBe(tenant.businessId);
  });

  it("never hands one tenant another tenant's demo business", async () => {
    const first = await signUp("DEMOA", true);
    const second = await signUp("DEMOB");

    const created = await (await signedIn(second.token)).businesses.createDemo();
    expect(created.id).not.toBe(first.businessId);
    expect(created.accountId).not.toBe(first.accountId);
    const membership = await getDb().select().from(userBusinesses)
      .where(and(eq(userBusinesses.userId, second.userId), eq(userBusinesses.businessId, created.id)));
    expect(membership).toHaveLength(1);

    const again = await (await signedIn(second.token)).businesses.createDemo();
    expect(again.id).toBe(created.id);
    const own = await (await signedIn(first.token)).businesses.createDemo();
    expect(own.id).toBe(first.businessId);
  });
});

describe("public lookups and sessions", () => {
  it("does not return an account ID for a referral code", async () => {
    const tenant = await signUp("REF");
    const [business] = await getDb().select().from(businesses).where(eq(businesses.id, tenant.businessId));

    const result = await caller().businesses.validateReferralCode({ code: business.referralCode! });

    expect(result.valid).toBe(true);
    expect(result).not.toHaveProperty("accountId");
  });

  it("closes a login session only for the user who owns it", async () => {
    const owner = await signUp("SESSA");
    const other = await signUp("SESSB");
    const [session] = await getDb().select().from(userSessions).where(eq(userSessions.userId, owner.userId));
    const cookie = `finaflow_session_id=${session.id}`;
    const action = async () =>
      (await getDb().select().from(userSessions).where(eq(userSessions.id, session.id)))[0].action;

    await caller({ cookie }).localAuth.logout();
    expect(await action()).toBe("login");
    await caller({ cookie: `${cookie}; finaflow_token=${other.token}` }).localAuth.logout();
    expect(await action()).toBe("login");
    await caller({ cookie: `${cookie}; finaflow_token=${owner.token}` }).localAuth.logout();
    expect(await action()).toBe("logout");
  });

  it("hides the secrets of an expired connect session", async () => {
    const tenant = await signUp("EXPIRED");
    const session = await createConnectSession({ businessId: tenant.businessId, userId: tenant.userId });
    await getDb().update(integrationConnectSessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(integrationConnectSessions.sessionPublicId, session.sessionPublicId));

    const response = await app.request(`/api/connect/sessions/${session.sessionPublicId}`);
    const body = await response.json();

    expect(body.status).toBe("expired");
    for (const key of ["state", "codeHash", "exchangePayload", "initiatorBusinessId"]) {
      expect(body).not.toHaveProperty(key);
    }
  });
});

describe("connection completion", () => {
  afterEach(() => vi.unstubAllGlobals());

  const origin = "https://203.0.113.42";
  const sessionPublicId = "remote-session";
  const request = (partnerBusinessId: number, webhookSecret: string) => ({
    sessionPublicId,
    partnerBusinessId,
    initiatorBusinessId: 42,
    initiatorSystem: "finabill",
    initiatorApiUrl: origin,
    initiatorApiKey: "fna_initiator_key",
    webhookSecret,
  });

  it("rejects a business that never approved a pairing", async () => {
    const tenant = await signUp("PAIRNONE");

    const response = await post("/api/connect/complete", request(tenant.businessId, "made-up-secret"));

    expect(response.status).toBe(400);
    expect(await outboundState(tenant.businessId)).toEqual({ connections: [], webhooks: [] });
  });

  it("accepts only the approved business, system, address and secret, once", async () => {
    const approver = await signUp("PAIRA");
    const bystander = await signUp("PAIRB");
    const configured = env.finabillApiUrl;
    env.finabillApiUrl = origin;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`${origin}/api/connect/partner-approve`);
      expect(JSON.parse(String(init.body))).toMatchObject({
        sessionPublicId, partnerBusinessId: approver.businessId, autoComplete: false,
      });
      return Response.json({ authorizationCode: "code", sessionPublicId });
    }));
    const { webhookSecret } = await (await signedIn(approver.token)).connect.approveAsPartner({
      initiatorApiUrl: `${origin}/`,
      sessionPublicId,
      state: "remote-state",
      scopes: ["sales:read"],
    }).finally(() => { env.finabillApiUrl = configured; });

    const [approval] = await getDb().select().from(integrationConnectSessions)
      .where(eq(integrationConnectSessions.partnerBusinessId, approver.businessId));
    expect(approval.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 10 * 60_000);

    const genuine = request(approver.businessId, webhookSecret);
    for (const attempt of [
      request(bystander.businessId, webhookSecret),
      request(approver.businessId, "incorrect"),
      { ...genuine, sessionPublicId: "other-session" },
      { ...genuine, initiatorApiKey: "" },
      { ...genuine, initiatorSystem: "glomish" },
      { ...genuine, initiatorApiUrl: "https://elsewhere.example.com" },
      { ...genuine, initiatorApiUrl: `${origin}/other` },
      { ...genuine, initiatorApiUrl: `${origin}/?extra=1` },
      { ...genuine, initiatorApiUrl: "not-a-url" },
    ]) {
      expect((await post("/api/connect/complete", attempt)).status).toBe(400);
    }
    expect((await outboundState(bystander.businessId)).connections).toHaveLength(0);
    expect((await outboundState(approver.businessId)).connections).toHaveLength(0);

    const accepted = await post("/api/connect/complete", { ...genuine, scopes: ["other"] });
    expect(accepted.status).toBe(200);
    const connections = await getDb().select().from(integrationConnections).where(and(
      eq(integrationConnections.businessId, approver.businessId),
      isNull(integrationConnections.deletedAt),
    ));
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({
      targetSystem: "finabill", targetBusinessId: 42, authData: { url: origin, scopes: ["sales:read"] },
    });
    expect((await outboundState(approver.businessId)).webhooks).toMatchObject([
      { url: `${origin}/api/webhooks/finaflow` },
    ]);

    const replay = await post("/api/connect/complete", request(approver.businessId, webhookSecret));
    expect(replay.status).toBe(400);
  });

  it("rejects expired partner approvals", async () => {
    const tenant = await signUp("PAIREXP");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ authorizationCode: "code", sessionPublicId })));
    const configured = env.finabillApiUrl;
    env.finabillApiUrl = origin;
    const { webhookSecret } = await approveAsPartner({
      initiatorApiUrl: origin, sessionPublicId, state: "remote-state",
      businessId: tenant.businessId, userId: tenant.userId,
    }).finally(() => { env.finabillApiUrl = configured; });
    await getDb().update(integrationConnectSessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(integrationConnectSessions.partnerBusinessId, tenant.businessId));
    expect((await post("/api/connect/complete", request(tenant.businessId, webhookSecret))).status).toBe(400);
    expect(await outboundState(tenant.businessId)).toEqual({ connections: [], webhooks: [] });
  });

  it.each(["finabill", "glomish"])("accepts an inline %s signup callback before approval returns", async (initiatorSystem) => {
    const tenant = await signUp(`AUTO${initiatorSystem.toUpperCase()}`);
    const configured = { finabill: env.finabillApiUrl, glomish: env.glomishApiUrl };
    env.finabillApiUrl = origin;
    env.glomishApiUrl = origin;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`${origin}/api/connect/partner-approve`);
      const approval = JSON.parse(String(init.body));
      expect(approval.autoComplete).toBe(true);
      const response = await post("/api/connect/complete", {
        ...request(approval.partnerBusinessId, approval.webhookSecret),
        sessionPublicId: approval.sessionPublicId, initiatorSystem,
      });
      expect(response.status).toBe(200);
      return Response.json({ completed: true, sessionPublicId, redirectUri: null });
    }));
    const approval = await (await signedIn(tenant.token)).connect.approveAsPartner({
      initiatorApiUrl: origin, initiatorSystem, sessionPublicId, state: "remote-state", autoComplete: true,
    }).finally(() => {
      env.finabillApiUrl = configured.finabill;
      env.glomishApiUrl = configured.glomish;
    });
    expect(approval.completed).toBe(true);
    const state = await outboundState(tenant.businessId);
    expect(state.connections).toMatchObject([{ targetSystem: initiatorSystem, targetBusinessId: 42 }]);
    expect(state.webhooks).toMatchObject([{ url: `${origin}/api/webhooks/finaflow` }]);
  });

  it.each([false, true])("completes a FinaFlow-initiated FinaBill pairing (autoComplete=%s)", async (autoComplete) => {
    const tenant = await signUp(autoComplete ? "OUTAUTO" : "OUTCODE");
    const session = await createConnectSession({ businessId: tenant.businessId, userId: tenant.userId });
    const lookup = await resolvePairingCodeOnInitiator(session.pairingCode);
    expect(lookup?.state).toBe(session.state);
    const complete = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`${session.partnerApiUrl}/api/connect/complete`);
      expect(JSON.parse(String(init.body))).toMatchObject({
        sessionPublicId: session.sessionPublicId,
        partnerBusinessId: 42,
        initiatorSystem: "finaflow",
        initiatorApiUrl: env.apiUrl.replace(/\/$/, ""),
        initiatorBusinessId: tenant.businessId,
        initiatorApiKey: expect.stringMatching(/^fna_/),
        webhookSecret: "fixture-webhook-secret",
      });
      return Response.json({ success: true, connectionId: 7 });
    });
    vi.stubGlobal("fetch", complete);
    const response = await post("/api/connect/partner-approve", {
      sessionPublicId: session.sessionPublicId, state: lookup?.state, partnerBusinessId: 42,
      partnerApiUrl: session.partnerApiUrl, partnerAppUrl: session.partnerAppUrl,
      partnerApiKey: "fna_partner_key", webhookSecret: "fixture-webhook-secret", autoComplete,
    });
    expect(response.status).toBe(200);
    const approval = await response.json();
    expect(approval.completed).toBe(autoComplete);
    if (!autoComplete) {
      expect(complete).not.toHaveBeenCalled();
      await exchangeConnectSession({
        sessionPublicId: session.sessionPublicId, authorizationCode: approval.authorizationCode,
        codeVerifier: session.codeVerifier, businessId: tenant.businessId, userId: tenant.userId,
      });
    }
    expect(complete).toHaveBeenCalledOnce();
    expect((await outboundState(tenant.businessId)).connections).toMatchObject([
      { targetSystem: "finabill", targetBusinessId: 42 },
    ]);
  });
});
