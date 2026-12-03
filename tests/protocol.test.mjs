import assert from 'node:assert/strict';
import {
  USB_MESSAGE_TYPES,
  RADIO_MESSAGE_TYPES,
  RADIO_MESSAGE_TYPE_NAMES,
  RADIO_HANDSHAKE,
  PROTOCOL_VERSION,
  FRAME_OVERHEAD,
  COMMAND_PAYLOAD_SIZE,
  TELEMETRY_PAYLOAD_SIZE,
  COMMAND_FRAME_SIZE,
  TELEMETRY_FRAME_SIZE,
  MAX_PAYLOAD_SIZE,
  MAX_FRAME_SIZE,
  CONFIG_MAX_PAYLOAD_SIZE,
  PACKET_NUMBER_OFFSET,
  TYPE_OFFSET,
  LENGTH_OFFSET,
  PAYLOAD_OFFSET,
  CRC_DATA_OFFSET,
  CRC_SIZE,
  CONFIG_OPS,
  CONFIG_RESULTS,
  CONFIG_VERSION,
  getSchemaById,
  getOutboundSchemas,
  encodePayload,
  decodePayload,
  decodeRadioMessage,
  encodeRadioMessage,
  buildPacket,
  crc16CcittFalse,
  bytesToHex,
  DRONE_STATES,
  formatDroneState,
  isFlightState,
  REQUESTABLE_DRONE_STATES,
  ARMED_DRONE_STATES,
  isRequestableState,
  HEARTBEAT_DEFAULT_STATE_REQUEST,
  HEARTBEAT_PAYLOAD_SIZE,
  HEARTBEAT_INTERVAL_MS,
  WATCHDOG_TIMEOUT_MS,
  WATCHDOG_BITS,
  batteryPercent,
  formatVoltage,
  LOG_STATUS_PAYLOAD_SIZE,
  LOG_CONTROL_PAYLOAD_SIZE,
  LOG_STATES,
  LOG_ACTIONS,
  LOG_RESULTS,
  formatBytes,
  formatDuration,
  formatLogFileName,
  LOG_MARK_LABEL_MAX,
  RADIO_LOG_MARK_LABEL_MAX,
  RADIO_MESSAGE_SIZES,
  RADIO_MAX_MESSAGE_SIZE,
  radioMessageSize,
  BASE_STATUS_PAYLOAD_SIZE,
  BASE_INDICATOR_PAYLOAD_SIZE,
  DRONE_GPS_PAYLOAD_SIZE,
  GPS_CONTROL_PAYLOAD_SIZE,
  GPS_FIX_QUALITY,
  GPS_AGE_NEVER,
  GPS_CONTROL_ACTIONS,
  RTK_STATES,
  INDICATOR_SEVERITY,
  INDICATOR_UNKNOWN_MODE,
  RSSI_WEAK_DBM,
  RSSI_CRITICAL_DBM,
  rssiLevel,
  summarizeWarnings,
  formatFixQuality,
  formatRtkState,
  formatAgeMs,
  fieldSize,
} from '../src/protocol.js';
import {
  encodeRadioPacketEnvelope,
  encodeRadioCommandEnvelope,
  encodeRadioHeartbeatEnvelope,
  encodeRadioConfigEnvelope,
  encodeRadioLogControlEnvelope,
  encodeRadioGpsControlEnvelope,
  applyRadioStatusToTelemetry,
  applyRadioLogStatus,
  sendRadioConfigSequence,
} from '../src/radio-relay.js';
import { PacketStreamParser } from '../src/serial-link.js';
import { quaternionToEulerDegrees } from '../src/orientation-math.js';

assert.equal(crc16CcittFalse(new TextEncoder().encode('123456789')), 0x29b1);
assert.equal(FRAME_OVERHEAD, 9);
assert.equal(COMMAND_FRAME_SIZE, 17);
// The telemetry record grew 54 -> 64 at the tail; the frame grew with it.
assert.equal(TELEMETRY_PAYLOAD_SIZE, 64);
assert.equal(TELEMETRY_FRAME_SIZE, 73);

// The USB payload ceiling went 60 -> 64, so a maximum frame is 73 bytes. A
// UART relay forwarding these needs SERIAL_TX_BUFFER_SIZE >= 74, because
// availableForWrite() never exceeds SERIAL_TX_BUFFER_SIZE - 1 and a frame
// that never fits is never written and wedges the queue behind it.
assert.equal(MAX_PAYLOAD_SIZE, 64);
assert.equal(MAX_FRAME_SIZE, 73);
// CONFIG deliberately did not grow with the ceiling.
assert.equal(CONFIG_MAX_PAYLOAD_SIZE, 60);

const commandSchema = getSchemaById(USB_MESSAGE_TYPES.COMMAND);
// Gimbal pitch/yaw are entered and decoded in degrees (-20..20); the wire value is
// degrees * 1638, per the flight loop's normalization factor.
const commandValues = {
  flags: { targSlot: true, activeSlot: false },
  gimbalPitch: -12,
  gimbalYaw: 18,
  motorTopSpeed: 67,
  motorBottomSpeed: 89,
  unused: 0,
};
const commandPayload = encodePayload(commandSchema, commandValues);
assert.equal(commandPayload.length, COMMAND_PAYLOAD_SIZE);
assert.deepEqual(Array.from(commandPayload), [0x01, 0x38, 0xb3, 0x2c, 0x73, 0x43, 0x59, 0x00]);

const decodedCommand = decodePayload(commandSchema, commandPayload);
assert.equal(decodedCommand.flags._raw, 0x01);
assert.equal(decodedCommand.flags.targSlot, true);
assert.equal(decodedCommand.flags.activeSlot, false);
assert.equal(decodedCommand.flags._reserved, 0);
assert.equal(decodedCommand.gimbalPitch, -12);
assert.equal(decodedCommand.gimbalYaw, 18);
assert.equal(decodedCommand.motorTopSpeed, 67);
assert.equal(decodedCommand.motorBottomSpeed, 89);
assert.equal(decodedCommand.unused, 0);

// Out-of-range degree input must clamp to +-20 before scaling, not wrap
// around the wire int16 the way an unclamped 100*1638 would.
const clampedPayload = encodePayload(commandSchema, { ...commandValues, gimbalPitch: 100, gimbalYaw: -100 });
const clampedView = new DataView(clampedPayload.buffer, clampedPayload.byteOffset, clampedPayload.byteLength);
assert.equal(clampedView.getInt16(1, true), Math.round(20 * 1638));
assert.equal(clampedView.getInt16(3, true), Math.round(-20 * 1638));

assert.throws(
  () => decodePayload(commandSchema, commandPayload.slice(0, 7)),
  /exactly 8 bytes/,
);
assert.throws(
  () => decodePayload(commandSchema, new Uint8Array(9)),
  /exactly 8 bytes/,
);

const commandFrame = buildPacket(0x1234, USB_MESSAGE_TYPES.COMMAND, commandPayload);
const commandView = new DataView(commandFrame.buffer, commandFrame.byteOffset, commandFrame.byteLength);
assert.equal(commandFrame.length, COMMAND_FRAME_SIZE);
assert.deepEqual(Array.from(commandFrame.slice(0, 3)), [0xa5, 0x5a, PROTOCOL_VERSION]);
assert.equal(commandView.getUint16(PACKET_NUMBER_OFFSET, true), 0x1234);
assert.equal(commandFrame[TYPE_OFFSET], USB_MESSAGE_TYPES.COMMAND);
assert.equal(commandFrame[LENGTH_OFFSET], COMMAND_PAYLOAD_SIZE);
assert.deepEqual(Array.from(commandFrame.slice(PAYLOAD_OFFSET, PAYLOAD_OFFSET + COMMAND_PAYLOAD_SIZE)), Array.from(commandPayload));

const commandCrcOffset = commandFrame.length - CRC_SIZE;
const commandCrc = commandView.getUint16(commandCrcOffset, true);
assert.equal(commandCrc, crc16CcittFalse(commandFrame.subarray(CRC_DATA_OFFSET, commandCrcOffset)));
assert.notEqual(commandCrc, crc16CcittFalse(commandFrame.subarray(2, commandCrcOffset)));

