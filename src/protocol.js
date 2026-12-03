export const SYNC_BYTES = Object.freeze([0xa5, 0x5a]);
export const PROTOCOL_VERSION = 0x01;

export const VERSION_OFFSET = 2;
export const PACKET_NUMBER_OFFSET = 3;
export const TYPE_OFFSET = 5;
export const LENGTH_OFFSET = 6;
export const PAYLOAD_OFFSET = 7;
export const CRC_DATA_OFFSET = PACKET_NUMBER_OFFSET;

export const FRAME_PREFIX_SIZE = PAYLOAD_OFFSET;
export const CRC_SIZE = 2;
export const FRAME_OVERHEAD = FRAME_PREFIX_SIZE + CRC_SIZE;
export const MIN_FRAME_SIZE = FRAME_OVERHEAD;
// Raised from 60 to 64 alongside the 64-byte TELEMETRY record. A relay that
// forwards these frames over a UART needs room for a whole maximum frame in
// its TX buffer (SERIAL_TX_BUFFER_SIZE >= MAX_FRAME_SIZE + 1): availableForWrite()
// can never exceed SERIAL_TX_BUFFER_SIZE - 1, so an oversized frame is never
// written, never popped, and wedges the queue behind it forever.
export const MAX_PAYLOAD_SIZE = 64;
export const MAX_FRAME_SIZE = FRAME_OVERHEAD + MAX_PAYLOAD_SIZE;

// CONFIG deliberately did NOT grow with the ceiling: both the request and the
// read response stay at 60 bytes, which is what the firmware's handler sizes
// its buffers for.
export const CONFIG_MAX_PAYLOAD_SIZE = 60;

export const COMMAND_PAYLOAD_SIZE = 8;
// Extended from 54 to 64: every pre-existing field kept its offset and the
// record grew at the tail (watchDog at 54, then 9 reserved bytes).
export const TELEMETRY_PAYLOAD_SIZE = 64;
export const COMMAND_FRAME_SIZE = FRAME_OVERHEAD + COMMAND_PAYLOAD_SIZE;
export const TELEMETRY_FRAME_SIZE = FRAME_OVERHEAD + TELEMETRY_PAYLOAD_SIZE;

export const CRC16_CONFIG = Object.freeze({
  name: 'CRC-16/CCITT-FALSE',
  polynomial: 0x1021,
  initialValue: 0xffff,
  xorOut: 0x0000,
  reflected: false,
});

export const USB_MESSAGE_TYPES = Object.freeze({
  RAW: 0,
  DEBUG_TEXT: 1,
  RADIO_PACKET: 2,
  TELEMETRY: 3,
  COMMAND: 4,
  CONFIG: 5,
  // SD card logger status and control. USB only: the radio link does not
  // carry them, so a relay connection never sees them.
  LOG_STATUS: 6,
  LOG_CONTROL: 7,
  // The base station's own GPS/RTK status, and the dashboard's signals for
  // its status LED. Base-station-local USB frames, never RADIO_PACKETs.
  BASE_STATUS: 8,
  BASE_INDICATOR: 9,
  // HEARTBEAT deliberately shares the RF message number so the same 8 bytes
  // carry the same type id on both links (AFC-Drone include/usb.h - "Same as
  // Radio").
  HEARTBEAT: 10,
  // The drone's GPS record and its control (start-height reset). Byte for
  // byte the same as RF GPS / GPS_CONTROL.
  DRONE_GPS: 11,
  GPS_CONTROL: 12,
});

// RadioHead header-flags values used on the RF69 link itself (distinct from
// USB_MESSAGE_TYPES). Sourced from AFC-Drone/include/radio.h's radio_MessageType.
export const RADIO_MESSAGE_TYPES = Object.freeze({
  SETUP: 0,
  STATUS0: 1,
  STATUS1: 2,
  STATUS2: 3,
  STATUS3: 4,
  STATUS4: 5,
  STATUS5: 6,
  STATUS6: 7,
  COMMAND: 8,
  CONFIG: 9,
  HEARTBEAT: 10,
  // SD logger status, split over three 8-byte packets, and its control.
  LOG_STATUS0: 11,
  LOG_STATUS1: 12,
  LOG_STATUS2: 13,
  LOG_CONTROL: 14,
  // Base <-> drone clock sync. The relay consumes the pong itself, so the
  // dashboard only ever sees these as the relay's sent-confirmation mirrors.
  TIME_PING: 15,
  TIME_PONG: 16,
  // The drone's GPS record (32 bytes, the USB DRONE_GPS layout) and its
  // control (8 bytes, the USB GPS_CONTROL layout).
  GPS: 17,
  GPS_CONTROL: 18,
});

// RF messages are no longer all 8 bytes, and RADIO_PACKET carries no length
// byte, so both ends keep this table: the envelope is
// [dir][pktNum][rfType][RADIO_MESSAGE_SIZES[rfType] bytes][rssi?]. A type
// missing from the table falls back to the original 8-byte rule.
export const RADIO_DEFAULT_MESSAGE_SIZE = 8;
export const RADIO_ENVELOPE_HEADER_SIZE = 3;
// 64-byte USB payload - 3 header bytes - 1 RSSI byte; also what one RFM69
// packet holds after RadioHead's 4-byte header.
export const RADIO_MAX_MESSAGE_SIZE = 60;
export const RADIO_MESSAGE_SIZES = Object.freeze({
  [RADIO_MESSAGE_TYPES.SETUP]: 8,
  [RADIO_MESSAGE_TYPES.STATUS0]: 8,
  [RADIO_MESSAGE_TYPES.STATUS1]: 8,
  [RADIO_MESSAGE_TYPES.STATUS2]: 8,
  [RADIO_MESSAGE_TYPES.STATUS3]: 8,
  [RADIO_MESSAGE_TYPES.STATUS4]: 8,
  [RADIO_MESSAGE_TYPES.STATUS5]: 8,
  [RADIO_MESSAGE_TYPES.STATUS6]: 8,
  [RADIO_MESSAGE_TYPES.COMMAND]: 8,
  [RADIO_MESSAGE_TYPES.CONFIG]: 8,
  [RADIO_MESSAGE_TYPES.HEARTBEAT]: 8,
  [RADIO_MESSAGE_TYPES.LOG_STATUS0]: 8,
  [RADIO_MESSAGE_TYPES.LOG_STATUS1]: 8,
  [RADIO_MESSAGE_TYPES.LOG_STATUS2]: 8,
  [RADIO_MESSAGE_TYPES.LOG_CONTROL]: 8,
  [RADIO_MESSAGE_TYPES.TIME_PING]: 8,
  [RADIO_MESSAGE_TYPES.TIME_PONG]: 8,
  [RADIO_MESSAGE_TYPES.GPS]: 32,
  [RADIO_MESSAGE_TYPES.GPS_CONTROL]: 8,
});

export function radioMessageSize(radioMessageType) {
  return RADIO_MESSAGE_SIZES[radioMessageType] ?? null;
}

export const RADIO_MESSAGE_TYPE_NAMES = Object.freeze({
  [RADIO_MESSAGE_TYPES.SETUP]: 'Setup',
  [RADIO_MESSAGE_TYPES.STATUS0]: 'Status0',
  [RADIO_MESSAGE_TYPES.STATUS1]: 'Status1',
  [RADIO_MESSAGE_TYPES.STATUS2]: 'Status2',
  [RADIO_MESSAGE_TYPES.STATUS3]: 'Status3',
  [RADIO_MESSAGE_TYPES.STATUS4]: 'Status4',
  [RADIO_MESSAGE_TYPES.STATUS5]: 'Status5',
  [RADIO_MESSAGE_TYPES.STATUS6]: 'Status6',
  [RADIO_MESSAGE_TYPES.COMMAND]: 'Command',
  [RADIO_MESSAGE_TYPES.CONFIG]: 'Config',
  [RADIO_MESSAGE_TYPES.HEARTBEAT]: 'Heartbeat',
  [RADIO_MESSAGE_TYPES.LOG_STATUS0]: 'Log Status0',
  [RADIO_MESSAGE_TYPES.LOG_STATUS1]: 'Log Status1',
  [RADIO_MESSAGE_TYPES.LOG_STATUS2]: 'Log Status2',
  [RADIO_MESSAGE_TYPES.LOG_CONTROL]: 'Log Control',
  [RADIO_MESSAGE_TYPES.TIME_PING]: 'Time Ping',
  [RADIO_MESSAGE_TYPES.TIME_PONG]: 'Time Pong',
  [RADIO_MESSAGE_TYPES.GPS]: 'GPS',
  [RADIO_MESSAGE_TYPES.GPS_CONTROL]: 'GPS Control',
});

