-- reserve.lua — atomic reservation script for the flash sale hot path.
--
-- WHY THIS LIVES IN REDIS (and not in app code or PostgreSQL):
--   Redis runs scripts on a single command loop, so every step below executes
--   without any other purchase attempt interleaving. That single guarantee is
--   what prevents overselling and prevents the same user from buying twice,
--   even when thousands of HTTP requests arrive in the same millisecond.
--   Implementing the same checks in Node would require a distributed lock or
--   row-level locking in PostgreSQL — both push the spike into the database.
--
-- INPUTS:
--   KEYS[1] = stock counter key             e.g. "sale:flash1:stock"   (string holding remaining units)
--   KEYS[2] = purchased users set key       e.g. "sale:flash1:users"   (SET of userIds that already bought)
--   KEYS[3] = sale config hash key          e.g. "sale:flash1:config"  (HASH with startTime / endTime in ms)
--   ARGV[1] = userId attempting to purchase
--
-- RETURN SHAPE: { ok, code, [remaining, reservedAt] }
--   ok = 1 on success, -1 on any business rejection.
--   code is a stable string the API maps to an HTTP status (see lib/errors.ts).

-- Use Redis's own clock so every API node agrees on "now" even if their host
-- clocks have drifted. TIME returns { seconds, microseconds }; we convert to ms.
local time = redis.call('TIME')
local now = (tonumber(time[1]) * 1000) + math.floor(tonumber(time[2]) / 1000)

local startTime = tonumber(redis.call('HGET', KEYS[3], 'startTime'))
local endTime   = tonumber(redis.call('HGET', KEYS[3], 'endTime'))

-- Guardrails before we touch stock. Order matters: fail fast on the cheapest
-- checks first, and never decrement stock unless every gate has passed.
if not startTime or not endTime then
  return {-1, 'NOT_CONFIGURED'}
end
if now < startTime then
  return {-1, 'NOT_STARTED'}
end
if now > endTime then
  return {-1, 'ENDED'}
end

-- One purchase per user. SISMEMBER is O(1) and runs inside this same atomic
-- script, so a duplicate request from the same user cannot race past it.
if redis.call('SISMEMBER', KEYS[2], ARGV[1]) == 1 then
  return {-1, 'ALREADY_PURCHASED'}
end

local stock = tonumber(redis.call('GET', KEYS[1]))
if not stock or stock <= 0 then
  return {-1, 'SOLD_OUT'}
end

-- Commit: decrement the counter AND record the user in the same script. If we
-- only decremented stock here, a duplicate request from the same user could
-- still succeed on a retry. SADD closes that gap.
redis.call('DECR', KEYS[1])
redis.call('SADD', KEYS[2], ARGV[1])

local remaining = stock - 1
return {1, 'RESERVED', remaining, now}