const telemetrySchema = getSchemaById(USB_MESSAGE_TYPES.TELEMETRY);
const telemetryValues = {
  loopTimeAvg: 1001,
  loopTimeMax: 2002,
  runTime: 65535,
  rssi: 77,
  currentMode: 3,
  gimbalPitch: -100,
  gimbalYaw: 200,
  topServoSet: -300,
  bottomServoSet: 400,
  motor1Set: 10,
  motor2Set: 20,
  voltage: 16800,
  qR: 1000,
  qI: -1001,
  qJ: 1002,
  qK: -1003,
  accelX: 11,
  accelY: -12,
  accelZ: 13,
  velX: -21,
  velY: 22,
  velZ: -23,
  posX: 31,
  posY: -32,
  posZ: 33,
  latitude: 47.1164,
  longitude: -88.5385,
};
const telemetryPayload = encodePayload(telemetrySchema, telemetryValues);
assert.equal(telemetryPayload.length, TELEMETRY_PAYLOAD_SIZE);
const telemetryView = new DataView(telemetryPayload.buffer, telemetryPayload.byteOffset, telemetryPayload.byteLength);
assert.equal(telemetryView.getUint16(0, true), 1001);
assert.equal(telemetryView.getUint16(2, true), 2002);
assert.equal(telemetryView.getUint16(4, true), 65535);
assert.equal(telemetryView.getUint8(6), 77);
assert.equal(telemetryView.getUint8(7), 3);
assert.equal(telemetryView.getInt16(8, true), -100);
assert.equal(telemetryView.getUint8(16), 10);
assert.equal(telemetryView.getUint16(18, true), 16800);
assert.equal(telemetryView.getInt16(44, true), 33);
// Offsets 46-53 were float32 latitude/longitude; drone position now comes
// only from DRONE_GPS, so they are reserved zeros and no longer decoded -
// even when a caller still passes the old keys.
assert.deepEqual(Array.from(telemetryPayload.subarray(46, 54)), new Array(8).fill(0));

const decodedTelemetry = decodePayload(telemetrySchema, telemetryPayload);
assert.equal(decodedTelemetry.loopTimeAvg, 1001);
assert.equal(decodedTelemetry.runTime, 65535);
assert.equal(decodedTelemetry.gimbalPitch, -100);
assert.equal(decodedTelemetry.posZ, 33);
assert.equal(decodedTelemetry.latitude, undefined);
assert.equal(decodedTelemetry.longitude, undefined);
assert.ok(telemetrySchema.fields.every((field) => !['latitude', 'longitude'].includes(field.key)));
assert.throws(
  () => decodePayload(telemetrySchema, telemetryPayload.slice(0, 63)),
  /exactly 64 bytes/,
);
// A 54-byte record is the old firmware's; it is no longer accepted.
assert.throws(
  () => decodePayload(telemetrySchema, new Uint8Array(54)),
  /exactly 64 bytes/,
);

// watchDog lives at offset 54, and bytes 55-63 are reserved zeros. Every
// field above keeps the offset it had in the 54-byte record.
assert.equal(telemetryView.getUint8(54), 0);
assert.deepEqual(Array.from(telemetryPayload.subarray(55)), new Array(9).fill(0));
assert.equal(decodedTelemetry.watchDog.fed, false);
assert.equal(decodedTelemetry.watchDog.tripped, false);

const trippedTelemetry = encodePayload(telemetrySchema, {
  ...telemetryValues,
  watchDog: { fed: true, tripped: true },
});
assert.equal(trippedTelemetry.length, TELEMETRY_PAYLOAD_SIZE);
assert.equal(trippedTelemetry[54], 0b11);
const decodedTripped = decodePayload(telemetrySchema, trippedTelemetry);
assert.equal(decodedTripped.watchDog.fed, true);
assert.equal(decodedTripped.watchDog.tripped, true);
assert.equal(decodedTripped.watchDog._reserved, 0);
// The pre-64-byte fields are untouched by the extension.
assert.equal(decodedTripped.loopTimeAvg, decodedTelemetry.loopTimeAvg);
assert.equal(decodedTripped.posZ, decodedTelemetry.posZ);

const telemetryFrame = buildPacket(0x4321, USB_MESSAGE_TYPES.TELEMETRY, telemetryPayload);
assert.equal(telemetryFrame.length, TELEMETRY_FRAME_SIZE);
assert.equal(telemetryFrame[LENGTH_OFFSET], TELEMETRY_PAYLOAD_SIZE);

const debugSchema = getSchemaById(USB_MESSAGE_TYPES.DEBUG_TEXT);
const debugPayload = new TextEncoder().encode('first chunk\nsecond chunk');
assert.equal(decodePayload(debugSchema, debugPayload).text, 'first chunk\nsecond chunk');
assert.equal(decodePayload(debugSchema, new Uint8Array([0x41, 0x00, 0x42])).text, 'A\u0000B');

const fragmentedParser = new PacketStreamParser();
const fragmentedPackets = [
  ...fragmentedParser.push(telemetryFrame.slice(0, 2)),
  ...fragmentedParser.push(telemetryFrame.slice(2, 7)),
  ...fragmentedParser.push(telemetryFrame.slice(7, 40)),
  ...fragmentedParser.push(telemetryFrame.slice(40)),
];
assert.equal(fragmentedPackets.length, 1);
assert.equal(fragmentedPackets[0].packetNumber, 0x4321);
assert.equal(fragmentedPackets[0].type, USB_MESSAGE_TYPES.TELEMETRY);
assert.equal(fragmentedPackets[0].payloadLength, TELEMETRY_PAYLOAD_SIZE);
assert.equal(fragmentedPackets[0].crcValid, true);
assert.deepEqual(Array.from(fragmentedPackets[0].payload), Array.from(telemetryPayload));

const corrupted = telemetryFrame.slice();
corrupted[PAYLOAD_OFFSET] ^= 0x01;
const nextFrame = buildPacket(0x1235, USB_MESSAGE_TYPES.COMMAND, commandPayload);
const noisyStream = new Uint8Array(4 + corrupted.length + nextFrame.length);
noisyStream.set([0x00, 0xff, 0xa5, 0x11], 0);
noisyStream.set(corrupted, 4);
noisyStream.set(nextFrame, 4 + corrupted.length);

const recoveryParser = new PacketStreamParser();
const recovered = recoveryParser.push(noisyStream);
assert.equal(recovered.length, 1);
assert.equal(recovered[0].packetNumber, 0x1235);
assert.equal(recovered[0].type, USB_MESSAGE_TYPES.COMMAND);
assert.ok(recoveryParser.crcErrors >= 1);
assert.ok(recoveryParser.badFrames >= 1);
assert.equal(recoveryParser.recentErrors.length, 1);
assert.equal(recoveryParser.recentErrors[0].kind, 'crc');

const wrongVersionFrame = buildPacket(9, USB_MESSAGE_TYPES.DEBUG_TEXT, new Uint8Array(0), 2);
const versionRecoveryParser = new PacketStreamParser();
const versionRecovered = versionRecoveryParser.push(new Uint8Array([...wrongVersionFrame, ...nextFrame]));
assert.equal(versionRecovered.length, 1);
assert.equal(versionRecovered[0].packetNumber, 0x1235);
assert.ok(versionRecoveryParser.versionErrors >= 1);

const configSchema = getSchemaById(USB_MESSAGE_TYPES.CONFIG);
assert.ok(!getOutboundSchemas().some((schema) => schema.id === USB_MESSAGE_TYPES.CONFIG));

const setRequestPayload = encodePayload(configSchema, {
  operation: CONFIG_OPS.SET,
  entries: [
    { key: 0, value: 20 },
    { key: 6, value: -5 },
  ],
});
assert.deepEqual(
  Array.from(setRequestPayload),
  [CONFIG_VERSION, CONFIG_OPS.SET, 2, 0x00, 0x00, 0x14, 0x00, 0x00, 0x00, 0x06, 0x00, 0xfb, 0xff, 0xff, 0xff],
);

