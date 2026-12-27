// ABOUTME: Proves a free sign-up cannot reach the platform's or another tenant's settings, roles, staff or businesses.
// ABOUTME: Every case uses separate accounts; the second must be refused and the first left unchanged.
import { createHash } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { allocationInvites, apiKeys, appSettings, businessDocuments, businesses, employees, locations, partnerAllocations, userBusinesses, users } from "@db/schema";
import { appRouter } from "../router";
import { createContext } from "../context";
import { getDb } from "../queries/connection";
import { env } from "../lib/env";
import { approveAsPartner } from "../lib/integrations/connect-service";

const run = Date.now().toString(36).toUpperCase();
const PASSWORD = "password123";

function anonymous() {
  return appRouter.createCaller({ req: new Request("http://localhost/api/trpc"), resHeaders: new Headers() });
}

async function signedIn(token: string) {
  const req = new Request("http://localhost/api/trpc", { headers: { authorization: `Bearer ${token}` } });
  return appRouter.createCaller(await createContext({ req, resHeaders: new Headers() } as never));
}

async function signUp(tag: string) {
  const username = `ca-${tag}-${run}`.toLowerCase();
  const result = await anonymous().localAuth.register({
    name: `Tenant ${tag}`,
    username,
    email: `${username}@example.com`,
    password: PASSWORD,
    accountName: `CA${tag}${run}`,
    createDemo: false,
  });
  return {
    userId: result.user.id,
    businessId: result.user.currentBusinessId!,
    accountId: result.user.accountId!,
    token: result.token,
    username,
  };
}
type Tenant = Awaited<ReturnType<typeof signUp>>;

/** A second user inside a tenant's account, signed in. */
async function addUser(owner: Tenant, tag: string, role: "admin" | "viewer") {
  const api = await signedIn(owner.token);
  const username = `ca-${tag}-${run}`.toLowerCase();
  const { id } = await api.users.create({ username, password: PASSWORD, name: tag, role });
  const login = await anonymous().localAuth.login({ accountId: owner.accountId, username, password: PASSWORD });
  return { id, username, token: login.token };
}

/** A partner from another account, working inside the client's business. */
async function addPartner(tag: string, client: Tenant, profile: "view_only" | "manage") {
  const partner = await signUp(tag);
  const db = getDb();
  await db.insert(userBusinesses).values({
    userId: partner.userId, businessId: client.businessId, role: "viewer", isActive: true,
  });
  const refOf = async (userId: number) =>
    (await db.select({ ref: users.accountRefId }).from(users).where(eq(users.id, userId)))[0].ref!;
  const ownerAccountId = await refOf(client.userId);
  const [invite] = await db.insert(allocationInvites).values({
    code: `${tag}-${run}`, ownerAccountId, businessId: client.businessId, rightsProfile: profile,
    status: "consumed", createdBy: client.userId,
  } as typeof allocationInvites.$inferInsert).returning();
  await db.insert(partnerAllocations).values({
    inviteId: invite.id, ownerAccountId, ownerBusinessId: client.businessId,
    partnerAccountId: await refOf(partner.userId),
    partnerUserId: partner.userId, rightsProfile: profile, status: "active", createdBy: client.userId,
  } as typeof partnerAllocations.$inferInsert);
  await db.update(users).set({ currentBusinessId: client.businessId }).where(eq(users.id, partner.userId));
  return partner;
}

const forbidden = { code: "FORBIDDEN" };

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  a = await signUp("a");
  b = await signUp("b");
}, 120_000);

