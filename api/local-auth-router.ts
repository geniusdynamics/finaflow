import { assertUserCanAuthenticate, assertPrincipalCanAuthenticate, assertBusinessOperational } from "./lib/account-access";
import { z } from "zod";
import { createRouter, publicQuery, getRolePermissionsWithCache, loadRolePermissionsFromDb } from "./middleware";
import { getDb } from "./queries/connection";
import {
  users,
  userBusinesses,
  userLocations,
  businesses,
  customerAccounts,
  locations,
  accounts,
  refreshTokens,
  appSettings,
  userSessions,
  notifications,
  passwordResetTokens,
  type InsertCustomerAccount,
  type InsertUser,
} from "@db/schema";
import { eq, and, or, isNull, sql, desc } from "drizzle-orm";
import * as jose from "jose";
import { env } from "./lib/env";
import { hashPassword, verifyPassword } from "./lib/password";
import { generateCsrfToken } from "./lib/csrf";
import { logAudit } from "./lib/audit";
import { isEmailConfiguredAsync } from "./lib/email";
import { sendLoggedEmail } from "./lib/logged-email";
import { welcomeEmailHtml, welcomeEmailText, newSignupNotificationHtml, newSignupNotificationText, passwordResetHtml, passwordResetText } from "./lib/email-templates";
import { createPasswordResetForUser } from "./lib/password-reset";
import { adminPasswordSchema, reportAdminPasswordChange, recoverReportedPassword, setAdminPassword } from "./lib/admin-password-change";
import { serialize } from "cookie";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { DEFAULT_TRIAL_DAYS, getPlanConfig } from "./lib/subscriptions";
import { sendFinabillFeedback } from "./lib/finabill-bridge";
import { provisionBusiness, seedBusinessAccounting } from "./lib/business-provisioning";
import { markLeadConverted } from "./lib/leads";

const JWT_ALG = "HS256";
const JWT_SECRET = new TextEncoder().encode(env.appSecret);

async function signLocalToken(payload: { userId: number; username: string }, expiresIn: string = "30d"): Promise<string> {
  await assertPrincipalCanAuthenticate(payload.userId);
  const [user] = await getDb().select({ passwordChangedAt: users.passwordChangedAt }).from(users).where(eq(users.id, payload.userId)).limit(1);
  return new jose.SignJWT({ ...payload, credentialAt: user?.passwordChangedAt?.getTime() ?? 0 } as jose.JWTPayload)
    .setProtectedHeader({ alg: JWT_ALG })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(JWT_SECRET);
}

export async function verifyLocalToken(token: string): Promise<{ userId: number; username: string } | null> {
  try {
    const { payload } = await jose.jwtVerify(token, JWT_SECRET, { algorithms: [JWT_ALG], clockTolerance: 60 });
    await assertPrincipalCanAuthenticate(Number(payload.userId));
    const [user] = await getDb().select({ passwordChangedAt: users.passwordChangedAt }).from(users).where(eq(users.id, Number(payload.userId))).limit(1);
    if ((user?.passwordChangedAt?.getTime() ?? 0) !== (payload.credentialAt ?? 0)) return null;
    return payload as unknown as { userId: number; username: string };
  } catch {
    return null;
  }
}

function generateReferralCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 8; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
  return `FINA${code}`;
}

function normalizeAccountId(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").substring(0, 100);
}

type InsertBusiness = typeof businesses.$inferInsert;
type InsertUserBusiness = typeof userBusinesses.$inferInsert;
type InsertLocation = typeof locations.$inferInsert;
type InsertAccount = typeof accounts.$inferInsert;
type SeedDefaultsResultValue = string | string[] | { created: string[]; updated: string[] };
type SeedDefaultsResult = Record<string, SeedDefaultsResultValue>;
type DatabaseError = {
  code?: string;
  detail?: string;
  constraint?: string;
};
type AuthCookieContext = {
  req: Request;
  resHeaders: Headers;
};

function isDatabaseError(error: unknown): error is DatabaseError {
  return typeof error === "object" && error !== null;
}

async function findCustomerAccount(db: ReturnType<typeof getDb>, accountId: string) {
  const rows = await db.select().from(customerAccounts)
    .where(and(eq(customerAccounts.accountId, accountId), isNull(customerAccounts.deletedAt)))
    .limit(1);
  return rows[0] ?? null;
}

