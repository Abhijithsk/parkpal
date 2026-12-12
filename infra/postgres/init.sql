-- ============================================================================
-- ParkPal — PostgreSQL schema, safety triggers, CDC publication and seed data
-- Executed once by the postgres image (as 10-init.sql, after 00-roles.sh).
-- Safe to run standalone against an empty database for testing.
--
-- Design notes
--   * Rides/restaurants use human-readable slug PKs (stable across envs, handy in demos/topics);
--     transactional rows use UUIDs.
--   * Height safety is enforced IN THE DATABASE (trigger) as the last line of defence behind the agent's
--     deterministic guardrails.py: no code path (LLM, BFF bug, manual SQL) can seat a rider below the
--     ride's minimum height.
--   * Slot capacity is enforced with an atomic UPDATE ... WHERE booked + n <= capacity inside a trigger:
--     the row lock serialises concurrent bookings, so overbooking is impossible under the opening rush.
--   * rides / reservations / food_orders are REPLICA IDENTITY FULL so Debezium emits complete `before`
--     images (alert-service needs old status vs new status).
-- ============================================================================
\set ON_ERROR_STOP on

BEGIN;

-- Roles are normally created by 00-roles.sh (with passwords). Create NOLOGIN stand-ins so this file also
-- works standalone.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'debezium') THEN
    CREATE ROLE debezium NOLOGIN REPLICATION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkpal_ro') THEN
    CREATE ROLE parkpal_ro NOLOGIN;
  END IF;
END $$;

-- ───────────────────────────── Types ─────────────────────────────
CREATE TYPE ride_environment   AS ENUM ('indoor', 'outdoor');
CREATE TYPE ride_status        AS ENUM ('open', 'closed', 'paused', 'weather_hold', 'maintenance');
CREATE TYPE reservation_status AS ENUM ('held', 'confirmed', 'redeemed', 'cancelled', 'expired', 'rebooked');
CREATE TYPE guest_ride_role    AS ENUM ('rider', 'non_rider');
CREATE TYPE restaurant_status  AS ENUM ('open', 'closed');
CREATE TYPE food_order_status  AS ENUM ('placed', 'preparing', 'ready', 'picked_up', 'cancelled');

-- ───────────────────────────── Helpers ─────────────────────────────
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ───────────────────────────── Families & guests ─────────────────────────────
CREATE TABLE families (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text        NOT NULL CHECK (length(btrim(name)) > 0),
  email       text        NOT NULL UNIQUE CHECK (email = lower(email) AND position('@' in email) > 1),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE guests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id   uuid        NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (length(btrim(name)) > 0),
  height_cm   integer     NOT NULL CHECK (height_cm BETWEEN 40 AND 230),
  is_child    boolean     NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_id, name)
);
CREATE INDEX guests_family_idx ON guests (family_id);

-- ───────────────────────────── Rides & slots ─────────────────────────────
CREATE TABLE rides (
  id                 text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text             NOT NULL,
  zone               text             NOT NULL,
  environment        ride_environment NOT NULL,
  min_height_cm      integer          NOT NULL DEFAULT 0 CHECK (min_height_cm BETWEEN 0 AND 200),
  thrill_level       smallint         NOT NULL CHECK (thrill_level BETWEEN 1 AND 5),
  status             ride_status      NOT NULL DEFAULT 'open',
  wait_minutes       integer          NOT NULL DEFAULT 0 CHECK (wait_minutes BETWEEN 0 AND 600),
  capacity_per_hour  integer          NOT NULL CHECK (capacity_per_hour > 0),
  map_x              integer          NOT NULL CHECK (map_x BETWEEN 0 AND 1000),
  map_y              integer          NOT NULL CHECK (map_y BETWEEN 0 AND 1000),
  created_at         timestamptz      NOT NULL DEFAULT now(),
  updated_at         timestamptz      NOT NULL DEFAULT now()
);
CREATE INDEX rides_env_status_idx ON rides (environment, status);
CREATE TRIGGER rides_set_updated_at BEFORE UPDATE ON rides
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ride_slots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id     text        NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  slot_start  timestamptz NOT NULL,
  slot_end    timestamptz NOT NULL,
  capacity    integer     NOT NULL CHECK (capacity > 0),
  booked      integer     NOT NULL DEFAULT 0,
  CONSTRAINT slot_window_valid       CHECK (slot_end > slot_start),
  CONSTRAINT slot_booked_in_capacity CHECK (booked BETWEEN 0 AND capacity),
  UNIQUE (ride_id, slot_start),
  UNIQUE (id, ride_id)                      -- target for the composite FK from reservations
);
CREATE INDEX ride_slots_start_idx ON ride_slots (slot_start);