// READ request entries are still 6 bytes each (key + value), matching SET's
// stride; the firmware ignores the value field for a READ.
const readRequestPayload = encodePayload(configSchema, {
  operation: CONFIG_OPS.READ,
  entries: [{ key: 1 }, { key: 4 }],
});
assert.deepEqual(
  Array.from(readRequestPayload),
  [CONFIG_VERSION, CONFIG_OPS.READ, 2, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00],
);

const zeroAllPayload = encodePayload(configSchema, { operation: CONFIG_OPS.ZERO_ALL, entries: [] });
assert.deepEqual(Array.from(zeroAllPayload), [CONFIG_VERSION, CONFIG_OPS.ZERO_ALL, 0]);

assert.throws(
  () => encodePayload(configSchema, {
    operation: CONFIG_OPS.SET,
    entries: Array.from({ length: 10 }, (_, index) => ({ key: index, value: 0 })),
  }),
  /at most 9 entries/,
);
assert.throws(
  () => encodePayload(configSchema, {
    operation: CONFIG_OPS.READ,
    entries: Array.from({ length: 9 }, (_, index) => ({ key: index })),
  }),
  /at most 8 entries/,
);

const setResponsePayload = new Uint8Array([
  CONFIG_VERSION, CONFIG_OPS.SET_RESPONSE, 2, CONFIG_RESULTS.OK,
  0x00, 0x00, CONFIG_RESULTS.OK,
  0x06, 0x00, CONFIG_RESULTS.INVALID_VALUE,
]);
const decodedSetResponse = decodePayload(configSchema, setResponsePayload);
assert.equal(decodedSetResponse.operation, CONFIG_OPS.SET_RESPONSE);
assert.equal(decodedSetResponse.result, CONFIG_RESULTS.OK);
assert.equal(decodedSetResponse.statuses.length, 2);
assert.deepEqual(decodedSetResponse.statuses[0], { key: 0, result: CONFIG_RESULTS.OK });
assert.deepEqual(decodedSetResponse.statuses[1], { key: 6, result: CONFIG_RESULTS.INVALID_VALUE });

const readResponsePayload = new Uint8Array([
  CONFIG_VERSION, CONFIG_OPS.READ_RESPONSE, 2, CONFIG_RESULTS.OK,
  0x00, 0x00, CONFIG_RESULTS.OK, 0x14, 0x00, 0x00, 0x00,
  0x04, 0x00, CONFIG_RESULTS.OK, 0x5a, 0x00, 0x00, 0x00,
]);
const decodedReadResponse = decodePayload(configSchema, readResponsePayload);
assert.equal(decodedReadResponse.operation, CONFIG_OPS.READ_RESPONSE);
assert.equal(decodedReadResponse.statuses.length, 2);
assert.deepEqual(decodedReadResponse.statuses[0], { key: 0, result: CONFIG_RESULTS.OK, value: 20 });
assert.deepEqual(decodedReadResponse.statuses[1], { key: 4, result: CONFIG_RESULTS.OK, value: 90 });

const maxReadResponsePayload = new Uint8Array(4 + 8 * 7);
assert.equal(maxReadResponsePayload.byteLength, CONFIG_MAX_PAYLOAD_SIZE);

const configFrame = buildPacket(0x55, USB_MESSAGE_TYPES.CONFIG, setRequestPayload);
const configParser = new PacketStreamParser();
const configPackets = configParser.push(configFrame);
assert.equal(configPackets.length, 1);
assert.equal(configPackets[0].type, USB_MESSAGE_TYPES.CONFIG);
assert.deepEqual(Array.from(configPackets[0].payload), Array.from(setRequestPayload));

// --- RF-level message codecs (STATUS0-6, radio CONFIG, COMMAND reuse) ---

// STATUS0 carries no RSSI: the drone's StatusMsg0_t reports link strength
// from StatusMsg2_t instead. Its last byte used to be a zero pad and now
// carries the watchdog flags - same 8-byte wire size either way.
const status0Bytes = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, {
  loopTimeAvg: 1000, loopTimeMax: 2000, runTime: 500, currentMode: 4,
});
assert.deepEqual(Array.from(status0Bytes), [0xe8, 0x03, 0xd0, 0x07, 0xf4, 0x01, 0x04, 0x00]);
const decodedStatus0 = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, status0Bytes);
assert.equal(decodedStatus0.loopTimeAvg, 1000);
assert.equal(decodedStatus0.loopTimeMax, 2000);
assert.equal(decodedStatus0.runTime, 500);
assert.equal(decodedStatus0.currentMode, 4);
assert.equal(decodedStatus0.rssi, undefined);
assert.equal(decodedStatus0.watchDog.fed, false);
assert.equal(decodedStatus0.watchDog.tripped, false);

// The flag byte is encoded identically on both transports.
const status0Tripped = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, {
  loopTimeAvg: 1000, loopTimeMax: 2000, runTime: 500, currentMode: DRONE_STATES.SAFE,
  watchDog: { fed: true, tripped: true },
});
assert.equal(status0Tripped.length, 8);
assert.equal(status0Tripped[7], 0b11);
assert.equal(status0Tripped[7], trippedTelemetry[54]);
const decodedStatus0Tripped = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, status0Tripped);
assert.deepEqual(decodedStatus0Tripped.watchDog, decodedTripped.watchDog);
assert.equal(WATCHDOG_BITS.FED, 0);
assert.equal(WATCHDOG_BITS.TRIPPED, 1);

// STATUS0 relays the watchdog into the same telemetry shape direct mode uses.
const relayWatchdogTelemetry = applyRadioStatusToTelemetry({}, RADIO_MESSAGE_TYPES.STATUS0, decodedStatus0Tripped);
assert.equal(relayWatchdogTelemetry.watchDog.tripped, true);
assert.equal(relayWatchdogTelemetry.currentMode, DRONE_STATES.SAFE);

// STATUS2's motor fields are 2 bytes each on the wire (matching the drone's
// real StatusMsg2_t) - values above 255 prove this isn't truncated to a byte
// the way the base station's current (buggy) mirror struct would. Its final
// field is the uint16 RSSI that StatusMsg0_t used to carry as a uint8.
const status2Bytes = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS2, {
  motor1Set: 513, motor2Set: 7, voltage: 16800, rssi: 80,
});
assert.deepEqual(Array.from(status2Bytes), [0x01, 0x02, 0x07, 0x00, 0xa0, 0x41, 0x50, 0x00]);
const decodedStatus2 = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS2, status2Bytes);
assert.equal(decodedStatus2.motor1Set, 513);
assert.equal(decodedStatus2.motor2Set, 7);
assert.equal(decodedStatus2.voltage, 16800);
assert.equal(decodedStatus2.rssi, 80);

const radioConfigBytes = encodeRadioMessage(RADIO_MESSAGE_TYPES.CONFIG, {
  version: CONFIG_VERSION, state: CONFIG_OPS.READ, configKey: 4, value: 90,
});
assert.deepEqual(Array.from(radioConfigBytes), [CONFIG_VERSION, 0x01, 0x04, 0x00, 0x5a, 0x00, 0x00, 0x00]);
assert.deepEqual(decodeRadioMessage(RADIO_MESSAGE_TYPES.CONFIG, radioConfigBytes), {
  version: CONFIG_VERSION, state: CONFIG_OPS.READ, configKey: 4, value: 90,
});

assert.deepEqual(
  Array.from(encodeRadioMessage(RADIO_MESSAGE_TYPES.COMMAND, commandValues)),
  Array.from(encodePayload(getSchemaById(USB_MESSAGE_TYPES.COMMAND), commandValues)),
);

assert.equal(RADIO_MESSAGE_TYPE_NAMES[RADIO_MESSAGE_TYPES.STATUS0], 'Status0');
assert.equal(RADIO_HANDSHAKE.IDENTIFY_QUERY, 0x3f);
assert.equal(RADIO_HANDSHAKE.DEVICE_KIND_DRONE_DIRECT, 0x01);
assert.equal(RADIO_HANDSHAKE.DEVICE_KIND_BASE_STATION_RELAY, 0x02);

