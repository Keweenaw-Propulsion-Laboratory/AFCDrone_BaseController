# AERE Drone USB Serial Dashboard

A browser-based control and telemetry dashboard for the AERE AFC drone.

The drone connects by USB serial to the computer running the dashboard server. The Python server owns the serial port and forwards framed USB traffic to browser clients over WebSocket. This allows the dashboard to be opened locally or from another computer on the same network without requiring browser-side USB access.

## Features

- Server-side USB serial connection for Windows, Linux, and macOS
- Live telemetry cards and a complete decoded telemetry table
- Control-loop and RSSI graphs with selectable time windows
- Hover readouts with exact values and browser receive timestamps
- Satellite position map from the drone's GPS record, with the base station marked
- GPS & RTK panel: drone fix quality, RTK correction age, height above start, base station fix, survey-in and correction broadcast, drone-to-base distance
- **Set start height** button that makes the drone's current altitude height zero
- Status LED signals for a GPS base station: drone mode, requested mode and a warning severity, sent four times a second
- GPS chip in the header showing the drone's fix quality and correction age
- Target-slot, gimbal, and motor command controls
- Emergency stop action, available to every connected client
- Multi-client operation: one controller flies, any number of viewers watch telemetry, use config and SD logging, and can stop the vehicle
- Smooth pilot handoff that keeps the current flight mode and never starves the watchdog
- Flight-mode control with watchdog status, battery status, and out-of-focus alerts
- Config values cached on the server and shared with every open dashboard
- SD card log panel: recorder state, current file size, free space, time left before the oldest log is overwritten, Start/Stop Log, and named marks dropped into the log during flight - over USB or the radio relay (relay mark labels are limited to 7 characters)
- SD log chip in the header showing REC / Stopped / card problems at a glance
- Optional continuous command transmission from 1 to 50 Hz
- CRC-validated framed packet parser with automatic resynchronization
- RX/TX packet monitor with raw frame, payload, and decoded-field views
- Debug-text terminal
- JSON packet-log export
- Schema-generated packet builder for adding new outbound packet types
- Demo telemetry mode for UI development without connected hardware

## Architecture

```text
┌─────────────────────┐      USB serial      ┌────────────────────────┐
│   Teensy / Drone    │ ◄──────────────────► │  Python serial server  │
│                     │                      │                        │
│ Framed USB protocol │                      │ aiohttp + pyserial     │
└─────────────────────┘                      └───────────┬────────────┘
                                                       │
                                             HTTP + WebSocket
                                                       │
                                         ┌─────────────▼─────────────┐
                                         │      Browser dashboard     │
                                         │                           │
                                         │ Telemetry, graphs, map,   │
                                         │ commands, packet monitor  │
                                         └───────────────────────────┘
```