// The connection-identify handshake reuses USB_MESSAGE_TYPES.RAW, which no
// firmware otherwise emits or accepts.
export const RADIO_HANDSHAKE = Object.freeze({
  IDENTIFY_QUERY: 0x3f,
  DEVICE_KIND_DRONE_DIRECT: 0x01,
  DEVICE_KIND_BASE_STATION_RELAY: 0x02,
});

// TELEMETRY's currentMode / RF STATUS0's currentMode, both Drone::state.
export const DRONE_STATES = Object.freeze({
  BOOT: 0,
  RADIO_SETUP: 1,
  SENSOR_SETUP: 2,
  CONTROL_SETUP: 3,
  // No movement allowed but all systems go.
  SAFE: 4,
  // Gimbal movement allowed.
  READY_ARMED: 10,
  // Manual motors and gimbal.
  MAN_FLIGHT: 11,
  // Flight-control driven motors and gimbal.
  AUTO_FLIGHT: 12,
  // Unrecoverable error has occurred.
  FAULT_ERROR: 255,
});

export const DRONE_STATE_NAMES = Object.freeze({
  [DRONE_STATES.BOOT]: 'Boot',
  [DRONE_STATES.RADIO_SETUP]: 'Radio Setup',
  [DRONE_STATES.SENSOR_SETUP]: 'Sensor Setup',
  [DRONE_STATES.CONTROL_SETUP]: 'Control Setup',
  [DRONE_STATES.SAFE]: 'Safe',
  [DRONE_STATES.READY_ARMED]: 'Ready / Armed',
  [DRONE_STATES.MAN_FLIGHT]: 'Manual Flight',
  [DRONE_STATES.AUTO_FLIGHT]: 'Auto Flight',
  [DRONE_STATES.FAULT_ERROR]: 'Fault Error',
});

// The states that drive the motors or gimbal, so the dashboard can gate
// confirmations and config reads on "is the vehicle live?" rather than on one
// specific state.
export const ARMED_DRONE_STATES = Object.freeze([
  DRONE_STATES.READY_ARMED,
  DRONE_STATES.MAN_FLIGHT,
  DRONE_STATES.AUTO_FLIGHT,
]);

export const FLIGHT_DRONE_STATES = Object.freeze([
  DRONE_STATES.MAN_FLIGHT,
  DRONE_STATES.AUTO_FLIGHT,
]);

export function isFlightState(value) {
  return FLIGHT_DRONE_STATES.includes(value);
}

export function formatDroneState(value) {
  if (value === undefined || value === null) return '--';
  return DRONE_STATE_NAMES[value] ?? `Unknown (${value})`;
}

// Only these can be requested from the ground; the setup states are the
// firmware's own boot sequence and FAULT_ERROR is entered, never asked for.
export const REQUESTABLE_DRONE_STATES = Object.freeze([
  DRONE_STATES.SAFE,
  DRONE_STATES.READY_ARMED,
  DRONE_STATES.MAN_FLIGHT,
  DRONE_STATES.AUTO_FLIGHT,
]);

export function isRequestableState(value) {
  return REQUESTABLE_DRONE_STATES.includes(value);
}

// HEARTBEAT byte 0 carries the requested Drone::States. The firmware acts on
// it only when it CHANGES - a repeat of the last requested state is a pure
// keepalive. There is therefore no "no request" value any more: a client
// always asserts something, and SAFE is the value it asserts when it is not
// asking for anything, because a heartbeat sent before a dropout is otherwise
// byte-identical to one sent after it and would silently re-arm the vehicle
// the moment a link came back.
export const HEARTBEAT_PAYLOAD_SIZE = 8;
export const HEARTBEAT_DEFAULT_STATE_REQUEST = DRONE_STATES.SAFE;

// Only HEARTBEAT (type 10) feeds the drone's link watchdog, and the watchdog
// expires this long after the last one. COMMAND traffic does not feed it.
// Evaluated only at or above READY_ARMED.
export const WATCHDOG_TIMEOUT_MS = 100;

// The firmware's recommended heartbeat cadence; comfortably inside
// WATCHDOG_TIMEOUT_MS even after a couple of consecutive losses.
export const HEARTBEAT_INTERVAL_MS = 25;

// An escalation out of SAFE is refused until the vehicle has been in SAFE for
// this long. The refusal does not consume the request - holding the new state
// gets it honored on the first heartbeat after the dwell passes.
export const ESCALATION_DWELL_MS = 500;

// The watchDog flag byte, identical on both transports: TELEMETRY offset 54
// and RF STATUS0 offset 7. Bits 2-7 are reserved and transmitted as zero.
export const WATCHDOG_BITS = Object.freeze({
  // Live and self-clearing: a heartbeat arrived within WATCHDOG_TIMEOUT_MS.
  FED: 0,
  // Latched: the watchdog expired while movement was allowed. Cleared only
  // when the client releases its requested state back to SAFE. Alert on this
  // rather than on the currentMode transition - over the radio nothing
  // arrives while the link is down, so the transition and the drone's
  // DEBUG_TEXT are both already in the past by the time packets resume.
  TRIPPED: 1,
});

// One shared descriptor so TELEMETRY and STATUS0 decode the byte identically.
function watchDogField(overrides = {}) {
  return {
    key: 'watchDog',
    label: 'Comm watchdog',
    type: 'bitfield8',
    bits: [
      { key: 'fed', label: 'Fed', bit: WATCHDOG_BITS.FED, default: false },
      { key: 'tripped', label: 'Tripped', bit: WATCHDOG_BITS.TRIPPED, default: false },
    ],
    ...overrides,
  };
}

// TELEMETRY/STATUS2 `voltage` is battery millivolts; 0 means the drone is not
// reporting it yet. The percentage is linear over the 4S LiPo range used by
// AFC-Drone's BatteryMonitor work (src/battery.cpp), as are the thresholds.
export const BATTERY_MIN_MV = 13090;
export const BATTERY_MAX_MV = 16500;
export const BATTERY_LOW_PERCENT = 40;
export const BATTERY_CRITICAL_PERCENT = 20;

export function batteryPercent(millivolts) {
  if (!Number.isFinite(millivolts) || millivolts <= 0) return null;
  const percent = ((millivolts - BATTERY_MIN_MV) / (BATTERY_MAX_MV - BATTERY_MIN_MV)) * 100;
  return Math.min(100, Math.max(0, percent));
}

export function formatVoltage(millivolts) {
  if (!Number.isFinite(millivolts) || millivolts <= 0) return '--';
  return `${(millivolts / 1000).toFixed(2)} V`;
}

// --- GPS, RTK and the base station's status LED -----------------------------

// The firmware's GPS_FixQuality (the NMEA GGA quality field). Shared by the
// base station's and the drone's records.
export const GPS_FIX_QUALITY = Object.freeze({
  NO_FIX: 0,
  SPS: 1,
  DIFF: 2,
  PPS: 3,
  RTK_INT: 4,
  RTK_FLOAT: 5,
});

export const GPS_FIX_QUALITY_NAMES = Object.freeze({
  [GPS_FIX_QUALITY.NO_FIX]: 'No fix',
  [GPS_FIX_QUALITY.SPS]: 'GPS',
  [GPS_FIX_QUALITY.DIFF]: 'DGPS',
  [GPS_FIX_QUALITY.PPS]: 'PPS',
  [GPS_FIX_QUALITY.RTK_INT]: 'RTK fixed',
  [GPS_FIX_QUALITY.RTK_FLOAT]: 'RTK float',
});

export function formatFixQuality(value) {
  if (value === undefined || value === null) return '--';
  return GPS_FIX_QUALITY_NAMES[value] ?? `Unknown (${value})`;
}

// BASE_STATUS rtkState. The base surveys its own position in before it can
// broadcast corrections.
export const RTK_STATES = Object.freeze({
  NOT_BROADCASTING: 0,
  SURVEYING: 1,
  BROADCASTING: 2,
  SURVEY_FAILED: 3,
});

export const RTK_STATE_NAMES = Object.freeze({
  [RTK_STATES.NOT_BROADCASTING]: 'Not broadcasting',
  [RTK_STATES.SURVEYING]: 'Surveying in',
  [RTK_STATES.BROADCASTING]: 'Broadcasting',
  [RTK_STATES.SURVEY_FAILED]: 'Survey-in failed',
});

export function formatRtkState(value) {
  if (value === undefined || value === null) return '--';
  return RTK_STATE_NAMES[value] ?? `Unknown (${value})`;
}

// uint16 millisecond ages saturate here; it also means "never".
export const GPS_AGE_NEVER = 0xffff;

