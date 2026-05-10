-- reserve.lua
-- KEYS[1] = stock counter key (e.g. "sale:flash1:stock")
-- KEYS[2] = purchased users set key (e.g. "sale:flash1:users")
-- KEYS[3] = sale config hash key (e.g. "sale:flash1:config")
-- ARGV[1] = userId

local time = redis.call('TIME')
local now = (tonumber(time[1]) * 1000) + math.floor(tonumber(time[2]) / 1000)

local startTime = tonumber(redis.call('HGET', KEYS[3], 'startTime'))
local endTime   = tonumber(redis.call('HGET', KEYS[3], 'endTime'))

if not startTime or not endTime then
  return {-1, 'NOT_CONFIGURED'}
end
if now < startTime then
  return {-1, 'NOT_STARTED'}
end
if now > endTime then
  return {-1, 'ENDED'}
end

if redis.call('SISMEMBER', KEYS[2], ARGV[1]) == 1 then
  return {-1, 'ALREADY_PURCHASED'}
end

local stock = tonumber(redis.call('GET', KEYS[1]))
if not stock or stock <= 0 then
  return {-1, 'SOLD_OUT'}
end

redis.call('DECR', KEYS[1])
redis.call('SADD', KEYS[2], ARGV[1])

local remaining = stock - 1
return {1, 'RESERVED', remaining, now}
