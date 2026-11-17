export const pointSchema = `
  CREATE TABLE IF NOT EXISTS demo_point_attempts (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    seller_id text NOT NULL,
    terminal_id text NOT NULL,
    live boolean NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    expected_paid_through text,
    provider_order_id text,
    provider_payment_id text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','review','failed','cancelled')),
    requires_terminal boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    creating_until timestamptz NOT NULL,
    UNIQUE (seller_id, live, provider_order_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members (gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches (gym_id, id)
  );

  CREATE INDEX IF NOT EXISTS demo_point_attempts_member_idx
    ON demo_point_attempts (gym_id, branch_id, member_id, created_at DESC);

  CREATE UNIQUE INDEX IF NOT EXISTS demo_point_pending_terminal_idx
    ON demo_point_attempts (gym_id, terminal_id) WHERE status = 'pending';
`;