export function formatAgeMs(ms) {
  if (!Number.isFinite(ms)) return '--';
  if (ms >= GPS_AGE_NEVER) return 'Never';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

// Fixed-point scales. Positions are int32 at 1e-7 degree (1.1 cm north-south);
// float32 is only ~0.4 m at 47 degrees, too coarse for RTK.
export const GPS_DEGREE_SCALE = 1e7;
export const GPS_MILLIMETER_SCALE = 1000;
export const GPS_HDOP_SCALE = 100;
const GPS_ALTITUDE_LIMIT_M = 2_000_000; // int32 mm range, in metres

function gpsPositionFields(group) {
  return [
    { key: 'latitude', label: 'Latitude', type: 'int32', unit: 'deg', group, scale: GPS_DEGREE_SCALE, min: -90, max: 90, precision: 7 },
    { key: 'longitude', label: 'Longitude', type: 'int32', unit: 'deg', group, scale: GPS_DEGREE_SCALE, min: -180, max: 180, precision: 7 },
    { key: 'altitudeMsl', label: 'Altitude (MSL)', type: 'int32', unit: 'm', group, scale: GPS_MILLIMETER_SCALE, min: -GPS_ALTITUDE_LIMIT_M, max: GPS_ALTITUDE_LIMIT_M, precision: 3 },
  ];
}

export const BASE_STATUS_PAYLOAD_SIZE = 32;
export const BASE_INDICATOR_PAYLOAD_SIZE = 8;
export const DRONE_GPS_PAYLOAD_SIZE = 32;
export const GPS_CONTROL_PAYLOAD_SIZE = 8;

export const GPS_CONTROL_ACTIONS = Object.freeze({
  // Store the current MSL altitude as the start height.
  SET_START_HEIGHT: 1,
});

export const GPS_CONTROL_RESULTS = Object.freeze({
  OK: 0,
  IN_FLIGHT: 1,
  NO_FIX: 2,
  UNKNOWN_ACTION: 3,
});

export const GPS_CONTROL_RESULT_LABELS = Object.freeze({
  [GPS_CONTROL_RESULTS.OK]: 'OK',
  [GPS_CONTROL_RESULTS.IN_FLIGHT]: 'Refused while flying',
  [GPS_CONTROL_RESULTS.NO_FIX]: 'No valid GPS fix',
  [GPS_CONTROL_RESULTS.UNKNOWN_ACTION]: 'Not supported by this firmware',
});

// RSSI is carried as a positive magnitude in dBm (72 means -72 dBm), on every
// link. PLACEHOLDERS until range testing: the radio runs GFSK 250 kbps, where
// RFM69HCW sensitivity is about -97 dBm.
export const RSSI_WEAK_DBM = 85;
export const RSSI_CRITICAL_DBM = 95;

// 'ok' | 'weak' | 'critical', or null when there is no reading (0 / missing).
export function rssiLevel(magnitude) {
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null;
  if (magnitude >= RSSI_CRITICAL_DBM) return 'critical';
  if (magnitude >= RSSI_WEAK_DBM) return 'weak';
  return 'ok';
}

// BASE_INDICATOR: the dashboard sends signals and the base firmware owns the
// LED pattern.
export const INDICATOR_UNKNOWN_MODE = 0xfe;

export const INDICATOR_SEVERITY = Object.freeze({
  OK: 0,
  WARNING: 1,
  CRITICAL: 2,
});

// Bit positions in BASE_INDICATOR `reasons` (uint16), with each reason's
// severity. Bits 7-15 are free.
export const INDICATOR_REASONS = Object.freeze([
  { key: 'batteryLow', label: 'Battery low', bit: 0, severity: INDICATOR_SEVERITY.WARNING },
  { key: 'batteryCritical', label: 'Battery critical', bit: 1, severity: INDICATOR_SEVERITY.CRITICAL },
  { key: 'rssiWeak', label: 'RSSI weak', bit: 2, severity: INDICATOR_SEVERITY.WARNING },
  { key: 'rssiCritical', label: 'RSSI critical', bit: 3, severity: INDICATOR_SEVERITY.CRITICAL },
  { key: 'telemetryStale', label: 'Telemetry stale', bit: 4, severity: INDICATOR_SEVERITY.CRITICAL },
  { key: 'watchdogTripped', label: 'Watchdog tripped', bit: 5, severity: INDICATOR_SEVERITY.CRITICAL },
  { key: 'estop', label: 'E-STOP', bit: 6, severity: INDICATOR_SEVERITY.CRITICAL },
]);

/**
 * The dashboard's warning summary: which reasons are set, and the overall
 * severity (the worst of them). The same thresholds drive the header chips,
 * so the LED and the page cannot disagree.
 */
export function summarizeWarnings({
  batteryMillivolts = null,
  rssi = null,
  telemetryStale = false,
  watchdogTripped = false,
  estop = false,
} = {}) {
  const percent = batteryPercent(batteryMillivolts);
  const radio = rssiLevel(rssi);
  const reasons = {
    batteryLow: percent !== null && percent <= BATTERY_LOW_PERCENT && percent > BATTERY_CRITICAL_PERCENT,
    batteryCritical: percent !== null && percent <= BATTERY_CRITICAL_PERCENT,
    rssiWeak: radio === 'weak',
    rssiCritical: radio === 'critical',
    telemetryStale: Boolean(telemetryStale),
    watchdogTripped: Boolean(watchdogTripped),
    estop: Boolean(estop),
  };
  let severity = INDICATOR_SEVERITY.OK;
  for (const reason of INDICATOR_REASONS) {
    if (reasons[reason.key]) severity = Math.max(severity, reason.severity);
  }
  return { reasons, severity };
}

// SD logger, from AFC-Drone include/logger.h (Logger::State, Logger::Result)
// and src/usb.cpp (LogStatus, LogControl).
export const LOG_STATUS_PAYLOAD_SIZE = 36;
// LOG_CONTROL is at least 8 bytes - the radio's fixed size - and over USB may
// run longer to carry a full mark label.
export const LOG_CONTROL_PAYLOAD_SIZE = 8;
export const LOG_MARK_LABEL_MAX = 48;
export const RADIO_LOG_MARK_LABEL_MAX = LOG_CONTROL_PAYLOAD_SIZE - 1;

export const LOG_STATES = Object.freeze({
  NO_CARD: 0,
  IDLE: 1,
  LOGGING: 2,
  // A card write failed; the drone keeps buffering while it retries.
  RECOVERING: 3,
  // The card lost contact mid-log. The drone keeps buffering in RAM (about
  // 2.5 s worth) and continues the same log as soon as the card is back - in
  // flight too, for the same card.
  CARD_OUT: 4,
});

export const LOG_STATE_NAMES = Object.freeze({
  [LOG_STATES.NO_CARD]: 'No card',
  [LOG_STATES.IDLE]: 'Stopped',
  [LOG_STATES.LOGGING]: 'Logging',
  [LOG_STATES.RECOVERING]: 'Recovering',
  [LOG_STATES.CARD_OUT]: 'Card removed',
});

export const LOG_ACTIONS = Object.freeze({
  START: 1,
  STOP: 2,
  // Writes "MARK n: label" into the log. Accepted in flight.
  MARK: 3,
});

export const LOG_RESULTS = Object.freeze({
  OK: 0,
  IN_FLIGHT: 1,
  NO_CARD: 2,
  WRONG_STATE: 3,
  CARD_ERROR: 4,
  UNKNOWN_ACTION: 5,
});

export const LOG_RESULT_LABELS = Object.freeze({
  [LOG_RESULTS.OK]: 'OK',
  [LOG_RESULTS.IN_FLIGHT]: 'Refused while armed or flying',
  [LOG_RESULTS.NO_CARD]: 'No SD card',
  [LOG_RESULTS.WRONG_STATE]: 'Already in that state',
  [LOG_RESULTS.CARD_ERROR]: 'SD card error',
  [LOG_RESULTS.UNKNOWN_ACTION]: 'Not supported by this firmware',
});

// One shared descriptor so USB LOG_STATUS and radio LOG_STATUS0 decode the
// flags byte identically.
function logFlagsField() {
  return {
    key: 'flags',
    label: 'Flags',
    type: 'bitfield8',
    bits: [
      { key: 'fileOpen', label: 'File open', bit: 0, default: false },
      { key: 'haveFile', label: 'Has file', bit: 1, default: false },
      { key: 'cardUnmountable', label: 'Card needs formatting', bit: 2, default: false },
      { key: 'slowFilesystem', label: 'Not exFAT', bit: 3, default: false },
      // Latched from the moment a mounted card is pulled until a card mounts again.
      { key: 'cardRemoved', label: 'Card removed', bit: 4, default: false },
    ],
  };
}

export function formatLogState(value) {
  if (value === undefined || value === null) return '--';
  return LOG_STATE_NAMES[value] ?? `Unknown (${value})`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '--';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${Math.floor(seconds)} s`;
}

export function formatLogFileName(index) {
  if (!Number.isInteger(index)) return '--';
  return `LOG${String(index).padStart(3, '0')}.BIN`;
}

// The persistent-config wire version, versioned independently of the USB
// framing PROTOCOL_VERSION. This is AFC-Drone's CONFIG_VERSION (src/configs.cpp)
// and both the USB and radio firmware handlers reject any config request whose
// version byte does not match theirs with ConfigResult::UNKNOWN_VERSION. V2
// added DebugMode at key 0 and moved TxPowerDbm after the booleans. V3
// appended gyroEnabled, leaving every V2 field at the offset it already had.
export const CONFIG_VERSION = 3;

export const CONFIG_OPS = Object.freeze({
  READ: 0x01,
  SET: 0x02,
  ZERO_ALL: 0xff,
  READ_RESPONSE: 0x81,
  SET_RESPONSE: 0x82,
});

export const CONFIG_RESULTS = Object.freeze({
  OK: 0,
  INVALID_VALUE: 1,
  INVALID_KEY: 2,
  UNSAFE_STATE: 3,
  UNKNOWN_VERSION: 4,
  UNKNOWN_OP: 5,
});

export const CONFIG_RESULT_LABELS = Object.freeze({
  [CONFIG_RESULTS.OK]: 'OK',
  [CONFIG_RESULTS.INVALID_VALUE]: 'Invalid value',
  [CONFIG_RESULTS.INVALID_KEY]: 'Invalid key',
  [CONFIG_RESULTS.UNSAFE_STATE]: 'Rejected (unsafe state)',
  [CONFIG_RESULTS.UNKNOWN_VERSION]: 'Unknown version',
  [CONFIG_RESULTS.UNKNOWN_OP]: 'Unknown operation',
});

export const CONFIG_READ_ENTRY_MAX = 8;
export const CONFIG_SET_ENTRY_MAX = 9;

export const CONFIG_KEYS = Object.freeze([
  { id: 0, key: 'DebugMode', label: 'Debug Mode', kind: 'bool', default: 0, effect: 'Enables increased debug logging.'},
  { id: 1, key: 'TxPowerDbm', label: 'Tx power', kind: 'int', min: 14, max: 20, default: 20, unit: 'dBm', effect: 'RFM69 transmit power in dBm.' },
  { id: 2, key: 'UsbRelayEnabled', label: 'USB relay enabled', kind: 'bool', default: 1, effect: 'Enables USB communication handling.' },
  { id: 3, key: 'RadioEnabled', label: 'Radio enabled', kind: 'bool', default: 1, effect: 'Enables periodic radio processing.' },
  { id: 4, key: 'SkipRadioHandshake', label: 'Skip radio handshake', kind: 'bool', default: 1, effect: 'Skips the radio connection handshake when enabled.' },
  { id: 5, key: 'GimbalPitchOffset', label: 'Gimbal pitch offset', kind: 'int', min: 60, max: 120, default: 90, unit: 'deg', effect: 'Pitch-servo center/setpoint offset in degrees.' },
  { id: 6, key: 'GimbalYawOffset', label: 'Gimbal yaw offset', kind: 'int', min: 60, max: 120, default: 89, unit: 'deg', effect: 'Yaw-servo center/setpoint offset in degrees.' },
  { id: 7, key: 'Motor1Offset', label: 'Motor 1 offset (top)', kind: 'int', min: -100, max: 100, default: 0, effect: 'Top-motor speed adjustment.' },
  { id: 8, key: 'Motor2Offset', label: 'Motor 2 offset (bottom)', kind: 'int', min: -100, max: 100, default: 0, effect: 'Bottom-motor speed adjustment.' },
  // Appended by config V3, never reordered - these ids go out on the wire.
  { id: 9, key: 'GyroEnabled', label: 'Gyro enabled', kind: 'bool', default: 0, effect: 'Enables the BNO08x IMU. Disabled boots with no IMU fitted.' },
]);

export function getConfigKeyById(id) {
  return CONFIG_KEYS.find((entry) => entry.id === id) ?? null;
}

function encodeConfigPayload(values = {}) {
  const { operation, entries = [], version = CONFIG_VERSION } = values;

  let maxEntries;
  if (operation === CONFIG_OPS.SET) maxEntries = CONFIG_SET_ENTRY_MAX;
  else if (operation === CONFIG_OPS.READ) maxEntries = CONFIG_READ_ENTRY_MAX;
  else if (operation === CONFIG_OPS.ZERO_ALL) maxEntries = 0;
  else throw new Error(`Unsupported config operation: 0x${Number(operation).toString(16)}`);

  if (entries.length > maxEntries) {
    throw new Error(`Config ${operation === CONFIG_OPS.SET ? 'set' : 'read'} request supports at most ${maxEntries} entries`);
  }

  // Every request entry is 6 bytes (ConfigKey + int32 value), even for READ,
  // which just ignores the value field — the firmware expects a uniform stride.
  const entrySize = 6;
  const payload = new Uint8Array(3 + entries.length * entrySize);
  const view = new DataView(payload.buffer);
  payload[0] = version & 0xff;
  payload[1] = operation & 0xff;
  payload[2] = entries.length;

  let offset = 3;
  for (const entry of entries) {
    view.setUint16(offset, entry.key, true);
    view.setInt32(offset + 2, operation === CONFIG_OPS.SET ? entry.value : 0, true);
    offset += entrySize;
  }

  if (payload.byteLength > CONFIG_MAX_PAYLOAD_SIZE) {
    throw new Error(`Config payload is ${payload.byteLength} bytes; maximum is ${CONFIG_MAX_PAYLOAD_SIZE}`);
  }
  return payload;
}

function decodeConfigPayload(payload) {
  if (payload.byteLength < 4) throw new Error('Config response requires at least 4 header bytes');

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const version = view.getUint8(0);
  const operation = view.getUint8(1);
  const length = view.getUint8(2);
  const result = view.getUint8(3);
  const entrySize = operation === CONFIG_OPS.READ_RESPONSE ? 7 : 3;

  const statuses = [];
  let offset = 4;
  for (let index = 0; index < length; index += 1) {
    const key = view.getUint16(offset, true);
    const entryResult = view.getUint8(offset + 2);
    const status = { key, result: entryResult };
    if (operation === CONFIG_OPS.READ_RESPONSE) status.value = view.getInt32(offset + 3, true);
    statuses.push(status);
    offset += entrySize;
  }

  return { version, operation, length, result, statuses };
}

// Quaternion components are normalized to [-1, 1] and packed as Q15 fixed
// point; acceleration/velocity are packed as millimeter-scale fixed point
// (value_in_SI_units * 1000). Shared by the direct-wire TELEMETRY schema and
// the RF STATUS3/STATUS4/STATUS5 schemas below, so both decode identically.
const QUATERNION_SCALE = 32767;
const MOTION_SCALE = 1000;
const MOTION_LIMIT = 32767 / MOTION_SCALE; // int16 range at the mm-scale factor

const numericTypes = {
  uint8: { size: 1, read: (view, offset) => view.getUint8(offset), write: (view, offset, value) => view.setUint8(offset, value) },
  int8: { size: 1, read: (view, offset) => view.getInt8(offset), write: (view, offset, value) => view.setInt8(offset, value) },
  uint16: { size: 2, read: (view, offset) => view.getUint16(offset, true), write: (view, offset, value) => view.setUint16(offset, value, true) },
  int16: { size: 2, read: (view, offset) => view.getInt16(offset, true), write: (view, offset, value) => view.setInt16(offset, value, true) },
  uint32: { size: 4, read: (view, offset) => view.getUint32(offset, true), write: (view, offset, value) => view.setUint32(offset, value, true) },
  int32: { size: 4, read: (view, offset) => view.getInt32(offset, true), write: (view, offset, value) => view.setInt32(offset, value, true) },
  float32: { size: 4, read: (view, offset) => view.getFloat32(offset, true), write: (view, offset, value) => view.setFloat32(offset, value, true) },
  float64: { size: 8, read: (view, offset) => view.getFloat64(offset, true), write: (view, offset, value) => view.setFloat64(offset, value, true) },
};

function rawPayloadDecoder(payload) {
  return { raw: bytesToHex(payload) };
}

// RF-level payload shapes below are sourced from AFC-Drone/include/radio.h's
// StatusMsg0_t..StatusMsg6_t and ConfigPacket — the sender's real structs,
// not the base station's mirrored (and, for STATUS2, incorrectly-widened)
// copies. Every RF application payload is exactly 8 bytes.

const RADIO_STATUS_SCHEMAS = {
  [RADIO_MESSAGE_TYPES.STATUS0]: {
    name: 'Status0', payloadSize: 8,
    fields: [
      { key: 'loopTimeAvg', type: 'uint16' },
      { key: 'loopTimeMax', type: 'uint16' },
      { key: 'runTime', type: 'uint16' },
      { key: 'currentMode', type: 'uint8' },
      // Byte 7 always existed and was always zero; it now carries the
      // watchdog flags. No change to the 8-byte RF wire size.
      watchDogField(),
    ],
  },
  [RADIO_MESSAGE_TYPES.STATUS1]: {
    name: 'Status1', payloadSize: 8,
    fields: [
      { key: 'gimbalPitch', type: 'int16' },
      { key: 'gimbalYaw', type: 'int16' },
      { key: 'topServoSet', type: 'int16' },
      { key: 'bottomServoSet', type: 'int16' },
    ],
  },
  [RADIO_MESSAGE_TYPES.STATUS2]: {
    name: 'Status2', payloadSize: 8,
    fields: [
      { key: 'motor1Set', type: 'uint16' },
      { key: 'motor2Set', type: 'uint16' },
      { key: 'voltage', type: 'uint16' },
      { key: 'rssi', type: 'uint16' },
    ],
  },
  // Quaternion components are Q15 fixed-point (already normalized to
  // [-1, 1] by the sensor fusion, wire value = round(component * 32767)).
  [RADIO_MESSAGE_TYPES.STATUS3]: {
    name: 'Status3', payloadSize: 8,
    fields: [
      { key: 'qR', type: 'int16', scale: QUATERNION_SCALE, min: -1, max: 1 },
      { key: 'qI', type: 'int16', scale: QUATERNION_SCALE, min: -1, max: 1 },
      { key: 'qJ', type: 'int16', scale: QUATERNION_SCALE, min: -1, max: 1 },
      { key: 'qK', type: 'int16', scale: QUATERNION_SCALE, min: -1, max: 1 },
    ],
  },
  // Acceleration/velocity are world-frame (gravity/orientation-compensated),
  // millimeter-scale fixed point: wire value = round(value_in_SI_units * 1000).
  [RADIO_MESSAGE_TYPES.STATUS4]: {
    name: 'Status4', payloadSize: 8,
    fields: [
      { key: 'accelX', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'accelY', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'accelZ', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'reserved', type: 'int16', hidden: true },
    ],
  },
  [RADIO_MESSAGE_TYPES.STATUS5]: {
    name: 'Status5', payloadSize: 8,
    fields: [
      { key: 'velX', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'velY', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'velZ', type: 'int16', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT },
      { key: 'reserved', type: 'int16', hidden: true },
    ],
  },
  [RADIO_MESSAGE_TYPES.STATUS6]: {
    name: 'Status6', payloadSize: 8,
    fields: [
      { key: 'posX', type: 'int16' },
      { key: 'posY', type: 'int16' },
      { key: 'posZ', type: 'int16' },
      { key: 'reserved', type: 'int16', hidden: true },
    ],
  },
};

// The single-key radio CONFIG shape (ConfigPacket): distinct from the
// batched USB CONFIG codec above, which only applies to direct-wire mode.
const RADIO_CONFIG_SCHEMA = {
  name: 'Radio Config',
  payloadSize: 8,
  fields: [
    { key: 'version', type: 'uint8' },
    { key: 'state', type: 'uint8' },
    { key: 'configKey', type: 'uint16' },
    { key: 'value', type: 'int32' },
  ],
};

// Action byte, then an ASCII mark label padded with NULs to at least 8 bytes.
export function encodeLogControlPayload(values = {}, maxLabel = LOG_MARK_LABEL_MAX) {
  const action = Number(values.action ?? LOG_ACTIONS.STOP);
  const label = action === LOG_ACTIONS.MARK
    ? new TextEncoder().encode(String(values.label ?? '').replace(/[^\x20-\x7e]/g, '?')).slice(0, maxLabel)
    : new Uint8Array(0);
  const payload = new Uint8Array(Math.max(LOG_CONTROL_PAYLOAD_SIZE, 1 + label.length));
  payload[0] = action & 0xff;
  payload.set(label, 1);
  return payload;
}

function decodeLogControlPayload(payload) {
  if (payload.byteLength < LOG_CONTROL_PAYLOAD_SIZE || payload.byteLength > 1 + LOG_MARK_LABEL_MAX) {
    throw new Error(`Log Control requires ${LOG_CONTROL_PAYLOAD_SIZE}-${1 + LOG_MARK_LABEL_MAX} bytes, received ${payload.byteLength}`);
  }
  const label = new TextDecoder().decode(payload.slice(1)).replace(/\0[\s\S]*$/, '');
  return { action: payload[0], label };
}

// AFC-Drone include/radio.h LogStatusMsg0_t..2_t: the USB LOG_STATUS record
// in coarser units. radio-relay.js folds them back into the USB shape.
const RADIO_LOG_STATUS_SCHEMAS = {
  [RADIO_MESSAGE_TYPES.LOG_STATUS0]: {
    name: 'Log Status0', payloadSize: 8,
    fields: [
      { key: 'state', type: 'uint8' },
      logFlagsField(),
      { key: 'fileIndex', type: 'uint16' },
      { key: 'fileKiB', type: 'uint32' },
    ],
  },
  [RADIO_MESSAGE_TYPES.LOG_STATUS1]: {
    name: 'Log Status1', payloadSize: 8,
    fields: [
      { key: 'freeKiB', type: 'uint32' },
      { key: 'minutesRemaining', type: 'uint16' },
      { key: 'cardGiB', type: 'uint16' },
    ],
  },
  [RADIO_MESSAGE_TYPES.LOG_STATUS2]: {
    name: 'Log Status2', payloadSize: 8,
    fields: [
      { key: 'dropped', type: 'uint16' },
      { key: 'writeErrors', type: 'uint8' },
      { key: 'bufferPeakPct', type: 'uint8' },
      { key: 'commandCount', type: 'uint8' },
      { key: 'commandResult', type: 'uint8' },
      { key: 'filesRecycled', type: 'uint8' },
      { key: 'marks', type: 'uint8' },
    ],
  },
};

export function decodeRadioMessage(radioMessageType, bytes) {
  if (radioMessageType === RADIO_MESSAGE_TYPES.GPS) return decodePayload(DRONE_GPS_SCHEMA, bytes);
  if (radioMessageType === RADIO_MESSAGE_TYPES.GPS_CONTROL) return decodePayload(GPS_CONTROL_SCHEMA, bytes);
  if (radioMessageType === RADIO_MESSAGE_TYPES.LOG_CONTROL) {
    return decodeLogControlPayload(bytes);
  }
  const logSchema = RADIO_LOG_STATUS_SCHEMAS[radioMessageType];
  if (logSchema) return decodePayload(logSchema, bytes);
  if (radioMessageType === RADIO_MESSAGE_TYPES.COMMAND) {
    return decodePayload(getSchemaById(USB_MESSAGE_TYPES.COMMAND), bytes);
  }
  if (radioMessageType === RADIO_MESSAGE_TYPES.HEARTBEAT) {
    return decodePayload(getSchemaById(USB_MESSAGE_TYPES.HEARTBEAT), bytes);
  }
  if (radioMessageType === RADIO_MESSAGE_TYPES.CONFIG) {
    return decodePayload(RADIO_CONFIG_SCHEMA, bytes);
  }
  const statusSchema = RADIO_STATUS_SCHEMAS[radioMessageType];
  if (statusSchema) return decodePayload(statusSchema, bytes);
  if (radioMessageType === RADIO_MESSAGE_TYPES.SETUP) {
    return { text: new TextDecoder().decode(bytes).replace(/\0+$/, '') };
  }
  return rawPayloadDecoder(bytes);
}

export function encodeRadioMessage(radioMessageType, values) {
  if (radioMessageType === RADIO_MESSAGE_TYPES.GPS) return encodePayload(DRONE_GPS_SCHEMA, values);
  if (radioMessageType === RADIO_MESSAGE_TYPES.GPS_CONTROL) return encodePayload(GPS_CONTROL_SCHEMA, values);
  if (radioMessageType === RADIO_MESSAGE_TYPES.LOG_CONTROL) {
    // Exactly 8 bytes on the radio, which leaves room for 7 label characters.
    return encodeLogControlPayload(values, RADIO_LOG_MARK_LABEL_MAX);
  }
  const logSchema = RADIO_LOG_STATUS_SCHEMAS[radioMessageType];
  if (logSchema) return encodePayload(logSchema, values);
  if (radioMessageType === RADIO_MESSAGE_TYPES.COMMAND) {
    return encodePayload(getSchemaById(USB_MESSAGE_TYPES.COMMAND), values);
  }
  if (radioMessageType === RADIO_MESSAGE_TYPES.HEARTBEAT) {
    return encodePayload(getSchemaById(USB_MESSAGE_TYPES.HEARTBEAT), values);
  }
  if (radioMessageType === RADIO_MESSAGE_TYPES.CONFIG) {
    return encodePayload(RADIO_CONFIG_SCHEMA, values);
  }
  const statusSchema = RADIO_STATUS_SCHEMAS[radioMessageType];
  if (statusSchema) return encodePayload(statusSchema, values);
  throw new Error(`Cannot encode radio message type ${radioMessageType}`);
}

// [dir][pktNum][rfType][message][rssi?]. There is no length byte: the message
// size comes from RADIO_MESSAGE_SIZES, and one byte after it is the RSSI
// magnitude. A type missing from the table keeps the original rule (11 or 12
// bytes = an 8-byte message); anything else of an unknown type is shown raw.
function decodeRadioPacketPayload(payload) {
  const header = RADIO_ENVELOPE_HEADER_SIZE;
  if (payload.byteLength < header + 1) {
    throw new Error(`Radio Packet requires at least ${header + 1} bytes, received ${payload.byteLength}`);
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const directionRaw = view.getUint8(0);
  const radioMessageType = view.getUint8(2);
  const bodyLength = payload.byteLength - header;

  let size = radioMessageSize(radioMessageType);
  let known = size !== null;
  if (!known && (bodyLength === RADIO_DEFAULT_MESSAGE_SIZE || bodyLength === RADIO_DEFAULT_MESSAGE_SIZE + 1)) {
    size = RADIO_DEFAULT_MESSAGE_SIZE;
    known = true;
  }
  if (known && bodyLength !== size && bodyLength !== size + 1) {
    const name = RADIO_MESSAGE_TYPE_NAMES[radioMessageType] ?? `type ${radioMessageType}`;
    throw new Error(`Radio Packet carrying ${name} requires ${header + size} or ${header + size + 1} bytes, received ${payload.byteLength}`);
  }
  if (!known) size = bodyLength;

  const message = payload.subarray(header, header + size);
  return {
    direction: directionRaw === 1 ? 'sent' : 'received',
    directionRaw,
    radioPacketNumber: view.getUint8(1),
    radioMessageType,
    radioMessageTypeName: RADIO_MESSAGE_TYPE_NAMES[radioMessageType] ?? `Unknown (${radioMessageType})`,
    radioPayload: bytesToHex(message),
    decodedMessage: decodeRadioMessage(radioMessageType, message),
    rssi: bodyLength === size + 1 ? view.getUint8(header + size) : null,
  };
}

// Outbound "please transmit" instruction: no rssi (not meaningful for a
// request) and no real packet number (the relay assigns its own).
function encodeRadioPacketPayload(values = {}) {
  const { radioMessageType, message } = values;
  const expected = radioMessageSize(radioMessageType);
  if (!(message instanceof Uint8Array)) throw new Error('Radio message payload must be a Uint8Array');
  if (expected !== null && message.byteLength !== expected) {
    throw new Error(`Radio message payload must be exactly ${expected} bytes`);
  }
  if (message.byteLength < 1 || message.byteLength > RADIO_MAX_MESSAGE_SIZE) {
    throw new Error(`Radio message payload must be 1-${RADIO_MAX_MESSAGE_SIZE} bytes`);
  }

  const payload = new Uint8Array(RADIO_ENVELOPE_HEADER_SIZE + message.byteLength);
  payload[0] = 1; // direction hint: SENT
  payload[1] = 0; // packetNum placeholder
  payload[2] = radioMessageType & 0xff;
  payload.set(message, 3);
  return payload;
}

// The drone's GPS record. The same 32 bytes go out as USB DRONE_GPS (direct)
// and RF GPS (relay), so one schema decodes both.
const DRONE_GPS_SCHEMA = {
  id: USB_MESSAGE_TYPES.DRONE_GPS,
  name: 'Drone GPS',
  direction: 'in',
  payloadSize: DRONE_GPS_PAYLOAD_SIZE,
  fields: [
    ...gpsPositionFields('Drone GPS'),
    { key: 'heightAboveStart', label: 'Height above start', type: 'int32', unit: 'm', group: 'Drone GPS', scale: GPS_MILLIMETER_SCALE, min: -GPS_ALTITUDE_LIMIT_M, max: GPS_ALTITUDE_LIMIT_M, precision: 3 },
    { key: 'hdop', label: 'HDOP', type: 'uint16', group: 'Drone GPS', scale: GPS_HDOP_SCALE, min: 0, max: 655.35, precision: 2 },
    { key: 'correctionAgeMs', label: 'RTK correction age', type: 'uint16', unit: 'ms', group: 'RTK', default: GPS_AGE_NEVER },
    { key: 'fixQuality', label: 'Fix quality', type: 'uint8', group: 'Drone GPS' },
    { key: 'satsUsed', label: 'Satellites used', type: 'uint8', group: 'Drone GPS' },
    { key: 'satsInView', label: 'Satellites in view', type: 'uint8', group: 'Drone GPS' },
    {
      key: 'flags',
      label: 'Flags',
      type: 'bitfield8',
      group: 'Drone GPS',
      bits: [
        { key: 'fixValid', label: 'Fix valid', bit: 0, default: false },
        { key: 'startHeightSet', label: 'Start height set', bit: 1, default: false },
      ],
    },
    // Increments for every handled GPS_CONTROL, whatever the result - the
    // logger's commandCount/commandResult pattern.
    { key: 'controlCount', label: 'Control count', type: 'uint8', group: 'Control' },
    { key: 'controlResult', label: 'Last control result', type: 'uint8', group: 'Control' },
    { key: 'gpsTimeMs', label: 'GPS time of day', type: 'uint32', unit: 'ms', group: 'Drone GPS' },
    { key: 'reserved', label: 'Reserved', type: 'bytes', length: 2, default: new Uint8Array(2), hidden: true, group: 'Control' },
  ],
};

const GPS_CONTROL_SCHEMA = {
  id: USB_MESSAGE_TYPES.GPS_CONTROL,
  name: 'GPS Control',
  direction: 'out',
  payloadSize: GPS_CONTROL_PAYLOAD_SIZE,
  // Sent by the Set start height button.
  builderHidden: true,
  fields: [
    { key: 'action', label: 'Action', type: 'uint8', default: GPS_CONTROL_ACTIONS.SET_START_HEIGHT },
    { key: 'reserved', label: 'Reserved', type: 'bytes', length: 7, default: new Uint8Array(7), hidden: true },
  ],
};

export const PACKET_SCHEMAS = [
  {
    id: USB_MESSAGE_TYPES.RAW,
    name: 'Raw',
    direction: 'both',
    variableLength: true,
    decoder: rawPayloadDecoder,
  },
  {
    id: USB_MESSAGE_TYPES.DEBUG_TEXT,
    name: 'Debug Text',
    direction: 'in',
    variableLength: true,
    decoder: (payload) => ({ text: new TextDecoder().decode(payload) }),
  },
  {
    id: USB_MESSAGE_TYPES.RADIO_PACKET,
    name: 'Radio Packet',
    direction: 'both',
    variableLength: true,
    builderHidden: true,
    encoder: encodeRadioPacketPayload,
    decoder: decodeRadioPacketPayload,
  },
  {
    id: USB_MESSAGE_TYPES.TELEMETRY,
    name: 'Telemetry',
    direction: 'in',
    payloadSize: TELEMETRY_PAYLOAD_SIZE,
    fields: [
      { key: 'loopTimeAvg', label: 'Average loop time', type: 'uint16', unit: 'us', group: 'Timing' },
      { key: 'loopTimeMax', label: 'Maximum loop time', type: 'uint16', unit: 'us', group: 'Timing' },
      { key: 'runTime', label: 'Runtime', type: 'uint16', unit: 's', group: 'Timing' },
      { key: 'rssi', label: 'RSSI', type: 'uint8', unit: 'Dbm', group: 'Radio' },
      { key: 'currentMode', label: 'Current mode', type: 'uint8', unit: '', group: 'Status' },

      { key: 'gimbalPitch', label: 'Gimbal pitch', type: 'int16', unit: '', group: 'Gimbal' },
      { key: 'gimbalYaw', label: 'Gimbal yaw', type: 'int16', unit: '', group: 'Gimbal' },
      { key: 'topServoSet', label: 'Top servo setpoint', type: 'int16', unit: '', group: 'Gimbal' },
      { key: 'bottomServoSet', label: 'Bottom servo setpoint', type: 'int16', unit: '', group: 'Gimbal' },

      { key: 'motor1Set', label: 'Bottom motor setpoint', type: 'uint8', unit: '', group: 'Power' },
      { key: 'motor2Set', label: 'Top motor setpoint', type: 'uint8', unit: '', group: 'Power' },
      { key: 'voltage', label: 'Voltage', type: 'uint16', unit: 'mV', group: 'Power' },

      { key: 'qR', label: 'Quaternion R', type: 'int16', unit: '', group: 'Quaternion', scale: QUATERNION_SCALE, min: -1, max: 1, precision: 4 },
      { key: 'qI', label: 'Quaternion I', type: 'int16', unit: '', group: 'Quaternion', scale: QUATERNION_SCALE, min: -1, max: 1, precision: 4 },
      { key: 'qJ', label: 'Quaternion J', type: 'int16', unit: '', group: 'Quaternion', scale: QUATERNION_SCALE, min: -1, max: 1, precision: 4 },
      { key: 'qK', label: 'Quaternion K', type: 'int16', unit: '', group: 'Quaternion', scale: QUATERNION_SCALE, min: -1, max: 1, precision: 4 },

      { key: 'accelX', label: 'Acceleration X', type: 'int16', unit: 'm/s²', group: 'Acceleration', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },
      { key: 'accelY', label: 'Acceleration Y', type: 'int16', unit: 'm/s²', group: 'Acceleration', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },
      { key: 'accelZ', label: 'Acceleration Z', type: 'int16', unit: 'm/s²', group: 'Acceleration', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },

      { key: 'velX', label: 'Velocity X', type: 'int16', unit: 'm/s', group: 'Velocity', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },
      { key: 'velY', label: 'Velocity Y', type: 'int16', unit: 'm/s', group: 'Velocity', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },
      { key: 'velZ', label: 'Velocity Z', type: 'int16', unit: 'm/s', group: 'Velocity', scale: MOTION_SCALE, min: -MOTION_LIMIT, max: MOTION_LIMIT, precision: 3 },

      { key: 'posX', label: 'Position X', type: 'int16', unit: '', group: 'Position' },
      { key: 'posY', label: 'Position Y', type: 'int16', unit: '', group: 'Position' },
      { key: 'posZ', label: 'Position Z', type: 'int16', unit: '', group: 'Position' },

      // Offsets 46-53 used to be float32 latitude/longitude, which never
      // carried a real fix. Drone position now comes only from DRONE_GPS
      // (int32, 1e-7 deg), on both links; these bytes are reserved zeros.
      { key: 'reservedPosition', label: 'Reserved', type: 'bytes', length: 8, default: new Uint8Array(8), hidden: true, group: 'Status' },

      // Appended when the record grew 54 -> 64; everything above keeps the
      // offset it already had.
      watchDogField({ group: 'Status' }),
      { key: 'reserved', label: 'Reserved', type: 'bytes', length: 9, default: new Uint8Array(9), hidden: true, group: 'Status' },
    ],
  },
  {
    id: USB_MESSAGE_TYPES.BASE_STATUS,
    name: 'Base Status',
    direction: 'in',
    payloadSize: BASE_STATUS_PAYLOAD_SIZE,
    fields: [
      ...gpsPositionFields('Base GPS'),
      { key: 'hdop', label: 'HDOP', type: 'uint16', group: 'Base GPS', scale: GPS_HDOP_SCALE, min: 0, max: 655.35, precision: 2 },
      { key: 'fixQuality', label: 'Fix quality', type: 'uint8', group: 'Base GPS' },
      { key: 'satsUsed', label: 'Satellites used', type: 'uint8', group: 'Base GPS' },
      { key: 'satsInView', label: 'Satellites in view', type: 'uint8', group: 'Base GPS' },
      { key: 'rtkState', label: 'RTK state', type: 'uint8', group: 'RTK' },
      { key: 'correctionBytesPerSec', label: 'Correction rate', type: 'uint16', unit: 'B/s', group: 'RTK' },
      { key: 'correctionAgeMs', label: 'Last correction sent', type: 'uint16', unit: 'ms', group: 'RTK', default: GPS_AGE_NEVER },
      { key: 'droneRxAgeMs', label: 'Last drone packet', type: 'uint16', unit: 'ms', group: 'Link', default: GPS_AGE_NEVER },
      { key: 'gpsTimeMs', label: 'GPS time of day', type: 'uint32', unit: 'ms', group: 'Base GPS' },
      {
        key: 'flags',
        label: 'Flags',
        type: 'bitfield8',
        group: 'Base GPS',
        bits: [
          { key: 'gnssPresent', label: 'GNSS module present', bit: 0, default: false },
          { key: 'positionValid', label: 'Position valid', bit: 1, default: false },
        ],
      },
      { key: 'surveyInSeconds', label: 'Survey-in time', type: 'uint16', unit: 's', group: 'RTK' },
      { key: 'reserved', label: 'Reserved', type: 'bytes', length: 1, default: new Uint8Array(1), hidden: true, group: 'RTK' },
    ],
  },
  {
    id: USB_MESSAGE_TYPES.BASE_INDICATOR,
    name: 'Base Indicator',
    direction: 'out',
    payloadSize: BASE_INDICATOR_PAYLOAD_SIZE,
    // Sent on a timer by the controller's dashboard, never by hand.
    builderHidden: true,
    fields: [
      { key: 'droneMode', label: 'Drone mode (reported)', type: 'uint8', default: INDICATOR_UNKNOWN_MODE },
      { key: 'requestedMode', label: 'Requested mode', type: 'uint8', default: DRONE_STATES.SAFE },
      { key: 'severity', label: 'Severity', type: 'uint8', default: INDICATOR_SEVERITY.OK },
      {
        key: 'reasons',
        label: 'Reasons',
        type: 'bitfield16',
        bits: INDICATOR_REASONS.map(({ key, label, bit }) => ({ key, label, bit, default: false })),
      },
      {
        key: 'dashFlags',
        label: 'Dashboard flags',
        type: 'bitfield8',
        bits: [
          { key: 'controllerPresent', label: 'Controller present', bit: 0, default: false },
          { key: 'logging', label: 'SD logging active', bit: 1, default: false },
        ],
      },
      { key: 'sequence', label: 'Sequence', type: 'uint8' },
      { key: 'reserved', label: 'Reserved', type: 'uint8', default: 0, hidden: true },
    ],
  },
  DRONE_GPS_SCHEMA,
  GPS_CONTROL_SCHEMA,
  {
    id: USB_MESSAGE_TYPES.COMMAND,
    name: 'Command',
    direction: 'out',
    payloadSize: COMMAND_PAYLOAD_SIZE,
    fields: [
      {
        key: 'flags',
        label: 'Flags',
        type: 'bitfield8',
        group: 'Command',
        bits: [
          { key: 'targSlot', label: 'Target slot', bit: 0, default: false },
          { key: 'activeSlot', label: 'Active slot', bit: 1, default: false },
        ],
      },
      // The flight loop divides the raw wire value by 1638.0, yielding
      // approximately +-20 degrees - encode/decode work in degrees directly
      // via the field's scale factor (see encodePayload/decodePayload).
      { key: 'gimbalPitch', label: 'Gimbal pitch', type: 'int16', unit: 'deg', min: -20, max: 20, step: 0.1, default: 0, scale: 1638, group: 'Command' },
      { key: 'gimbalYaw', label: 'Gimbal yaw', type: 'int16', unit: 'deg', min: -20, max: 20, step: 0.1, default: 0, scale: 1638, group: 'Command' },
      { key: 'motorTopSpeed', label: 'Top motor speed', type: 'uint8', min: 0, max: 255, step: 1, default: 0, group: 'Command' },
      { key: 'motorBottomSpeed', label: 'Bottom motor speed', type: 'uint8', min: 0, max: 255, step: 1, default: 0, group: 'Command' },
      { key: 'unused', label: 'Reserved', type: 'uint8', default: 0, hidden: true, group: 'Command' },
    ],
  },
  {
    id: USB_MESSAGE_TYPES.CONFIG,
    name: 'Config',
    direction: 'both',
    variableLength: true,
    builderHidden: true,
    encoder: encodeConfigPayload,
    decoder: decodeConfigPayload,
  },
  {
    id: USB_MESSAGE_TYPES.LOG_STATUS,
    name: 'Log Status',
    direction: 'in',
    payloadSize: LOG_STATUS_PAYLOAD_SIZE,
    fields: [
      { key: 'state', label: 'Logger state', type: 'uint8' },
      logFlagsField(),
      { key: 'fileIndex', label: 'File number', type: 'uint16' },
      { key: 'cardKiB', label: 'Card size', type: 'uint32', unit: 'KiB' },
      { key: 'freeKiB', label: 'Free space', type: 'uint32', unit: 'KiB' },
      { key: 'fileBytes', label: 'File size', type: 'uint32', unit: 'B' },
      { key: 'bytesPerSec', label: 'Data rate', type: 'uint32', unit: 'B/s' },
      { key: 'secondsRemaining', label: 'Time remaining', type: 'uint32', unit: 's' },
      { key: 'dropped', label: 'Dropped records', type: 'uint32' },
      { key: 'writeErrors', label: 'Write errors', type: 'uint16' },
      { key: 'bufferPeakPct', label: 'Buffer peak', type: 'uint8', unit: '%' },
      { key: 'commandCount', label: 'Command count', type: 'uint8' },
      { key: 'commandResult', label: 'Last command result', type: 'uint8' },
      { key: 'filesRecycled', label: 'Old logs overwritten', type: 'uint16' },
      { key: 'marks', label: 'Marks', type: 'uint8' },
    ],
  },
  {
    id: USB_MESSAGE_TYPES.LOG_CONTROL,
    name: 'Log Control',
    direction: 'out',
    variableLength: true,
    // Sent by the SD logging panel's Start/Stop/Mark controls.
    builderHidden: true,
    encoder: (values) => encodeLogControlPayload(values, LOG_MARK_LABEL_MAX),
    decoder: decodeLogControlPayload,
  },
  {
    id: USB_MESSAGE_TYPES.HEARTBEAT,
    name: 'Heartbeat',
    direction: 'out',
    payloadSize: HEARTBEAT_PAYLOAD_SIZE,
    // Sent on a fixed timer by the dashboard itself, never by hand.
    builderHidden: true,
    fields: [
      { key: 'requestedState', label: 'Requested state', type: 'uint8', default: HEARTBEAT_DEFAULT_STATE_REQUEST, group: 'Heartbeat' },
      { key: 'reserved', label: 'Reserved', type: 'bytes', length: 7, default: new Uint8Array(7), hidden: true, group: 'Heartbeat' },
    ],
  },
];

export function getSchemaById(id) {
  return PACKET_SCHEMAS.find((schema) => schema.id === id) ?? null;
}

export function getOutboundSchemas() {
  return PACKET_SCHEMAS.filter(
    (schema) => !schema.builderHidden && (schema.direction === 'out' || schema.direction === 'both'),
  );
}

export function fieldSize(field) {
  if (field.type === 'bitfield8') return 1;
  if (field.type === 'bitfield16') return 2;
  if (field.type === 'bytes' || field.type === 'string') return field.length ?? 0;
  const type = numericTypes[field.type];
  if (!type) throw new Error(`Unsupported field type: ${field.type}`);
  return type.size;
}

export function schemaPayloadSize(schema) {
  if (schema.variableLength) return null;
  if (Number.isInteger(schema.payloadSize)) return schema.payloadSize;
  return (schema.fields ?? []).reduce((total, field) => total + fieldSize(field), 0);
}

function validatePayloadLength(schema, payload) {
  if (payload.byteLength > MAX_PAYLOAD_SIZE) {
    throw new Error(`${schema?.name ?? 'Payload'} exceeds ${MAX_PAYLOAD_SIZE} bytes`);
  }
  const expected = schemaPayloadSize(schema);
  if (expected !== null && payload.byteLength !== expected) {
    throw new Error(`${schema.name} requires exactly ${expected} bytes, received ${payload.byteLength}`);
  }
}

export function decodePayload(schema, payload) {
  if (!(payload instanceof Uint8Array)) throw new TypeError('Payload must be a Uint8Array');
  if (!schema) return rawPayloadDecoder(payload);

  validatePayloadLength(schema, payload);
  if (schema.decoder) return schema.decoder(payload);

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const result = {};
  let offset = 0;

  for (const field of schema.fields ?? []) {
    if (field.type === 'bitfield8' || field.type === 'bitfield16') {
      const wide = field.type === 'bitfield16';
      const raw = wide ? view.getUint16(offset, true) : view.getUint8(offset);
      const value = { _raw: raw };
      let knownMask = 0;
      for (const bit of field.bits ?? []) {
        knownMask |= 1 << bit.bit;
        value[bit.key] = Boolean(raw & (1 << bit.bit));
      }
      value._reserved = raw & (~knownMask & (wide ? 0xffff : 0xff));
      result[field.key] = value;
      offset += wide ? 2 : 1;
      continue;
    }

    if (field.type === 'bytes') {
      result[field.key] = payload.slice(offset, offset + field.length);
      offset += field.length;
      continue;
    }

    if (field.type === 'string') {
      const bytes = payload.slice(offset, offset + field.length);
      result[field.key] = new TextDecoder().decode(bytes).replace(/\0+$/, '');
      offset += field.length;
      continue;
    }

    const type = numericTypes[field.type];
    const raw = type.read(view, offset);
    result[field.key] = field.scale ? raw / field.scale : raw;
    offset += type.size;
  }

  return result;
}

export function encodePayload(schema, values = {}) {
  if (!schema) throw new Error('Cannot encode an unknown schema');
  if (schema.encoder) return schema.encoder(values);

  const size = schemaPayloadSize(schema);
  if (size === null) throw new Error(`${schema.name} has a variable-length payload and needs a custom encoder`);
  if (size > MAX_PAYLOAD_SIZE) throw new Error(`Payload is ${size} bytes; maximum is ${MAX_PAYLOAD_SIZE}`);

  const payload = new Uint8Array(size);
  const view = new DataView(payload.buffer);
  let offset = 0;

  for (const field of schema.fields ?? []) {
    const value = values[field.key] ?? field.default ?? 0;

    if (field.type === 'bitfield8' || field.type === 'bitfield16') {
      let raw = 0;
      const bitValues = typeof value === 'object' && value !== null ? value : {};
      for (const bit of field.bits ?? []) {
        const enabled = bitValues[bit.key] ?? bit.default ?? false;
        if (enabled) raw |= 1 << bit.bit;
      }
      if (field.type === 'bitfield16') {
        view.setUint16(offset, raw & 0xffff, true);
        offset += 2;
      } else {
        view.setUint8(offset, raw & 0xff);
        offset += 1;
      }
      continue;
    }

    if (field.type === 'bytes') {
      const source = value instanceof Uint8Array ? value : hexToBytes(String(value));
      payload.set(source.slice(0, field.length), offset);
      offset += field.length;
      continue;
    }

    if (field.type === 'string') {
      const encoded = new TextEncoder().encode(String(value));
      payload.set(encoded.slice(0, field.length), offset);
      offset += field.length;
      continue;
    }

    const type = numericTypes[field.type];
    let numericValue = Number(value);
    if (field.scale) {
      // Clamp in the field's human-readable unit (e.g. degrees) before
      // scaling, so an out-of-range input can't silently wrap around once
      // it no longer fits the wire integer type.
      if (field.min !== undefined) numericValue = Math.max(field.min, numericValue);
      if (field.max !== undefined) numericValue = Math.min(field.max, numericValue);
      numericValue = Math.round(numericValue * field.scale);
    }
    type.write(view, offset, numericValue);
    offset += type.size;
  }

  validatePayloadLength(schema, payload);
  return payload;
}

export function crc16CcittFalse(bytes) {
  let crc = CRC16_CONFIG.initialValue;

  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0
        ? ((crc << 1) ^ CRC16_CONFIG.polynomial) & 0xffff
        : (crc << 1) & 0xffff;
    }
  }

  return (crc ^ CRC16_CONFIG.xorOut) & 0xffff;
}

export function buildPacket(packetNumber, type, payload, version = PROTOCOL_VERSION) {
  if (!(payload instanceof Uint8Array)) throw new TypeError('Payload must be a Uint8Array');
  if (payload.byteLength > MAX_PAYLOAD_SIZE) throw new Error(`Payload exceeds ${MAX_PAYLOAD_SIZE} bytes`);

  const frame = new Uint8Array(FRAME_OVERHEAD + payload.byteLength);
  const view = new DataView(frame.buffer);
  frame[0] = SYNC_BYTES[0];
  frame[1] = SYNC_BYTES[1];
  frame[VERSION_OFFSET] = version & 0xff;
  view.setUint16(PACKET_NUMBER_OFFSET, packetNumber & 0xffff, true);
  frame[TYPE_OFFSET] = type & 0xff;
  frame[LENGTH_OFFSET] = payload.byteLength;
  frame.set(payload, PAYLOAD_OFFSET);

  const crcOffset = PAYLOAD_OFFSET + payload.byteLength;
  const crc = crc16CcittFalse(frame.subarray(CRC_DATA_OFFSET, crcOffset));
  view.setUint16(crcOffset, crc, true);
  return frame;
}

export function bytesToHex(bytes) {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(' ');
}

export function hexToBytes(text) {
  const normalized = text.replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '');
  if (normalized.length % 2 !== 0) throw new Error('Hex data must contain complete bytes');
  const result = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    result[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }
  return result;
}

export function formatFieldValue(field, value) {
  if (value === undefined || value === null) return '--';
  if (field.type === 'bitfield8' || field.type === 'bitfield16') {
    return (field.bits ?? []).filter((bit) => value[bit.key]).map((bit) => bit.label).join(', ') || 'None';
  }
  if (typeof value === 'number' && Number.isFinite(value) && Number.isInteger(field.precision)) {
    return value.toFixed(field.precision);
  }
  return String(value);
}