-- Idempotent slot generator (15-minute return windows). Called by seed below and by the BFF/ride-sim to
-- roll the schedule forward.
CREATE FUNCTION ensure_ride_slots(p_from timestamptz, p_to timestamptz)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  INSERT INTO ride_slots (ride_id, slot_start, slot_end, capacity)
  SELECT r.id, s, s + interval '15 minutes',
         CASE WHEN r.thrill_level >= 4 THEN 24 ELSE 40 END
    FROM rides r
    CROSS JOIN generate_series(date_trunc('hour', p_from), p_to, interval '15 minutes') AS s
   WHERE s >= p_from
  ON CONFLICT (ride_id, slot_start) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ───────────────────────────── Reservations (virtual pass) ─────────────────────────────
CREATE TABLE reservations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id      uuid               NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  ride_id        text               NOT NULL,
  slot_id        uuid               NOT NULL,
  status         reservation_status NOT NULL DEFAULT 'confirmed',
  rider_count    integer            NOT NULL CHECK (rider_count BETWEEN 1 AND 10),
  rebooked_from  uuid               REFERENCES reservations(id),
  cancel_reason  text,
  created_at     timestamptz        NOT NULL DEFAULT now(),
  updated_at     timestamptz        NOT NULL DEFAULT now(),
  FOREIGN KEY (slot_id, ride_id) REFERENCES ride_slots (id, ride_id),   -- slot must belong to the ride
  FOREIGN KEY (ride_id) REFERENCES rides (id)
);
CREATE INDEX reservations_family_status_idx ON reservations (family_id, status);
CREATE INDEX reservations_slot_idx          ON reservations (slot_id);
CREATE INDEX reservations_active_ride_idx   ON reservations (ride_id) WHERE status IN ('held', 'confirmed');
CREATE TRIGGER reservations_set_updated_at BEFORE UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE reservation_guests (
  reservation_id uuid            NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id       uuid            NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  role           guest_ride_role NOT NULL DEFAULT 'rider',
  PRIMARY KEY (reservation_id, guest_id)
);
CREATE INDEX reservation_guests_guest_idx ON reservation_guests (guest_id);

-- Atomic slot accounting. The UPDATE takes a row lock on the slot, so two concurrent bookings of the last
-- seats serialise and exactly one wins (no read-then-write race in application code).
CREATE FUNCTION reservations_slot_accounting() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_active boolean;
  new_active boolean;
BEGIN
  new_active := NEW.status IN ('held', 'confirmed');

  IF TG_OP = 'INSERT' THEN
    IF new_active THEN
      UPDATE ride_slots SET booked = booked + NEW.rider_count
       WHERE id = NEW.slot_id AND booked + NEW.rider_count <= capacity;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'slot_full: slot % cannot take % more riders', NEW.slot_id, NEW.rider_count
          USING ERRCODE = '23514', HINT = 'Pick another return-time slot.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.slot_id IS DISTINCT FROM OLD.slot_id
     OR NEW.rider_count IS DISTINCT FROM OLD.rider_count
     OR NEW.ride_id IS DISTINCT FROM OLD.ride_id THEN
    RAISE EXCEPTION 'reservation slot/ride/rider_count are immutable; cancel and create a new reservation (rebooked_from)'
      USING ERRCODE = '23514';
  END IF;

  old_active := OLD.status IN ('held', 'confirmed');
  IF old_active AND NOT new_active THEN
    UPDATE ride_slots SET booked = GREATEST(booked - OLD.rider_count, 0) WHERE id = OLD.slot_id;
  ELSIF NOT old_active AND new_active THEN
    UPDATE ride_slots SET booked = booked + NEW.rider_count
     WHERE id = NEW.slot_id AND booked + NEW.rider_count <= capacity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'slot_full: slot % cannot take % more riders', NEW.slot_id, NEW.rider_count
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reservations_slot_accounting_ins BEFORE INSERT ON reservations
  FOR EACH ROW EXECUTE FUNCTION reservations_slot_accounting();