describe("settings", () => {
  const platformKeys = ["smtp_config", "finabill_bridge_config"];
  const platformRows = () => getDb().select().from(appSettings)
    .where(and(isNull(appSettings.businessId), inArray(appSettings.key, platformKeys)));
  const valueFor = async (businessId: number, key: string) => (await getDb().select().from(appSettings)
    .where(and(eq(appSettings.businessId, businessId), eq(appSettings.key, key))))[0]?.value;

  beforeAll(async () => {
    const db = getDb();
    await db.delete(appSettings).where(and(isNull(appSettings.businessId), inArray(appSettings.key, platformKeys)));
    await db.insert(appSettings).values(platformKeys.map((key) => ({
      key, value: `{"pass":"platform-secret-${run}"}`, businessId: null,
    })) as Array<typeof appSettings.$inferInsert>);
    await (await signedIn(b.token)).settings.set({ key: "defaultCurrency", value: "UGX", businessId: b.businessId });
  });

  it("returns only the current business's settings when no business is named", async () => {
    const api = await signedIn(a.token);
    const list = await api.settings.list();
    expect(JSON.stringify(list)).not.toContain("platform-secret");
    expect(list).not.toHaveProperty("defaultCurrency", "UGX");
    await expect(api.settings.list({ businessId: b.businessId })).rejects.toMatchObject(forbidden);
    await expect(api.settings.get({ key: "defaultCurrency", businessId: b.businessId })).rejects.toMatchObject(forbidden);
  });

  it("never reads or writes a platform setting", async () => {
    const api = await signedIn(a.token);
    const before = await platformRows();
    for (const key of platformKeys) {
      await expect(api.settings.get({ key })).rejects.toMatchObject(forbidden);
      await expect(api.settings.set({ key, value: "{}" })).rejects.toMatchObject(forbidden);
      await expect(api.settings.set({ key, value: "{}", businessId: a.businessId })).rejects.toMatchObject(forbidden);
    }
    expect(await platformRows()).toEqual(before);
  });

  it("writes to the current business when no business is named", async () => {
    const api = await signedIn(a.token);
    await api.settings.set({ key: "multiCurrency", value: "true" });
    expect(await valueFor(a.businessId, "multiCurrency")).toBe("true");
    expect(await api.settings.get({ key: "multiCurrency" })).toBe("true");
    expect(await api.settings.list()).toHaveProperty("multiCurrency", "true");
    expect(await (await signedIn(b.token)).settings.list()).not.toHaveProperty("multiCurrency");
  });

  it("applies the caller's rights in the named business", async () => {
    const client = await signUp("s");
    const viewer = await addPartner("sv", client, "view_only");
    const manager = await addPartner("sm", client, "manage");
    const change = { key: "photosBills", value: "false" };
    await expect((await signedIn(viewer.token)).settings.set(change)).rejects.toMatchObject(forbidden);
    await expect((await signedIn(viewer.token)).settings.set({ ...change, businessId: client.businessId }))
      .rejects.toMatchObject(forbidden);
    await (await signedIn(manager.token)).settings.set(change);
    expect(await valueFor(client.businessId, "photosBills")).toBe("false");
    await expect((await signedIn(viewer.token)).settings.list()).resolves.toHaveProperty("photosBills", "false");
  });
});