assert.equal(DRONE_STATES.SAFE, 4);
assert.equal(DRONE_STATES.READY_ARMED, 10);
assert.equal(DRONE_STATES.MAN_FLIGHT, 11);
assert.equal(DRONE_STATES.AUTO_FLIGHT, 12);
assert.equal(DRONE_STATES.FAULT_ERROR, 255);
assert.equal(formatDroneState(DRONE_STATES.SAFE), 'Safe');
assert.equal(formatDroneState(DRONE_STATES.READY_ARMED), 'Ready / Armed');
assert.equal(formatDroneState(DRONE_STATES.MAN_FLIGHT), 'Manual Flight');
assert.equal(formatDroneState(DRONE_STATES.AUTO_FLIGHT), 'Auto Flight');
assert.equal(formatDroneState(DRONE_STATES.FAULT_ERROR), 'Fault Error');
assert.equal(formatDroneState(undefined), '--');
assert.equal(formatDroneState(99), 'Unknown (99)');

// Only the flight states drive the motors.
assert.ok(isFlightState(DRONE_STATES.MAN_FLIGHT));
assert.ok(isFlightState(DRONE_STATES.AUTO_FLIGHT));
assert.ok(!isFlightState(DRONE_STATES.READY_ARMED));
assert.ok(!isFlightState(DRONE_STATES.SAFE));
assert.ok(!isFlightState(undefined));

// --- RADIO_PACKET envelope: bidirectional, 11 (outbound) or 12 (inbound) bytes ---

const radioPacketSchema = getSchemaById(USB_MESSAGE_TYPES.RADIO_PACKET);
assert.ok(!getOutboundSchemas().some((schema) => schema.id === USB_MESSAGE_TYPES.RADIO_PACKET));

// Outbound "please transmit" instruction: 11 bytes, no rssi, packetNum is a
// placeholder the relay is expected to replace with its own.
const outboundEnvelope = encodePayload(radioPacketSchema, {
  radioMessageType: RADIO_MESSAGE_TYPES.CONFIG,
  message: radioConfigBytes,
});
assert.deepEqual(Array.from(outboundEnvelope), [1, 0, RADIO_MESSAGE_TYPES.CONFIG, ...radioConfigBytes]);

assert.deepEqual(Array.from(encodeRadioConfigEnvelope(CONFIG_OPS.READ, 4, 90)), Array.from(outboundEnvelope));
assert.deepEqual(
  Array.from(encodeRadioCommandEnvelope(commandValues)),
  [1, 0, RADIO_MESSAGE_TYPES.COMMAND, ...encodeRadioMessage(RADIO_MESSAGE_TYPES.COMMAND, commandValues)],
);
assert.deepEqual(
  Array.from(encodeRadioPacketEnvelope(RADIO_MESSAGE_TYPES.STATUS0, status0Bytes)),
  [1, 0, RADIO_MESSAGE_TYPES.STATUS0, ...status0Bytes],
);

// Inbound, received-from-radio: 12 bytes, real rssi.
const receivedEnvelope = new Uint8Array([0, 7, RADIO_MESSAGE_TYPES.STATUS0, ...status0Bytes, 55]);
const decodedReceived = decodePayload(radioPacketSchema, receivedEnvelope);
assert.equal(decodedReceived.direction, 'received');
assert.equal(decodedReceived.directionRaw, 0);
assert.equal(decodedReceived.radioPacketNumber, 7);
assert.equal(decodedReceived.radioMessageType, RADIO_MESSAGE_TYPES.STATUS0);
assert.equal(decodedReceived.radioMessageTypeName, 'Status0');
assert.equal(decodedReceived.radioPayload, bytesToHex(status0Bytes));
assert.deepEqual(decodedReceived.decodedMessage, decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, status0Bytes));
assert.equal(decodedReceived.rssi, 55);

// Inbound, sent-confirmation: 12 bytes, rssi=0 (present, not meaningful).
const sentEnvelope = new Uint8Array([1, 9, RADIO_MESSAGE_TYPES.COMMAND,
  ...encodeRadioMessage(RADIO_MESSAGE_TYPES.COMMAND, commandValues), 0]);
const decodedSent = decodePayload(radioPacketSchema, sentEnvelope);
assert.equal(decodedSent.direction, 'sent');
assert.equal(decodedSent.rssi, 0);

// Inbound, 11 bytes (no rssi byte at all): rssi decodes as null, not 0.
const elevenByteEnvelope = new Uint8Array([1, 9, RADIO_MESSAGE_TYPES.COMMAND,
  ...encodeRadioMessage(RADIO_MESSAGE_TYPES.COMMAND, commandValues)]);
assert.equal(decodePayload(radioPacketSchema, elevenByteEnvelope).rssi, null);

assert.throws(
  () => decodePayload(radioPacketSchema, new Uint8Array(9)),
  /11 or 12 bytes/,
);

const radioPacketFrame = buildPacket(0x66, USB_MESSAGE_TYPES.RADIO_PACKET, receivedEnvelope);
const radioPacketParser = new PacketStreamParser();
const radioPacketFramePackets = radioPacketParser.push(radioPacketFrame);
assert.equal(radioPacketFramePackets.length, 1);
assert.equal(radioPacketFramePackets[0].type, USB_MESSAGE_TYPES.RADIO_PACKET);
assert.deepEqual(Array.from(radioPacketFramePackets[0].payload), Array.from(receivedEnvelope));

// --- radio-relay.js: incremental telemetry patching, no aggregation ---

const relayTelemetry = {};
applyRadioStatusToTelemetry(relayTelemetry, RADIO_MESSAGE_TYPES.STATUS0,
  decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS0, status0Bytes));
assert.deepEqual(relayTelemetry, {
  loopTimeAvg: 1000, loopTimeMax: 2000, runTime: 500, currentMode: 4,
  watchDog: { _raw: 0, fed: false, tripped: false, _reserved: 0 },
});

applyRadioStatusToTelemetry(relayTelemetry, RADIO_MESSAGE_TYPES.STATUS2, decodedStatus2);
assert.equal(relayTelemetry.motor1Set, 513);
assert.equal(relayTelemetry.motor2Set, 7);
assert.equal(relayTelemetry.rssi, 80);
// A STATUS2 update must not disturb fields owned by the earlier STATUS0 update.
assert.equal(relayTelemetry.loopTimeAvg, 1000);
assert.equal(relayTelemetry.currentMode, 4);

const beforeCommandNoop = { ...relayTelemetry };
applyRadioStatusToTelemetry(relayTelemetry, RADIO_MESSAGE_TYPES.COMMAND, commandValues);
assert.deepEqual(relayTelemetry, beforeCommandNoop);

// --- radio-relay.js: sequential single-key CONFIG requests, never concurrent ---

let requestInFlight = false;
let overlapDetected = false;
const sequencedKeys = [];
const fakeRequestOneAndWait = async (operation, key, value) => {
  if (requestInFlight) overlapDetected = true;
  requestInFlight = true;
  sequencedKeys.push({ operation, key, value });
  await new Promise((resolve) => { setTimeout(resolve, 2); });
  requestInFlight = false;
  return key === 2 ? null : { version: CONFIG_VERSION, state: CONFIG_RESULTS.OK, configKey: key, value: value + 1 };
};

const sequenceResults = [];
await sendRadioConfigSequence(
  CONFIG_OPS.SET,
  [{ key: 0, value: 10 }, { key: 2, value: 20 }, { key: 4, value: 30 }],
  fakeRequestOneAndWait,
  (key, reply) => sequenceResults.push({ key, reply }),
);

assert.equal(overlapDetected, false);
assert.deepEqual(sequencedKeys.map((entry) => entry.key), [0, 2, 4]);
assert.equal(sequenceResults.length, 3);
assert.equal(sequenceResults[0].reply.value, 11);
assert.equal(sequenceResults[1].reply, null);
assert.equal(sequenceResults[2].reply.value, 31);

// READ entries carry no value, and the sequencer must send 0 for it (radio
// CONFIG ignores the value field on a READ, per the firmware).
const readValuesSent = [];
await sendRadioConfigSequence(
  CONFIG_OPS.READ,
  [{ key: 5 }],
  async (operation, key, value) => { readValuesSent.push(value); return null; },
  () => {},
);
assert.deepEqual(readValuesSent, [0]);

// --- Quaternion / accel / velocity: Q15 + mm-scale fixed point ---

