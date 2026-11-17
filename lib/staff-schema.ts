export const staffSchema = `
  CREATE TABLE IF NOT EXISTS demo_staff_accounts (
    gym_id text NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'staff')),
    password_hash text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (gym_id, id),
    UNIQUE (gym_id, email)
  );

  CREATE TABLE IF NOT EXISTS demo_staff_sessions (
    gym_id text NOT NULL,
    staff_id uuid NOT NULL,
    token_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (gym_id, staff_id) REFERENCES demo_staff_accounts(gym_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS demo_staff_sessions_account_idx ON demo_staff_sessions(gym_id, staff_id);
  CREATE INDEX IF NOT EXISTS demo_staff_sessions_expiry_idx ON demo_staff_sessions(gym_id, expires_at);

  CREATE TABLE IF NOT EXISTS demo_staff_login_windows (
    gym_id text NOT NULL,
    bucket text NOT NULL,
    started_at timestamptz NOT NULL,
    attempts integer NOT NULL CHECK (attempts > 0),
    PRIMARY KEY (gym_id, bucket)
  );
`;