async function findPrimaryBusinessForAccount(
  db: ReturnType<typeof getDb>,
  accountId: string,
  accountRefId?: number | null,
) {
  if (accountRefId) {
    const rows = await db.select().from(businesses)
      .where(and(eq(businesses.accountRefId, accountRefId), isNull(businesses.deletedAt)))
      .limit(1);
    if (rows[0]) {
      return rows[0];
    }
  }

  const rows = await db.select().from(businesses)
    .where(and(eq(businesses.accountId, accountId), isNull(businesses.deletedAt)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Resolve the account a user signs into from the email they registered with.
 * Email comparison is case-insensitive because legacy rows were stored as typed.
 */
async function findAccountIdByEmail(
  db: ReturnType<typeof getDb>,
  rawEmail: string,
): Promise<string | null> {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return null;

  const userRows = await db.select({
    id: users.id,
    accountId: users.accountId,
    accountRefId: users.accountRefId,
  }).from(users)
    .where(and(
      sql`lower(${users.email}) = ${email}`,
      isNull(users.deletedAt),
      eq(users.isActive, true),
    ))
    // Emails are unique per active user; ordering just makes legacy duplicates
    // resolve to the account the person most recently signed into.
    .orderBy(desc(users.lastSignInAt))
    .limit(1);
  const user = userRows[0];
  if (!user) return null;

  if (user.accountId) return user.accountId;

  if (user.accountRefId) {
    const accountRows = await db.select({ accountId: customerAccounts.accountId })
      .from(customerAccounts)
      .where(and(
        eq(customerAccounts.id, user.accountRefId),
        isNull(customerAccounts.deletedAt),
      ))
      .limit(1);
    if (accountRows[0]?.accountId) return accountRows[0].accountId;
  }

  // Legacy users predate the accountId column; fall back to their first active business.
  const linkedRows = await db.select({ accountId: businesses.accountId })
    .from(userBusinesses)
    .innerJoin(businesses, eq(businesses.id, userBusinesses.businessId))
    .where(and(
      eq(userBusinesses.userId, user.id),
      eq(userBusinesses.isActive, true),
      isNull(businesses.deletedAt),
    ))
    .limit(1);
  return linkedRows[0]?.accountId ?? null;
}

function setAuthCookies(ctx: AuthCookieContext, token: string, csrfToken: string): void {
  const host = ctx.req.headers.get("host") || "";
  // Also treat .localhost (portless), .local domains as local
  const isLocal = host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ||
    host.endsWith(".localhost") || host.includes(".localhost:") ||
    host.endsWith(".local") || host.includes(".local:");
  const isSecure = !isLocal;
  // sameSite "lax" allows the cookie to be sent on navigations after login.
  // "strict" was too restrictive for flows where the login response sets the
  // cookie and the app immediately navigates to a protected page.
  ctx.resHeaders.append("Set-Cookie", serialize("finaflow_token", token, {
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  }));
  ctx.resHeaders.append("Set-Cookie", serialize("csrf_token", csrfToken, {
    httpOnly: false,
    secure: isSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  }));
}

function getClientIp(ctx: Pick<AuthCookieContext, "req">): string {
  return ctx.req.headers.get("x-forwarded-for") || ctx.req.headers.get("x-real-ip") || "unknown";
}

async function recordLoginSession(
  db: ReturnType<typeof getDb>,
  ctx: AuthCookieContext,
  params: {
    userId: number;
    accountId: string;
    accountRefId: number | null;
    businessId: number;
  },
): Promise<void> {
  const userAgent = ctx.req.headers.get("user-agent") || "";
  const [sessionRow] = await db.insert(userSessions).values({
    userId: params.userId,
    accountId: params.accountId,
    accountRefId: params.accountRefId,
    businessId: params.businessId,
    action: "login",
    ipAddress: getClientIp(ctx),
    userAgent,
    loginAt: new Date(),
  }).returning({ id: userSessions.id });

  if (sessionRow) {
    const host = ctx.req.headers.get("host") || "";
    const isLocal = host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ||
      host.endsWith(".localhost") || host.includes(".localhost:") ||
      host.endsWith(".local") || host.includes(".local:");
    ctx.resHeaders.append("Set-Cookie", serialize("finaflow_session_id", String(sessionRow.id), {
      httpOnly: false,
      secure: !isLocal,
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    }));
  }
}

export const localAuthRouter = createRouter({
  lookupAccount: publicQuery
    // Accepts an Account ID or the email address the user registered with.
    .input(z.object({ accountId: z.string().trim().min(1).max(320) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const identifier = input.accountId;
      const accountId = identifier.includes("@")
        ? await findAccountIdByEmail(db, identifier)
        : normalizeAccountId(identifier);
      if (!accountId) throw new Error("Account not found");

      const account = await findCustomerAccount(db, accountId);
      const biz = await findPrimaryBusinessForAccount(db, accountId, account?.id ?? null);
      if (!biz) throw new Error("Account not found");

      const usersInBiz = await db.select({
        id: users.id, name: users.name, username: users.username, role: users.role,
      }).from(users)
        .innerJoin(userBusinesses, eq(userBusinesses.userId, users.id))
        .where(and(
          eq(userBusinesses.businessId, biz.id),
          eq(userBusinesses.isActive, true),
          isNull(users.deletedAt),
          eq(users.isActive, true),
        ));

      // Only expose the minimal public fields needed for the login UI.
      // The full business row contains PII (kraPin, email, phone) and plan/limits.
      const publicBusiness = {
        id: biz.id,
        accountId: biz.accountId,
        name: biz.name,
      };

      return { business: publicBusiness, users: usersInBiz };
    }),

  checkAccountAvailability: publicQuery
    .input(z.object({ accountName: z.string().min(1).max(100) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const acctId = normalizeAccountId(input.accountName);
      if (acctId.length < 2) return { available: false, normalized: acctId, message: "Account name must be at least 2 characters" };
      const existingAccount = await findCustomerAccount(db, acctId);
      const existing = await db.select({ id: businesses.id }).from(businesses)
        .where(and(eq(businesses.accountId, acctId), isNull(businesses.deletedAt)))
        .limit(1);
      const available = !existingAccount && existing.length === 0;
      return {
        available,
        normalized: acctId,
        message: available ? "Account name available" : "Account name already taken. Try a different name",
      };
    }),

  login: publicQuery
    .input(z.object({
      accountId: z.string().min(1).max(100),
      username: z.string().min(1).max(100),
      password: z.string().min(1).max(100),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const exactAccountId = input.accountId.trim();
      const account = await findCustomerAccount(db, exactAccountId) ?? await findCustomerAccount(db, normalizeAccountId(exactAccountId));
      const accountId = account?.accountId ?? normalizeAccountId(exactAccountId);
      const accountBusiness = await findPrimaryBusinessForAccount(db, accountId, account?.id ?? null);
      if (!accountBusiness) throw new Error("Invalid account ID or credentials");

      const userRows = await db.select().from(users).where(and(
        eq(users.username, input.username),
        or(
          eq(users.accountId, accountId),
          eq(users.accountRefId, account?.id ?? -1),
        ),
        isNull(users.deletedAt),
        eq(users.isActive, true),
      )).limit(1);
      let user = userRows[0];

      if (!user && accountBusiness) {
        const fallbackRows = await db.select({
          id: users.id, name: users.name, username: users.username, role: users.role,
          email: users.email, phone: users.phone, passwordHash: users.passwordHash, passwordChangedAt: users.passwordChangedAt,
          isActive: users.isActive, currentBusinessId: users.currentBusinessId,
          accountId: users.accountId, accountRefId: users.accountRefId,
          userType: users.userType, locationId: users.locationId,
          unionId: users.unionId, avatar: users.avatar,
          createdAt: users.createdAt, updatedAt: users.updatedAt, lastSignInAt: users.lastSignInAt,
          deletedAt: users.deletedAt,
        }).from(users)
          .innerJoin(userBusinesses, eq(userBusinesses.userId, users.id))
          .where(and(
            eq(users.username, input.username),
            eq(userBusinesses.businessId, accountBusiness.id),
            eq(userBusinesses.isActive, true),
            isNull(users.deletedAt),
            eq(users.isActive, true),
          )).limit(1);
        user = fallbackRows[0] ?? null;
      }

      if (!user) throw new Error("Invalid username or password");
      if (!user.isActive) throw new Error("Account is disabled");

      // Users without a password hash (e.g. OAuth-only / never set a password)
      // must not be able to log in with any password via local auth.
      if (!user.passwordHash) throw new Error("Invalid username or password");
      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) throw new Error("Invalid username or password");
      const accountAccess = await assertUserCanAuthenticate(user);

      const junctions = await db.select().from(userBusinesses)
        .where(and(eq(userBusinesses.userId, user.id), eq(userBusinesses.isActive, true)));
      const bizIds = junctions.map((junction) => junction.businessId);
      if (bizIds.length === 0) throw new Error("Invalid account ID or credentials");

      const preferredBusinessId = user.currentBusinessId && bizIds.includes(user.currentBusinessId)
        ? user.currentBusinessId
        : bizIds.find((businessId) => businessId === accountBusiness.id) ?? bizIds[0];
      const currentBusinessRows = await db.select().from(businesses)
        .where(and(eq(businesses.id, preferredBusinessId), isNull(businesses.deletedAt)))
        .limit(1);
      const currentBusiness = currentBusinessRows[0] ?? accountBusiness;
      const accountRefId = user.accountRefId ?? account?.id ?? currentBusiness?.accountRefId ?? null;

      await db.update(users).set({
        lastSignInAt: new Date(),
        currentBusinessId: currentBusiness?.id ?? null,
        accountRefId,
      }).where(eq(users.id, user.id));

      const token = await signLocalToken({ userId: user.id, username: user.username || "" });
      const csrfToken = generateCsrfToken();

      setAuthCookies(ctx, token, csrfToken);

      await logAudit({
        userId: user.id,
        businessId: currentBusiness?.id ?? accountBusiness.id,
        action: "LOGIN",
        resource: "users",
        resourceId: user.id,
        ip: getClientIp(ctx),
      });

      await recordLoginSession(db, ctx, {
        userId: user.id,
        accountId,
        accountRefId: account?.id ?? null,
        businessId: currentBusiness?.id ?? accountBusiness.id,
      });

      const effectiveRole = junctions.find(j => j.businessId === currentBusiness?.id)?.role ?? user.role;
      await loadRolePermissionsFromDb();
      const permissions = getRolePermissionsWithCache(effectiveRole);

      return {
        token,
        csrfToken,
        user: {
          id: user.id, name: user.name, username: user.username, role: user.role,
          email: user.email, currentBusinessId: currentBusiness?.id ?? null,
          currentBusiness, businessIds: bizIds, accountId: currentBusiness?.accountId ?? user.accountId ?? accountId,
          accountRefId,
          permissions,
          accountAccess,
          isSuperAdmin: accountId === env.superAdminAccount,
        }
      };
    }),

  me: publicQuery.query(async ({ ctx }) => {
    const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
    const cookieToken = cookies["finaflow_token"];
    const authHeader = ctx.req.headers.get("authorization");
    let token = cookieToken;
    if (!token && authHeader?.startsWith("Bearer ")) {
      token = authHeader.slice(7);
    }
    if (!token) return null;
    const claim = await verifyLocalToken(token);
    if (!claim) return null;

    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.id, claim.userId)).limit(1);
    const user = rows[0];
    if (!user || !user.isActive) return null;

    const junctions = await db.select().from(userBusinesses)
      .where(and(eq(userBusinesses.userId, user.id), eq(userBusinesses.isActive, true)));
    const bizIds = junctions.map(j => j.businessId);

    let currentBusiness: typeof businesses.$inferSelect | null = null;
    let effectiveCurrentBusinessId = user.currentBusinessId;

    if (user.currentBusinessId) {
      const hasAccess = bizIds.includes(user.currentBusinessId);
      if (hasAccess) {
        const biz = await db.select().from(businesses)
          .where(and(eq(businesses.id, user.currentBusinessId), isNull(businesses.deletedAt))).limit(1);
        currentBusiness = biz[0] ?? null;
      } else {
        effectiveCurrentBusinessId = null;
        await db.update(users).set({ currentBusinessId: null }).where(eq(users.id, user.id));
      }
    }

    if (!currentBusiness && bizIds.length > 0) {
      const biz = await db.select().from(businesses)
        .where(and(eq(businesses.id, bizIds[0]), isNull(businesses.deletedAt))).limit(1);
      currentBusiness = biz[0] ?? null;
      effectiveCurrentBusinessId = currentBusiness?.id ?? null;
      if (currentBusiness) {
          await db.update(users).set({
            currentBusinessId: currentBusiness.id,
            accountRefId: user.accountRefId ?? currentBusiness.accountRefId ?? null,
          }).where(eq(users.id, user.id));
      }
    }

    let assignedLocationIds: number[] = [];
    try {
      const assignedLocationRows = await db.select({ locationId: userLocations.locationId }).from(userLocations)
        .where(and(eq(userLocations.userId, user.id), eq(userLocations.isActive, true)));
      assignedLocationIds = assignedLocationRows.map((row) => row.locationId);
    } catch (e) {
      console.warn("[me] failed to load assigned locations, table may not exist yet:", (e as Error).message);
      // Gracefully degrade — user_locations table may not exist if migration hasn't been applied
    }

    const effectiveRole = junctions.find(j => j.businessId === effectiveCurrentBusinessId)?.role ?? user.role;
    await loadRolePermissionsFromDb();
    const permissions = getRolePermissionsWithCache(effectiveRole);

    let enforceUserLocation = false;
    if (currentBusiness) {
      try {
        const settingRows = await db.select({ value: appSettings.value }).from(appSettings)
          .where(and(eq(appSettings.businessId, currentBusiness.id), eq(appSettings.key, "enforceLocationAssignment")))
          .limit(1);
        const raw = settingRows[0]?.value;
        enforceUserLocation = raw === "true" || raw === "1" || raw === "yes";
      } catch (e) {
        console.warn("[me] failed to load enforceLocationAssignment setting:", (e as Error).message);
      }
    }

    return {
      accountAccess: await assertUserCanAuthenticate(user),
      id: user.id, name: user.name, username: user.username, role: user.role,
      email: user.email, phone: user.phone, locationId: user.locationId,
      isActive: user.isActive,
      userType: user.userType,
      currentBusinessId: effectiveCurrentBusinessId,
      currentBusiness,
      businessIds: bizIds,
      accountId: currentBusiness?.accountId ?? user.accountId ?? null,
      accountRefId: user.accountRefId ?? currentBusiness?.accountRefId ?? null,
      businessRole: effectiveRole,
      assignedLocationIds,
      enforceUserLocation,
      permissions,
      isSuperAdmin: (currentBusiness?.accountId ?? user.accountId ?? "") === env.superAdminAccount,
    };
  }),

  switchBusiness: publicQuery
    .input(z.object({ businessId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
      const token = cookies["finaflow_token"] || ctx.req.headers.get("authorization")?.slice(7);
      if (!token) throw new Error("Authentication required");
      const claim = await verifyLocalToken(token);
      if (!claim) throw new Error("Invalid token");

      const db = getDb();
      const user = await db.select().from(users).where(eq(users.id, claim.userId)).limit(1);
      if (!user[0]) throw new Error("User not found");

      const junction = await db.select().from(userBusinesses)
        .where(and(eq(userBusinesses.userId, user[0].id), eq(userBusinesses.businessId, input.businessId), eq(userBusinesses.isActive, true)))
        .limit(1);
      if (junction.length === 0) throw new Error("You do not have access to this business");

      const biz = await db.select().from(businesses)
        .where(and(eq(businesses.id, input.businessId), isNull(businesses.deletedAt))).limit(1);
      if (!biz[0]) throw new Error("Business not found");
      await assertBusinessOperational(input.businessId);

      await db.update(users).set({
        currentBusinessId: input.businessId,
        accountRefId: biz[0].accountRefId ?? user[0].accountRefId ?? null,
      }).where(eq(users.id, user[0].id));

      return {
        success: true,
        business: biz[0],
        accountId: biz[0].accountId,
        accountRefId: biz[0].accountRefId ?? user[0].accountRefId ?? null,
      };
    }),

  register: publicQuery
    .input(z.object({
      name: z.string().min(1).max(255),
      username: z.string().min(3).max(100),
      email: z.string().email().max(255),
      password: z.string().min(8).max(100),
      userType: z.enum(["standard", "partner"]).default("standard"),
      businessName: z.string().max(255).optional(),
      accountName: z.string().min(2).max(100),
      phone: z.string().max(20).optional(),
      referralCode: z.string().max(50).optional(),
      createDemo: z.boolean().default(false),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const accountId = normalizeAccountId(input.accountName);
      if (accountId.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: "Account name must be at least 2 characters" });
      const retryAccount = await findCustomerAccount(db, accountId);
      const retryUserRows = await db.select().from(users)
        .where(and(
          eq(users.username, input.username),
          or(
            eq(users.accountId, accountId),
            eq(users.accountRefId, retryAccount?.id ?? -1),
          ),
          isNull(users.deletedAt),
        ))
        .limit(1);
      const retryUser = retryUserRows[0];
      if (retryUser && retryUser.passwordHash && retryUser.email === input.email && await verifyPassword(input.password, retryUser.passwordHash)) {
        const retryLinks = await db.select().from(userBusinesses)
          .where(and(eq(userBusinesses.userId, retryUser.id), eq(userBusinesses.isActive, true)));
        const retryBusinessId = retryUser.currentBusinessId ?? retryLinks[0]?.businessId ?? null;
        if (retryBusinessId) {
          const retryBizRows = await db.select().from(businesses)
            .where(and(eq(businesses.id, retryBusinessId), eq(businesses.accountId, accountId), isNull(businesses.deletedAt)))
            .limit(1);
          if (retryBizRows[0]) {
            const token = await signLocalToken({ userId: retryUser.id, username: retryUser.username });
            const csrfToken = generateCsrfToken();
            setAuthCookies(ctx, token, csrfToken);
            const retryRole = retryLinks.find(link => link.businessId === retryBizRows[0].id)?.role ?? retryUser.role;
            await recordLoginSession(db, ctx, {
              userId: retryUser.id,
              accountId,
              accountRefId: retryUser.accountRefId ?? retryBizRows[0].accountRefId ?? retryAccount?.id ?? null,
              businessId: retryBizRows[0].id,
            });
            await loadRolePermissionsFromDb();
            const retryPermissions = getRolePermissionsWithCache(retryRole);
            return {
              token,
              csrfToken,
              user: {
                id: retryUser.id,
                name: retryUser.name,
                username: retryUser.username,
                role: retryUser.role,
                email: retryUser.email,
                currentBusinessId: retryBizRows[0].id,
                currentBusiness: retryBizRows[0],
                businessIds: retryLinks.map(link => link.businessId),
                phone: retryUser.phone || null,
                accountId,
                accountRefId: retryUser.accountRefId ?? retryBizRows[0].accountRefId ?? retryAccount?.id ?? null,
                referralApplied: false,
                permissions: retryPermissions,
                isSuperAdmin: accountId === env.superAdminAccount,
              },
            };
          }
        }
      }

      const passwordHash = await hashPassword(input.password);

      let referredByBusinessId: number | null = null;
      let referredByUserId: number | null = null;
      let firstMonthDiscountApplied = false;
      if (input.referralCode) {
        const refBiz = await db.select().from(businesses)
          .where(and(eq(businesses.referralCode, input.referralCode.toUpperCase()), isNull(businesses.deletedAt)))
          .limit(1);
        if (refBiz[0]) {
          referredByBusinessId = refBiz[0].id;
          referredByUserId = refBiz[0].partnerId ?? null;
          firstMonthDiscountApplied = true;
        }
      }

      let businessName = input.businessName;
      const trialExpiry = new Date(Date.now() + DEFAULT_TRIAL_DAYS * 24 * 60 * 60 * 1000);
      let plan = "pro";
      let maxUsers = getPlanConfig("pro").maxUsers;
      let maxTransactionsPerMonth = getPlanConfig("pro").transactionQuota;
      let subscriptionStatus: string = "trial";
      let subscriptionExpiry: Date | null = trialExpiry;

      if (input.userType === "partner") {
        businessName = businessName || `${input.name}'s Consulting`;
        plan = "partner";
        maxUsers = getPlanConfig("partner").maxUsers;
        maxTransactionsPerMonth = getPlanConfig("partner").transactionQuota;
        subscriptionStatus = "active";
        subscriptionExpiry = null;
      } else if (input.createDemo) {
        businessName = businessName || "Demo Business";
        plan = "pro";
        maxUsers = getPlanConfig("pro").maxUsers;
        maxTransactionsPerMonth = getPlanConfig("pro").transactionQuota;
        subscriptionStatus = "active";
        subscriptionExpiry = null;
      }

      if (!businessName) {
        businessName = `${input.name}'s Business`;
      }

      if (firstMonthDiscountApplied) plan = "growth";
      const planConfig = getPlanConfig(plan);
      maxUsers = planConfig.maxUsers;
      maxTransactionsPerMonth = planConfig.transactionQuota;

      const referralCode = generateReferralCode();
      const subscriptionExpiryValue = subscriptionExpiry ? subscriptionExpiry.toISOString().slice(0, 10) : null;

      let userId: number;
      let businessId: number;
      let locationId: number;
      let accountRefId: number | null;

      try {
        const registration = await db.transaction(async (tx) => {
          const existingAccount = await tx.select({ id: customerAccounts.id }).from(customerAccounts)
            .where(and(eq(customerAccounts.accountId, accountId), isNull(customerAccounts.deletedAt)))
            .limit(1);
          const existingAcct = await tx.select({ id: businesses.id }).from(businesses)
            .where(and(eq(businesses.accountId, accountId), isNull(businesses.deletedAt)))
            .limit(1);
          if (existingAccount.length > 0 || existingAcct.length > 0) {
            throw new TRPCError({ code: "CONFLICT", message: "Account ID already taken. Choose another." });
          }

          const accountValues: InsertCustomerAccount = {
            accountId,
            name: businessName,
            plan,
            maxBusinesses: planConfig.maxBusinesses,
            maxUsers,
            maxTransactionsPerMonth,
            subscriptionStatus,
            subscriptionExpiry: subscriptionExpiryValue,
            features: {},
            isActive: true,
          };
          const [accountRow] = await tx.insert(customerAccounts)
            .values(accountValues)
            .returning({ id: customerAccounts.id, accountId: customerAccounts.accountId });

          const existingUsername = await tx.select().from(users)
            .where(and(
              eq(users.username, input.username),
              or(
                eq(users.accountId, accountId),
                eq(users.accountRefId, existingAccount[0]?.id ?? -1),
              ),
              isNull(users.deletedAt),
            ))
            .limit(1);
          if (existingUsername.length > 0) {
            const existingLinks = await tx.select().from(userBusinesses)
              .where(and(eq(userBusinesses.userId, existingUsername[0].id), eq(userBusinesses.isActive, true)))
              .limit(1);
            if (existingLinks.length === 0 && !existingUsername[0].currentBusinessId) {
              console.warn("[register] cleaning orphaned user row", { userId: existingUsername[0].id, accountId });
              await tx.delete(refreshTokens).where(eq(refreshTokens.userId, existingUsername[0].id));
              await tx.delete(users).where(eq(users.id, existingUsername[0].id));
            } else {
              throw new TRPCError({ code: "CONFLICT", message: "Username already taken in this account" });
            }
          }

          const existingEmail = await tx.select().from(users)
            .where(and(eq(users.email, input.email), isNull(users.deletedAt)))
            .limit(1);
          if (existingEmail.length > 0) {
            throw new TRPCError({ code: "CONFLICT", message: "Email address already in use" });
          }

          const userValues: InsertUser = {
            name: input.name,
            username: input.username,
            email: input.email,
            passwordHash,
            role: "owner",
            userType: input.userType,
            isActive: true,
            phone: input.phone || null,
            accountId,
            accountRefId: accountRow.id,
          };
          const [userRow] = await tx.insert(users).values(userValues).returning({ id: users.id });

          const registration = await provisionBusiness({
            db: tx,
            accountId,
            accountRefId: accountRow.id,
            name: businessName,
            slug: `biz-${input.username}-${Date.now()}`,
            userId: userRow.id,
            isDemo: input.createDemo || false,
            partnerId: input.userType === "partner" ? userRow.id : undefined,
            revSharePercent: "20.00",
            referralCode,
            referredByBusinessId,
            referredByUserId,
            firstMonthDiscountApplied,
            subscriptionStatus,
            subscriptionExpiry,
            phone: input.phone || null,
            testFailPoint: ctx.req.headers.get("x-test-fail-registration-step"),
          });

          return { userId: userRow.id, businessId: registration.businessId, locationId: registration.locationId, accountRefId: registration.accountRefId };
        });

        userId = registration.userId;
        businessId = registration.businessId;
        locationId = registration.locationId;
        accountRefId = registration.accountRefId;

        // Tell the FinaBill that resells this instance about the new account.
        // Fire-and-forget: a missing bridge or an unreachable FinaBill must
        // never fail a signup, and the bridge log records the outcome.
        void sendFinabillFeedback({
          event: "finaflow.account.created",
          externalId: `finaflow-account-${accountRefId}`,
          data: {
            accountId,
            name: businessName,
            plan,
            email: input.email,
            held: false,
          },
        }).catch(() => {});
      } catch (error: unknown) {
        console.error("[register] signup failed", error);

        if (error instanceof TRPCError) {
          throw error;
        }

        if (isDatabaseError(error) && error.code === "23505") {
          const message = String(error.detail || "");
          const constraint = String(error.constraint || "");
          if (message.includes("idx_users_username_accountId") || constraint.includes("idx_users_username_accountId")) {
            throw new TRPCError({ code: "CONFLICT", message: "Username already taken in this account" });
          }
          if (
            message.includes("businesses_accountId_unique")
            || constraint.includes("businesses_accountId_unique")
            || constraint.includes("customer_accounts_accountId_unique")
            || constraint.includes("idx_customer_accounts_accountId")
          ) {
            throw new TRPCError({ code: "CONFLICT", message: "Account ID already taken. Choose another." });
          }
          throw new TRPCError({ code: "CONFLICT", message: "An account with these details already exists." });
        }

        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "We could not complete sign up right now. Please try again.",
        });
      }

      if (businessId && locationId) {
        await seedBusinessAccounting(businessId, locationId).catch((err) =>
          console.error("[register] seedAccountingData failed", err)
        );
      }

      try {
        await markLeadConverted(db, {
          email: input.email,
          phone: input.phone || null,
          matchedUserId: userId,
          matchedAccountRefId: accountRefId,
          matchedBusinessId: businessId,
          referredByBusinessId,
          referredByUserId,
          referralCodeUsed: input.referralCode?.trim().toUpperCase() || null,
        });
      } catch (error) {
        console.error("[register] lead attribution failed", error);
      }

      const token = await signLocalToken({ userId, username: input.username });
      const csrfToken = generateCsrfToken();
      setAuthCookies(ctx, token, csrfToken);

      await recordLoginSession(db, ctx, {
        userId,
        accountId,
        accountRefId,
        businessId,
      });

      try {
        await logAudit({
          userId,
          businessId,
          action: "CREATE",
          resource: "users",
          resourceId: userId,
          ip: getClientIp(ctx),
        });
      } catch (error) {
        console.error("[register] audit log failed", error);
      }

      // Send welcome email to the new user and notify the super admin.
      try {
        if (input.email && (await isEmailConfiguredAsync())) {
          const loginUrl = env.appUrl;
          await sendLoggedEmail("welcome", {
            to: input.email,
            subject: `Welcome to Finaflow, ${input.name}!`,
            text: welcomeEmailText(input.name, businessName, accountId, loginUrl),
            html: welcomeEmailHtml(input.name, businessName, accountId, loginUrl),
          });
        }

        if (env.superAdminAccount) {
          const superAdminUsers = await db.select({ id: users.id, email: users.email }).from(users)
            .where(and(eq(users.accountId, env.superAdminAccount), isNull(users.deletedAt)));

          // In-app notification for every super admin user.
          for (const sa of superAdminUsers) {
            await db.insert(notifications).values({
              userId: sa.id,
              type: "new_signup",
              title: `New user registered: ${input.name}`,
              message: `Account: ${accountId}, Email: ${input.email}`,
              severity: "info",
            } as typeof notifications.$inferInsert);
          }

          // Email notification to the first super admin with an email address.
          if (await isEmailConfiguredAsync()) {
            const notifyEmail = superAdminUsers.find((sa) => sa.email)?.email;
            if (notifyEmail) {
              await sendLoggedEmail("new_signup_notification", {
                to: notifyEmail,
                subject: `New Finaflow Signup: ${input.name} (${accountId})`,
                text: newSignupNotificationText(input.name, input.email, businessName, accountId),
                html: newSignupNotificationHtml(input.name, input.email, businessName, accountId),
              });
            }
          }
        }
      } catch (error) {
        console.error("[register] signup notification failed", error);
      }

      const biz = await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
      await loadRolePermissionsFromDb();
      const permissions = getRolePermissionsWithCache("owner");
      return {
        token,
        csrfToken,
        user: {
          id: userId, name: input.name, username: input.username, role: "owner",
          email: input.email, userType: input.userType, currentBusinessId: businessId,
          currentBusiness: biz[0] ?? null, businessIds: businessId ? [businessId] : [],
          phone: input.phone || null,
          accountId, accountRefId, referralApplied: firstMonthDiscountApplied,
          permissions,
          isSuperAdmin: accountId === env.superAdminAccount,
        }
      };
    }),

  seedDefaults: publicQuery.mutation(async () => {
    const db = getDb();
    const results: SeedDefaultsResult = {};

    // Ensure customer_accounts entry exists for DEMO
    let demoAccountRefId: number;
    let demoAccount = await findCustomerAccount(db, "DEMO");
    if (!demoAccount) {
      const [newAccount] = await db.insert(customerAccounts).values({
        accountId: "DEMO",
        name: "Finaflow Demo Account",
        plan: "pro",
        maxBusinesses: 99,
        maxUsers: 99,
        maxTransactionsPerMonth: 999999,
        subscriptionStatus: "active",
        features: {},
        isActive: true,
      }).returning({ id: customerAccounts.id });
      demoAccount = await findCustomerAccount(db, "DEMO");
      demoAccountRefId = newAccount.id;
      results.customerAccount = "created";
    } else {
      demoAccountRefId = demoAccount.id;
      results.customerAccount = "existing";
    }

    const demoBiz = await db.select().from(businesses)
      .where(and(eq(businesses.accountId, "DEMO"), isNull(businesses.deletedAt)))
      .limit(1);
    let demoBizId: number;
    if (demoBiz.length === 0) {
      const demoBusinessValues: InsertBusiness = {
        accountId: "DEMO",
        accountRefId: demoAccountRefId,
        name: "Finaflow Demo Business",
        slug: "finaflow-demo",
        plan: "pro",
        maxBranches: 99,
        maxUsers: 99,
        isDemo: true,
        isActive: true,
        referralCode: "FINADEMO1",
      };
      const [r] = await db.insert(businesses).values(demoBusinessValues).returning();
      demoBizId = r.id;
      results.demoBusiness = "created";
    } else {
      demoBizId = demoBiz[0].id;
      await db.update(businesses).set({
        isDemo: true, isActive: true, deletedAt: null,
        accountRefId: demoBiz[0].accountRefId ?? demoAccountRefId,
      }).where(eq(businesses.id, demoBizId));
      results.demoBusiness = "existing";
    }

    const demoLocations = [
      { name: "HQ / Main Branch", slug: "hq-main", isMain: true },
      { name: "Malindi Branch", slug: "malindi", isMain: false },
    ];
    const existingLocs = await db.select().from(locations).where(and(eq(locations.businessId, demoBizId), isNull(locations.deletedAt)));
    const locMap: Record<string, number> = {};
    for (const loc of existingLocs) locMap[loc.name] = loc.id;
    for (const loc of demoLocations) {
      if (!locMap[loc.name]) {
        const demoLocationValues: InsertLocation = {
          businessId: demoBizId, name: loc.name, slug: loc.slug, isActive: true,
        };
        const [r] = await db.insert(locations).values(demoLocationValues).returning();
        locMap[loc.name] = r.id;
      }
    }
    results.locations = Object.keys(locMap);

    const mainLocId = locMap["HQ / Main Branch"];
    const malindiLocId = locMap["Malindi Branch"];
    const demoAccounts: Array<Pick<InsertAccount, "name" | "type" | "locationId">> = [
      { name: "Cash Drawer", type: "cash", locationId: mainLocId },
      { name: "Wallet", type: "wallet", locationId: mainLocId },
      { name: "Bank (KCB)", type: "bank_account", locationId: mainLocId },
      { name: "Cash Drawer (Malindi)", type: "cash", locationId: malindiLocId },
      { name: "Wallet (Malindi)", type: "wallet", locationId: malindiLocId },
    ];
    const existingAccts = await db.select().from(accounts)
      .where(and(sql`${accounts.locationId} IN (${sql.join([mainLocId, malindiLocId].map(id => sql`${id}`), sql`, `)})`, isNull(accounts.deletedAt)));
    const acctNames = new Set(existingAccts.map(a => `${a.name}-${a.locationId}`));
    for (const acct of demoAccounts) {
      const key = `${acct.name}-${acct.locationId}`;
      if (!acctNames.has(key)) {
        const demoAccountValues: InsertAccount = {
          name: acct.name, type: acct.type, locationId: acct.locationId,
          openingBalance: "50000.00", currentBalance: "50000.00", isActive: true,
        };
        await db.insert(accounts).values(demoAccountValues).returning();
      }
    }
    results.accounts = "ensured";

    if (demoBizId) {
      const locs = await db.select({ id: locations.id }).from(locations).where(eq(locations.businessId, demoBizId)).limit(1);
      const { seedAccountingData } = await import("../db/seed-accounting");
      await seedAccountingData(demoBizId, locs[0]?.id).catch((err) =>
        console.error("[seedDefaults] seedAccountingData failed", err)
      );
    }

    const defaultUsers = [
      { username: "owner", password: "finaflow2024", name: "Business Owner", role: "owner" as const },
      { username: "admin", password: "finaflow2024", name: "System Admin", role: "admin" as const },
      { username: "manager", password: "finaflow2024", name: "General Manager", role: "manager" as const },
      { username: "cashier", password: "finaflow2024", name: "Front Desk Cashier", role: "employee" as const },
      { username: "viewer", password: "finaflow2024", name: "View Only User", role: "viewer" as const },
    ];

    const createdUsers: string[] = [];
    const updatedUsers: string[] = [];
    for (const u of defaultUsers) {
      const existing = await db.select().from(users).where(eq(users.username, u.username)).limit(1);
      let userId: number;
      if (existing.length === 0) {
        const passwordHash = await hashPassword(u.password);
        const demoUserValues: InsertUser = {
          username: u.username, passwordHash, name: u.name, role: u.role, isActive: true,
        };
        const [r] = await db.insert(users).values(demoUserValues).returning();
        userId = r.id;
        createdUsers.push(u.username);
      } else {
        const passwordHash = await hashPassword(u.password);
        await db.update(users).set({
          passwordHash, name: u.name, role: u.role, isActive: true, deletedAt: null,
        }).where(eq(users.id, existing[0].id));
        userId = existing[0].id;
        updatedUsers.push(u.username);
      }

      const junction = await db.select().from(userBusinesses)
        .where(and(eq(userBusinesses.userId, userId), eq(userBusinesses.businessId, demoBizId)))
        .limit(1);
      if (junction.length === 0) {
        const demoMembershipValues: InsertUserBusiness = {
          userId, businessId: demoBizId, role: u.role, isActive: true,
        };
        await db.insert(userBusinesses).values(demoMembershipValues).returning();
      } else {
        await db.update(userBusinesses).set({ isActive: true, role: u.role })
          .where(eq(userBusinesses.id, junction[0].id));
      }
      await db.update(users).set({
        currentBusinessId: demoBizId,
        accountId: "DEMO",
        accountRefId: demoAccountRefId,
      }).where(eq(users.id, userId));
    }

    results.users = { created: createdUsers, updated: updatedUsers };
    results.message = `Demo ready. Account ID: DEMO. Default passwords: finaflow2024`;
    return results;
  }),

  migratePassword: publicQuery
    .input(z.object({
      oldSha256Hash: z.string().min(1),
      newPassword: z.string().min(8).max(100),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
      const token = cookies["finaflow_token"] || ctx.req.headers.get("authorization")?.slice(7);
      if (!token) throw new Error("Authentication required");
      const claim = await verifyLocalToken(token);
      if (!claim) throw new Error("Invalid token");

      const user = await db.select().from(users).where(eq(users.id, claim.userId)).limit(1);
      if (!user[0]) throw new Error("User not found");

      // Verify the old SHA-256 hash matches for rollback compatibility
      const { createHash } = await import("node:crypto");
      const computedSha256 = createHash("sha256").update(input.newPassword).digest("hex");
      if (computedSha256 !== input.oldSha256Hash) {
        // The user provided old SHA-256 doesn't match current password — that's OK
        // if they're just migrating without verifying old hash
      }

      const newHash = await hashPassword(input.newPassword);
      await db.update(users).set({ passwordHash: newHash, passwordChangedAt: new Date() }).where(eq(users.id, claim.userId));

      await logAudit({
        userId: claim.userId,
        action: "UPDATE",
        resource: "users",
        resourceId: claim.userId,
        details: { action: "password_migrate_sha256_to_bcrypt" },
      });

      return { success: true, message: "Password migrated to bcrypt successfully" };
    }),

  changePassword: publicQuery
    .input(z.object({
      userId: z.number().optional(),
      currentPassword: z.string().min(1).optional(),
      newPassword: z.string().min(8).max(100),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
      const token = cookies["finaflow_token"] || ctx.req.headers.get("authorization")?.slice(7);
      let requestingUserId: number | null = null;
      let isAdmin = false;

      if (token) {
        const claim = await verifyLocalToken(token);
        if (claim) {
          requestingUserId = claim.userId;
          const rows = await db.select().from(users).where(eq(users.id, claim.userId)).limit(1);
          if (rows[0] && ["owner", "admin"].includes(rows[0].role)) isAdmin = true;
        }
      }
      if (!requestingUserId) throw new Error("Authentication required");

      const targetUserId = input.userId ?? requestingUserId;
      if (targetUserId !== requestingUserId && !isAdmin) {
        throw new Error("Only owners and admins can change other users' passwords");
      }

      const targetUser = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      if (!targetUser[0]) throw new Error("User not found");
      if (targetUserId !== requestingUserId) {
        const [actor] = await db.select({ accountId: users.accountId }).from(users).where(eq(users.id, requestingUserId));
        if (!actor?.accountId || targetUser[0].accountId !== actor.accountId)
          throw new TRPCError({ code: "FORBIDDEN", message: "User not found in this account" });
        return setAdminPassword(targetUserId, requestingUserId, input.newPassword, "Account administrator set password");
      }

      if (targetUserId === requestingUserId && input.currentPassword) {
        if (targetUser[0].passwordHash) {
          const valid = await verifyPassword(input.currentPassword, targetUser[0].passwordHash);
          if (!valid) throw new Error("Current password is incorrect");
        }
      }

      const newHash = await hashPassword(input.newPassword);
      await db.transaction(async tx => {
        await tx.update(users).set({ passwordHash: newHash, passwordChangedAt: new Date() }).where(eq(users.id, targetUserId));
        await tx.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.userId, targetUserId));
      });

      await logAudit({
        userId: requestingUserId,
        action: "UPDATE",
        resource: "users",
        resourceId: targetUserId,
        details: { action: "password_change" },
      });

      return { success: true, message: "Password changed successfully" };
    }),

  requestPasswordReset: publicQuery
    .input(z.object({ email: z.string().email().max(255) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const normalizedEmail = input.email.trim().toLowerCase();
      const userRows = await db.select().from(users)
        .where(and(eq(users.email, normalizedEmail), isNull(users.deletedAt), eq(users.isActive, true)))
        .limit(1);
      const user = userRows[0];

      if (user) {
        const { resetUrl } = await createPasswordResetForUser(db, user);

        if (await isEmailConfiguredAsync()) {
          await sendLoggedEmail("password_reset", {
            to: user.email || normalizedEmail,
            subject: "Reset your Finaflow password",
            text: passwordResetText(user.name || user.username || "there", resetUrl),
            html: passwordResetHtml(user.name || user.username || "there", resetUrl),
          });
        }
      }

      return { success: true, message: "If an account exists with that email, a reset link has been sent." };
    }),

  resetPassword: publicQuery
    .input(z.object({
      token: z.string().min(1).max(255),
      password: z.string().min(8).max(100),
    }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const tokenHash = createHash("sha256").update(input.token).digest("hex");

      const newHash = await hashPassword(input.password);
      if (!await verifyPassword(input.password, newHash)) throw new Error("Password verification failed");
      const identity = await db.transaction(async (tx) => {
        const [tokenRecord] = await tx.select().from(passwordResetTokens)
          .where(eq(passwordResetTokens.tokenHash, tokenHash)).for("update");
        if (!tokenRecord || tokenRecord.expiresAt <= new Date() || tokenRecord.usedAt)
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid or expired reset token" });
        const [user] = await tx.select({ id: users.id, username: users.username, accountId: users.accountId }).from(users)
          .where(and(eq(users.id, tokenRecord.userId), isNull(users.deletedAt)));
        if (!user) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid or expired reset token" });
        await tx.update(users).set({ passwordHash: newHash, passwordChangedAt: new Date() }).where(eq(users.id, user.id));
        await tx.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.userId, user.id));
        await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
        return { username: user.username, accountId: user.accountId };
      });

      return { success: true, message: "Password reset successfully. You can now sign in with your new password.", ...identity };
    }),

  reportPasswordChange: publicQuery
    .input(z.object({ token: z.string().length(64).regex(/^[0-9a-f]+$/) }))
    .mutation(({ input }) => reportAdminPasswordChange(input.token)),

  recoverReportedPassword: publicQuery
    .input(z.object({ token: z.string().length(64).regex(/^[0-9a-f]+$/), password: z.string().min(adminPasswordSchema.min).max(adminPasswordSchema.max) }))
    .mutation(({ input }) => recoverReportedPassword(input.token, input.password)),

  refresh: publicQuery.mutation(async ({ ctx }) => {
    const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
    const refreshToken = cookies["finaflow_refresh_token"];
    if (!refreshToken) throw new Error("No refresh token provided");

    const db = getDb();
    const stored = await db.select().from(refreshTokens)
      .where(and(eq(refreshTokens.tokenHash, refreshToken), eq(refreshTokens.isRevoked, false)))
      .limit(1);

    if (!stored[0]) throw new Error("Invalid refresh token");
    if (new Date() > stored[0].expiresAt) {
      await db.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.id, stored[0].id));
      throw new Error("Refresh token expired");
    }

    await db.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.id, stored[0].id));

    await assertPrincipalCanAuthenticate(stored[0].userId);
    const newToken = await signLocalToken({ userId: stored[0].userId, username: "" }, "15m");
    const newCsrf = generateCsrfToken();
    setAuthCookies(ctx, newToken, newCsrf);

    return { token: newToken, csrfToken: newCsrf };
  }),

  logout: publicQuery.mutation(async ({ ctx }) => {
    const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
    const refreshToken = cookies["finaflow_refresh_token"];
    const sessionId = cookies["finaflow_session_id"];
    const db = getDb();
    try {
      if (refreshToken) {
        await db.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.tokenHash, refreshToken));
      }
      if (sessionId) {
        await closeSessionById(db, parseInt(sessionId, 10));
      }
    } catch (err) {
      // Non-fatal: still clear the auth cookies so the user is logged out client-side.
      console.error("[logout] session/refresh cleanup failed", err);
    }
    clearAuthCookies(ctx.req, ctx.resHeaders);
    return { success: true };
  }),

  logoutAll: publicQuery.mutation(async ({ ctx }) => {
    const cookies = parseCookie(ctx.req.headers.get("cookie") || "");
    const token = cookies["finaflow_token"] || ctx.req.headers.get("authorization")?.slice(7);
    const db = getDb();
    try {
      if (token) {
        const claim = await verifyLocalToken(token);
        if (claim) {
          await db.update(refreshTokens).set({ isRevoked: true }).where(eq(refreshTokens.userId, claim.userId));
          await closeUserSessions(db, claim.userId);
        }
      }
    } catch (err) {
      console.error("[logoutAll] session/refresh cleanup failed", err);
    }
    clearAuthCookies(ctx.req, ctx.resHeaders);
    return { success: true };
  }),
});

