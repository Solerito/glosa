ALTER TABLE "loans" ADD COLUMN "reviewer_id" integer;
ALTER TABLE "loans"
  ADD CONSTRAINT "loans_reviewer_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users" ("id");
