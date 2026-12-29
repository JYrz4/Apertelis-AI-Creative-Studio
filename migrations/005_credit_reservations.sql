-- Only synchronous live operations; image_jobs retain their own lifecycle.
CREATE TABLE credit_reservations (
  id TEXT PRIMARY KEY,
  principal_id INTEGER NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  period INTEGER NOT NULL,
  cost INTEGER NOT NULL CHECK (cost > 0),
  allowance INTEGER NOT NULL CHECK (allowance >= cost),
  owner_pid INTEGER NOT NULL CHECK (owner_pid > 0),
  lease_until INTEGER NOT NULL
) STRICT;
CREATE INDEX credit_reservations_owner ON credit_reservations(principal_id);
