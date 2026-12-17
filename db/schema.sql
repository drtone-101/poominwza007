-- nokluang-parts Phase 3 schema (PRD section 11 + auth tables).
-- Enums mirror js/enums.js exactly.
CREATE TYPE role AS ENUM ('EN_TECHNICIAN', 'EN_SUPERVISOR', 'AC');
CREATE TYPE request_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE movement_type AS ENUM ('RECEIVE', 'ISSUE', 'ADJUST');
CREATE TYPE brand AS ENUM ('WAG', 'QW');

-- user: display_name only (NFR-03). username/password_hash/is_active added for Phase 3 login.
CREATE TABLE users (
  user_id        text PRIMARY KEY,
  display_name   text NOT NULL CHECK (length(trim(display_name)) > 0),
  role           role NOT NULL,
  username       text NOT NULL CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  password_hash  text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_uq ON users (username);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(user_id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE login_attempts (
  username      text NOT NULL,
  success       boolean NOT NULL,
  attempted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_idx ON login_attempts (username, attempted_at);

CREATE TABLE branches (
  branch_id  text PRIMARY KEY,
  name       text NOT NULL,
  brand      brand NOT NULL
);

CREATE TABLE parts (
  part_id    text PRIMARY KEY,
  part_code  text NOT NULL,
  name_th    text NOT NULL,
  category   text NOT NULL,
  unit       text NOT NULL,
  is_active  boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX parts_code_uq ON parts (lower(part_code));

CREATE TABLE stock_locations (
  location_id  text PRIMARY KEY,
  name         text NOT NULL,
  type         text NOT NULL
);

CREATE TABLE withdrawal_requests (
  request_id      text PRIMARY KEY,
  part_id         text NOT NULL REFERENCES parts(part_id),
  qty             integer NOT NULL CHECK (qty > 0),
  branch_id       text NOT NULL REFERENCES branches(branch_id),
  job_ref         text,
  status          request_status NOT NULL DEFAULT 'PENDING',
  requested_by    text NOT NULL REFERENCES users(user_id),
  form_opened_at  timestamptz NOT NULL,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  decided_by      text REFERENCES users(user_id),
  decided_at      timestamptz,
  reject_reason   text
);
CREATE INDEX wr_pending_idx ON withdrawal_requests (part_id) WHERE status = 'PENDING';

-- append-only (FR-09, BR-10). ADJUST.qty is a signed delta.
CREATE TABLE stock_movements (
  movement_id    text PRIMARY KEY,
  part_id        text NOT NULL REFERENCES parts(part_id),
  location_id    text NOT NULL REFERENCES stock_locations(location_id),
  movement_type  movement_type NOT NULL,
  qty            integer NOT NULL CHECK (qty <> 0),
  reason         text,
  request_id     text REFERENCES withdrawal_requests(request_id),
  created_by     text NOT NULL REFERENCES users(user_id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (movement_type = 'ADJUST' OR qty > 0)
);
CREATE INDEX sm_part_idx ON stock_movements (part_id, location_id);

CREATE FUNCTION forbid_movement_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only (BR-10)';
END $$;
CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_movement_change();
CREATE TRIGGER stock_movements_no_truncate
  BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_movement_change();

-- stock_balance (derived)
CREATE VIEW stock_balance AS
SELECT p.part_id,
       l.location_id,
       COALESCE((SELECT sum(CASE WHEN m.movement_type = 'ISSUE' THEN -m.qty ELSE m.qty END)
                   FROM stock_movements m
                  WHERE m.part_id = p.part_id AND m.location_id = l.location_id), 0)::int AS on_hand,
       COALESCE((SELECT sum(r.qty) FROM withdrawal_requests r
                  WHERE r.part_id = p.part_id AND r.status = 'PENDING'), 0)::int AS reserved
  FROM parts p CROSS JOIN stock_locations l;

-- seed reference data (sample branches; real list pending)
INSERT INTO stock_locations VALUES ('loc_central', 'คลังกลาง', 'CENTRAL');
INSERT INTO branches VALUES
  ('br_wag_01', 'WAG สาขาตัวอย่าง 1', 'WAG'),
  ('br_wag_02', 'WAG สาขาตัวอย่าง 2', 'WAG'),
  ('br_qw_01',  'QW สาขาตัวอย่าง 1',  'QW'),
  ('br_qw_02',  'QW สาขาตัวอย่าง 2',  'QW');
