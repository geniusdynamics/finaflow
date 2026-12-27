import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, publicQuery } from "./middleware";
import { requireCurrentBusiness, requireOwnBusiness } from "./lib/record-scope";
import { getDb } from "./queries/connection";
import { feedbackQuestionnaires, feedbackResponses } from "@db/schema";
import { eq, and, desc, inArray } from "drizzle-orm";

async function requireOwnQuestionnaire(ctx: Parameters<typeof requireCurrentBusiness>[0], id: number) {
  const businessId = await requireCurrentBusiness(ctx);
  const [row] = await getDb().select({ id: feedbackQuestionnaires.id }).from(feedbackQuestionnaires)
    .where(and(eq(feedbackQuestionnaires.id, id), eq(feedbackQuestionnaires.businessId, businessId))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Questionnaire not found" });
}

export const feedbackRouter = createRouter({
  questionnaires: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const businessId = await requireCurrentBusiness(ctx);
    return db.select().from(feedbackQuestionnaires)
      .where(eq(feedbackQuestionnaires.businessId, businessId))
      .orderBy(desc(feedbackQuestionnaires.createdAt));
  }),

  createQuestionnaire: authedQuery
    .input(z.object({
      title: z.string().min(1).max(255),
      description: z.string().optional(),
      questions: z.array(z.object({
        id: z.string(),
        text: z.string().min(1),
        type: z.enum(["text", "rating", "choice", "yes_no"]),
        required: z.boolean().default(false),
        options: z.array(z.string()).optional(),
      })),
      businessId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const businessId = await requireCurrentBusiness(ctx);
      if (input.businessId !== undefined) await requireOwnBusiness(ctx, input.businessId);
      const [result] = await db.insert(feedbackQuestionnaires).values({
        title: input.title,
        description: input.description,
        questions: JSON.stringify(input.questions),
        isActive: true,
        businessId,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();
      return { id: result.id, success: true };
    }),

  updateQuestionnaire: authedQuery
    .input(z.object({
      id: z.number(),
      title: z.string().min(1).max(255).optional(),
      description: z.string().optional(),
      questions: z.array(z.object({
        id: z.string(),
        text: z.string().min(1),
        type: z.enum(["text", "rating", "choice", "yes_no"]),
        required: z.boolean().default(false),
        options: z.array(z.string()).optional(),
      })).optional(),
      isActive: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnQuestionnaire(ctx, input.id);
      const db = getDb();
      const { id, ...raw } = input;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: any = { ...raw };
      if (raw.questions) updates.questions = JSON.stringify(raw.questions);
      await db.update(feedbackQuestionnaires).set(updates).where(eq(feedbackQuestionnaires.id, id));
      return { success: true };
    }),

  deleteQuestionnaire: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnQuestionnaire(ctx, input.id);
      // The table has no soft-delete column, so the questionnaire goes with its answers.
      await getDb().transaction(async (tx) => {
        await tx.delete(feedbackResponses).where(eq(feedbackResponses.questionnaireId, input.id));
        await tx.delete(feedbackQuestionnaires).where(eq(feedbackQuestionnaires.id, input.id));
      });
      return { success: true };
    }),

  // Public — no auth required for submitting
  submitResponse: publicQuery
    .input(z.object({
      questionnaireId: z.number(),
      respondentName: z.string().optional(),
      respondentEmail: z.string().optional(),
      answers: z.record(z.string(), z.string()),
    }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const [open] = await db.select({ id: feedbackQuestionnaires.id }).from(feedbackQuestionnaires)
        .where(and(eq(feedbackQuestionnaires.id, input.questionnaireId), eq(feedbackQuestionnaires.isActive, true))).limit(1);
      if (!open) throw new TRPCError({ code: "NOT_FOUND", message: "Questionnaire not found or closed" });
      await db.insert(feedbackResponses).values({
        questionnaireId: input.questionnaireId,
        respondentName: input.respondentName,
        respondentEmail: input.respondentEmail,
        answers: JSON.stringify(input.answers),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();
      return { success: true };
    }),

  responses: authedQuery
    .input(z.object({ questionnaireId: z.number().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const businessId = await requireCurrentBusiness(ctx);
      if (input?.questionnaireId) await requireOwnQuestionnaire(ctx, input.questionnaireId);
      const own = db.select({ id: feedbackQuestionnaires.id }).from(feedbackQuestionnaires)
        .where(eq(feedbackQuestionnaires.businessId, businessId));
      const conditions = [inArray(feedbackResponses.questionnaireId, own)];
      if (input?.questionnaireId) conditions.push(eq(feedbackResponses.questionnaireId, input.questionnaireId));
      const rows = await db.select().from(feedbackResponses)
        .where(and(...conditions))
        .orderBy(desc(feedbackResponses.createdAt));
      return rows.map(r => ({ ...r, answers: typeof r.answers === "string" ? JSON.parse(r.answers) : r.answers }));
    }),
});

