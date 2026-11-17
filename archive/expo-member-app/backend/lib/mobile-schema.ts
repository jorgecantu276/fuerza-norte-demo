export const mobileSchema = `
  CREATE TABLE IF NOT EXISTS demo_mobile_sessions (
    token_hash text PRIMARY KEY,
    invite_hash text NOT NULL UNIQUE,
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS demo_mobile_sessions_member_idx ON demo_mobile_sessions (gym_id, member_id);

  CREATE TABLE IF NOT EXISTS demo_member_deletion_requests (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamptz,
    UNIQUE (gym_id, member_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE
  );
`;
