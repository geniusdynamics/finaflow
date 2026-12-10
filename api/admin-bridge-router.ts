// ABOUTME: Superadmin procedures for the FinaBill bridge panel.
// ABOUTME: The secret is write-only: the panel sees whether one is stored,
// ABOUTME: never its value.

import { z } from "zod";
import { createRouter, adminProcedure } from "./middleware";
import {
  clearFinabillDeliveries,
  getFinabillBridgeConfig,
  listFinabillDeliveries,
  saveFinabillBridgeConfig,
  testFinabillBridge,
} from "./lib/finabill-bridge";

export const adminBridgeRouter = createRouter({
  get: adminProcedure.query(() => getFinabillBridgeConfig()),

  save: adminProcedure
    .input(
      z.object({
        url: z.string().trim().max(500),
        secret: z.string().trim().max(200).optional(),
        enabled: z.boolean().optional(),
        clearSecret: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => saveFinabillBridgeConfig(input)),

  test: adminProcedure.mutation(() => testFinabillBridge()),

  deliveries: adminProcedure.query(() => listFinabillDeliveries()),

  clearDeliveries: adminProcedure.mutation(async () => {
    await clearFinabillDeliveries();
    return { cleared: true };
  }),
});
