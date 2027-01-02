-- Trainer Guide live connection for mGBA 0.10 or newer.
-- Load it with Tools > Scripting > File > Load script, then tick "Follow mGBA" on the guide page.
-- It only listens on this computer and only reports the game version, the player's position,
-- the settings which affect trainers, defeated trainers, active opponents, rules, and banned types.

-- mGBA runs all scripts in one environment, so everything stays local.
local PORT = 8765
local MAGIC = "TGUIDE1\0"
local SCRIPT_REVISION = 5
local ROM_START = 0x08000000
local EWRAM_START, EWRAM_END = 0x02000000, 0x0203FFFF
local TRAINER_FLAG_BYTES = 108
local server

-- Read cached choices without causing the game to roll a type or advance its RNG.
local function ruleTypes(header, saveBlock1, speciesRevealed, moveRevealed)
    local saveBlock2 = emu:read32(emu:read32(header + 28))
    local saveBlock3 = emu:read32(emu:read32(header + 32))
    local trainer = emu:read16(saveBlock1 + emu:read16(header + 36))
    if saveBlock2 < EWRAM_START or saveBlock2 > EWRAM_END
        or saveBlock3 < EWRAM_START or saveBlock3 > EWRAM_END
        or trainer >= emu:read16(header + 52) then
        return '{"species":false,"move":false}'
    end
    local flags = saveBlock1 + emu:read16(header + 38)
    local function typeValue(save, typesOffset, debugOffset, debugFlag)
        local flag = emu:read16(header + debugFlag)
        local byte = emu:read8(flags + math.floor(flag / 8))
        if math.floor(byte / 2 ^ (flag % 8)) % 2 == 1 then
            return tostring(emu:read8(saveBlock2 + emu:read16(header + debugOffset)))
        end
        if emu:read8(header + 54) ~= 0 then return "false" end
        local value = emu:read8(save + emu:read16(header + typesOffset) + trainer)
        return value == 0 and "null" or tostring(value)
    end
    local species = speciesRevealed and typeValue(saveBlock2, 40, 44, 48) or "false"
    local move = moveRevealed and typeValue(saveBlock3, 42, 46, 50) or "false"
    return '{"species":' .. species .. ',"move":' .. move .. '}'
end

-- The settings and defeated trainers, or nothing for ROMs which do not provide them.
local function progress(header, saveBlock1)
    if emu:read8(header + 11) < 1 then
        return ""
    end
    local address = emu:read32(header + 16)
    if emu:read8(address) == 0 then
        return ""
    end
    local starters = { [0] = '"TREECKO"', '"TORCHIC"', '"MUDKIP"' }
    local function flag(offset)
        return emu:read8(address + offset) ~= 0 and "true" or "false"
    end
    local defeated = emu:readRange(address + 8, TRAINER_FLAG_BYTES):gsub(".", function(byte)
        return string.format("%02x", byte:byte())
    end)
    local active = ""
    if emu:read8(header + 11) >= 2 then
        local opponents = {}
        local first = emu:read16(address + 8 + TRAINER_FLAG_BYTES)
        local second = emu:read16(address + 10 + TRAINER_FLAG_BYTES)
        if first ~= 0 then table.insert(opponents, first) end
        if second ~= 0 then table.insert(opponents, second) end
        active = ',"activeTrainers":[' .. table.concat(opponents, ",") .. ']'
        if emu:read8(header + 11) >= 5 then
            active = active .. ',"rulesSupported":true'
            local initialized = emu:read32(header + 24)
            if #opponents > 0 and emu:read8(initialized) ~= 0 then
                local rules = {}
                local speciesRevealed, moveRevealed = false, false
                local address = emu:read32(header + 20)
                for i = 0, 2 do
                    local rule = emu:read8(address + i)
                    if rule == 1 then speciesRevealed = true end
                    if rule == 2 then moveRevealed = true end
                    if rule == 0xFF then
                        table.insert(rules, "null")
                    elseif rule ~= 0 then
                        table.insert(rules, tostring(rule))
                    end
                end
                active = active .. ',"activeRules":[' .. table.concat(rules, ",") .. ']'
                active = active .. ',"activeRuleTypes":'
                    .. ruleTypes(header, saveBlock1, speciesRevealed, moveRevealed)
            end
        end
    end
    return string.format(',"settings":{"gender":"%s","starter":%s,"split":%d,"levelCaps":%s,'
        .. '"harderTrainers":%s,"bossUpgrade":%s,"lilycoveRival":%s},"defeated":"%s"',
        emu:read8(address + 1) == 0 and "BOY" or "GIRL", starters[emu:read8(address + 2)] or "null",
        emu:read8(address + 3), flag(4), flag(5), flag(6), flag(7), defeated) .. active
end

local function state()
    local header = emu and emu:readRange(ROM_START, 0x2000):find(MAGIC, 1, true)
    if not header then
        return '{"game":false,"reason":"unsupported"}'
    end
    header = ROM_START + header - 1
    local saveBlock1 = emu:read32(emu:read32(header + 12))
    if saveBlock1 < EWRAM_START or saveBlock1 > EWRAM_END then
        return '{"game":false}'
    end
    local mapGroup, mapNum = emu:read8(saveBlock1 + 4), emu:read8(saveBlock1 + 5)
    -- Everything is zero until a save is loaded or a new game starts.
    if mapGroup == 0 and mapNum == 0 and emu:read32(saveBlock1) == 0 then
        return '{"game":false}'
    end
    if emu:read8(header + 11) >= 1 and emu:read8(emu:read32(header + 16)) == 0 then
        return '{"game":false}'
    end
    return string.format('{"game":true,"version":"%d.%d.%d","scriptRevision":%d,"romRevision":%d,'
        .. '"mapGroup":%d,"mapNum":%d,"x":%d,"y":%d%s}',
        emu:read8(header + 8), emu:read8(header + 9), emu:read8(header + 10),
        SCRIPT_REVISION, emu:read8(header + 11), mapGroup, mapNum,
        emu:read16(saveBlock1), emu:read16(saveBlock1 + 2), progress(header, saveBlock1))
end

local function respond(client)
    local body = state()
    client:send("HTTP/1.1 200 OK\r\n"
        .. "Content-Type: application/json\r\n"
        .. "Content-Length: " .. #body .. "\r\n"
        .. "Cache-Control: no-store\r\n"
        .. "Access-Control-Allow-Origin: *\r\n"
        .. "Access-Control-Allow-Private-Network: true\r\n"
        .. "Connection: close\r\n\r\n"
        .. body)
end

local function accept()
    local client = server:accept()
    if not client then return end
    local request = ""
    client:add("received", function()
        local data, err = client:receive(4096)
        if data then
            request = request .. data
            if request:find("\r\n\r\n", 1, true) then
                respond(client)
                client:close()
            end
        elseif err ~= socket.ERRORS.AGAIN then
            client:close()
        end
    end)
    client:add("error", function() client:close() end)
end

local err
server, err = socket.bind("127.0.0.1", PORT)
if server then
    local ok
    ok, err = server:listen(8)
    if ok then
        server:add("received", accept)
        console:log("Trainer Guide: ready on port " .. PORT .. " (script revision " .. SCRIPT_REVISION .. ")")
    else
        server:close()
    end
end
if err then
    console:error("Trainer Guide: could not use port " .. PORT .. " (" .. err .. "). "
        .. "Is the script already loaded, here or in another mGBA window?")
end
