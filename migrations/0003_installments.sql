-- Tuition is large and often paid in installments by bank transfer. Two additions:
-- 1. A payment plan per enrollment: the dates and amounts the family agreed to pay (deposit included).
-- 2. Bank transfers start as "pending" until someone with money access confirms the money is in the bank.
--    Only received payments count toward the balance. Existing payments were all confirmed by hand, so they stay received.

ALTER TABLE payments ADD COLUMN status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('pending','received','rejected'));
ALTER TABLE payments ADD COLUMN confirmed_by TEXT;
ALTER TABLE payments ADD COLUMN confirmed_at TEXT;
CREATE INDEX idx_payments_status ON payments(status);

CREATE TABLE installments (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id),
  seq INTEGER NOT NULL,
  due_on TEXT NOT NULL,            -- YYYY-MM-DD
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  label TEXT,                      -- "Deposit", "Installment 2"…
  created_at TEXT NOT NULL,
  UNIQUE (enrollment_id, seq)
);
CREATE INDEX idx_installments_enrollment ON installments(enrollment_id);
CREATE INDEX idx_installments_due ON installments(due_on);
