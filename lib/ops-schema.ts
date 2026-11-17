export const opsSchema = `
  CREATE TABLE IF NOT EXISTS demo_member_contacts (
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    phone text NOT NULL CHECK (phone ~ '^\\+(52[0-9]{10}|1[0-9]{10})$'),
    PRIMARY KEY (gym_id, member_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS demo_cash_shifts (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    opened_by uuid NOT NULL,
    opening_amount integer NOT NULL CHECK (opening_amount >= 0),
    closed_at timestamptz,
    closed_by uuid,
    counted_amount integer CHECK (counted_amount >= 0),
    snapshot jsonb,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id),
    FOREIGN KEY (gym_id, opened_by) REFERENCES demo_staff_accounts(gym_id, id),
    FOREIGN KEY (gym_id, closed_by) REFERENCES demo_staff_accounts(gym_id, id),
    CHECK (
      (closed_at IS NULL AND closed_by IS NULL AND counted_amount IS NULL AND snapshot IS NULL)
      OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND counted_amount IS NOT NULL AND snapshot IS NOT NULL)
    )
  );
  CREATE UNIQUE INDEX IF NOT EXISTS demo_cash_shifts_one_open_idx
    ON demo_cash_shifts (gym_id, branch_id) WHERE closed_at IS NULL;
  CREATE INDEX IF NOT EXISTS demo_cash_shifts_history_idx
    ON demo_cash_shifts (gym_id, branch_id, closed_at DESC) WHERE closed_at IS NOT NULL;

  ALTER TABLE demo_payments ADD COLUMN IF NOT EXISTS cash_shift_id uuid REFERENCES demo_cash_shifts(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS demo_payments_cash_shift_idx ON demo_payments (cash_shift_id) WHERE cash_shift_id IS NOT NULL;
`;