const baseTelemetryValues = {
  loopTimeAvg: 0, loopTimeMax: 0, runTime: 0, rssi: 0, currentMode: 0,
  gimbalPitch: 0, gimbalYaw: 0, topServoSet: 0, bottomServoSet: 0,
  motor1Set: 0, motor2Set: 0, voltage: 0,
  qR: 0, qI: 0, qJ: 0, qK: 0,
  accelX: 0, accelY: 0, accelZ: 0,
  velX: 0, velY: 0, velZ: 0,
  posX: 0, posY: 0, posZ: 0, latitude: 0, longitude: 0,
};

// A normalized quaternion (not identity, to exercise all four components)
// and physically plausible accel/velocity values, round-tripped through the
// direct-wire TELEMETRY schema.
const motionValues = {
  ...baseTelemetryValues,
  qR: 0.7071, qI: 0.5, qJ: -0.5, qK: 0.0, // not unit length on purpose - only checks scale/round-trip, not normalization
  accelX: 1.234, accelY: -9.81, accelZ: 0.5,
  velX: -2.5, velY: 0, velZ: 12.345,
};
const motionPayload = encodePayload(telemetrySchema, motionValues);
const decodedMotion = decodePayload(telemetrySchema, motionPayload);
for (const key of ['qR', 'qI', 'qJ', 'qK']) {
  assert.ok(Math.abs(decodedMotion[key] - motionValues[key]) < 1 / 32767, `${key} round-trips within Q15 tolerance`);
}
for (const key of ['accelX', 'accelY', 'accelZ', 'velX', 'velY', 'velZ']) {
  assert.ok(Math.abs(decodedMotion[key] - motionValues[key]) < 1 / 1000, `${key} round-trips within mm-scale tolerance`);
}

// Same fields, same scale, through the RF STATUS3 (quaternion) and
// STATUS4/STATUS5 (accel/velocity) schemas used in relay mode.
const status3Bytes2 = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS3, { qR: 1, qI: -1, qJ: 0.5, qK: -0.25 });
const decodedStatus3b = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS3, status3Bytes2);
assert.ok(Math.abs(decodedStatus3b.qR - 1) < 1 / 32767);
assert.ok(Math.abs(decodedStatus3b.qI - -1) < 1 / 32767);
assert.ok(Math.abs(decodedStatus3b.qJ - 0.5) < 1 / 32767);
assert.ok(Math.abs(decodedStatus3b.qK - -0.25) < 1 / 32767);

const status4Bytes = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS4, { accelX: 3.5, accelY: -3.5, accelZ: 9.81, reserved: 0 });
const decodedStatus4 = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS4, status4Bytes);
assert.ok(Math.abs(decodedStatus4.accelX - 3.5) < 1 / 1000);
assert.ok(Math.abs(decodedStatus4.accelY - -3.5) < 1 / 1000);
assert.ok(Math.abs(decodedStatus4.accelZ - 9.81) < 1 / 1000);

const status5Bytes = encodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS5, { velX: 1.111, velY: -1.111, velZ: 0, reserved: 0 });
const decodedStatus5 = decodeRadioMessage(RADIO_MESSAGE_TYPES.STATUS5, status5Bytes);
assert.ok(Math.abs(decodedStatus5.velX - 1.111) < 1 / 1000);
assert.ok(Math.abs(decodedStatus5.velY - -1.111) < 1 / 1000);

// Out-of-range quaternion component clamps to [-1, 1] rather than wrapping
// the wire int16 (same clamp-before-scale mechanism as gimbal degrees).
const clampedQuatPayload = encodePayload(telemetrySchema, { ...baseTelemetryValues, qR: 5, qI: -5 });
const decodedClampedQuat = decodePayload(telemetrySchema, clampedQuatPayload);
assert.equal(decodedClampedQuat.qR, 1);
assert.equal(decodedClampedQuat.qI, -1);

// --- quaternionToEulerDegrees: matches the firmware's Gyro::quaternionToEuler ---

const identityEuler = quaternionToEulerDegrees(1, 0, 0, 0);
assert.ok(Math.abs(identityEuler.yaw) < 1e-9);
assert.ok(Math.abs(identityEuler.pitch) < 1e-9);
assert.ok(Math.abs(identityEuler.roll) < 1e-9);

// Pure 90-degree rotation about the K (Z) axis: qR=qK=cos/sin(45deg).
// Z is this vehicle's roll axis (confirmed with the user), so this should
// show up as roll, not yaw.
const half90 = Math.SQRT1_2;
const roll90 = quaternionToEulerDegrees(half90, 0, 0, half90);
assert.ok(Math.abs(roll90.roll - 90) < 1e-6, `expected roll ~90, got ${roll90.roll}`);
assert.ok(Math.abs(roll90.pitch) < 1e-6);
assert.ok(Math.abs(roll90.yaw) < 1e-6);

// --- HEARTBEAT: 8 bytes, byte 0 = requested Drone::States (edge triggered) ---

// Heartbeat shares one type number across USB and RF.
assert.equal(USB_MESSAGE_TYPES.HEARTBEAT, 10);
assert.equal(USB_MESSAGE_TYPES.HEARTBEAT, RADIO_MESSAGE_TYPES.HEARTBEAT);
assert.equal(RADIO_MESSAGE_TYPES.HEARTBEAT, 10);
assert.equal(RADIO_MESSAGE_TYPE_NAMES[RADIO_MESSAGE_TYPES.HEARTBEAT], 'Heartbeat');

const heartbeatSchema = getSchemaById(USB_MESSAGE_TYPES.HEARTBEAT);
assert.ok(!getOutboundSchemas().some((schema) => schema.id === USB_MESSAGE_TYPES.HEARTBEAT));

// There is no "no request" value any more: the firmware acts on byte 0 only
// when it CHANGES, so a client always asserts something, and what it asserts
// when it wants nothing is SAFE. A heartbeat sent before a dropout is
// byte-identical to one sent after it, so honoring repeats would let a
// reconnecting client silently re-arm the vehicle.
const idleHeartbeat = encodePayload(heartbeatSchema, {});
assert.equal(idleHeartbeat.length, HEARTBEAT_PAYLOAD_SIZE);
assert.deepEqual(Array.from(idleHeartbeat), [DRONE_STATES.SAFE, 0, 0, 0, 0, 0, 0, 0]);
assert.equal(HEARTBEAT_DEFAULT_STATE_REQUEST, DRONE_STATES.SAFE);
assert.ok(isRequestableState(HEARTBEAT_DEFAULT_STATE_REQUEST));

// Only HEARTBEAT feeds the watchdog, and the cadence has to stay well inside
// its expiry even after a couple of consecutive losses.
assert.equal(WATCHDOG_TIMEOUT_MS, 100);
assert.ok(HEARTBEAT_INTERVAL_MS >= 20 && HEARTBEAT_INTERVAL_MS <= 50);
assert.ok(HEARTBEAT_INTERVAL_MS * 3 <= WATCHDOG_TIMEOUT_MS);

const flightHeartbeat = encodePayload(heartbeatSchema, { requestedState: DRONE_STATES.MAN_FLIGHT });
assert.deepEqual(Array.from(flightHeartbeat), [DRONE_STATES.MAN_FLIGHT, 0, 0, 0, 0, 0, 0, 0]);
assert.equal(decodePayload(heartbeatSchema, flightHeartbeat).requestedState, DRONE_STATES.MAN_FLIGHT);

// A fault request would still round-trip byte 0 intact at 255.
assert.deepEqual(
  Array.from(encodePayload(heartbeatSchema, { requestedState: DRONE_STATES.FAULT_ERROR })),
  [255, 0, 0, 0, 0, 0, 0, 0],
);
assert.equal(buildPacket(1, USB_MESSAGE_TYPES.HEARTBEAT, flightHeartbeat).length, FRAME_OVERHEAD + 8);

// Relay mode carries the identical 8 bytes as RF type 10.
assert.deepEqual(
  Array.from(encodeRadioMessage(RADIO_MESSAGE_TYPES.HEARTBEAT, { requestedState: DRONE_STATES.MAN_FLIGHT })),
  Array.from(flightHeartbeat),
);
assert.deepEqual(
  Array.from(encodeRadioHeartbeatEnvelope({ requestedState: DRONE_STATES.READY_ARMED })),
  [1, 0, RADIO_MESSAGE_TYPES.HEARTBEAT, DRONE_STATES.READY_ARMED, 0, 0, 0, 0, 0, 0, 0],
);
assert.equal(
  decodeRadioMessage(RADIO_MESSAGE_TYPES.HEARTBEAT, flightHeartbeat).requestedState,
  DRONE_STATES.MAN_FLIGHT,
);