describe("roles", () => {
  const membershipsOf = async (userId: number) => Object.fromEntries(
    (await getDb().select().from(userBusinesses).where(eq(userBusinesses.userId, userId)))
      .map((m) => [m.businessId, m.role]),
  );

  it("does not let an owner add anyone to another tenant's business, or another tenant's user to theirs", async () => {
    const api = await signedIn(a.token);
    await expect(api.permissions.updateUserBusinessRole({
      userId: a.userId, businessId: b.businessId, role: "owner",
    })).rejects.toMatchObject(forbidden);
    await expect(api.permissions.updateUserBusinessRole({
      userId: b.userId, businessId: a.businessId, role: "viewer",
    })).rejects.toMatchObject(forbidden);
    expect(await membershipsOf(a.userId)).not.toHaveProperty(String(b.businessId));
    expect(await membershipsOf(b.userId)).not.toHaveProperty(String(a.businessId));
  });

  it("lets an owner set a role inside their own account", async () => {
    const member = await addUser(a, "own-role", "viewer");
    await (await signedIn(a.token)).permissions.updateUserBusinessRole({
      userId: member.id, businessId: a.businessId, role: "manager",
    });
    expect(await membershipsOf(member.id)).toEqual({ [a.businessId]: "manager" });
  });

  it("lets only an owner grant or take away the owner role", async () => {
    const admin = await addUser(a, "admin-up", "admin");
    const api = await signedIn(admin.token);
    await expect(api.permissions.updateUserBusinessRole({
      userId: admin.id, businessId: a.businessId, role: "owner",
    })).rejects.toMatchObject(forbidden);
    await expect(api.permissions.updateUserRole({ userId: admin.id, role: "owner" })).rejects.toMatchObject(forbidden);
    await expect(api.users.update({ id: admin.id, role: "owner" })).rejects.toMatchObject(forbidden);
    await expect(api.users.update({ id: a.userId, role: "viewer" })).rejects.toMatchObject(forbidden);
    await expect(api.users.create({
      username: `ca-new-owner-${run}`.toLowerCase(), password: PASSWORD, name: "x", role: "owner",
    })).rejects.toMatchObject(forbidden);
    expect(await membershipsOf(admin.id)).toEqual({ [a.businessId]: "admin" });
  });

  it("does not spread a role change into another account's business", async () => {
    for (const path of ["users", "permissions"] as const) {
      const member = await addUser(a, `spread-${path}`, "viewer");
      await getDb().insert(userBusinesses).values({
        userId: member.id, businessId: b.businessId, role: "viewer", isActive: true,
      });
      const api = await signedIn(a.token);
      if (path === "users") await api.users.update({ id: member.id, role: "admin" });
      else await api.permissions.updateUserRole({ userId: member.id, role: "admin" });
      expect(await membershipsOf(member.id)).toEqual({ [a.businessId]: "admin", [b.businessId]: "viewer" });
    }
  });

  it("shows role details only for the caller's own account", async () => {
    const api = await signedIn(a.token);
    await expect(api.permissions.getUserBusinessRole({ userId: b.userId, businessId: b.businessId }))
      .rejects.toMatchObject(forbidden);
    await expect(api.permissions.verifyRoleSync({ userId: b.userId })).rejects.toMatchObject(forbidden);
    await expect(api.permissions.getRoleChangeLog({ userId: b.userId })).rejects.toMatchObject(forbidden);
    await expect(api.permissions.verifyRoleSync({ userId: a.userId })).resolves.toBeTruthy();
  });

  it("keeps the shared role templates for the platform admin", async () => {
    const hidden = { code: "NOT_FOUND" };
    const api = await signedIn(a.token);
    const template = { roleKey: `r${run}`.toLowerCase(), roleLabel: "Test", permissions: [] };
    await expect(api.permissions.createRoleTemplate(template)).rejects.toMatchObject(hidden);
    await expect(api.permissions.updateRoleTemplate({ id: 1, permissions: [] })).rejects.toMatchObject(hidden);
    const previous = env.superAdminAccount;
    env.superAdminAccount = a.accountId;
    try {
      await expect((await signedIn(a.token)).permissions.createRoleTemplate(template)).resolves.toBeTruthy();
    } finally {
      env.superAdminAccount = previous;
    }
  });
});

