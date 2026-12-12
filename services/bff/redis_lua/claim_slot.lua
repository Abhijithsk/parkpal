-- Atomic remaining-capacity claim for a virtual-pass slot.
-- Redis Lua is single-threaded: GET + init + DECR cannot interleave with another claim,
-- so concurrent HTTP requests cannot oversell at the cache layer. Postgres still enforces
-- booked + n <= capacity inside reservations_slot_accounting() as the source of truth.
--
-- KEYS[1]  slot remaining key, e.g. slot:{uuid}:remaining
-- ARGV[1]  n          riders to claim (positive integer)
-- ARGV[2]  capacity   used only when the key is first created
-- ARGV[3]  booked     used only when the key is first created
--
-- Returns remaining AFTER the claim (>= 0) on success, or -1 if n would oversell.
-- On first miss the key is initialized to (capacity - booked) before the check, so a
-- subsequent claim never re-initializes from a stale snapshot.

local n = tonumber(ARGV[1])
if not n or n < 1 or n ~= math.floor(n) then
  return redis.error_reply("n must be a positive integer")
end

local remaining = redis.call("GET", KEYS[1])
if remaining == false then
  local capacity = tonumber(ARGV[2])
  local booked = tonumber(ARGV[3]) or 0
  if not capacity or capacity < 1 then
    return redis.error_reply("capacity must be a positive integer")
  end
  remaining = capacity - booked
  if remaining < 0 then
    remaining = 0
  end
else
  remaining = tonumber(remaining)
end

if remaining < n then
  -- Persist initialized remaining so the next EVAL does not re-seed from ARGV.
  redis.call("SET", KEYS[1], remaining)
  return -1
end

remaining = remaining - n
redis.call("SET", KEYS[1], remaining)
return remaining