CREATE TRIGGER reservations_slot_accounting_upd BEFORE UPDATE OF status, slot_id, rider_count, ride_id ON reservations
  FOR EACH ROW EXECUTE FUNCTION reservations_slot_accounting();

-- Deterministic height-safety guard (defence in depth behind concierge-agent/guardrails.py).
CREATE FUNCTION reservation_guest_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  res_family  uuid;
  ride_name   text;
  ride_min    integer;
  g_family    uuid;
  g_name      text;
  g_height    integer;
BEGIN
  SELECT r.family_id, rd.name, rd.min_height_cm
    INTO res_family, ride_name, ride_min
    FROM reservations r JOIN rides rd ON rd.id = r.ride_id
   WHERE r.id = NEW.reservation_id;

  SELECT g.family_id, g.name, g.height_cm
    INTO g_family, g_name, g_height
    FROM guests g WHERE g.id = NEW.guest_id;

  IF g_family IS DISTINCT FROM res_family THEN
    RAISE EXCEPTION 'guest_family_mismatch: guest % does not belong to the reservation''s family', NEW.guest_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.role = 'rider' AND g_height < ride_min THEN
    RAISE EXCEPTION 'height_safety_violation: % (% cm) is below the % cm minimum for %',
      g_name, g_height, ride_min, ride_name
      USING ERRCODE = '23514',
            HINT = 'Mark the guest as non_rider or choose a ride with a lower minimum height.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reservation_guests_guard BEFORE INSERT OR UPDATE ON reservation_guests
  FOR EACH ROW EXECUTE FUNCTION reservation_guest_guard();

-- A ride's minimum height may only be RAISED if no active reservation would become unsafe.
CREATE FUNCTION rides_height_change_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.min_height_cm > OLD.min_height_cm AND EXISTS (
       SELECT 1
         FROM reservations r
         JOIN reservation_guests rg ON rg.reservation_id = r.id AND rg.role = 'rider'
         JOIN guests g ON g.id = rg.guest_id
        WHERE r.ride_id = NEW.id AND r.status IN ('held', 'confirmed')
          AND g.height_cm < NEW.min_height_cm) THEN
    RAISE EXCEPTION 'height_change_conflict: active reservations include riders below the new % cm minimum', NEW.min_height_cm
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER rides_height_change BEFORE UPDATE OF min_height_cm ON rides
  FOR EACH ROW EXECUTE FUNCTION rides_height_change_guard();

-- ───────────────────────────── Dining ─────────────────────────────
CREATE TABLE restaurants (
  id            text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name          text              NOT NULL,
  zone          text              NOT NULL,
  environment   ride_environment  NOT NULL,
  prep_minutes  integer           NOT NULL CHECK (prep_minutes BETWEEN 1 AND 90),
  status        restaurant_status NOT NULL DEFAULT 'open',
  map_x         integer           NOT NULL CHECK (map_x BETWEEN 0 AND 1000),
  map_y         integer           NOT NULL CHECK (map_y BETWEEN 0 AND 1000)
);

CREATE TABLE menu_items (
  id             text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  restaurant_id  text    NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name           text    NOT NULL,
  category       text    NOT NULL,
  price_cents    integer NOT NULL CHECK (price_cents > 0),
  available      boolean NOT NULL DEFAULT true
);
CREATE INDEX menu_items_restaurant_idx ON menu_items (restaurant_id);

