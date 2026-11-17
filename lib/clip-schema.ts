export const clipSchema = `
  CREATE TABLE IF NOT EXISTS demo_clip_attempts (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    expected_paid_through text,
    terminal_serial text NOT NULL,
    provider_id text UNIQUE,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','review','failed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at timestamptz,
    FOREIGN KEY (gym_id, branch_id, member_id) REFERENCES demo_members(gym_id, branch_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS demo_clip_attempts_member_idx
    ON demo_clip_attempts (gym_id, branch_id, member_id, created_at DESC);

  CREATE UNIQUE INDEX IF NOT EXISTS demo_clip_attempts_terminal_open_idx
    ON demo_clip_attempts (terminal_serial) WHERE finished_at IS NULL;
`;
