export const whatsappSchema = `
  CREATE TABLE IF NOT EXISTS demo_whatsapp_settings (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    enabled boolean NOT NULL DEFAULT false,
    PRIMARY KEY (gym_id, branch_id),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS demo_whatsapp_consents (
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    phone text NOT NULL,
    consented_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    consented_by uuid NOT NULL,
    evidence text NOT NULL CHECK (length(evidence) BETWEEN 2 AND 250),
    PRIMARY KEY (gym_id, member_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_member_contacts(gym_id, member_id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, consented_by) REFERENCES demo_staff_accounts(gym_id, id)
  );

  CREATE TABLE IF NOT EXISTS demo_whatsapp_reminders (
    id uuid PRIMARY KEY,
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    paid_through_date date NOT NULL,
    paid_through_at timestamptz NOT NULL,
    state text NOT NULL CHECK (state IN ('leased', 'sending', 'accepted', 'retry', 'rejected', 'uncertain', 'cancelled')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    lease_id uuid,
    lease_until timestamptz,
    next_retry_at timestamptz,
    provider_id text,
    detail text,
    updated_at timestamptz NOT NULL,
    UNIQUE (gym_id, member_id, paid_through_date),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS demo_whatsapp_reminders_branch
    ON demo_whatsapp_reminders (gym_id,branch_id,updated_at DESC);
`;
