export const demoGymId = 'matamoros-demo';
export const defaultBranchId = 'matamoros-centro';

export const branchSchema = `
  ALTER TABLE demo_branches ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'Sucursal Matamoros';
  CREATE UNIQUE INDEX IF NOT EXISTS demo_members_branch_email_idx ON demo_members (gym_id, branch_id, email);
  ALTER TABLE demo_members DROP CONSTRAINT IF EXISTS demo_members_gym_id_email_key;
  CREATE TABLE IF NOT EXISTS demo_staff_branches (
    gym_id text NOT NULL,
    staff_id uuid NOT NULL,
    branch_id text NOT NULL,
    PRIMARY KEY (gym_id, staff_id),
    FOREIGN KEY (gym_id, staff_id) REFERENCES demo_staff_accounts(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id)
  );
  INSERT INTO demo_staff_branches (gym_id, staff_id, branch_id)
  SELECT s.gym_id, s.id, b.id FROM demo_staff_accounts s
  JOIN demo_branches b ON b.gym_id = s.gym_id AND b.id = 'matamoros-centro'
  WHERE s.role = 'staff' ON CONFLICT DO NOTHING;
`;