describe("staff logins", () => {
  const userRow = async (id: number) => (await getDb().select().from(users).where(eq(users.id, id)))[0];
  const locationOf = async (businessId: number) =>
    (await getDb().select().from(locations).where(eq(locations.businessId, businessId)))[0].id;
  const hire = async (tenant: { token: string }, businessId: number, name: string) =>
    (await signedIn(tenant.token)).employees.create({
      locationId: await locationOf(businessId), fullName: `${name} ${run}`, phone: "0700000000",
      salaryType: "monthly", basicSalary: "1000", employmentDate: "2026-01-01",
    });
  const linkedUser = async (employeeId: number) =>
    (await getDb().select().from(employees).where(eq(employees.id, employeeId)))[0].userId;

  it("creates and removes a login for the caller's own staff", async () => {
    const owner = await signUp("h1");
    const hired = await hire(owner, owner.businessId, "Own");
    const userId = (await linkedUser(hired.id))!;
    expect(userId).toBeTruthy();
    await (await signedIn(owner.token)).employees.deleteWithUser({ id: hired.id });
    expect((await userRow(userId)).deletedAt).not.toBeNull();
  });

  it("gives a partner from another account no login in the client's account", async () => {
    const client = await signUp("h2");
    const partner = await addPartner("h3", client, "manage");
    const hired = await hire(partner, client.businessId, "Partner hire");
    expect(hired.success).toBe(true);
    expect(await linkedUser(hired.id)).toBeNull();
  });

  it("keeps the client's login and membership when a managing partner removes an employee", async () => {
    const client = await signUp("h5");
    const partner = await addPartner("h6", client, "manage");
    const hired = await hire(client, client.businessId, "Client hire");
    const userId = (await linkedUser(hired.id))!;
    const membership = () => getDb().select().from(userBusinesses)
      .where(and(eq(userBusinesses.userId, userId), eq(userBusinesses.businessId, client.businessId)));
    const before = await membership();
    expect(before).toMatchObject([{ isActive: true }]);
    const api = await signedIn(partner.token);
    await expect(api.employees.deleteWithUser({ id: hired.id })).resolves.toEqual({ success: true, deletedUserId: null });
    expect(await userRow(userId)).toMatchObject({ isActive: true, deletedAt: null });
    expect(await membership()).toEqual(before);
  });

  it("cannot attach another user to an employee", async () => {
    const hired = await hire(a, a.businessId, "Link");
    const before = await linkedUser(hired.id);
    const api = await signedIn(a.token);
    await expect(api.employees.update({ id: hired.id, userId: b.userId })).rejects.toMatchObject(forbidden);
    expect(await linkedUser(hired.id)).toBe(before);
    await api.employees.update({ id: hired.id, userId: before, fullName: "Renamed" });
    await api.employees.update({ id: hired.id, userId: a.userId });
    expect(await linkedUser(hired.id)).toBe(a.userId);
  });

  it("never deletes another account's user, the caller or a platform user", async () => {
    const api = await signedIn(a.token);
    const link = async (userId: number) => {
      const hired = await hire(a, a.businessId, `Linked ${userId}`);
      await getDb().update(employees).set({ userId }).where(eq(employees.id, hired.id));
      return hired.id;
    };
    await api.employees.deleteWithUser({ id: await link(b.userId) });
    expect((await userRow(b.userId)).deletedAt).toBeNull();
    expect((await getDb().select().from(userBusinesses).where(eq(userBusinesses.userId, b.userId)))
      .every((m) => m.isActive)).toBe(true);
    await expect(api.employees.deleteWithUser({ id: await link(a.userId) })).rejects.toMatchObject(forbidden);
    const admin = await addUser(a, "hr-admin", "admin");
    await expect((await signedIn(admin.token)).employees.deleteWithUser({ id: await link(a.userId) }))
      .rejects.toMatchObject(forbidden);
    expect((await userRow(a.userId)).deletedAt).toBeNull();
  });

  it("keeps a user who also works in another business", async () => {
    const owner = await signUp("h4");
    const hired = await hire(owner, owner.businessId, "Two places");
    const userId = (await linkedUser(hired.id))!;
    await getDb().insert(userBusinesses).values({ userId, businessId: a.businessId, role: "viewer", isActive: true });
    await (await signedIn(owner.token)).employees.deleteWithUser({ id: hired.id });
    expect((await userRow(userId)).deletedAt).toBeNull();
    const memberships = await getDb().select().from(userBusinesses).where(eq(userBusinesses.userId, userId));
    expect(Object.fromEntries(memberships.map((m) => [m.businessId, m.isActive])))
      .toEqual({ [owner.businessId]: false, [a.businessId]: true });
  });
});

describe("platform admin", () => {
  const asPlatform = async (tenant: Tenant, work: () => Promise<void>) => {
    const previous = env.superAdminAccount;
    env.superAdminAccount = tenant.accountId;
    try {
      await work();
    } finally {
      env.superAdminAccount = previous;
    }
  };

  it("needs an owner or admin role in the platform account", async () => {
    const platform = await signUp("pa1");
    const staff = await addUser(platform, "platform-viewer", "viewer");
    await asPlatform(platform, async () => {
      await expect((await signedIn(platform.token)).admin.verify()).resolves.toEqual({ isSuperAdmin: true });
      const api = await signedIn(staff.token);
      await expect(api.admin.verify()).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await api.localAuth.me())!.isSuperAdmin).toBe(false);
      const again = await anonymous().localAuth.login({
        accountId: platform.accountId, username: staff.username, password: PASSWORD,
      });
      expect(again.user.isSuperAdmin).toBe(false);
    });
  });

  it("is not granted by working in the platform business", async () => {
    const platform = await signUp("pa2");
    const visitor = await addPartner("pa3", platform, "manage");
    await asPlatform(platform, async () => {
      const api = await signedIn(visitor.token);
      await expect(api.admin.verify()).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await api.localAuth.me())!.isSuperAdmin).toBe(false);
    });
  });

  it("creates users only in the caller's own account", async () => {
    const owner = await signUp("pa4");
    await getDb().update(users).set({ accountId: null }).where(eq(users.id, owner.userId));
    await expect((await signedIn(owner.token)).users.create({
      username: `ca-fallback-${run}`.toLowerCase(), password: PASSWORD, name: "x", role: "viewer",
    })).rejects.toThrow("Account context required");
  });
});

