export const checkInSchema = `
  CREATE TABLE IF NOT EXISTS demo_check_in_codes (
    token_hash text PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id)
  );
  CREATE INDEX IF NOT EXISTS demo_check_in_codes_member ON demo_check_in_codes (gym_id, branch_id, member_id);
  CREATE TABLE IF NOT EXISTS demo_check_ins (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    checked_in_at timestamptz NOT NULL,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id),
    FOREIGN KEY (gym_id, staff_id) REFERENCES demo_staff_accounts(gym_id, id)
  );
  ALTER TABLE demo_check_ins ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'qr'
    CHECK (method IN ('qr', 'fingerprint'));
  CREATE INDEX IF NOT EXISTS demo_check_ins_recent ON demo_check_ins (gym_id, branch_id, checked_in_at DESC);
`;