assert.ok(REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.SAFE));
assert.ok(REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.READY_ARMED));
assert.ok(REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.MAN_FLIGHT));
assert.ok(REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.AUTO_FLIGHT));
assert.ok(!REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.BOOT));
assert.ok(!REQUESTABLE_DRONE_STATES.includes(DRONE_STATES.FAULT_ERROR));
assert.ok(!isRequestableState(DRONE_STATES.RADIO_SETUP));
assert.ok(!isRequestableState(undefined));

// The state values are non-contiguous and were never what the older
// published table said - nothing may index an array by them.
assert.deepEqual(
  [DRONE_STATES.BOOT, DRONE_STATES.RADIO_SETUP, DRONE_STATES.SENSOR_SETUP, DRONE_STATES.CONTROL_SETUP, DRONE_STATES.SAFE],
  [0, 1, 2, 3, 4],
);
assert.deepEqual(
  [DRONE_STATES.READY_ARMED, DRONE_STATES.MAN_FLIGHT, DRONE_STATES.AUTO_FLIGHT, DRONE_STATES.FAULT_ERROR],
  [10, 11, 12, 255],
);
assert.deepEqual(Array.from(ARMED_DRONE_STATES), [10, 11, 12]);

// --- Battery voltage: millivolts on the wire, 0 = not reported ---

assert.equal(formatVoltage(16800), '16.80 V');
assert.equal(formatVoltage(0), '--');
assert.equal(formatVoltage(undefined), '--');
assert.equal(batteryPercent(0), null);
assert.equal(batteryPercent(Number.NaN), null);
assert.equal(batteryPercent(13090), 0);
assert.equal(batteryPercent(12000), 0);
assert.equal(batteryPercent(16500), 100);
assert.equal(batteryPercent(16800), 100);
assert.ok(Math.abs(batteryPercent(14795) - 50) < 1e-9);

// LOG_STATUS mirrors AFC-Drone src/usb.cpp's packed LogStatus, byte for byte.
{
  const payload = new Uint8Array(LOG_STATUS_PAYLOAD_SIZE);
  const view = new DataView(payload.buffer);
  view.setUint8(0, LOG_STATES.LOGGING);
  view.setUint8(1, 0b1011); // FILE_OPEN | HAVE_FILE | SLOW_FILESYSTEM
  view.setUint16(2, 7, true);
  view.setUint32(4, 31_166_976, true);
  view.setUint32(8, 30_000_000, true);
  view.setUint32(12, 5_120_512, true);
  view.setUint32(16, 104_000, true);
  view.setUint32(20, 295_384, true);
  view.setUint32(24, 3, true);
  view.setUint16(28, 1, true);
  view.setUint8(30, 12);
  view.setUint8(31, 9);
  view.setUint8(32, LOG_RESULTS.IN_FLIGHT);
  view.setUint16(33, 2, true);
  view.setUint8(35, 5);

  const decoded = decodePayload(getSchemaById(USB_MESSAGE_TYPES.LOG_STATUS), payload);
  assert.equal(decoded.state, LOG_STATES.LOGGING);
  assert.equal(decoded.flags.fileOpen, true);
  assert.equal(decoded.flags.haveFile, true);
  assert.equal(decoded.flags.cardUnmountable, false);
  assert.equal(decoded.flags.slowFilesystem, true);
  assert.equal(decoded.flags.cardRemoved, false);
  assert.equal(decoded.fileIndex, 7);
  assert.equal(decoded.cardKiB, 31_166_976);
  assert.equal(decoded.freeKiB, 30_000_000);
  assert.equal(decoded.fileBytes, 5_120_512);
  assert.equal(decoded.bytesPerSec, 104_000);
  assert.equal(decoded.secondsRemaining, 295_384);
  assert.equal(decoded.dropped, 3);
  assert.equal(decoded.writeErrors, 1);
  assert.equal(decoded.bufferPeakPct, 12);
  assert.equal(decoded.commandCount, 9);
  assert.equal(decoded.commandResult, LOG_RESULTS.IN_FLIGHT);
  assert.equal(decoded.filesRecycled, 2);
  assert.equal(decoded.marks, 5);
  assert.throws(() => decodePayload(getSchemaById(USB_MESSAGE_TYPES.LOG_STATUS), new Uint8Array(32)));
}

{
  const schema = getSchemaById(USB_MESSAGE_TYPES.LOG_CONTROL);
  assert.deepEqual(Array.from(encodePayload(schema, { action: LOG_ACTIONS.START })), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(encodePayload(schema, { action: LOG_ACTIONS.STOP })), [2, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(encodePayload(schema, { action: LOG_ACTIONS.STOP }).byteLength, LOG_CONTROL_PAYLOAD_SIZE);
  assert.ok(!getOutboundSchemas().includes(schema), 'LOG_CONTROL is sent by the log panel, not the builder');

  // MARK carries its label after the action byte; USB grows past 8 bytes for it.
  const mark = encodePayload(schema, { action: LOG_ACTIONS.MARK, label: 'gust here' });
  assert.deepEqual(Array.from(mark), [3, ...new TextEncoder().encode('gust here')]);
  assert.deepEqual(decodePayload(schema, mark), { action: LOG_ACTIONS.MARK, label: 'gust here' });
  const shortMark = encodePayload(schema, { action: LOG_ACTIONS.MARK, label: 'a' });
  assert.equal(shortMark.byteLength, LOG_CONTROL_PAYLOAD_SIZE);
  assert.deepEqual(decodePayload(schema, shortMark), { action: LOG_ACTIONS.MARK, label: 'a' });
  assert.equal(encodePayload(schema, { action: LOG_ACTIONS.MARK, label: 'x'.repeat(80) }).byteLength, 1 + LOG_MARK_LABEL_MAX);
  // Start/stop ignore any label.
  assert.deepEqual(Array.from(encodePayload(schema, { action: LOG_ACTIONS.START, label: 'ignored' })), [1, 0, 0, 0, 0, 0, 0, 0]);
}

// Radio LOG_CONTROL is exactly 8 bytes, so a mark label is cut to 7 characters.
{
  const message = encodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_CONTROL, { action: LOG_ACTIONS.MARK, label: 'oscillation' });
  assert.equal(message.byteLength, 8);
  assert.deepEqual(decodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_CONTROL, message), { action: LOG_ACTIONS.MARK, label: 'oscilla' });
  assert.equal(RADIO_LOG_MARK_LABEL_MAX, 7);
  const envelope = encodeRadioLogControlEnvelope({ action: LOG_ACTIONS.STOP });
  assert.equal(envelope[2], RADIO_MESSAGE_TYPES.LOG_CONTROL);
  assert.deepEqual(Array.from(envelope.slice(3)), [2, 0, 0, 0, 0, 0, 0, 0]);
}

