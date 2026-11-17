export const paymentSchema = `
  DO $migration$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conrelid = 'demo_payments'::regclass
      AND conname = 'demo_payments_method_check'
      AND pg_get_constraintdef(oid) LIKE '%mercadopago_point%'
    ) THEN
      ALTER TABLE demo_payments DROP CONSTRAINT IF EXISTS demo_payments_method_check;
      ALTER TABLE demo_payments ADD CONSTRAINT demo_payments_method_check
        CHECK (method IN ('cash','transfer','terminal','online_demo','stripe','mercadopago','spei','clip','mercadopago_point'));
    END IF;
  END
  $migration$;

  CREATE TABLE IF NOT EXISTS demo_desk_terminal_claims (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    provider text NOT NULL CHECK (provider IN ('clip','mercadopago_point')),
    attempt_id uuid NOT NULL,
    PRIMARY KEY (gym_id, member_id),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches (gym_id, id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members (gym_id, id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS demo_payment_attempts (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    expected_paid_through text,
    amount integer NOT NULL CHECK (amount > 0),
    collector_id text NOT NULL,
    checkout_url text,
    member_portal boolean NOT NULL DEFAULT false,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id,id) ON DELETE CASCADE
  );
  ALTER TABLE demo_payment_attempts ADD COLUMN IF NOT EXISTS member_portal boolean NOT NULL DEFAULT false;
  ALTER TABLE demo_payment_attempts ADD COLUMN IF NOT EXISTS mobile_return boolean NOT NULL DEFAULT false;
  CREATE INDEX IF NOT EXISTS demo_payment_attempts_member_idx
    ON demo_payment_attempts (gym_id, member_id, expires_at DESC);

  CREATE TABLE IF NOT EXISTS demo_payment_issues (
    gym_id text NOT NULL,
    id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('failed','refund','dispute','unapplied')),
    member_id uuid NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    created_at timestamptz NOT NULL,
    detail text NOT NULL,
    resolved boolean NOT NULL DEFAULT false,
    PRIMARY KEY (gym_id,id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS demo_payment_issue_reviews (
    gym_id text NOT NULL,
    payment_id uuid NOT NULL,
    PRIMARY KEY (gym_id, payment_id),
    FOREIGN KEY (gym_id, payment_id) REFERENCES demo_payments(gym_id,id) ON DELETE CASCADE
  );
`;