describe("businesses", () => {
  const business = async (id: number) => (await getDb().select().from(businesses).where(eq(businesses.id, id)))[0];
  const document = async (id: number) =>
    (await getDb().select().from(businessDocuments).where(eq(businessDocuments.id, id)))[0];

  it("cannot be changed or deleted by another tenant", async () => {
    const api = await signedIn(a.token);
    const before = await business(b.businessId);
    await expect(api.businesses.update({ id: b.businessId, name: "taken" })).rejects.toMatchObject(forbidden);
    await expect(api.businesses.delete({ id: b.businessId })).rejects.toMatchObject(forbidden);
    expect(await business(b.businessId)).toEqual(before);
  });

  it("saves what the business screens send", async () => {
    const api = await signedIn(a.token);
    await api.businesses.update({
      id: a.businessId, name: "Renamed", businessType: "retail", country: "Kenya", county: "", subCounty: "",
      address: "Road", businessRegNumber: "", phone: "0700000000", natureOfBusiness: "", kraPin: "", email: "",
    });
    await api.businesses.update({ id: a.businessId, name: "Again", address: "", phone: "", email: "" });
    expect((await business(a.businessId)).name).toBe("Again");
  });

  it("keeps plan, status, partner and account fields for the platform admin", async () => {
    const api = await signedIn(a.token);
    const before = await business(a.businessId);
    for (const change of [
      { plan: "partner" }, { isActive: false }, { isWhiteLabel: true }, { whiteLabelDomain: "x.example.com" },
      { partnerId: a.userId }, { revSharePercent: "50.00" }, { accountId: `OTHER${run}` },
    ]) {
      await expect(api.businesses.update({ id: a.businessId, ...change })).rejects.toMatchObject(forbidden);
    }
    expect(await business(a.businessId)).toEqual(before);
    const previous = env.superAdminAccount;
    env.superAdminAccount = a.accountId;
    try {
      await (await signedIn(a.token)).businesses.update({ id: b.businessId, plan: "growth" });
    } finally {
      env.superAdminAccount = previous;
    }
    expect((await business(b.businessId)).plan).toBe("growth");
  });

  it("applies the rights held in that business, partner access included", async () => {
    const client = await signUp("bz1");
    const viewer = await addPartner("bz2", client, "view_only");
    const manager = await addPartner("bz3", client, "manage");
    await expect((await signedIn(viewer.token)).businesses.update({ id: client.businessId, name: "no" }))
      .rejects.toMatchObject(forbidden);
    await (await signedIn(manager.token)).businesses.update({ id: client.businessId, name: "By partner" });
    expect((await business(client.businessId)).name).toBe("By partner");
  });

  it("keeps documents inside their business", async () => {
    const theirs = await (await signedIn(b.token)).businesses.uploadDocument({
      businessId: b.businessId, documentType: "x", fileName: "b.pdf", fileData: "eA==",
    });
    const api = await signedIn(a.token);
    await expect(api.businesses.uploadDocument({
      businessId: b.businessId, documentType: "x", fileName: "x.pdf", fileData: "eA==",
    })).rejects.toMatchObject(forbidden);
    await expect(api.businesses.getDocuments({ businessId: b.businessId })).rejects.toMatchObject(forbidden);
    await expect(api.businesses.deleteDocument({ id: theirs.id })).rejects.toMatchObject(forbidden);
    expect((await document(theirs.id)).deletedAt).toBeNull();
    const own = await api.businesses.uploadDocument({
      businessId: a.businessId, documentType: "x", fileName: "a.pdf", fileData: "eA==",
    });
    expect((await api.businesses.getDocuments({ businessId: a.businessId })).map((d) => d.id)).toContain(own.id);
    await api.businesses.deleteDocument({ id: own.id });
    expect((await document(own.id)).deletedAt).not.toBeNull();
  });

  it("looks up only the caller's own businesses, with minimal fields", async () => {
    const api = await signedIn(a.token);
    expect(await api.businesses.getByAccountId({ accountId: b.accountId })).toBeNull();
    const own = await api.businesses.getByAccountId({ accountId: a.accountId });
    expect(Object.keys(own!).sort()).toEqual(["accountId", "id", "name"]);
  });

  it("returns no password hashes", async () => {
    const api = await signedIn(a.token);
    const members = await api.businesses.members({ businessId: a.businessId });
    expect(members.length).toBeGreaterThan(0);
    for (const member of members) expect(member).not.toHaveProperty("passwordHash");
    expect(await api.users.get({ id: a.userId })).not.toHaveProperty("passwordHash");
  });
});

