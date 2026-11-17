export const classSchema = `
  CREATE TABLE IF NOT EXISTS demo_classes (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL,
    starts_at timestamptz NOT NULL,
    capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 100),
    cancelled_at timestamptz,
    PRIMARY KEY (gym_id, branch_id, id),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS demo_classes_schedule_idx
    ON demo_classes (gym_id, branch_id, starts_at, id);

  CREATE UNIQUE INDEX IF NOT EXISTS demo_members_branch_identity_idx
    ON demo_members (gym_id, branch_id, id);

  CREATE TABLE IF NOT EXISTS demo_class_bookings (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    class_id uuid NOT NULL,
    member_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('reserved', 'waitlisted')),
    queue_order bigint GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY (gym_id, branch_id, class_id, member_id),
    FOREIGN KEY (gym_id, branch_id, class_id) REFERENCES demo_classes(gym_id, branch_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id, member_id) REFERENCES demo_members(gym_id, branch_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS demo_class_bookings_queue_idx
    ON demo_class_bookings (gym_id, branch_id, class_id, status, queue_order);
  CREATE INDEX IF NOT EXISTS demo_class_bookings_member_idx
    ON demo_class_bookings (gym_id, branch_id, member_id);
`;