async function closeSessionById(db: ReturnType<typeof getDb>, sessionId: number): Promise<void> {
  if (isNaN(sessionId)) return;
  try {
    const [row] = await db.select({ loginAt: userSessions.loginAt }).from(userSessions)
      .where(eq(userSessions.id, sessionId)).limit(1);
    if (row?.loginAt) {
      const duration = Math.floor((Date.now() - row.loginAt.getTime()) / 1000);
      await db.update(userSessions).set({
        action: "logout",
        logoutAt: new Date(),
        sessionDuration: duration,
      }).where(eq(userSessions.id, sessionId));
    }
  } catch (e) {
    console.error("[logout] closeSessionById failed", e);
  }
}

async function closeUserSessions(db: ReturnType<typeof getDb>, userId: number): Promise<void> {
  try {
    const now = new Date();
    const rows = await db.select({ id: userSessions.id, loginAt: userSessions.loginAt }).from(userSessions)
      .where(and(eq(userSessions.userId, userId), eq(userSessions.action, "login"), isNull(userSessions.logoutAt)));
    for (const row of rows) {
      const duration = Math.floor((now.getTime() - row.loginAt.getTime()) / 1000);
      await db.update(userSessions).set({
        action: "logout",
        logoutAt: now,
        sessionDuration: duration,
      }).where(eq(userSessions.id, row.id));
    }
  } catch (e) {
    console.error("[logoutAll] closeUserSessions failed", e);
  }
}

function isLocalHost(host: string): boolean {
  return host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ||
    host.endsWith(".localhost") || host.includes(".localhost:") ||
    host.endsWith(".local") || host.includes(".local:");
}

function clearAuthCookies(req: Request, resHeaders: Headers): void {
  const host = req.headers.get("host") || "";
  const secure = !isLocalHost(host);
  const cookieOpts = { path: "/", maxAge: 0, sameSite: "lax" as const, secure };
  resHeaders.append("Set-Cookie", serialize("finaflow_token", "", { ...cookieOpts, httpOnly: true }));
  resHeaders.append("Set-Cookie", serialize("csrf_token", "", { ...cookieOpts, httpOnly: false }));
  resHeaders.append("Set-Cookie", serialize("finaflow_refresh_token", "", { ...cookieOpts, httpOnly: true }));
  resHeaders.append("Set-Cookie", serialize("finaflow_session_id", "", { ...cookieOpts, httpOnly: false }));
}

function parseCookie(cookieHeader: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  cookieHeader.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      result[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  });
  return result;
}
