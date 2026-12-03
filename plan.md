# Plan: base-station GPS, status LED, and drone GPS

Status: dashboard side implemented, tested, and pushed (`80a246c` on `feat/stm_base_station`); firmware not started. See
[Progress](#progress-dashboard-this-repo) and the [Firmware checklist](#firmware-checklist).
Covers the dashboard (this repo) and the matching firmware contract for the STM base
station and the drone.

## Goals

- The base station reports its own position (lat/lon/MSL altitude), GPS fix quality,
  satellites, and RTK correction status to the dashboard over USB.
- The dashboard tells the base station the drone's actual and requested mode, plus a
  warning severity, so the base firmware can drive its status LED.
- The drone reports a full GPS record, including time since the last RTK correction
  and height above its start point, over both USB (direct) and RF (relay).
- A dashboard button tells the drone to reset its start height.

## Decisions

| Topic | Decision |
|---|---|
| Transport | Current USB link. 115200 baud is ample: inbound ~3 KB/s, outbound ~1.9 KB/s of ~11.5 KB/s. If the STM32 uses native USB CDC the baud setting is ignored anyway. |
| RTK corrections | Sent base → drone over the existing RFM69. RF packets may exceed 8 bytes. The base does **not** mirror RTCM to USB; `BASE_STATUS` carries a summary. |
| Position encoding | int32, 1e-7 deg: 1.1 cm north–south, ~0.8 cm east–west at 47°. float32 is ~0.4 m at 47° and too coarse for RTK. |
| Legacy position | None. `TELEMETRY` float lat/lon are removed (reserved); `DRONE_GPS` is the only drone position. |
| Fix quality | The firmware's `GPS_FixQuality` enum (below). Accuracy is reported as HDOP. |
| Altitude | Base: MSL only. Drone: MSL and height above start. |
| LED | Base firmware owns colours and patterns. Dashboard sends signals only. |
| Mode on LED | Both actual and requested are sent. |
| RF message sizes | Per-type size table on both ends (see the envelope section). |
| Start-height reset | Blocked in `MAN_FLIGHT`/`AUTO_FLIGHT`; allowed for viewers, like config writes. |
| Base RTK | The base surveys itself in. |
| RSSI | Drone firmware is fixed to send RSSI magnitude, matching the base. The dashboard assumes magnitude everywhere. |
| Other warnings | None yet beyond battery and radio. The existing telemetry-stale, watchdog-tripped and E-STOP conditions are included. Spare reason bits are left free. |

### `GPS_FixQuality`

| Value | Name | Meaning |
|---:|---|---|
| 0 | `NO_FIX` | No GPS fix |
| 1 | `SPS` | GPS SPS mode, fix valid |
| 2 | `DIFF` | Differential GPS / SBAS, fix valid |
| 3 | `PPS` | GPS PPS mode, fix valid |
| 4 | `RTK_INT` | RTK with fixed integers |
| 5 | `RTK_FLOAT` | RTK float |

### RSSI thresholds (placeholders)

The radio runs GFSK 250 kbps, where RFM69HCW sensitivity is about −97 dBm.

| Level | Threshold | Wire value (magnitude) |
|---|---|---|
| Weak (warning) | −85 dBm or worse | ≥ 85 |
| Critical | −95 dBm or worse | ≥ 95 |

Defined once in `src/protocol.js` so the LED signal and the dashboard UI agree. To be
replaced after range testing.

## Message types

| USB | RF | Name | Direction | Size | Rate |
|---:|---:|---|---|---|---|
| 8 | — | `BASE_STATUS` | Base → dashboard | 32 B | 2 Hz |
| 9 | — | `BASE_INDICATOR` | Dashboard → base | 8 B | 4 Hz, plus immediately on change |
| 11 | 17 | `DRONE_GPS` | Drone → dashboard | 32 B | 5 Hz |
| 12 | 18 | `GPS_CONTROL` | Dashboard → drone | 8 B | On button press |

USB and RF type numbers are separate namespaces (as with `LOG_STATUS`, USB 6 / RF 11).
`DRONE_GPS` and `GPS_CONTROL` are byte-for-byte identical on both links.

All multibyte fields are little-endian. Reserved bytes are sent as 0 so records can
grow at the tail, as `TELEMETRY` did.

### `BASE_STATUS` (USB 8, 32 bytes)

| Off | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 4 | `latitude` | int32, 1e-7 deg |
| 4 | 4 | `longitude` | int32, 1e-7 deg |
| 8 | 4 | `altitudeMsl` | int32, mm |
| 12 | 2 | `hdop` | uint16, ×100 |
| 14 | 1 | `fixQuality` | `GPS_FixQuality` |
| 15 | 1 | `satsUsed` | uint8 |
| 16 | 1 | `satsInView` | uint8 |
| 17 | 1 | `rtkState` | 0 not broadcasting, 1 surveying in, 2 broadcasting corrections, 3 survey-in failed |
| 18 | 2 | `correctionBytesPerSec` | uint16, RTCM sent to the drone |
| 20 | 2 | `correctionAgeMs` | uint16, since the last RTCM went out; 0xFFFF = never |
| 22 | 2 | `droneRxAgeMs` | uint16, since the last RF packet from the drone; 0xFFFF = never |
| 24 | 4 | `gpsTimeMs` | uint32, UTC time of day, ms |
| 28 | 1 | `flags` | bit 0 GNSS module present, bit 1 position valid, bits 2–7 reserved |
| 29 | 2 | `surveyInSeconds` | uint16, elapsed survey-in time (held once complete) |
| 31 | 1 | reserved | 0 |

### `BASE_INDICATOR` (USB 9, 8 bytes)

| Off | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 1 | `droneMode` | reported `Drone::States`; 0xFE = unknown / no telemetry |
| 1 | 1 | `requestedMode` | `Drone::States` the heartbeat is asserting |
| 2 | 1 | `severity` | 0 OK, 1 warning, 2 critical — the dashboard-warning flag |
| 3 | 2 | `reasons` | uint16 bitfield, below |
| 5 | 1 | `dashFlags` | bit 0 controller present, bit 1 SD logging active |
| 6 | 1 | `sequence` | increments on every send |
| 7 | 1 | reserved | 0 |

| Reason bit | Condition | Severity |
|---:|---|---|
| 0 | Battery low (≤ 40%) | Warning |
| 1 | Battery critical (≤ 20%) | Critical |
| 2 | RSSI weak | Warning |
| 3 | RSSI critical | Critical |
| 4 | Telemetry stale (> 2 s) | Critical |
| 5 | Watchdog tripped | Critical |
| 6 | E-STOP active | Critical |
| 7–15 | Free | — |

`severity` is the highest severity of any set reason. The LED needs only that byte;
`reasons` is for later use and debugging.

Rules:

- Only the controller tab sends it.
- Sent only in relay mode, and only after at least one `BASE_STATUS` has arrived, so an
  old relay never receives an unknown frame type.
- The server's E-STOP backstop lets it through (it cannot move the vehicle), so the LED
  can show E-STOP.
- The base shows a "no dashboard" pattern after 2 s without one.

### `DRONE_GPS` (USB 11 / RF 17, 32 bytes)

| Off | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 4 | `latitude` | int32, 1e-7 deg |
| 4 | 4 | `longitude` | int32, 1e-7 deg |
| 8 | 4 | `altitudeMsl` | int32, mm |
| 12 | 4 | `heightAboveStart` | int32, mm (MSL minus stored start height) |
| 16 | 2 | `hdop` | uint16, ×100 |
| 18 | 2 | `correctionAgeMs` | uint16, since the last RTK correction from the base; 0xFFFF = never |
| 20 | 1 | `fixQuality` | `GPS_FixQuality` |
| 21 | 1 | `satsUsed` | uint8 |
| 22 | 1 | `satsInView` | uint8 |
| 23 | 1 | `flags` | bit 0 fix valid, bit 1 start height set, bits 2–7 reserved |
| 24 | 1 | `controlCount` | increments for every handled `GPS_CONTROL`, whatever the result |
| 25 | 1 | `controlResult` | last `GPS_CONTROL` result: 0 OK, 1 refused in flight, 2 no valid fix, 3 unknown action |
| 26 | 4 | `gpsTimeMs` | uint32, UTC time of day, ms |
| 30 | 2 | reserved | 0 |

`controlCount` and `controlResult` work exactly like the logger's `commandCount` /
`commandResult`: a change in the count means the drone handled the request, and
`controlResult` says how. It counts refusals too, so the dashboard can report them.
(Earlier drafts called this `heightRefCount` and counted only accepted resets, which
made a refusal indistinguishable from a lost packet.)

### `GPS_CONTROL` (USB 12 / RF 18, 8 bytes)

| Off | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 1 | `action` | 1 = set start height to current MSL altitude |
| 1 | 7 | reserved | 0 |

Gating (server and dashboard): refused in `MAN_FLIGHT`/`AUTO_FLIGHT`; allowed for
viewers. The drone may still refuse with `controlResult` = 2 if it has no fix.

## RF envelope with sizes above 8 bytes

`RADIO_PACKET` stays `[dir][pktNum][rfType][message][rssi?]`. Today the dashboard infers
the RSSI byte from total length (11 or 12), which only works for 8-byte messages.

New rule: each RF type has a known message size in a table shared by both ends. Existing
types stay 8 bytes, so nothing current changes. The dashboard takes
`message = payload[3 .. 3 + size]`; one extra trailing byte is the RSSI magnitude.

- Maximum RF message: 60 bytes (64-byte USB payload − 4 envelope bytes), which also
  matches one RFM69 packet after RadioHead's 4-byte header.
- An RF type missing from the table is shown raw in the packet monitor.
- RTCM packets never reach the dashboard, so their size is unconstrained here.

## Drone position: `DRONE_GPS` only

The old position fields were never backed by a real GPS, so there is no legacy
fallback. `DRONE_GPS` is the single source of drone position on both links.

- `TELEMETRY` offsets 46–53 (the float32 `latitude`/`longitude`) become reserved and are
  sent as 0. Every other `TELEMETRY` field keeps its offset and the record stays 64 bytes,
  so reserved space grows to 46–53 plus 55–63 (17 bytes).
- The map, distance-to-base and GPS panel read only `DRONE_GPS`. No `DRONE_GPS` yet means
  no drone position shown.
- `StatusMsg7_t` in the drone's `radio.h` has no `MessageType` id and is never sent. It is
  deleted.

Simply retyping the telemetry floats to int32 1e-7 deg would also work (same 4 bytes,
±1.8e9 fits int32), but it would duplicate `DRONE_GPS` in direct mode only, and relay
mode would still need `DRONE_GPS`. One source keeps both links identical.

## Dashboard work (this repo)

| File | Change |
|---|---|
| `src/protocol.js` | `TELEMETRY` lat/lon (46–53) become reserved; new USB/RF types; RF size table and size-aware envelope decode; schemas for the four messages; `GPS_FIX_QUALITY` names; warning reasons, severities, RSSI thresholds; names for existing RF 15/16 `TIME_PING`/`TIME_PONG` |
| `src/radio-relay.js` | `GPS_CONTROL` envelope encoder |
| `src/app.js` | Handle `BASE_STATUS` and `DRONE_GPS`; map and position readouts switch from telemetry lat/lon to `DRONE_GPS`; compute the warning summary; send `BASE_INDICATOR`; Set start height button with inline confirmation and result handling; RSSI warnings in the UI; demo-mode data |
| `index.html`, `styles.css` | Base Station panel (fix quality, sats used/in view, HDOP, RTK state and survey-in time, correction rate/age, drone link age); drone GPS fields (fix quality, sats, HDOP, correction age, MSL and above-start height); base marker on the map with drone-to-base distance; header GPS chip |
| `framing.py` | Type constants; `BASE_INDICATOR` controller-only and exempt from the E-STOP drop; `GPS_CONTROL` blocked in flight, allowed for viewers |
| `tests/protocol.test.mjs` | Update the `TELEMETRY` offset test for the reserved 46–53; encode/decode and offsets for all four messages; size-aware envelope with and without RSSI; unknown RF type |
| `tests/test_framing.py` | `BASE_INDICATOR` role and E-STOP rules; `GPS_CONTROL` flight gating, both links |
| `README.md` | Message-type table, payload tables, LED/indicator rules, RF size table |

## Progress: dashboard (this repo)

Implemented on `feat/stm_base_station`, committed and pushed as `80a246c`. All tests pass
(`node tests/protocol.test.mjs`, `python -m unittest tests.test_framing`).

- [x] `src/protocol.js`: USB types 8, 9, 11, 12; RF types 15–18 named
- [x] `src/protocol.js`: RF size table and size-aware `RADIO_PACKET` decode/encode
- [x] `src/protocol.js`: `BASE_STATUS`, `BASE_INDICATOR`, `DRONE_GPS`, `GPS_CONTROL` schemas
      (int32 1e-7 deg positions, mm altitudes, HDOP ×100)
- [x] `src/protocol.js`: `bitfield16` field type (for the indicator's `reasons`)
- [x] `src/protocol.js`: `GPS_FixQuality` and RTK-state names, RSSI placeholder thresholds,
      warning summary (`summarizeWarnings`)
- [x] `src/protocol.js`: `TELEMETRY` offsets 46–53 reserved (float lat/lon removed)
- [x] `src/radio-relay.js`: `GPS_CONTROL` envelope encoder
- [x] `src/serial-link.js`: viewers may send `GPS_CONTROL` (USB and RF)
- [x] `framing.py`: `GPS_CONTROL` blocked in flight; `BASE_INDICATOR` controller-only;
      `BASE_INDICATOR` passes the E-STOP latch; indicator echo de-duplication helper
- [x] `server.py`: E-STOP exemption and indicator echo de-duplication wired in
- [x] `src/app.js`: handles `BASE_STATUS`, USB `DRONE_GPS` and RF `GPS`
- [x] `src/app.js`: map driven by `DRONE_GPS` only; base station marker; drone-to-base distance
- [x] `src/app.js`: sends `BASE_INDICATOR` at 4 Hz + on change from the heartbeat worker tick,
      only as controller, only in relay mode, only after a `BASE_STATUS`
- [x] `src/app.js`: E-STOP reason held 5 s; RSSI shown as dBm with weak/critical tones
- [x] `src/app.js`: Set start height with in-page confirm, result via `controlCount`, 3 s timeout
- [x] `src/app.js`: demo mode simulates base survey-in and drone fix No fix → GPS → RTK float → RTK fixed
- [x] `index.html` / `styles.css`: GPS & RTK panel (7 cards incl. Status LED signal), header GPS chip,
      RSSI card tones, map "To base" readout
- [x] Tests: new JS tests for all four messages, envelope sizes, warning summary, RSSI levels;
      new Python tests for indicator role, E-STOP exemption, echo signature, GPS control gating
- [x] `README.md`: message table, payload tables, LED rules, RF size table, UI sections
- [x] Verified in headless Chrome: demo mode end to end, and relay mode against a simulated
      base station on a virtual serial port (identify, `BASE_STATUS`, RF `GPS`, indicator
      content and rate, E-STOP reason, RF start-height reset). No console errors.

Still to do:

- [x] Commit and push (`80a246c`)
- [ ] Test against the real STM base station and drone once their firmware has the items below
- [ ] Replace the RSSI placeholders (−85 / −95 dBm) after range testing
- [ ] Decide whether drone `rssi` should remain uint8 in `TELEMETRY` and uint16 in RF `STATUS2`
      once it is a magnitude (both work; uint8 is enough)
- [ ] RF airtime budget for RTCM + telemetry + 5 Hz GPS on the RFM69 (outside this repo)

## Firmware checklist

Everything the firmware needs for the dashboard as built. Byte layouts are in the message
tables above and in the README; all fields little-endian and packed.

### Shared

- [ ] `GPS_FixQuality` enum as agreed (0 no fix … 4 RTK fixed, 5 RTK float), used by both records
- [ ] RF size table on both ends: `GPS` (17) = 32 bytes, every other type = 8 bytes;
      the envelope stays `[dir][pktNum][rfType][message][rssi?]` with no length byte
- [ ] RSSI sent as a positive magnitude in dBm everywhere (72 = −72 dBm)

### STM base station

- [ ] Answer the identify query (`RAW` 0x3F) with 0x02 (relay), as today
- [ ] Send `BASE_STATUS` (USB type 8, 32 bytes) at 2 Hz: position (int32 1e-7 deg, MSL mm),
      HDOP ×100, fix quality, sats used / in view, `rtkState`, correction rate and age,
      time since the last drone packet, GPS time of day, flags, survey-in seconds
- [ ] `rtkState`: 1 while surveying in, 2 once broadcasting, 3 if the survey-in fails,
      0 when not broadcasting; hold `surveyInSeconds` once complete
- [ ] Saturate millisecond ages at 0xFFFF and use 0xFFFF for "never"
- [ ] Accept `BASE_INDICATOR` (USB type 9, 8 bytes) instead of dropping it as a
      non-`RADIO_PACKET` frame; it arrives at ~4 Hz and on every change
- [ ] Drive the LED from `droneMode` (0xFE = unknown), `requestedMode` and `severity`
      (0 OK, 1 warning, 2 critical); `reasons` is optional detail
- [ ] "No dashboard" LED pattern after 2 s without a `BASE_INDICATOR`
- [ ] Relay RF `GPS` (17) to USB as a 36-byte `RADIO_PACKET` payload (3 + 32 + RSSI)
- [ ] Forward dashboard `RADIO_PACKET` requests of any table size (RF `GPS_CONTROL` is 8)
- [ ] Accept received RF packets longer than 8 bytes (today `processRadio()` rejects any
      length other than 8 with "RF payload length mismatch")
- [ ] Generate RTCM and send it to the drone over the RFM69; do **not** mirror RTCM to USB
- [ ] Keep its existing USB types 20/21 (`BASE_TIMESYNC`, `BASE_MAG_PASS`); no clash with 8/9

### Drone (`AFC-Drone`)

- [ ] `radio.h`: add `MessageType::GPS = 17` and `GPS_CONTROL = 18`; add `DroneGps_t` (32 B)
      and `GpsControl_t` (8 B) with `static_assert`s on their sizes
- [ ] `radio.h`: delete `StatusMsg7_t` (float lat/lon, never had a message id)
- [ ] Send the 32-byte GPS record at 5 Hz: USB type 11 in direct mode, RF type 17 in relay mode
      (identical bytes)
- [ ] Fill `correctionAgeMs` with the time since the last RTK correction from the base
      (0xFFFF = never)
- [ ] Track a start height; `heightAboveStart` = MSL altitude − start height (mm);
      set flag bit 1 once a start height exists
- [ ] Accept `GPS_CONTROL` on USB type 12 and RF type 18; action 1 stores the current MSL
      altitude as the start height
- [ ] Refuse it in `MAN_FLIGHT` / `AUTO_FLIGHT` (result 1) and without a valid fix (result 2);
      unknown actions give result 3
- [ ] Increment `controlCount` for every handled `GPS_CONTROL`, whatever the result, and set
      `controlResult`
- [ ] `TELEMETRY` (`usb.cpp`): replace `latitude` / `longitude` at offsets 46–53 with 8 reserved
      zero bytes; this removes the hard-coded test coordinate at `usb.cpp:585`
- [ ] RSSI fix: `getAvgRSSI()` returns a negative int16 that is truncated into the uint8
      telemetry `rssi` (−72 → 184) and the uint16 RF `STATUS2` `rssi` (−72 → 65464).
      Send the positive magnitude, as the base's `rssiMagnitudeFromDbm` does
- [ ] Receive RTCM from the base over the RFM69 and feed it to the GNSS module

## Open items

- RSSI thresholds are placeholders until range testing.
- RF airtime budget for RTCM plus telemetry on the RFM69 is not covered by this plan.