describe("current business", () => {
  it("refuses a client key on the first request after partner revocation", async () => {
    const client = await signUp("cb4");
    const partner = await addPartner("cb5", client, "view_only");
    const db = getDb();
    const [allocation] = await db.select().from(partnerAllocations)
      .where(eq(partnerAllocations.partnerUserId, partner.userId));
    const issue = (api: Awaited<ReturnType<typeof signedIn>>) =>
      api.integrations.createKey({ name: "client key" }).then(({ id }) => id);
    await expect(issue(await signedIn(partner.token))).rejects.toMatchObject(forbidden);
    await (await signedIn(client.token)).partner.revoke({ allocationId: allocation.id });
    const req = new Request("http://localhost/api/trpc/integrations.createKey", {
      headers: { authorization: `Bearer ${partner.token}` },
    });
    const ctx = await createContext({ req, resHeaders: new Headers() } as never);
    await expect(issue(appRouter.createCaller(ctx))).rejects.toMatchObject(forbidden);
    expect(ctx.user?.currentBusinessId).toBeNull();
    expect(await db.select({ id: apiKeys.id }).from(apiKeys)
      .where(inArray(apiKeys.businessId, [client.businessId, partner.businessId]))).toHaveLength(0);
  });

  it("keeps a current business only while the membership is active", async () => {
    const member = await addUser(a, "leaver", "admin");
    await (await signedIn(member.token)).businesses.switch({ businessId: a.businessId });
    await getDb().update(userBusinesses).set({ isActive: false })
      .where(and(eq(userBusinesses.userId, member.id), eq(userBusinesses.businessId, a.businessId)));
    const api = await signedIn(member.token);
    expect((await api.businesses.list()).map((b) => b.id)).not.toContain(a.businessId);
    expect((await getDb().select().from(users).where(eq(users.id, member.id)))[0].currentBusinessId)
      .not.toBe(a.businessId);
  });

  it("moves to another active membership when the current one ends", async () => {
    const owner = await signUp("cb1");
    const second = await (await signedIn(owner.token)).businesses.create({
      name: `Second ${run}`, slug: `second-${run}`.toLowerCase(),
    });
    await (await signedIn(owner.token)).businesses.switch({ businessId: second.id });
    await getDb().update(userBusinesses).set({ isActive: false })
      .where(and(eq(userBusinesses.userId, owner.userId), eq(userBusinesses.businessId, owner.businessId)));
    const api = await signedIn(owner.token);
    expect((await api.businesses.list()).map((b) => b.id)).toEqual([second.id]);
  });

  it("keeps a partner's access to the client's business", async () => {
    const client = await signUp("cb2");
    const partner = await addPartner("cb3", client, "view_only");
    const api = await signedIn(partner.token);
    expect((await api.businesses.list()).map((b) => b.id)).toContain(client.businessId);
    await expect(api.chartOfAccounts.list({ businessId: client.businessId })).resolves.toBeTruthy();
  });
});