// Radio LOG_STATUS0-2 mirror AFC-Drone include/radio.h and fold into the USB shape.
{
  const status0 = new Uint8Array(8);
  const v0 = new DataView(status0.buffer);
  v0.setUint8(0, LOG_STATES.LOGGING);
  v0.setUint8(1, 0b0011);
  v0.setUint16(2, 12, true);
  v0.setUint32(4, 5000, true);

  const status1 = new Uint8Array(8);
  const v1 = new DataView(status1.buffer);
  v1.setUint32(0, 30_000_000, true);
  v1.setUint16(4, 4923, true);
  v1.setUint16(6, 29, true);

  const status2 = new Uint8Array([7, 0, 1, 12, 9, LOG_RESULTS.OK, 3, 4]);

  const folded = {};
  applyRadioLogStatus(folded, RADIO_MESSAGE_TYPES.LOG_STATUS0, decodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_STATUS0, status0));
  applyRadioLogStatus(folded, RADIO_MESSAGE_TYPES.LOG_STATUS1, decodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_STATUS1, status1));
  applyRadioLogStatus(folded, RADIO_MESSAGE_TYPES.LOG_STATUS2, decodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_STATUS2, status2));
  assert.equal(folded.state, LOG_STATES.LOGGING);
  assert.equal(folded.flags.fileOpen, true);
  assert.equal(folded.flags.haveFile, true);
  {
    const removed = new Uint8Array(8);
    removed[0] = LOG_STATES.NO_CARD;
    removed[1] = 0b10010; // HAVE_FILE | CARD_REMOVED
    const flags = decodeRadioMessage(RADIO_MESSAGE_TYPES.LOG_STATUS0, removed).flags;
    assert.equal(flags.cardRemoved, true);
    assert.equal(flags.fileOpen, false);
  }
  assert.equal(folded.fileIndex, 12);
  assert.equal(folded.fileBytes, 5000 * 1024);
  assert.equal(folded.freeKiB, 30_000_000);
  assert.equal(folded.secondsRemaining, 4923 * 60);
  assert.equal(folded.cardKiB, 29 * 1024 * 1024);
  assert.equal(folded.dropped, 7);
  assert.equal(folded.writeErrors, 1);
  assert.equal(folded.bufferPeakPct, 12);
  assert.equal(folded.commandCount, 9);
  assert.equal(folded.commandResult, LOG_RESULTS.OK);
  assert.equal(folded.filesRecycled, 3);
  assert.equal(folded.marks, 4);
  assert.equal(RADIO_MESSAGE_TYPE_NAMES[RADIO_MESSAGE_TYPES.LOG_STATUS1], 'Log Status1');
}

assert.equal(formatBytes(512), '512 B');
assert.equal(formatBytes(5_120_512), '4.9 MB');
assert.equal(formatBytes(30_000_000 * 1024), '28.6 GB');
assert.equal(formatDuration(295_384), '82 h 03 min');
assert.equal(formatDuration(125), '2 min');
assert.equal(formatDuration(42), '42 s');
assert.equal(formatLogFileName(7), 'LOG007.BIN');

// --- GPS, RTK and the base station's status LED ---

assert.equal(USB_MESSAGE_TYPES.BASE_STATUS, 8);
assert.equal(USB_MESSAGE_TYPES.BASE_INDICATOR, 9);
assert.equal(USB_MESSAGE_TYPES.DRONE_GPS, 11);
assert.equal(USB_MESSAGE_TYPES.GPS_CONTROL, 12);
assert.equal(RADIO_MESSAGE_TYPES.GPS, 17);
assert.equal(RADIO_MESSAGE_TYPES.GPS_CONTROL, 18);
assert.equal(RADIO_MESSAGE_TYPE_NAMES[RADIO_MESSAGE_TYPES.TIME_PONG], 'Time Pong');

// Every schema's fields add up to its declared size.
for (const [id, size] of [
  [USB_MESSAGE_TYPES.BASE_STATUS, BASE_STATUS_PAYLOAD_SIZE],
  [USB_MESSAGE_TYPES.BASE_INDICATOR, BASE_INDICATOR_PAYLOAD_SIZE],
  [USB_MESSAGE_TYPES.DRONE_GPS, DRONE_GPS_PAYLOAD_SIZE],
  [USB_MESSAGE_TYPES.GPS_CONTROL, GPS_CONTROL_PAYLOAD_SIZE],
  [USB_MESSAGE_TYPES.TELEMETRY, TELEMETRY_PAYLOAD_SIZE],
]) {
  const schema = getSchemaById(id);
  assert.equal(schema.fields.reduce((total, field) => total + fieldSize(field), 0), size, schema.name);
  assert.equal(schema.payloadSize, size);
}
assert.equal(BASE_STATUS_PAYLOAD_SIZE, 32);
assert.equal(DRONE_GPS_PAYLOAD_SIZE, 32);
// Hidden from the builder: sent by the dashboard itself / the panel button.
for (const id of [USB_MESSAGE_TYPES.BASE_INDICATOR, USB_MESSAGE_TYPES.GPS_CONTROL]) {
  assert.ok(!getOutboundSchemas().some((schema) => schema.id === id));
}

// BASE_STATUS: offsets and fixed-point scales.
const baseStatusSchema = getSchemaById(USB_MESSAGE_TYPES.BASE_STATUS);
const baseStatusValues = {
  latitude: 47.1163123, longitude: -88.5387456, altitudeMsl: 190.512,
  hdop: 0.83, fixQuality: GPS_FIX_QUALITY.SPS, satsUsed: 16, satsInView: 22,
  rtkState: RTK_STATES.SURVEYING, correctionBytesPerSec: 520, correctionAgeMs: 310,
  droneRxAgeMs: GPS_AGE_NEVER, gpsTimeMs: 45_296_789,
  flags: { gnssPresent: true, positionValid: true }, surveyInSeconds: 75,
};
const baseStatusBytes = encodePayload(baseStatusSchema, baseStatusValues);
const baseView = new DataView(baseStatusBytes.buffer, baseStatusBytes.byteOffset, baseStatusBytes.byteLength);
assert.equal(baseStatusBytes.length, 32);
assert.equal(baseView.getInt32(0, true), 471163123);
assert.equal(baseView.getInt32(4, true), -885387456);
assert.equal(baseView.getInt32(8, true), 190512);
assert.equal(baseView.getUint16(12, true), 83);
assert.equal(baseView.getUint8(14), GPS_FIX_QUALITY.SPS);
assert.equal(baseView.getUint8(15), 16);
assert.equal(baseView.getUint8(16), 22);
assert.equal(baseView.getUint8(17), RTK_STATES.SURVEYING);
assert.equal(baseView.getUint16(18, true), 520);
assert.equal(baseView.getUint16(20, true), 310);
assert.equal(baseView.getUint16(22, true), 0xffff);
assert.equal(baseView.getUint32(24, true), 45_296_789);
assert.equal(baseView.getUint8(28), 0b11);
assert.equal(baseView.getUint16(29, true), 75);
assert.equal(baseView.getUint8(31), 0);
const decodedBase = decodePayload(baseStatusSchema, baseStatusBytes);
assert.ok(Math.abs(decodedBase.latitude - 47.1163123) < 1e-9);
assert.ok(Math.abs(decodedBase.longitude - (-88.5387456)) < 1e-9);
assert.ok(Math.abs(decodedBase.altitudeMsl - 190.512) < 1e-9);
assert.ok(Math.abs(decodedBase.hdop - 0.83) < 1e-9);
assert.equal(decodedBase.flags.positionValid, true);
assert.equal(decodedBase.surveyInSeconds, 75);
assert.throws(() => decodePayload(baseStatusSchema, new Uint8Array(31)), /exactly 32 bytes/);
// int32 at 1e-7 deg: one step is ~1.1 cm, far finer than float32's ~0.4 m.
assert.ok(Math.abs(decodePayload(baseStatusSchema, encodePayload(baseStatusSchema, { ...baseStatusValues, latitude: 47.11630001 })).latitude - 47.1163) < 1.5e-7);

