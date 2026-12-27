// Disposable source for the opt-in FinaBill cross-controller integration test.
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
  businesses,
  customerAccounts,
  instanceControllers,
  users,
} from "@db/schema";
import { getDb } from "../../queries/connection";
import {
  generateInstanceKey,
  hashInstanceKey,
  instanceKeyPrefix,
} from "../../lib/instance-auth";
import instance from "../../routes/v1/instance";

async function start() {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !process.send ||
    url.pathname !== "/cross_flow_test" ||
    !url.searchParams.get("host")?.startsWith("/")
  )
    throw new Error("Use a disposable local cross_flow_test database");
  const db = getDb();
  if ((await db.select().from(customerAccounts).limit(1)).length)
    throw new Error("Expected empty source");
  const apiKey = generateInstanceKey();
  await db.insert(instanceControllers).values({
    name: "Cross test",
    controllerId: "cross-local",
    scopes: ["instance:read"],
    keyHash: await hashInstanceKey(apiKey),
    keyPrefix: instanceKeyPrefix(apiKey),
  });
  const accountId = "remote";
  const [account] = await db
    .insert(customerAccounts)
    .values({ accountId, name: "Remote" })
    .returning();
  const identity = { accountId, accountRefId: account.id };
  const [owner] = await db
    .insert(users)
    .values({
      ...identity,
      username: "remote",
      name: "Same Owner",
      role: "owner",
      email: "same@example.test",
    })
    .returning();
  for (const slug of ["remote-one", "remote-two", "remote-three"])
    await db.insert(businesses).values({ ...identity, slug, name: slug });
  const app = new Hono().route("/api/v1/instance", instance);
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, ({ port }) =>
    process.send!({ port, apiKey, ownerId: owner.id })
  );
}
void start();