describe("integration users", () => {
  const createKey = (tenant: Tenant) => signedIn(tenant.token).then((api) => api.integrations.createKey({ name: "k" }));

  it("does not change a user of another account through a membership row", async () => {
    const owner = await signUp("iu1");
    const { key } = await createKey(owner);
    const victimBefore = await getDb().select().from(users).where(eq(users.id, b.userId));
    // an inactive or active foreign membership must not be enough
    await getDb().insert(userBusinesses).values({
      userId: b.userId, businessId: owner.businessId, role: "employee", isActive: true,
    });
    const { upsertUser } = await import("../lib/integration-service");
    await expect(upsertUser(owner.businessId, {
      externalId: String(b.userId), name: "stolen", email: `stolen-${run}@example.com`, role: "employee",
    })).rejects.toThrow();
    expect(await getDb().select().from(users).where(eq(users.id, b.userId))).toEqual(victimBefore);
    expect(key).toBeTruthy();
  });

  it("does not touch a platform account user", async () => {
    const owner = await signUp("iu2");
    const platform = await signUp("iu3");
    await getDb().insert(userBusinesses).values({
      userId: platform.userId, businessId: owner.businessId, role: "employee", isActive: true,
    });
    const { upsertUser } = await import("../lib/integration-service");
    const previous = env.superAdminAccount;
    env.superAdminAccount = platform.accountId;
    try {
      await expect(upsertUser(owner.businessId, {
        externalId: String(platform.userId), name: "x", email: `x-${run}@example.com`, role: "employee",
      })).rejects.toThrow();
    } finally {
      env.superAdminAccount = previous;
    }
  });

  it("creates and updates users in the business's own account, keeping the email", async () => {
    const owner = await signUp("iu4");
    const { upsertUser } = await import("../lib/integration-service");
    const created = await upsertUser(owner.businessId, {
      name: "Staff", email: `staff-${run}@example.com`, role: "employee",
    });
    expect(created.created).toBe(true);
    expect((await getDb().select().from(users).where(eq(users.id, created.id)))[0]).toMatchObject({
      accountId: owner.accountId, email: `staff-${run}@example.com`,
    });
    await upsertUser(owner.businessId, {
      externalId: String(created.id), name: "Renamed", email: `other-${run}@example.com`, role: "employee",
    });
    expect((await getDb().select().from(users).where(eq(users.id, created.id)))[0]).toMatchObject({
      name: "Renamed", email: `staff-${run}@example.com`,
    });
  });
});

describe("pairing approval", () => {
  afterEach(() => vi.unstubAllGlobals());
  const approved = (tenant: Tenant, initiatorSystem: string | undefined, initiatorApiUrl: string) =>
    approveAsPartner({
      initiatorApiUrl, initiatorSystem, sessionPublicId: `remote-${run}`, state: "remote-state",
      businessId: tenant.businessId, userId: tenant.userId,
    });
  const keysOf = (businessId: number) => getDb().select().from(apiKeys).where(eq(apiKeys.businessId, businessId));

  it("sends a key only to the configured partner address", async () => {
    const tenant = await signUp("pa");
    const fetchMock = vi.fn(async () => Response.json({ authorizationCode: "code", sessionPublicId: "x" }));
    vi.stubGlobal("fetch", fetchMock);
    const previous = { finabill: env.finabillApiUrl, glomish: env.glomishApiUrl };
    env.finabillApiUrl = "https://finabill.example.test";
    env.glomishApiUrl = "https://glomish.example.test";
    try {
      for (const [system, url] of [
        ["finabill", "https://attacker.example"],
        ["glomish", "https://finabill.example.test"],
        ["other", "https://finabill.example.test"],
      ] as const) {
        await expect(approved(tenant, system, url)).rejects.toThrow();
      }
      await expect(approved(tenant, "finabill", "https://finabill.example.test/extra")).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await keysOf(tenant.businessId)).toHaveLength(0);
      await expect(approved(tenant, "finabill", "https://finabill.example.test")).resolves.toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await keysOf(tenant.businessId)).toHaveLength(1);
    } finally {
      env.finabillApiUrl = previous.finabill;
      env.glomishApiUrl = previous.glomish;
    }
  });
});