// DRONE_GPS: offsets, and the identical bytes as an RF GPS message.
const droneGpsSchema = getSchemaById(USB_MESSAGE_TYPES.DRONE_GPS);
const droneGpsValues = {
  latitude: -33.8567844, longitude: 151.2152967, altitudeMsl: 58.25, heightAboveStart: -1.5,
  hdop: 0.6, correctionAgeMs: 450, fixQuality: GPS_FIX_QUALITY.RTK_INT, satsUsed: 14, satsInView: 21,
  flags: { fixValid: true, startHeightSet: true }, controlCount: 3, controlResult: 2, gpsTimeMs: 1234,
};
const droneGpsBytes = encodePayload(droneGpsSchema, droneGpsValues);
const gpsView = new DataView(droneGpsBytes.buffer, droneGpsBytes.byteOffset, droneGpsBytes.byteLength);
assert.equal(droneGpsBytes.length, 32);
assert.equal(gpsView.getInt32(0, true), -338567844);
assert.equal(gpsView.getInt32(4, true), 1512152967);
assert.equal(gpsView.getInt32(8, true), 58250);
assert.equal(gpsView.getInt32(12, true), -1500);
assert.equal(gpsView.getUint16(16, true), 60);
assert.equal(gpsView.getUint16(18, true), 450);
assert.equal(gpsView.getUint8(20), GPS_FIX_QUALITY.RTK_INT);
assert.equal(gpsView.getUint8(21), 14);
assert.equal(gpsView.getUint8(22), 21);
assert.equal(gpsView.getUint8(23), 0b11);
assert.equal(gpsView.getUint8(24), 3);
assert.equal(gpsView.getUint8(25), 2);
assert.equal(gpsView.getUint32(26, true), 1234);
assert.deepEqual(Array.from(droneGpsBytes.subarray(30)), [0, 0]);
const decodedGps = decodePayload(droneGpsSchema, droneGpsBytes);
assert.ok(Math.abs(decodedGps.heightAboveStart - (-1.5)) < 1e-9);
assert.equal(decodedGps.flags.startHeightSet, true);
assert.equal(decodedGps.controlCount, 3);
assert.deepEqual(Array.from(encodeRadioMessage(RADIO_MESSAGE_TYPES.GPS, droneGpsValues)), Array.from(droneGpsBytes));
assert.deepEqual(decodeRadioMessage(RADIO_MESSAGE_TYPES.GPS, droneGpsBytes), decodedGps);

// GPS_CONTROL: same 8 bytes on both links.
const gpsControlSchema = getSchemaById(USB_MESSAGE_TYPES.GPS_CONTROL);
const gpsControlBytes = encodePayload(gpsControlSchema, { action: GPS_CONTROL_ACTIONS.SET_START_HEIGHT });
assert.deepEqual(Array.from(gpsControlBytes), [1, 0, 0, 0, 0, 0, 0, 0]);
assert.deepEqual(
  Array.from(encodeRadioGpsControlEnvelope({ action: GPS_CONTROL_ACTIONS.SET_START_HEIGHT })),
  [1, 0, RADIO_MESSAGE_TYPES.GPS_CONTROL, ...gpsControlBytes],
);

// BASE_INDICATOR: 16-bit reasons field and offsets.
const indicatorSchema = getSchemaById(USB_MESSAGE_TYPES.BASE_INDICATOR);
const indicatorBytes = encodePayload(indicatorSchema, {
  droneMode: DRONE_STATES.MAN_FLIGHT,
  requestedMode: DRONE_STATES.AUTO_FLIGHT,
  severity: INDICATOR_SEVERITY.CRITICAL,
  reasons: { batteryLow: true, rssiCritical: true, estop: true },
  dashFlags: { controllerPresent: true, logging: true },
  sequence: 200,
});
assert.deepEqual(Array.from(indicatorBytes), [11, 12, 2, 0b01001001, 0, 0b11, 200, 0]);
const decodedIndicator = decodePayload(indicatorSchema, indicatorBytes);
assert.equal(decodedIndicator.reasons.rssiCritical, true);
assert.equal(decodedIndicator.reasons.rssiWeak, false);
assert.equal(decodedIndicator.reasons._raw, 0b01001001);
// A reason bit above 7 survives the 16-bit field.
const highBit = new Uint8Array([4, 4, 0, 0, 0x80, 0, 0, 0]);
assert.equal(decodePayload(indicatorSchema, highBit).reasons._reserved, 0x8000);
assert.equal(encodePayload(indicatorSchema, {})[0], INDICATOR_UNKNOWN_MODE);

// RSSI is a positive magnitude; placeholders -85 weak, -95 critical.
assert.equal(RSSI_WEAK_DBM, 85);
assert.equal(RSSI_CRITICAL_DBM, 95);
assert.equal(rssiLevel(0), null);
assert.equal(rssiLevel(undefined), null);
assert.equal(rssiLevel(60), 'ok');
assert.equal(rssiLevel(85), 'weak');
assert.equal(rssiLevel(95), 'critical');

// Warning summary: the worst reason sets the severity.
assert.deepEqual(summarizeWarnings({}).severity, INDICATOR_SEVERITY.OK);
assert.equal(summarizeWarnings({ batteryMillivolts: 16000, rssi: 60 }).severity, INDICATOR_SEVERITY.OK);
const lowBattery = summarizeWarnings({ batteryMillivolts: 14200 }); // ~33%
assert.equal(lowBattery.reasons.batteryLow, true);
assert.equal(lowBattery.reasons.batteryCritical, false);
assert.equal(lowBattery.severity, INDICATOR_SEVERITY.WARNING);
const criticalBattery = summarizeWarnings({ batteryMillivolts: 13300 }); // ~6%
assert.equal(criticalBattery.reasons.batteryLow, false);
assert.equal(criticalBattery.reasons.batteryCritical, true);
assert.equal(criticalBattery.severity, INDICATOR_SEVERITY.CRITICAL);
assert.equal(summarizeWarnings({ rssi: 90 }).severity, INDICATOR_SEVERITY.WARNING);
assert.equal(summarizeWarnings({ rssi: 90, telemetryStale: true }).severity, INDICATOR_SEVERITY.CRITICAL);
assert.equal(summarizeWarnings({ batteryMillivolts: 0 }).reasons.batteryCritical, false); // not reported

// RF size table: GPS is 32 bytes, everything else still 8.
assert.equal(radioMessageSize(RADIO_MESSAGE_TYPES.GPS), 32);
assert.equal(radioMessageSize(RADIO_MESSAGE_TYPES.STATUS0), 8);
assert.equal(radioMessageSize(200), null);
assert.ok(Object.values(RADIO_MESSAGE_SIZES).every((size) => size <= RADIO_MAX_MESSAGE_SIZE));

// Size-aware envelope: a 32-byte GPS message, with and without RSSI.
const gpsEnvelope = new Uint8Array([0, 5, RADIO_MESSAGE_TYPES.GPS, ...droneGpsBytes, 77]);
const decodedGpsEnvelope = decodePayload(radioPacketSchema, gpsEnvelope);
assert.equal(decodedGpsEnvelope.rssi, 77);
assert.equal(decodedGpsEnvelope.radioMessageTypeName, 'GPS');
assert.deepEqual(decodedGpsEnvelope.decodedMessage, decodedGps);
assert.equal(decodePayload(radioPacketSchema, gpsEnvelope.slice(0, 35)).rssi, null);
assert.throws(() => decodePayload(radioPacketSchema, gpsEnvelope.slice(0, 12)), /GPS requires 35 or 36 bytes/);
// It fits a USB frame, and the stream parser handles it.
const gpsFrame = buildPacket(9, USB_MESSAGE_TYPES.RADIO_PACKET, gpsEnvelope);
assert.equal(new PacketStreamParser().push(gpsFrame).length, 1);
// Outbound requests must match the table.
assert.throws(() => encodeRadioPacketEnvelope(RADIO_MESSAGE_TYPES.GPS, new Uint8Array(8)), /exactly 32 bytes/);
// An unknown RF type keeps the 8-byte rule at 11/12 bytes and is shown raw otherwise.
const unknownEight = decodePayload(radioPacketSchema, new Uint8Array([0, 1, 99, 1, 2, 3, 4, 5, 6, 7, 8, 40]));
assert.equal(unknownEight.rssi, 40);
assert.equal(unknownEight.radioPayload, '01 02 03 04 05 06 07 08');
const unknownLong = decodePayload(radioPacketSchema, new Uint8Array([0, 1, 99, ...new Uint8Array(20).fill(7)]));
assert.equal(unknownLong.rssi, null);
assert.equal(unknownLong.decodedMessage.raw.split(' ').length, 20);

assert.equal(formatFixQuality(GPS_FIX_QUALITY.RTK_INT), 'RTK fixed');
assert.equal(formatFixQuality(GPS_FIX_QUALITY.RTK_FLOAT), 'RTK float');
assert.equal(formatFixQuality(9), 'Unknown (9)');
assert.equal(formatRtkState(RTK_STATES.SURVEYING), 'Surveying in');
assert.equal(formatAgeMs(GPS_AGE_NEVER), 'Never');
assert.equal(formatAgeMs(450), '450 ms');
assert.equal(formatAgeMs(2500), '2.5 s');

console.log('Protocol framing and payload decoder tests passed');