The server maintains one physical serial connection and one shared packet counter. Any number of browsers may connect. Exactly one is the **controller** and may fly the vehicle; the rest are **viewers**. See [Multiple clients](#multiple-clients).

## Requirements

- Python 3.10 or newer
- A USB serial device connected to the server computer
- A modern browser with JavaScript and WebSocket support
- Network access between the browser and dashboard server
- Client-side internet access for Leaflet and Esri satellite imagery

Python dependencies are listed in `requirements.txt`:

- `aiohttp`
- `pyserial`

Node.js is only required to run the protocol tests.

## Quick start

### Windows

Run:

```powershell
start-dashboard.bat
```

The script creates a local Python virtual environment, installs missing dependencies, and starts the server.

Open:

```text
http://localhost:8000
```

### Linux or macOS

```bash
chmod +x start-dashboard.sh
./start-dashboard.sh
```

Open:

```text
http://localhost:8000
```

The server listens on all interfaces by default. To use the dashboard from another computer, open:

```text
http://SERVER_HOSTNAME_OR_IP:8000
```

## Connect to the drone

1. Connect the drone controller to the server computer over USB.
2. Start the dashboard server.
3. Open the dashboard in a browser.
4. Select the correct server-side serial port.
5. Select the baud rate used by the firmware.
6. Select **Connect Serial**.
7. Open the **Packets** tab and verify that telemetry frames are arriving.

Use **Refresh Ports** after connecting or removing a USB serial device.

## Server options

A serial port can be opened automatically when the server starts.

### Linux or macOS

```bash
./start-dashboard.sh --serial-port /dev/ttyACM0 --baud 115200
```

### Windows

```powershell
start-dashboard.bat --serial-port COM3 --baud 115200
```

Available options:

```text
--host ADDRESS       HTTP bind address; default: 0.0.0.0
--http-port PORT     Dashboard HTTP port; default: 8000
--serial-port PORT   Serial port to open at startup
--baud RATE          Startup baud rate; default: 115200
--verbose            Enable debug logging
```

The server may also be started manually:

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python server.py
```

## Dashboard

### Header: battery and flight mode

The header shows battery voltage and flight mode on every tab. On screens wider than 820 px it also stays pinned to the top of the page while you scroll.

- **Battery** shows the telemetry `voltage` in volts and as a percentage. The percentage is linear across 13.09–16.5 V (4S LiPo). It turns amber at or below 40% and red at or below 20%. A reading of `0` means the drone is not reporting voltage yet, and the header shows `--`.
- **Flight mode** is one control rather than two. The selector shows the drone's reported `Drone::States` and follows it whenever the drone changes state on its own. Requesting a mode switches the selector to the requested state and highlights it until telemetry confirms the change, so the request and the reported state can never silently disagree. Requesting either flight state asks for confirmation first, in a bar next to the selector (never a browser dialog, which would freeze the heartbeat and trip the watchdog). States the ground cannot request — `BOOT`, the setup states and `FAULT_ERROR` — appear as a disabled `(reported)` entry so the drone's real state is always visible.

Both chips dim when no telemetry has arrived for 2 seconds.

#### Releasing to Safe

The firmware acts on the heartbeat's requested state only when it **changes**, so the dashboard never leaves a stale flight request asserted:

- Disconnecting, stopping demo mode, or 2 seconds without telemetry releases the request to Safe, with a toast and a terminal line.
- Whenever the drone reports a state it reached on its own — a watchdog trip, a fault, its boot sequence — the selector follows it and the request is released to Safe.
- An armed state is never adopted automatically. Resuming flight is always an explicit request, which is what produces the `SAFE` → flight edge the firmware honors and what clears a latched `TRIPPED`.
- Handing control to another client is the one exception: the new controller keeps asserting the previous pilot's request, so the mode carries over. See [Pilot handoff](#pilot-handoff).

### Multiple clients

Several people can open the dashboard at once, for example one piloting while another reads telemetry. The header's **Role** chip shows whether this tab is the **Controller** or a **Viewer**.

| Capability | Controller | Viewer |
|---|:-:|:-:|
| Telemetry, graphs, map, packet monitor, terminal | Yes | Yes |
| Flight-mode requests, commands, heartbeats | Yes | No |
| Connect / disconnect the serial port | Yes | No |
| Config reads and writes | Yes | Yes |
| SD log start / stop / mark | Yes | Yes |
| GPS **Set start height** | Yes | Yes |
| Status LED signal (`BASE_INDICATOR`) | Yes | No |
| E-STOP | Yes | Yes |
| Request control | n/a | Yes |

The first client to connect becomes the controller. A vacant seat is never filled automatically except by a viewer who has asked for it. The server enforces all of this; a viewer's disabled controls are a convenience, not the safeguard.

#### Pilot handoff

1. A viewer selects **Take control**. Nothing changes for the pilot yet. If nobody holds control, the viewer gets it at once.
2. The pilot sees a bar: *Hand over* or *Decline*.
3. The requester sees *Waiting for the pilot to approve*, with **Override** (after a confirmation) and **Cancel**. After a decline the bar stays so Override is still available.
4. On approval or override the server switches the seat in one step. The new controller keeps asserting the previous pilot's requested state, so the firmware sees a repeat rather than a change: **the flight mode carries over and the watchdog is never starved.** The identify handshake is skipped because the link mode is shared.

The old pilot's tab becomes read-only. Its last in-flight heartbeats are dropped silently for a few seconds instead of raising errors. Only one request can be pending at a time. If the pilot disconnects or releases control while someone is waiting, that viewer gets the seat and starts from `SAFE`.

#### E-STOP

The **E-STOP** button in the header works from any client and never changes who is in control. The server tells the controller's tab to request `SAFE` and zero the motors. As a backstop that does not depend on that tab, the server also drops everything the controller sends until the tab acknowledges, so the drone's watchdog disarms the vehicle even if the tab is frozen. Every client is notified. With no controller, the viewer is told nobody is transmitting.

#### Alerts when a tab is not in focus

An E-STOP, a control request, or losing control also flashes the tab title, beeps, vibrates where supported, and raises a desktop notification if permitted. Nothing fires for the tab you are looking at. Sound and notification permission are requested on your first click. Desktop notifications need https or localhost.

#### Shared state

- **Packet numbers.** The server stamps every outgoing frame with one shared counter. Each tab's packet monitor shows the frames the server actually put on the wire, including other clients' traffic, with the real numbers.
- **Config cache.** The server remembers the last confirmed config values. New and reconnecting tabs receive them immediately. **Read Current Values** always asks the drone, and the result is sent to every open tab. Config writes the drone accepts update the cache the same way. The cache clears when the serial port connects or disconnects.

### Flight-state rules

Enforced by the server for every client, and mirrored in the dashboard:

| Vehicle state | Gimbal commands | Motor speed | Config writes / reset | Log start / stop | Log mark | Config reads | Set start height |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `SAFE` and setup states | Blocked | Blocked | Allowed | Allowed | Allowed | Allowed | Allowed |
| `READY_ARMED` | Allowed | Zero only | Allowed | Allowed | Allowed | Allowed | Allowed |
| `MAN_FLIGHT`, `AUTO_FLIGHT` | Allowed | Allowed | **Blocked** | **Blocked** | Allowed | Allowed | **Blocked** |

A command is refused as a whole frame when the state does not allow it. While merely armed, the dashboard sends every command with zero motor speed. The motor sliders reset to 0 and lock whenever the vehicle is not in flight. If the mode is unknown (no telemetry yet) nothing is blocked. The firmware may still refuse a log start or stop on its own.

### Live telemetry

The front page displays the latest decoded telemetry, including:

- loop timing
- runtime
- RSSI
- current mode
- gimbal position and servo setpoints
- motor setpoints
- voltage
- quaternion values
- acceleration
- velocity
- position
- comm watchdog

Drone latitude and longitude are no longer part of telemetry; they come from the `DRONE_GPS` record (see [GPS and status LED protocol](#gps-and-status-led-protocol)).

RSSI is shown in dBm. Every link carries it as a positive magnitude (`72` means −72 dBm). The RSSI cards turn amber at −85 dBm and red at −95 dBm. **These thresholds are placeholders** until range testing; they live in `src/protocol.js` (`RSSI_WEAK_DBM`, `RSSI_CRITICAL_DBM`).

The **Comm watchdog** stat in the Latest telemetry panel heading shows the drone's `watchDog` flags: *Fed* (green) when a heartbeat arrived within the last 100 ms, *Starved* (amber) when one has not, and *Tripped* (red) when the watchdog expired while movement was allowed. Hover it for the full explanation. *Tripped* is latched by the firmware and clears only once the dashboard has released its request back to Safe, so the event survives the outage that caused it; the dashboard raises a toast and a terminal line on the latch, not on the mode transition.

### Telemetry graphs

The dashboard includes live graphs for:

- average and maximum control-loop time
- RSSI

Available time windows are:

- 10 seconds
- 30 seconds
- 1 minute
- 5 minutes
- 15 minutes
- 30 minutes

Hover over a graph to see the closest sample's exact value and local browser receive timestamp. Longer windows are downsampled using minimum and maximum values so short timing spikes remain visible.

The browser retains up to 30 minutes of graph history. This history is local to the open browser tab and is not persisted after the page is closed or refreshed.

### Satellite map

The map shows the drone's position from `DRONE_GPS` over Esri World Imagery, and the base station's surveyed position (from `BASE_STATUS`) as an amber marker. The drone moves only while its record says the fix is valid; a lost fix leaves the last fixed position on the map. Until the drone has a fix, the map centres on the base station.

Map behavior includes:

- default follow zoom of 22
- current-position marker
- bounded flight trail
- follow-drone toggle
- recenter control
- clear-trail control

- distance from the drone to the base station

A coordinate of `0, 0` is treated as unavailable GPS data.

### GPS & RTK panel

| Card | Shows |
|---|---|
| Drone fix | Fix quality, satellites used / in view, HDOP |
| RTK correction age | Time since the drone's last RTK correction from the base. Amber over 2 s, red over 5 s or never |
| Height above start | Height relative to the stored start height, and MSL altitude. Amber until a start height is set |
| Base station fix | The base's own fix, satellites and MSL altitude. A base never has an RTK fix itself, so any valid fix is green |
| Base RTK | Surveying in (with elapsed time), Broadcasting (rate and last correction sent), Not broadcasting, or Survey-in failed |
| Drone to base | Distance, and how long since the base last heard the drone |
| Status LED signal | What the base station's LED is being told, its reasons, and whether this link sends it |

**Set start height** asks for confirmation in the panel (never a browser dialog, which would freeze the heartbeat), then sends `GPS_CONTROL`. The drone answers in its next `DRONE_GPS`; the panel reports success or the refusal reason. It is disabled in flight and while no current GPS record has arrived.

Leaflet and the imagery tiles load directly in the browser. The Python server does not proxy map traffic.

### Commands

The command panel sends type `4` command packets containing:

- target slot
- active slot
- gimbal pitch
- gimbal yaw
- top motor speed (percent, scaled to 0 to 255 on the wire)
- bottom motor speed (percent, scaled to 0 to 255 on the wire)

The motor sliders are entered in percent (0 to 100) and are scaled to the 0 to 255 wire value when the command is encoded. The dashboard carries no separate output interlock; instead the vehicle state gates movement (see [Flight-state rules](#flight-state-rules)). Commands are viewer-locked and disabled in `SAFE`, and the motor sliders only work in flight. **Stop Motors** immediately sets both motor commands to zero and transmits a command frame when the state allows it.

Continuous transmission can be enabled at a configurable rate from 1 to 50 Hz.

### Packet monitor

The packet monitor records received and transmitted frames and shows:

- direction
- timestamp
- packet number
- message type
- payload length
- CRC state
- decoded summary

Selecting a packet opens its:

- complete frame bytes
- payload bytes
- decoded values

The packet log can be exported as JSON.

### Debug terminal

Type `1` packets are decoded as raw text and appended to the debug terminal. Debug payloads do not require a NUL terminator and may be split across multiple frames.

## USB protocol

All traffic uses the same framed wire format.

```text
byte 0      sync0       0xA5
byte 1      sync1       0x5A
byte 2      version     0x01
byte 3      packetNum   uint16 little-endian, low byte
byte 4      packetNum   uint16 little-endian, high byte
byte 5      type        uint8
byte 6      length      uint8; payload length from 0 to 64
byte 7..    payload     exactly length bytes
final - 2   CRC low     CRC-16/CCITT-FALSE, little-endian
final - 1   CRC high
```

Total frame size:

```text
9 + payload length
```

### Message types

| Value | Name | Direction | Payload |
|---:|---|---|---|
| 0 | `RAW` | Both | Variable, 0–64 bytes |
| 1 | `DEBUG_TEXT` | Drone to dashboard | Variable, 0–64 bytes |
| 2 | `RADIO_PACKET` | Both | Variable, 0–64 bytes |
| 3 | `TELEMETRY` | Drone to dashboard | Exactly 64 bytes |
| 4 | `COMMAND` | Dashboard to drone | Exactly 8 bytes |
| 5 | `CONFIG` | Both | Variable, 3–60 bytes |
| 6 | `LOG_STATUS` | Drone to dashboard | Exactly 36 bytes |
| 7 | `LOG_CONTROL` | Dashboard to drone | 8–49 bytes |
| 8 | `BASE_STATUS` | Base station to dashboard | Exactly 32 bytes, 2 Hz |
| 9 | `BASE_INDICATOR` | Dashboard to base station | Exactly 8 bytes, 4 Hz and on change |
| 10 | `HEARTBEAT` | Dashboard to drone | Exactly 8 bytes, every 25 ms |
| 11 | `DRONE_GPS` | Drone to dashboard | Exactly 32 bytes, 5 Hz |
| 12 | `GPS_CONTROL` | Dashboard to drone | Exactly 8 bytes |

`HEARTBEAT` shares its number with the RF message so the same 8 bytes carry the same type id on both links. `BASE_STATUS` and `BASE_INDICATOR` belong to the base station itself and are never wrapped in `RADIO_PACKET`. `DRONE_GPS` and `GPS_CONTROL` are byte-for-byte the same as RF `GPS` (17) and `GPS_CONTROL` (18). `LOG_STATUS` and `LOG_CONTROL` are USB only; over the radio they are carried as the RF messages below.

All multibyte fields are little-endian.

The USB payload ceiling is **64 bytes**, so a maximum frame is **73 bytes** (9 framing + 64 payload). `CONFIG` deliberately did not grow with it: both requests and read responses stay at 60 bytes.

A relay that forwards these frames over a UART needs `SERIAL_TX_BUFFER_SIZE >= 74`. `availableForWrite()` can never exceed `SERIAL_TX_BUFFER_SIZE - 1`, so a frame larger than the buffer is never written, never popped, and permanently blocks everything queued behind it. A buffer sized for the old 69-byte maximum will wedge. The drone is set to 256.

### CRC

The protocol uses CRC-16/CCITT-FALSE:

```text
Polynomial:     0x1021
Initial value:  0xFFFF
Final XOR:      0x0000
Reflection:     none
Wire order:     low byte, then high byte
```

CRC input is exactly:

```text
packetNum low | packetNum high | type | length | payload
```

The CRC does not include the sync bytes or protocol-version byte.

### Parser behavior

The client parser:

1. scans the byte stream for `A5 5A`
2. validates protocol version `1`
3. validates a payload length from 0 to 64
4. waits for the complete `9 + length` byte frame
5. calculates and validates the CRC
6. emits the decoded packet

Malformed frames are discarded and the parser resumes searching for the next sync sequence. Frames may be divided across arbitrary serial reads or WebSocket messages.

## Command payload

Command packets use type `4` and an eight-byte payload.

| Payload offset | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 1 | `flags` | bitfield |
| 1 | 2 | `gimbalPitch` | int16 LE |
| 3 | 2 | `gimbalYaw` | int16 LE |
| 5 | 1 | `motorTopSpeed` | uint8 |
| 6 | 1 | `motorBottomSpeed` | uint8 |
| 7 | 1 | unused | always `0` |

Flag bits:

| Bit | Name | Meaning |
|---:|---|---|
| 0 | `targSlot` | `0` selects target slot 0; `1` selects target slot 1 |
| 1 | `activeSlot` | Active target-slot selection |
| 2–7 | Reserved | Always sent as `0` |

A complete command frame is 17 bytes.

The current drone accepts inbound packets only when:

```text
version == 1
type == 4
length == 8
CRC is valid
```

The firmware does not currently emit a USB acknowledgement.

## Heartbeat payload

While a serial link is up and its direct/relay mode is known, the dashboard sends a heartbeat every 25 ms. It is type `10` on both links: a bare USB frame in direct mode, and an RFM69 message inside a `RADIO_PACKET` in relay mode, with the same 8 bytes either way.

| Payload offset | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 1 | `requestedState` | uint8 `Drone::States` to request |
| 1 | 7 | reserved | always `0` |

**Only `HEARTBEAT` feeds the link watchdog**, and the watchdog expires 100 ms after the last one. `COMMAND` traffic does not feed it, so streaming commands without heartbeats gets the vehicle disarmed. The watchdog is only evaluated at or above `READY_ARMED`. On expiry the actuators fail closed within one 1 kHz tick, the drone drops to `SAFE`, `TRIPPED` latches, and a one-shot `DEBUG_TEXT` reads `DRONE: COMM WATCHDOG EXPIRED -> SAFE`.

### Requested state is edge triggered

The firmware acts on `requestedState` only when it **changes**. A repeat of the last requested state is a keepalive and nothing else, which is what feeds the watchdog.

This is why there is no "no request" value. A heartbeat sent before a dropout is byte-identical to one sent after it, so honoring repeats would let a reconnecting client silently re-arm the vehicle the moment the link returned. The dashboard therefore always asserts something, and what it asserts when it wants nothing is `SAFE`.

The consequences for any client:

- On link loss, set the requested state to `SAFE` and keep sending heartbeats requesting `SAFE` while down or reconnecting.
- To resume, request the flight state again. That `SAFE` → flight edge is what the firmware honors, and it clears `TRIPPED`.
- A client that keeps asserting its pre-dropout flight state stays in `SAFE` indefinitely with **no error response**, because the request is not a change.

An escalation out of `SAFE` is also refused until the vehicle has been in `SAFE` for 500 ms. The refusal does not consume the request: holding the new state gets it honored on the first heartbeat after the dwell passes, which is what the dashboard does.

To keep the packet monitor readable, it logs only the first heartbeat after connecting and each heartbeat whose `requestedState` has changed.

The heartbeat tick runs in a Web Worker, which browsers do not throttle the way they throttle page timers, so a controller tab in the background keeps feeding the watchdog. The page falls back to a normal timer only if workers are unavailable. Only the controller sends heartbeats; the server rejects them from anyone else.

### `Drone::States`

The same enum is reported as telemetry `currentMode` / RF `STATUS0` `currentMode` and requested in heartbeat byte 0. The values are deliberately non-contiguous: `0`–`4` are the boot sequence, `10`–`12` are the live states.

| Value | Name | Meaning | Requestable |
|---:|---|---|---|
| 0 | `BOOT` | Firmware start-up | No |
| 1 | `RADIO_SETUP` | Bringing up the radio | No |
| 2 | `SENSOR_SETUP` | Bringing up the sensors | No |
| 3 | `CONTROL_SETUP` | Bringing up flight control | No |
| 4 | `SAFE` | No movement allowed but all systems go | Yes |
| 10 | `READY_ARMED` | Gimbal movement allowed | Yes |
| 11 | `MAN_FLIGHT` | Manual motors and gimbal | Yes |
| 12 | `AUTO_FLIGHT` | Flight-control driven motors and gimbal | Yes |
| 255 | `FAULT_ERROR` | Unrecoverable error has occurred | No |

The dashboard treats `MAN_FLIGHT` and `AUTO_FLIGHT` as "flying": both ask for confirmation before being requested, and both suppress the automatic config read on connect.

## Telemetry payload

Telemetry packets use type `3` and a 64-byte payload. A complete telemetry frame is 73 bytes and is normally emitted about every 100 ms.

The record grew from 54 to 64 bytes at the tail. Every pre-existing field kept its offset, so a decoder that reads by offset keeps working; one that asserts a 54-byte payload length rejects every frame.

| Offset | Size | Field | Encoding / unit |
|---:|---:|---|---|
| 0 | 2 | `loopTimeAvg` | uint16 LE, microseconds |
| 2 | 2 | `loopTimeMax` | uint16 LE, microseconds |
| 4 | 2 | `runTime` | uint16 LE, seconds since boot |
| 6 | 1 | `rssi` | uint8 |
| 7 | 1 | `currentMode` | uint8 |
| 8 | 2 | `gimbalPitch` | int16 LE |
| 10 | 2 | `gimbalYaw` | int16 LE |
| 12 | 2 | `topServoSet` | int16 LE |
| 14 | 2 | `bottomServoSet` | int16 LE |
| 16 | 1 | `motor1Set` | uint8 |
| 17 | 1 | `motor2Set` | uint8 |
| 18 | 2 | `voltage` | uint16 LE, battery millivolts; `0` = not reported |
| 20 | 2 | `qR` | int16 LE |
| 22 | 2 | `qI` | int16 LE |
| 24 | 2 | `qJ` | int16 LE |
| 26 | 2 | `qK` | int16 LE |
| 28 | 2 | `accelX` | int16 LE |
| 30 | 2 | `accelY` | int16 LE |
| 32 | 2 | `accelZ` | int16 LE |
| 34 | 2 | `velX` | int16 LE |
| 36 | 2 | `velY` | int16 LE |
| 38 | 2 | `velZ` | int16 LE |
| 40 | 2 | `posX` | int16 LE |
| 42 | 2 | `posY` | int16 LE |
| 44 | 2 | `posZ` | int16 LE |
| 46 | 4 | reserved | always `0` (was float32 `latitude`) |
| 50 | 4 | reserved | always `0` (was float32 `longitude`) |
| 54 | 1 | `watchDog` | uint8 flag bits, see below |
| 55 | 9 | reserved | always `0` |

`runTime` wraps after 65,536 seconds, or approximately 18.2 hours.

Offsets 46–53 used to hold float32 latitude and longitude. They never carried a real fix, and float32 is too coarse for RTK (about 0.4 m at 47°), so they are now reserved zeros and drone position comes only from `DRONE_GPS`.

`rssi` is the RSSI magnitude in dBm (`72` = −72 dBm), the same convention as the base station's downlink RSSI.

### `watchDog` flags

The same byte and encoding appear at telemetry offset 54 and at offset 7 of the 8-byte RF `STATUS0` frame, which previously transmitted it as a zero pad. There is no radio wire-size change.

| Bit | Name | Meaning |
|---:|---|---|
| 0 | `FED` | A heartbeat arrived within the last 100 ms. Live and self-clearing. |
| 1 | `TRIPPED` | The watchdog expired while movement was allowed. **Latched** — cleared only when the client releases its requested state to `SAFE`. |
| 2–7 | — | Reserved, zero. |

Alert on `TRIPPED` rather than on the state transition. It is latched precisely so the event survives the outage that caused it: over the radio nothing arrives while the link is down, so the `currentMode` change and the drone's `DEBUG_TEXT` are already in the past by the time packets resume.

## SD log protocol

### `LOG_STATUS` (type 6, USB, 36 bytes)

| Offset | Size | Field | Encoding / unit |
|---:|---:|---|---|
| 0 | 1 | `state` | uint8, see below |
| 1 | 1 | `flags` | bit 0 file open, 1 has file, 2 card needs formatting, 3 not exFAT, 4 card removed (latched until a card mounts) |
| 2 | 2 | `fileIndex` | uint16 LE (`LOGnnn.BIN`) |
| 4 | 4 | `cardKiB` | uint32 LE |
| 8 | 4 | `freeKiB` | uint32 LE |
| 12 | 4 | `fileBytes` | uint32 LE |
| 16 | 4 | `bytesPerSec` | uint32 LE |
| 20 | 4 | `secondsRemaining` | uint32 LE, time before the oldest log is overwritten |
| 24 | 4 | `dropped` | uint32 LE |
| 28 | 2 | `writeErrors` | uint16 LE |
| 30 | 1 | `bufferPeakPct` | uint8 |
| 31 | 1 | `commandCount` | uint8, increments per handled control |
| 32 | 1 | `commandResult` | uint8, see below |
| 33 | 2 | `filesRecycled` | uint16 LE |
| 35 | 1 | `marks` | uint8 |

| `state` | Name | `commandResult` | Meaning |
|---:|---|---:|---|
| 0 | No card | 0 | OK |
| 1 | Stopped | 1 | Refused while armed or flying |
| 2 | Logging | 2 | No SD card |
| 3 | Recovering (write failed, still buffering) | 3 | Already in that state |
| 4 | Card removed (buffering in RAM, resumes when the card returns, in flight too) | 4 | SD card error |
| | | 5 | Unknown action (older firmware) |

### `LOG_CONTROL` (type 7, USB, 8–49 bytes)

Byte 0 is the action: `1` start, `2` stop, `3` mark. For a mark, an ASCII label follows (up to 48 characters, non-printable characters sent as `?`), padded with NULs to at least 8 bytes.

### Over the radio

The radio link carries the same information in fixed 8-byte RF messages, forwarded inside `RADIO_PACKET`:

| RF type | Name | Contents |
|---:|---|---|
| 11 | `LOG_STATUS0` | `state`, `flags`, `fileIndex` (u16), file size in KiB (u32) |
| 12 | `LOG_STATUS1` | free KiB (u32), minutes remaining (u16), card size in GiB (u16) |
| 13 | `LOG_STATUS2` | `dropped` (u16), `writeErrors`, `bufferPeakPct`, `commandCount`, `commandResult`, `filesRecycled` (u8), `marks` |
| 14 | `LOG_CONTROL` | Same as USB, but a mark label is limited to 7 characters |

Radio sizes are coarser (KiB, whole minutes, whole GiB) and the dashboard scales them back to the USB shape.

## GPS and status LED protocol

Positions are int32 at 1e‑7 degree (1.1 cm north–south). Altitudes and heights are int32 millimetres. HDOP is uint16 × 100. Millisecond ages are uint16 and saturate at `0xFFFF`, which also means "never". Fix quality is the firmware's `GPS_FixQuality` (the NMEA GGA quality field):

| Value | Name | Dashboard label |
|---:|---|---|
| 0 | `NO_FIX` | No fix |
| 1 | `SPS` | GPS |
| 2 | `DIFF` | DGPS |
| 3 | `PPS` | PPS |
| 4 | `RTK_INT` | RTK fixed |
| 5 | `RTK_FLOAT` | RTK float |

### `BASE_STATUS` (type 8, base station to dashboard, 32 bytes, 2 Hz)

| Offset | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 4 | `latitude` | int32, 1e‑7 deg |
| 4 | 4 | `longitude` | int32, 1e‑7 deg |
| 8 | 4 | `altitudeMsl` | int32, mm |
| 12 | 2 | `hdop` | uint16, ×100 |
| 14 | 1 | `fixQuality` | `GPS_FixQuality` |
| 15 | 1 | `satsUsed` | uint8 |
| 16 | 1 | `satsInView` | uint8 |
| 17 | 1 | `rtkState` | 0 not broadcasting, 1 surveying in, 2 broadcasting corrections, 3 survey-in failed |
| 18 | 2 | `correctionBytesPerSec` | uint16, RTCM sent to the drone |
| 20 | 2 | `correctionAgeMs` | uint16, since the last RTCM went out |
| 22 | 2 | `droneRxAgeMs` | uint16, since the last RF packet from the drone |
| 24 | 4 | `gpsTimeMs` | uint32, UTC time of day |
| 28 | 1 | `flags` | bit 0 GNSS module present, bit 1 position valid |
| 29 | 2 | `surveyInSeconds` | uint16, elapsed survey-in time (held once complete) |
| 31 | 1 | reserved | `0` |

### `BASE_INDICATOR` (type 9, dashboard to base station, 8 bytes)

The dashboard sends signals; the base firmware owns the LED colours and patterns.

| Offset | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 1 | `droneMode` | reported `Drone::States`; `0xFE` = unknown or no telemetry |
| 1 | 1 | `requestedMode` | `Drone::States` the heartbeat is asserting |
| 2 | 1 | `severity` | 0 OK, 1 warning, 2 critical |
| 3 | 2 | `reasons` | uint16 bitfield, below |
| 5 | 1 | `dashFlags` | bit 0 controller present, bit 1 SD logging active |
| 6 | 1 | `sequence` | increments on every send |
| 7 | 1 | reserved | `0` |

| Bit | Reason | Severity |
|---:|---|---|
| 0 | Battery low (≤ 40%) | Warning |
| 1 | Battery critical (≤ 20%) | Critical |
| 2 | RSSI weak (worst of uplink and downlink) | Warning |
| 3 | RSSI critical | Critical |
| 4 | Telemetry stale (none for 2 s, or none yet) | Critical |
| 5 | Comm watchdog tripped | Critical |
| 6 | E-STOP (held 5 s) | Critical |
| 7–15 | Free | — |

`severity` is the worst set reason. Rules:

- Only the controller sends it, on the same unthrottled worker tick as the heartbeat, at 4 Hz and immediately on any change.
- Only in relay mode, and only after the base station has sent a `BASE_STATUS`. An older relay therefore never receives an unknown frame type.
- The server's E-STOP backstop still forwards it, so the LED can show the stop.
- The server echoes it to the packet monitors only when its content (everything but `sequence`) changes.
- The base should show a "no dashboard" pattern after 2 s without one.

### `DRONE_GPS` (type 11 / RF 17, drone to dashboard, 32 bytes, 5 Hz)

| Offset | Size | Field | Encoding |
|---:|---:|---|---|
| 0 | 4 | `latitude` | int32, 1e‑7 deg |
| 4 | 4 | `longitude` | int32, 1e‑7 deg |
| 8 | 4 | `altitudeMsl` | int32, mm |
| 12 | 4 | `heightAboveStart` | int32, mm |
| 16 | 2 | `hdop` | uint16, ×100 |
| 18 | 2 | `correctionAgeMs` | uint16, since the last RTK correction from the base |
| 20 | 1 | `fixQuality` | `GPS_FixQuality` |
| 21 | 1 | `satsUsed` | uint8 |
| 22 | 1 | `satsInView` | uint8 |
| 23 | 1 | `flags` | bit 0 fix valid, bit 1 start height set |
| 24 | 1 | `controlCount` | increments for every handled `GPS_CONTROL`, whatever the result |
| 25 | 1 | `controlResult` | 0 OK, 1 refused in flight, 2 no valid fix, 3 unknown action |
| 26 | 4 | `gpsTimeMs` | uint32, UTC time of day |
| 30 | 2 | reserved | `0` |

### `GPS_CONTROL` (type 12 / RF 18, dashboard to drone, 8 bytes)

Byte 0 is the action: `1` sets the start height to the current MSL altitude. Bytes 1–7 are `0`. Refused in `MAN_FLIGHT` / `AUTO_FLIGHT` by the server and the dashboard; viewers may send it.

### RF message sizes

`RADIO_PACKET` is `[direction][packetNum][rfType][message][rssi?]` with no length byte, so both ends share a size table:

| RF type | Size |
|---|---:|
| 17 `GPS` | 32 |
| every other known type (0–16, 18) | 8 |

One byte after the message is the RSSI magnitude. An RF type missing from the table keeps the original rule (11 or 12 bytes is an 8-byte message) and is otherwise shown raw. The maximum message is 60 bytes (64-byte USB payload minus 4 envelope bytes), which is also one RFM69 packet. RTCM corrections are not forwarded to the dashboard.

## WebSocket protocol

Browsers talk to the server at `/ws`. Binary messages are serial frames; text messages are JSON.

**Binary, client to server.** Each message must be exactly one complete, CRC-valid frame. The server rewrites the packet number and CRC with its shared counter before writing to the serial port, and refuses the frame, with an `error` event, if the sender's role or the vehicle state does not allow it. A message holding more than one frame, or a malformed frame, is refused.

**Binary, server to client.** Raw serial bytes from the drone, as before.

**Actions (client to server):** `connect`, `disconnect`, `listPorts`, `status`, `ping`, `requestControl`, `respondControl` (`accept`), `cancelRequest`, `overrideControl`, `releaseControl`, `estop`, `estopAck`, `requestedState` (`state`, controller only), `linkMode` (`mode`, `known`, controller only), `configCache` (`entries`).

**Events (server to client):** `status`, `ports`, `error`, `pong`, `role` (role, `reason`, `inheritedState`, `viewers`), `controlRequest`, `controlRequestState`, `estop`, `estopNotice`, `estopResult`, `linkMode`, `configCache`, and `tx` (a base64 frame the server put on the wire, with its sender's role).

## Adding packet types

Packet definitions are centralized in `src/protocol.js` in `PACKET_SCHEMAS`.

A fixed-length packet schema can define:

```js
{
  id: 5,
  name: 'Example Packet',
  direction: 'out',
  payloadSize: 4,
  fields: [
    { key: 'value', label: 'Value', type: 'uint16' },
    { key: 'enabled', label: 'Enabled', type: 'uint8' },
    { key: 'reserved', label: 'Reserved', type: 'uint8', default: 0 },
  ],
}
```

Supported numeric field types include:

- `uint8`
- `int8`
- `uint16`
- `int16`
- `uint32`
- `int32`
- `float32`
- `float64`

The schema system also supports bitfields, fixed-length strings, byte arrays, and custom encoder or decoder functions.

For an outbound fixed-length schema, the generic packet builder automatically creates input controls and uses the schema to encode the payload. Add dedicated UI controls in `index.html` and `src/app.js` only when the packet needs a specialized workflow.

When adding a packet type:

1. Assign its message-type value.
2. Add its schema to `PACKET_SCHEMAS`.
3. Add custom UI handling if needed.
4. Add encode/decode tests to `tests/protocol.test.mjs`.
5. Keep the payload at or below 64 bytes (60 for `CONFIG`).

## Project structure

```text
.
├── index.html                 Dashboard markup
├── styles.css                Dashboard styling
├── server.py                 HTTP, WebSocket, and serial bridge; roles and handoff
├── framing.py                Frame stamping, per-role and per-state frame rules
├── requirements.txt          Python dependencies
├── start-dashboard.sh        Linux/macOS launcher
├── start-dashboard.bat       Windows launcher
├── src/
│   ├── app.js                Dashboard state and UI behavior
│   ├── protocol.js           Packet schemas, CRC, encoding, and decoding
│   └── serial-link.js        WebSocket link and streaming frame parser
└── tests/
    ├── protocol.test.mjs     Protocol and parser tests
    └── test_framing.py       Server frame rules (roles, flight state, stamping)
```

## Testing

Run the JavaScript protocol tests with Node.js:

```bash
node tests/protocol.test.mjs
python -m unittest tests.test_framing   # from the repo root, in the virtualenv
```

The tests cover:

- CRC-16/CCITT-FALSE reference vector
- command encoding and decoding
- telemetry field offsets and decoding
- exact command and telemetry frame lengths
- signed integer and float32 handling
- fragmented input
- CRC rejection and stream recovery
- protocol-version rejection
- server frame rules: viewer scope, flight-state gating, motors only in flight, shared packet numbering, CRC, and drone-mode tracking
- `BASE_STATUS`, `BASE_INDICATOR`, `DRONE_GPS` and `GPS_CONTROL` offsets and fixed-point scales
- the warning summary and RSSI levels behind the status LED signal
- size-aware `RADIO_PACKET` decoding, including the 32-byte RF `GPS` message
- `BASE_INDICATOR` controller-only, its E-STOP exemption and echo de-duplication; `GPS_CONTROL` flight gating

## Linux serial permissions

The server account must have access to the serial device. On many Linux distributions, add the user to the `dialout` group:

```bash
sudo usermod -aG dialout "$USER"
```

Log out and back in before trying again. Some distributions use a different serial-device group.

## Troubleshooting

### No serial ports appear

- Confirm the drone is connected to the server computer, not only the browser computer.
- Select **Refresh Ports**.
- Check Device Manager on Windows or `ls /dev/ttyACM* /dev/ttyUSB*` on Linux.
- Verify Linux serial permissions.

### The server connects but no packets appear

- Verify the baud rate matches the firmware.
- Confirm the firmware is emitting framed USB packets.
- Open the packet monitor and check parser-error diagnostics.
- Avoid sending unframed `Serial.print()` output on the same serial stream.

### CRC errors appear

Verify that the firmware and dashboard both use:

- CRC-16/CCITT-FALSE
- initial value `0xFFFF`
- polynomial `0x1021`
- no reflection
- no final XOR
- CRC input beginning at the packet-number low byte
- CRC bytes transmitted low byte first

### The satellite map is blank

- Confirm the browser client has internet access.
- Check that latitude and longitude are nonzero and within valid ranges.
- Check the browser developer console for blocked Leaflet or imagery requests.

### My controls are disabled and the role says Viewer

Another client holds control. Use **Take control** in the header; the pilot can approve, or you can override. A tab also becomes a viewer if its connection to the server dropped and someone else took the seat meanwhile.

### The server says a frame was refused

Check the message: viewers may only send config, SD-log and GPS start-height frames, commands are refused in `SAFE`, motors only run in flight, and config writes, log start/stop and start-height resets are blocked in flight. Third-party WebSocket clients must send exactly one valid frame per message.

## Security notes

The built-in server does not provide authentication, authorization, or TLS. Roles prevent accidents between cooperating operators; they are not access control. Anyone who can reach the server can open the dashboard, press **E-STOP**, request or override control, and then fly the vehicle.

Recommended deployment practices:

- use the dashboard only on a trusted private network
- bind to `127.0.0.1` when remote access is unnecessary
- use a firewall to restrict port 8000
- place the server behind an authenticated HTTPS reverse proxy for shared deployments
- do not expose the dashboard directly to the public internet