describe("login rate limit", () => {
  it("applies to login and register by procedure name in the URL", async () => {
    const { default: app } = await import("../boot");
    const { clearRateLimitStore } = await import("../lib/rate-limit");
    const attempt = (ip: string, path: string, body: unknown) => app.request(`/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    });
    const creds = { accountId: "NONE", username: "nobody", password: "wrong-password" };
    for (const path of ["localAuth.login", "localAuth.register", "localAuth.login,localAuth.me"]) {
      const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
      clearRateLimitStore();
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        statuses.push((await attempt(ip, path, path.includes("register") ? { ...creds, name: "x", email: `x${i}-${run}@example.com`, accountName: `RL${run}` } : creds)).status);
      }
      expect(statuses.slice(0, 10)).not.toContain(429);
      expect(statuses[10]).toBe(429);
    }
    clearRateLimitStore();
  });
});

describe("passwords", () => {
  const login = (tenant: Tenant, password: string) =>
    anonymous().localAuth.login({ accountId: tenant.accountId, username: tenant.username, password });
  const hashOf = async (userId: number) =>
    (await getDb().select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)))[0].hash!;

  it("migrates a legacy password hash only with the right old one", async () => {
    const tenant = await signUp("pw1");
    const legacy = createHash("sha256").update(PASSWORD).digest("hex");
    await getDb().update(users).set({ passwordHash: legacy }).where(eq(users.id, tenant.userId));
    const api = await signedIn(tenant.token);
    await expect(api.localAuth.migratePassword({
      oldSha256Hash: createHash("sha256").update("wrong-password").digest("hex"),
      newPassword: "newpassword1",
    })).rejects.toThrow("Old password is incorrect");
    expect(await hashOf(tenant.userId)).toBe(legacy);
    await api.localAuth.migratePassword({ oldSha256Hash: legacy, newPassword: "newpassword1" });
    expect(await hashOf(tenant.userId)).not.toBe(legacy);
    await expect(login(tenant, "newpassword1")).resolves.toBeTruthy();
  });

  it("refuses to migrate when the stored password is already bcrypt", async () => {
    const tenant = await signUp("pw2");
    const before = await hashOf(tenant.userId);
    await expect((await signedIn(tenant.token)).localAuth.migratePassword({
      oldSha256Hash: createHash("sha256").update(PASSWORD).digest("hex"),
      newPassword: "newpassword1",
    })).rejects.toThrow();
    expect(await hashOf(tenant.userId)).toBe(before);
  });

  it("changes the local-auth password only with the current one", async () => {
    const tenant = await signUp("pw3");
    const before = await hashOf(tenant.userId);
    const api = await signedIn(tenant.token);
    await expect(api.localAuth.changePassword({ newPassword: "newpassword1" }))
      .rejects.toThrow("Current password is required");
    await expect(api.localAuth.changePassword({ currentPassword: "wrong-password", newPassword: "newpassword1" }))
      .rejects.toThrow("Current password is incorrect");
    expect(await hashOf(tenant.userId)).toBe(before);
    await api.localAuth.changePassword({ currentPassword: PASSWORD, newPassword: "newpassword1" });
    await expect(login(tenant, "newpassword1")).resolves.toBeTruthy();
  });

  it("changes a user's own password only with the current one; admins can still reset staff", async () => {
    const tenant = await signUp("pw4");
    const before = await hashOf(tenant.userId);
    const api = await signedIn(tenant.token);
    await expect(api.users.changePassword({ userId: tenant.userId, newPassword: "newpassword1" }))
      .rejects.toThrow("Current password is required");
    await expect(api.users.changePassword({
      userId: tenant.userId, currentPassword: "wrong-password", newPassword: "newpassword1",
    })).rejects.toThrow("Current password is incorrect");
    expect(await hashOf(tenant.userId)).toBe(before);
    await api.users.changePassword({ userId: tenant.userId, currentPassword: PASSWORD, newPassword: "newpassword1" });
    const fresh = await login(tenant, "newpassword1");
    expect(fresh).toBeTruthy();

    const staff = await addUser({ ...tenant, token: fresh.token }, "reset-me", "viewer");
    const staffBefore = await hashOf(staff.id);
    await (await signedIn(fresh.token)).users.changePassword({ userId: staff.id, newPassword: "newpassword2" });
    expect(await hashOf(staff.id)).not.toBe(staffBefore);
    await expect(login({ ...tenant, username: staff.username }, "newpassword2")).resolves.toBeTruthy();
  });

  it("does not list usernames to the public", async () => {
    const result = await anonymous().localAuth.lookupAccount({ accountId: a.accountId });
    expect(result).not.toHaveProperty("users");
    expect(result.business.accountId).toBe(a.accountId);
  });
});