CREATE TABLE food_orders (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id            uuid              NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  restaurant_id        text              NOT NULL REFERENCES restaurants(id),
  status               food_order_status NOT NULL DEFAULT 'placed',
  pickup_code          text              NOT NULL CHECK (pickup_code ~ '^[A-Z0-9]{4}$'),
  total_cents          integer           NOT NULL CHECK (total_cents >= 0),
  placed_at            timestamptz       NOT NULL DEFAULT now(),
  estimated_ready_at   timestamptz,
  ready_at             timestamptz,
  picked_up_at         timestamptz,
  updated_at           timestamptz       NOT NULL DEFAULT now()
);
CREATE INDEX food_orders_family_status_idx     ON food_orders (family_id, status);
CREATE INDEX food_orders_restaurant_status_idx ON food_orders (restaurant_id, status);
-- pickup codes only need to be unique among orders still on the counter
CREATE UNIQUE INDEX food_orders_active_pickup_code_uq
  ON food_orders (restaurant_id, pickup_code) WHERE status IN ('placed', 'preparing', 'ready');
CREATE TRIGGER food_orders_set_updated_at BEFORE UPDATE ON food_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE food_order_items (
  order_id          uuid    NOT NULL REFERENCES food_orders(id) ON DELETE CASCADE,
  menu_item_id      text    NOT NULL REFERENCES menu_items(id),
  quantity          integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price_cents  integer NOT NULL CHECK (unit_price_cents > 0),
  PRIMARY KEY (order_id, menu_item_id)
);

-- ───────────────────────────── CDC (Debezium) ─────────────────────────────
-- Full row images on UPDATE/DELETE so consumers get `before` values.
ALTER TABLE rides         REPLICA IDENTITY FULL;
ALTER TABLE reservations  REPLICA IDENTITY FULL;
ALTER TABLE food_orders   REPLICA IDENTITY FULL;

-- Created here (not by the connector) so Debezium runs with publication.autocreate.mode=disabled and
-- needs no table ownership.
CREATE PUBLICATION parkpal_cdc FOR TABLE public.rides, public.reservations, public.food_orders;

GRANT USAGE ON SCHEMA public TO debezium, parkpal_ro;
GRANT SELECT ON public.rides, public.reservations, public.food_orders TO debezium;  -- initial snapshot
GRANT SELECT ON ALL TABLES IN SCHEMA public TO parkpal_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO parkpal_ro;

-- ───────────────────────────── Seed data ─────────────────────────────
-- 8 rides: 4 outdoor (rain-sensitive), 4 indoor (rain-safe rebooking targets)
INSERT INTO rides (id, name, zone, environment, min_height_cm, thrill_level, status, wait_minutes, capacity_per_hour, map_x, map_y) VALUES
  ('thunder-run',      'Thunder Run',      'Frontier Ridge', 'outdoor', 120, 5, 'open', 45, 1200, 820, 180),
  ('space-dome',       'Space Dome',       'Galaxy Quarter', 'indoor',  100, 3, 'open', 20,  900, 300, 240),
  ('splash-canyon',    'Splash Canyon',    'Frontier Ridge', 'outdoor', 107, 3, 'open', 35, 1000, 700, 420),
  ('cosmic-carousel',  'Cosmic Carousel',  'Galaxy Quarter', 'indoor',    0, 1, 'open', 10,  700, 260, 380),
  ('haunted-hollow',   'Haunted Hollow',   'Spooky Lane',    'indoor',  110, 3, 'open', 25,  800, 480, 130),
  ('sky-swing',        'Sky Swing',        'Frontier Ridge', 'outdoor', 122, 4, 'open', 30,  600, 900, 330),
  ('mirror-maze',      'Mirror Maze',      'Spooky Lane',    'indoor',    0, 1, 'open',  5,  500, 540, 300),
  ('galaxy-railway',   'Galaxy Railway',   'Galaxy Quarter', 'outdoor',  90, 2, 'open', 15,  900, 150, 520);

