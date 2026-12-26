-- The accepted provider seed is separate from the immutable idempotent request.
-- Existing jobs may have no recorded seed; NULL preserves that uncertainty.
ALTER TABLE image_jobs ADD COLUMN resolved_seed INTEGER
  CHECK (resolved_seed BETWEEN 0 AND 9007199254740991);
