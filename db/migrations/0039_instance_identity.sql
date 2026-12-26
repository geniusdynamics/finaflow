CREATE TABLE IF NOT EXISTS "instance_identity" (
  "singleton" boolean PRIMARY KEY DEFAULT true CONSTRAINT "instance_identity_singleton" CHECK ("singleton"),
  "installation_id" uuid NOT NULL DEFAULT gen_random_uuid()
);
--> statement-breakpoint
INSERT INTO "instance_identity" ("singleton") VALUES (true) ON CONFLICT DO NOTHING;
