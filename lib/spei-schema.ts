export const speiSchema = `
  DO $migration$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conrelid = 'demo_payments'::regclass
      AND conname = 'demo_payments_method_check'
      AND pg_get_constraintdef(oid) LIKE '%spei%'
    ) THEN
      ALTER TABLE demo_payments DROP CONSTRAINT IF EXISTS demo_payments_method_check;
      ALTER TABLE demo_payments ADD CONSTRAINT demo_payments_method_check
        CHECK (method IN ('cash','transfer','terminal','online_demo','stripe','mercadopago','spei'));
    END IF;
  END
  $migration$;

  CREATE TABLE IF NOT EXISTS demo_spei_orders (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    merchant_id text NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    expected_paid_through text,
    payment_instructions jsonb,
    provider_charge_id text,
    expires_at timestamptz NOT NULL,
    creating_until timestamptz NOT NULL,
    UNIQUE (merchant_id, provider_charge_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members (gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches (gym_id, id)
  );

  CREATE INDEX IF NOT EXISTS demo_spei_orders_member_idx
    ON demo_spei_orders (gym_id, branch_id, member_id, expires_at DESC);

  CREATE TABLE IF NOT EXISTS demo_spei_webhook_setup (
    merchant_id text PRIMARY KEY,
    code text NOT NULL,
    expires_at timestamptz NOT NULL
  );
`;