-- 4 restaurants (2 indoor, 2 outdoor); Cafe Nimbus is indoor with an 8 minute prep time
INSERT INTO restaurants (id, name, zone, environment, prep_minutes, status, map_x, map_y) VALUES
  ('cafe-nimbus',   'Cafe Nimbus',   'Galaxy Quarter', 'indoor',   8, 'open', 320, 300),
  ('galaxy-pizza',  'Galaxy Pizza',  'Galaxy Quarter', 'indoor',  12, 'open', 220, 450),
  ('thunder-grill', 'Thunder Grill', 'Frontier Ridge', 'outdoor', 14, 'open', 760, 260),
  ('sunny-scoops',  'Sunny Scoops',  'Frontier Ridge', 'outdoor',  4, 'open', 640, 480);

INSERT INTO menu_items (id, restaurant_id, name, category, price_cents, available) VALUES
  ('nimbus-latte',         'cafe-nimbus',   'Cloud Latte',            'drink',   495, true),
  ('nimbus-croissant',     'cafe-nimbus',   'Almond Croissant',       'snack',   425, true),
  ('nimbus-grilled-cheese','cafe-nimbus',   'Grilled Cheese Melt',    'meal',    895, true),
  ('pizza-margherita',     'galaxy-pizza',  'Margherita Slice',       'meal',    650, true),
  ('pizza-pepperoni',      'galaxy-pizza',  'Pepperoni Slice',        'meal',    700, true),
  ('pizza-lemonade',       'galaxy-pizza',  'Fresh Lemonade',         'drink',   395, true),
  ('grill-burger',         'thunder-grill', 'Thunder Burger',         'meal',   1295, true),
  ('grill-fries',          'thunder-grill', 'Loaded Fries',           'snack',   695, true),
  ('grill-shake',          'thunder-grill', 'Chocolate Shake',        'drink',   595, true),
  ('scoops-cone',          'sunny-scoops',  'Double Scoop Cone',      'dessert', 550, true),
  ('scoops-sundae',        'sunny-scoops',  'Rainbow Sundae',         'dessert', 750, true),
  ('scoops-sorbet',        'sunny-scoops',  'Mango Sorbet Cup',       'dessert', 450, true);

-- Sample family: the Raos. Maya (105 cm) is below Thunder Run's 120 cm minimum, so she is booked as a
-- NON-RIDER (waits with a parent / rider switch). Space Dome (100 cm) is rain-safe AND within her height,
-- which is exactly the choice the concierge agent's guardrails must get right.
INSERT INTO families (id, name, email) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'The Rao Family', 'priya.rao@example.com');

INSERT INTO guests (id, family_id, name, height_cm, is_child) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'Priya', 168, false),
  ('a0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000001', 'Dev',   181, false),
  ('a0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000001', 'Maya',  105, true);

-- Slot schedule: next 8 hours in 15-minute windows
SELECT ensure_ride_slots(now(), now() + interval '8 hours');

-- Raos hold a Thunder Run return window ~1 hour out (first slot >= now + 45 min)
INSERT INTO reservations (id, family_id, ride_id, slot_id, status, rider_count)
SELECT '10000000-0000-4000-8000-000000000001',
       'f0000000-0000-4000-8000-000000000001',
       'thunder-run', s.id, 'confirmed', 2
  FROM ride_slots s
 WHERE s.ride_id = 'thunder-run' AND s.slot_start >= now() + interval '45 minutes'
 ORDER BY s.slot_start
 LIMIT 1;

INSERT INTO reservation_guests (reservation_id, guest_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'rider'),
  ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'rider'),
  ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'non_rider');

-- A Cafe Nimbus order in flight (drives the tray-ready tracker): placed now, ready after the 8 min prep
INSERT INTO food_orders (id, family_id, restaurant_id, status, pickup_code, total_cents, placed_at, estimated_ready_at) VALUES
  ('20000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'cafe-nimbus',
   'preparing', 'N8K2', 495 * 2 + 895, now(), now() + interval '8 minutes');

INSERT INTO food_order_items (order_id, menu_item_id, quantity, unit_price_cents) VALUES
  ('20000000-0000-4000-8000-000000000001', 'nimbus-latte',          2, 495),
  ('20000000-0000-4000-8000-000000000001', 'nimbus-grilled-cheese', 1, 895);

COMMIT;
