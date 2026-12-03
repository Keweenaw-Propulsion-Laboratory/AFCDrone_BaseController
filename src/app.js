import {
  USB_MESSAGE_TYPES,
  RADIO_MESSAGE_TYPES,
  RADIO_HANDSHAKE,
  PROTOCOL_VERSION,
  PACKET_NUMBER_OFFSET,
  CRC_SIZE,
  PACKET_SCHEMAS,
  CONFIG_KEYS,
  CONFIG_OPS,
  CONFIG_READ_ENTRY_MAX,
  CONFIG_SET_ENTRY_MAX,
  CONFIG_RESULTS,
  CONFIG_RESULT_LABELS,
  CONFIG_VERSION,
  getConfigKeyById,
  getSchemaById,
  getOutboundSchemas,
  decodePayload,
  encodePayload,
  buildPacket,
  bytesToHex,
  hexToBytes,
  formatFieldValue,
  DRONE_STATES,
  isFlightState,
  formatDroneState,
  REQUESTABLE_DRONE_STATES,
  ARMED_DRONE_STATES,
  isRequestableState,
  HEARTBEAT_INTERVAL_MS,
  WATCHDOG_TIMEOUT_MS,
  ESCALATION_DWELL_MS,
  BATTERY_LOW_PERCENT,
  BATTERY_CRITICAL_PERCENT,
  batteryPercent,
  formatVoltage,
  LOG_STATES,
  LOG_ACTIONS,
  LOG_MARK_LABEL_MAX,
  RADIO_LOG_MARK_LABEL_MAX,
  LOG_RESULTS,
  LOG_RESULT_LABELS,
  formatLogState,
  formatLogFileName,
  formatBytes,
  formatDuration,
  GPS_FIX_QUALITY,
  GPS_CONTROL_ACTIONS,
  GPS_CONTROL_RESULTS,
  GPS_CONTROL_RESULT_LABELS,
  GPS_AGE_NEVER,
  RTK_STATES,
  INDICATOR_SEVERITY,
  INDICATOR_REASONS,
  INDICATOR_UNKNOWN_MODE,
  formatFixQuality,
  formatRtkState,
  formatAgeMs,
  rssiLevel,
  summarizeWarnings,
} from './protocol.js';
import { SerialLink } from './serial-link.js';
import {
  encodeRadioCommandEnvelope,
  encodeRadioHeartbeatEnvelope,
  encodeRadioConfigEnvelope,
  encodeRadioLogControlEnvelope,
  encodeRadioGpsControlEnvelope,
  applyRadioStatusToTelemetry,
  applyRadioLogStatus,
  sendRadioConfigSequence,
  RADIO_CONFIG_REQUEST_TIMEOUT_MS,
  RADIO_CONFIG_MAX_ATTEMPTS,
} from './radio-relay.js';
// Dynamically imported in initializeOrientationView() - orientation-view.js
// itself pulls Three.js from a CDN, and a static top-level import would take
// the whole dashboard down on a CDN hiccup instead of just the 3D tab.

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const link = new SerialLink();
const state = {
  connected: false,
  bridgeConnected: false,
  currentPort: null,
  demoRunning: false,
  demoTimer: null,
  liveTimer: null,
  rxPackets: 0,
  txPackets: 0,
  badFrames: 0,
  packetTimes: [],
  lastTelemetryAt: null,
  lastTelemetry: null,
  chartWindowMs: 30_000,
  packetRows: [],
  configTouched: new Set(),
  // The server's shared copy of the drone's config values, by config key.
  configCache: new Map(),
  configCacheAt: null,
  configSyncedAt: null,
  // The drone's USB command handler currently falls through into its config
  // handler (a firmware bug - fixed upstream, but old firmware may still be
  // running), which can emit an unsolicited type-5 reply after a plain
  // COMMAND send. Only treat an inbound CONFIG response as real if a direct
  // (non-relay) config request is actually outstanding.
  pendingDirectConfigResponses: 0,
  // Guards against overlapping Read/Apply/Reset sequences (e.g. the
  // auto-config-read racing a manual click) - relay mode's sequential
  // per-key requests share one single-slot resolver, so two concurrent
  // sequences would cross-attribute replies to the wrong key.
  configSequenceBusy: false,
  // Auto-triggers one Config Read as soon as the first telemetry sample
  // after connecting tells us the vehicle isn't in FLIGHT. Reset on every
  // fresh connection so it fires again next time.
  autoConfigReadDone: false,
  // 'direct' = wired straight to the drone; 'relay' = through a dumb base
  // station. Resolved by the identify handshake on every fresh connection.
  linkMode: null,
  linkModeKnown: false,
  relayTelemetry: {},
  // LOG_STATUS0-2 from the radio, folded into the USB LOG_STATUS shape.
  relayLogStatus: {},
  pendingIdentifyResolve: null,
  pendingRadioConfigResolve: null,
  // The Drone::States asserted in every heartbeat. The firmware acts on this
  // byte only when it CHANGES, so it is never null: SAFE is what we assert
  // when we are not asking for anything. Released to SAFE on disconnect and
  // on link loss, so a reconnect can never silently re-arm the vehicle.
  requestedDroneState: DRONE_STATES.SAFE,
  // Non-null while the user has asked for a state the drone has not reported
  // back yet. The mode selector shows this instead of telemetry until the
  // drone confirms (or overrules) the change.
  pendingModeRequest: null,
  // Mirrors the server-assigned role. Exactly one client is the controller;
  // everyone else is a read-only viewer that never transmits.
  isController: false,
  controllerPresent: false,
  viewerCount: 0,
  // The last request mirrored to the server for handoffs (undefined = resend).
  lastAnnouncedRequest: undefined,
  // Handoff UI: a viewer's request awaiting approval, and an incoming one.
  controlWaiting: false,
  controlRequestIncoming: false,
  // Flight state awaiting the operator's Confirm in the in-page bar.
  confirmingMode: null,
  pendingModeRequestAt: null,
  // The last currentMode telemetry reported, kept separately from
  // lastTelemetry so drone-side changes can be detected as edges.
  lastReportedMode: null,
  // Last seen watchDog.tripped, so the alert fires on the latch rather than
  // on every packet that repeats it.
  lastWatchdogTripped: false,
  // Set once telemetry has gone stale and the request has been released to
  // SAFE, so the release happens once per outage rather than every tick.
  linkLossReleased: false,
  // The latest LOG_STATUS from the drone's SD logger, and when it arrived.
  lastLogStatus: null,
  lastLogStatusAt: null,
  // A Start/Stop Log request waiting for the LOG_STATUS that answers it,
  // recognised by a commandCount different from the one seen at send time.
  pendingLogCommand: null,
  // Last seen flags.cardRemoved, so the alert fires once when the card is pulled.
  lastLogCardRemoved: false,
  // The base station's own GPS/RTK status (BASE_STATUS), and the drone's GPS
  // record (DRONE_GPS over USB, or RF GPS through the relay).
  baseStatus: null,
  baseStatusAt: null,
  droneGps: null,
  droneGpsAt: null,
  // The base station's downlink RSSI magnitude from the RADIO_PACKET envelope.
  downlinkRssi: null,
  downlinkRssiAt: null,
  // BASE_INDICATOR bookkeeping: free-running sequence, the last content sent
  // (sequence excluded) and when, so it repeats at 4 Hz and goes out at once
  // on a change.
  indicatorSequence: 0,
  lastIndicatorKey: null,
  lastIndicatorSentAt: 0,
  // Set by an E-STOP so the LED signal shows it for a few seconds.
  estopAt: null,
  // A Set start height request waiting for the DRONE_GPS that answers it,
  // recognised by a controlCount different from the one seen at send time.
  pendingGpsControl: null,
  confirmingStartHeight: false,
  // Demo-only: the simulated GPS receivers.
  demoGps: null,
  // Demo-only: the simulated SD logger, which answers the Start/Stop buttons.
  demoLog: null,
  // Demo-only: the state the simulated vehicle is actually in.
  demoMode: DRONE_STATES.BOOT,
  demoBootDone: false,
  demoStartedAt: 0,
  // The request carried by the last heartbeat logged to the packet monitor;
  // undefined forces the next heartbeat to be logged.
  lastLoggedHeartbeatRequest: undefined,
  history: {
    loopTimeAvg: [],
    loopTimeMax: [],
    rssi: [],
  },
};

const telemetrySchema = getSchemaById(USB_MESSAGE_TYPES.TELEMETRY);
const commandSchema = getSchemaById(USB_MESSAGE_TYPES.COMMAND);
const configSchema = getSchemaById(USB_MESSAGE_TYPES.CONFIG);
const heartbeatSchema = getSchemaById(USB_MESSAGE_TYPES.HEARTBEAT);

const TELEMETRY_STALE_MS = 2000;
// LOG_STATUS arrives once a second, so a few missed ones means it has stopped.
const LOG_STATUS_STALE_MS = 3500;
const LOG_COMMAND_TIMEOUT_MS = 3000;
// The firmware's 1 kHz telemetry record rate fills the card at about 100 KB/s;
// below this much recording time left the panel turns amber, then red.
const LOG_REMAINING_WARNING_S = 30 * 60;
const LOG_REMAINING_CRITICAL_S = 5 * 60;
// How long an unacknowledged request waits before the chip says so rather
// than just "requesting". Comfortably past the firmware's escalation dwell,
// so a request that is merely waiting out the dwell doesn't look stuck.
const MODE_REQUEST_SLOW_MS = ESCALATION_DWELL_MS * 4;
// Demo-only: how long the simulated drone takes to honor a request, so the
// selector's pending state is visible without hardware.
const DEMO_MODE_ACK_DELAY_MS = 900;

// BASE_STATUS arrives at 2 Hz and DRONE_GPS at 5 Hz.
const BASE_STATUS_STALE_MS = 2000;
const DRONE_GPS_STALE_MS = 2000;
const DOWNLINK_RSSI_STALE_MS = 2000;
// BASE_INDICATOR repeats this often, and immediately whenever it changes.
// The base shows "no dashboard" after 2 s without one.
const INDICATOR_INTERVAL_MS = 250;
// How long the LED signal keeps the E-STOP reason after one is pulled.
const ESTOP_INDICATOR_HOLD_MS = 5000;
const GPS_CONTROL_TIMEOUT_MS = 3000;

const CHART_RETENTION_MS = 30 * 60 * 1000;
const CHART_MAX_POINTS_PER_PIXEL = 2;
const IDENTIFY_TIMEOUT_MS = 1500;
const IDENTIFY_MAX_ATTEMPTS = 3;

const MAP_ZOOM = 20;
const MAP_DEFAULT_CENTER = [47.1164, -88.5385];
const MAP_MAX_TRAIL_POINTS = 600;
let telemetryMap = null;
let mapTileLayer = null;
let mapPositionMarker = null;
let mapBaseMarker = null;
let mapTrailLayer = null;
let mapTrailCoordinates = [];
let lastMapPosition = null;
let mapTileError = false;

let orientationView = null;
let orientationModule = null;

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

// --- Out-of-focus alerts ---------------------------------------------------
// A toast is invisible in another tab or window, so safety-relevant events
// also flash the tab title, beep and (where the browser allows) raise a
// desktop notification. All of it is skipped while this tab has focus: the
// person looking at the page already sees the toast.
const BASE_TITLE = document.title;
let titleFlashTimer = null;
let audioContext = null;

function tabIsAttended() {
  return document.visibilityState === 'visible' && document.hasFocus();
}

function stopTitleFlash() {
  window.clearInterval(titleFlashTimer);
  titleFlashTimer = null;
  document.title = BASE_TITLE;
}

function beep(urgent) {
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume();
    const pulses = urgent ? 3 : 1;
    for (let i = 0; i < pulses; i += 1) {
      const start = audioContext.currentTime + i * 0.28;
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = 'square';
      osc.frequency.value = urgent ? 880 : 660;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain).connect(audioContext.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    }
  } catch {
    // Autoplay policy or no audio device: the visual alerts still work.
  }
}

function alertOutOfFocus(message, { urgent = false } = {}) {
  if (tabIsAttended()) return;

  window.clearInterval(titleFlashTimer);
  let on = false;
  titleFlashTimer = window.setInterval(() => {
    on = !on;
    document.title = on ? `${urgent ? '\u26A0 ' : '\u2022 '}${message}` : BASE_TITLE;
  }, 800);

  beep(urgent);
  try { navigator.vibrate?.(urgent ? [300, 100, 300] : 150); } catch { /* unsupported */ }

  // Notifications need a secure context (https or localhost) and a
  // permission granted earlier by a click, so this is best effort.
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const note = new Notification(BASE_TITLE, { body: message, tag: 'aere-alert', requireInteraction: urgent });
      note.onclick = () => { window.focus(); note.close(); };
    }
  } catch {
    // Not available here.
  }
}

// Audio and notification permission both need a user gesture, so ask on the
// first click anywhere rather than at load.
function primeAlerts() {
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume();
  } catch { /* no audio */ }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
  } catch { /* unsupported */ }
}

window.addEventListener('focus', stopTitleFlash);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.hasFocus()) stopTitleFlash(); });
window.addEventListener('pointerdown', primeAlerts, { once: true });

function showToast(message, tone = 'info') {
  const region = $('#toast-region');
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  toast.textContent = message;
  region.append(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));
  window.setTimeout(() => {
    toast.classList.remove('visible');
    window.setTimeout(() => toast.remove(), 180);
  }, 3500);
}

// Demo mode is purely local, so it never needs the controller seat.
function canTransmit() {
  return state.isController || state.demoRunning;
}

// Reflects the controller/viewer role in the header and locks everything that
// transmits. `inert` removes the Commands and Config panels from interaction
// without having to track each button.
function applyRole() {
  const viewer = !state.isController;
  document.body.classList.toggle('viewer', viewer && state.bridgeConnected);
  // Config and SD logging stay usable by viewers; only flight control is locked.
  for (const id of ['tab-commands']) {
    const panel = document.getElementById(id);
    if (panel) panel.inert = viewer && !state.demoRunning;
  }

  const chip = $('#role-chip');
  chip.hidden = !state.bridgeConnected;
  chip.dataset.tone = state.isController ? 'active' : state.controllerPresent ? 'warning' : '';
  setText('role-label', state.isController ? 'Controller' : 'Viewer');
  const others = state.viewerCount;
  setText('role-detail', state.isController
    ? `${others} viewer${others === 1 ? '' : 's'}`
    : state.controllerPresent ? '' : 'No one has control');
  $('#estop-all').addEventListener('click', emergencyStopAll);
  $('#role-detail').hidden = $('#role-detail').textContent === '';
  $('#role-take').hidden = state.isController;
  $('#role-release').hidden = !state.isController;
  $('#control-request').hidden = !(state.isController && state.controlRequestIncoming);
  $('#control-wait').hidden = !(!state.isController && state.controlWaiting);
  $('#role-take').disabled = state.controlWaiting;
  setConnectionStatus(state.connected);
  renderLogPanel();
}

const HANDOFF_REASON_TEXT = {
  handoff: 'The pilot approved the handoff.',
  override: 'Control was taken over (override).',
  released: 'The previous pilot released control.',
  disconnected: 'The previous pilot disconnected.',
  vacant: 'Nobody held control.',
};

function handleRoleChange({ controller, controllerPresent, viewers, reason, inheritedState }) {
  const hadControl = state.isController;
  state.isController = controller;
  state.controllerPresent = controllerPresent;
  state.viewerCount = viewers;
  state.lastAnnouncedRequest = undefined;

  if (hadControl && !controller) {
    // Stop asserting from this tab. The server has already flipped the seat,
    // and the successor keeps asserting the same request, so this tab's local
    // reset to SAFE never reaches the drone.
    hideModeConfirm();
    clearPendingModeRequest();
    state.requestedDroneState = DRONE_STATES.SAFE;
    state.lastLoggedHeartbeatRequest = undefined;
    state.controlRequestIncoming = false;
    const how = reason === 'override' ? 'Control was taken over by another client.' : 'Control was handed to another client.';
    showToast(`${how} This dashboard is now read-only.`, 'warning');
    alertOutOfFocus(`${how} You are now read-only.`);
    appendTerminal(`Lost control (${reason ?? 'unknown'}): now a read-only viewer`, 'system');
  } else if (!hadControl && controller) {
    state.controlWaiting = false;
    appendTerminal(`Took control of the vehicle link (${reason ?? 'unknown'})`, 'system');
    state.lastLoggedHeartbeatRequest = undefined;

    if (Number.isFinite(inheritedState)) {
      // Smooth handoff: keep asserting exactly what the previous pilot did.
      // The firmware only acts on a CHANGE, so this repeat is a keepalive and
      // the flight mode carries straight over. The identify handshake is
      // skipped too - it would blank the heartbeat for seconds - because the
      // link mode already arrived from the previous pilot's broadcast.
      state.requestedDroneState = inheritedState;
      const alreadyThere = inheritedState === state.lastReportedMode;
      state.pendingModeRequest = alreadyThere ? null : inheritedState;
      state.pendingModeRequestAt = alreadyThere ? null : performance.now();
      if (state.connected && !state.linkMode) runIdentifyHandshake();
      sendHeartbeat();
      showToast(`You have control - flight mode ${formatDroneState(inheritedState)} continues.`, 'success');
    } else {
      // Nobody was flying through this tab (vacant seat): start from SAFE and
      // verify the link ourselves.
      state.requestedDroneState = DRONE_STATES.SAFE;
      if (state.connected) runIdentifyHandshake();
      showToast('You have control.', 'success');
    }
  } else if (!controller && reason && HANDOFF_REASON_TEXT[reason]) {
    appendTerminal(`Control changed hands: ${HANDOFF_REASON_TEXT[reason]}`, 'system');
  }

  if (controller) state.controlWaiting = false;
  if (!controller) state.controlRequestIncoming = false;
  applyRole();
  updateModeRequestControl();
  renderModeStatus();
}

// E-STOP from any client (the pilot included); control never changes hands. The controller's tab
// carries out the stop (a viewer cannot transmit), asked via the server. The
// server also drops the controller's writes until that tab acknowledges, so
// the drone's watchdog backs the stop up even if the tab is frozen.
function emergencyStopAll() {
  if (state.demoRunning || !state.bridgeConnected) {
    performEmergencyStop();
    return;
  }
  // The pilot stops immediately and locally, then also tells the server so
  // every other client is notified (the echo is a harmless repeat).
  if (state.isController) performEmergencyStop();
  try {
    link.emergencyStop();
    if (!state.isController) showToast('E-STOP sent to the controller', 'error');
  } catch (error) {
    showToast(`E-STOP could not be sent: ${error.message}`, 'error');
  }
}

async function performEmergencyStop() {
  state.estopAt = performance.now();
  hideModeConfirm();
  clearPendingModeRequest();
  state.requestedDroneState = DRONE_STATES.SAFE;
  updateModeRequestControl();
  renderModeStatus();
  // Tell the server the controller is now asserting SAFE so it stops
  // dropping our writes, then send the SAFE heartbeat edge right away.
  link.ackEstop();
  await sendHeartbeat();
  try {
    await emergencyStop();
  } catch (error) {
    showToast(`Zero-speed command failed: ${error.message}`, 'error');
  }
  showToast('EMERGENCY STOP - requested Safe and zeroed the motors', 'error');
  appendTerminal('EMERGENCY STOP issued', 'system');
}

function setConnectionStatus(connected, label = null) {
  state.connected = connected;

  let displayLabel = label;
  if (!displayLabel) {
    if (state.demoRunning) displayLabel = 'Demo';
    else if (!state.bridgeConnected) displayLabel = 'Server Offline';
    else displayLabel = connected ? 'Connected' : 'Serial Disconnected';
  }

  const badge = $('#connection-badge');
  badge.innerHTML = `<span id="connection-dot" class="status-dot ${connected ? 'online' : ''}"></span>${escapeHtml(displayLabel)}`;
  badge.classList.toggle('connected', connected);

  const connectButton = $('#connect-button');
  connectButton.textContent = connected ? 'Disconnect' : 'Connect Serial';
  connectButton.disabled = !state.bridgeConnected || !state.isController || (!connected && !$('#serial-port').value);
  $('#refresh-ports').disabled = !state.bridgeConnected;

  setText('metric-connection', displayLabel);
  if (state.demoRunning) {
    setText('metric-connection-detail', 'Simulated source');
  } else if (!state.bridgeConnected) {
    setText('metric-connection-detail', 'No server bridge');
  } else if (connected) {
    setText('metric-connection-detail', `${state.currentPort || 'Server serial'} active`);
  } else {
    setText('metric-connection-detail', 'Server ready; no serial port open');
  }
  updateModeRequestControl();
}

function updateLinkModeDisplay() {
  const el = $('#link-mode-status');
  if (!el) return;

  if (state.linkMode === 'relay') {
    el.textContent = 'Link: Relay (base station)';
    el.className = 'link-mode-badge relay';
  } else if (state.linkMode === 'direct' && state.linkModeKnown) {
    el.textContent = 'Link: Direct (drone)';
    el.className = 'link-mode-badge direct';
  } else if (state.linkMode === 'direct') {
    el.textContent = 'Link: Unknown (assuming direct)';
    el.className = 'link-mode-badge unknown';
  } else {
    el.textContent = 'Link: Not connected';
    el.className = 'link-mode-badge';
    setText('metric-downlink-rssi', '--');
  }
}

function resetLinkMode() {
  state.linkMode = null;
  state.linkModeKnown = false;
  state.pendingIdentifyResolve = null;
  state.pendingRadioConfigResolve = null;
  state.relayTelemetry = {};
  state.relayLogStatus = {};
  // A different link may lead to a different drone; never show the old one's log.
  state.lastLogStatus = null;
  state.lastLogStatusAt = null;
  state.pendingLogCommand = null;
  state.lastLogCardRemoved = false;
  // A different link may lead to a different base station and drone.
  state.baseStatus = null;
  state.baseStatusAt = null;
  state.droneGps = null;
  state.droneGpsAt = null;
  state.downlinkRssi = null;
  state.downlinkRssiAt = null;
  state.lastIndicatorKey = null;
  state.pendingGpsControl = null;
  hideStartHeightConfirm();
  setTone('downlink-rssi-card', '');
  state.autoConfigReadDone = false;
  // Release to SAFE rather than to "no request": the firmware only acts on a
  // change, so the SAFE -> flight edge a reconnecting operator needs cannot
  // exist unless the dashboard goes back to SAFE first.
  state.requestedDroneState = DRONE_STATES.SAFE;
  state.pendingModeRequest = null;
  state.pendingModeRequestAt = null;
  state.lastReportedMode = null;
  state.lastWatchdogTripped = false;
  state.linkLossReleased = false;
  state.lastLoggedHeartbeatRequest = undefined;
  updateLinkModeDisplay();
  updateModeRequestControl();
  renderModeStatus();
  updateWatchdogStatus(null);
  updateFlightLockedControls();
}

// A relay connection can be saturated with STATUS0-6 telemetry (one every
// few ms under load), so a single identify query/reply is easy to lose in
// the noise within one timeout window - retry a few times before giving up.
async function attemptIdentifyQuery() {
  const replyPromise = new Promise((resolve) => {
    state.pendingIdentifyResolve = resolve;
  });

  try {
    await sendFrame(USB_MESSAGE_TYPES.RAW, new Uint8Array([RADIO_HANDSHAKE.IDENTIFY_QUERY]), null, 'Identify query');
  } catch {
    // Fall through to the timeout below; the device just won't answer.
  }

  const timeoutPromise = new Promise((resolve) => {
    window.setTimeout(() => resolve(null), IDENTIFY_TIMEOUT_MS);
  });

  const kind = await Promise.race([replyPromise, timeoutPromise]);
  state.pendingIdentifyResolve = null;
  return kind;
}

// Bumped on every call so a slow/superseded handshake attempt can tell it's
// no longer the latest one and avoid clobbering a newer result - the type is
// always re-verified fresh per connection, never reused from a prior one.
let identifyGeneration = 0;

async function runIdentifyHandshake() {
  const generation = ++identifyGeneration;
  state.linkMode = null;
  state.linkModeKnown = false;
  state.lastLoggedHeartbeatRequest = undefined;
  updateLinkModeDisplay();

  let kind = null;
  for (let attempt = 0; attempt < IDENTIFY_MAX_ATTEMPTS && kind === null; attempt += 1) {
    kind = await attemptIdentifyQuery();
  }
  if (generation !== identifyGeneration) return; // a newer handshake has already taken over

  state.relayTelemetry = {};

  if (kind === RADIO_HANDSHAKE.DEVICE_KIND_BASE_STATION_RELAY) {
    state.linkMode = 'relay';
    state.linkModeKnown = true;
  } else if (kind === RADIO_HANDSHAKE.DEVICE_KIND_DRONE_DIRECT) {
    state.linkMode = 'direct';
    state.linkModeKnown = true;
  } else {
    state.linkMode = 'direct';
    state.linkModeKnown = false;
    showToast('No identify response from the connected device — assuming direct connection', 'warning');
  }
  updateLinkModeDisplay();
  link.announceLinkMode(state.linkMode, state.linkModeKnown);
}

function setBridgeStatus(connected) {
  state.bridgeConnected = connected;
  if (!connected && state.isController) {
    hideModeConfirm();
    state.isController = false;
    state.requestedDroneState = DRONE_STATES.SAFE;
  }
  if (!connected) {
    state.controllerPresent = false;
    state.viewerCount = 0;
  }
  $('#server-warning').hidden = connected;
  if (!connected) {
    state.currentPort = null;
    setConnectionStatus(false, 'Server Offline');
  } else {
    setConnectionStatus(state.connected);
  }
  applyRole();
}

function renderSerialPorts(ports) {
  const select = $('#serial-port');
  const previous = state.currentPort || select.value;
  select.innerHTML = '';

  if (!ports.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'No serial ports found';
    select.append(option);
  } else {
    for (const port of ports) {
      const option = document.createElement('option');
      option.value = port.device;
      const description = port.description && port.description !== port.device ? ` - ${port.description}` : '';
      option.textContent = `${port.device}${description}`;
      select.append(option);
    }
    if (ports.some((port) => port.device === previous)) select.value = previous;
  }

  setConnectionStatus(state.connected);
}

function formatRuntime(seconds) {
  const value = Number(seconds) || 0;
  const h = Math.floor(value / 3600);
  const m = Math.floor((value % 3600) / 60);
  const s = Math.floor(value % 60);
  return [h, m, s].map((part) => String(part).padStart(2, '0')).join(':');
}

function formatAge(timestamp) {
  if (!timestamp) return 'Never';
  const seconds = Math.max(0, (performance.now() - timestamp) / 1000);
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms ago`;
  if (seconds < 60) return `${seconds.toFixed(1)} s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
}

function addHistory(key, value, timestamp = Date.now()) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return;

  const series = state.history[key];
  series.push({ timestamp, value: numericValue });

  const cutoff = timestamp - CHART_RETENTION_MS;
  let removeCount = 0;
  while (removeCount < series.length && series[removeCount].timestamp < cutoff) removeCount += 1;
  if (removeCount > 0) series.splice(0, removeCount);
}

function pointsInWindow(points, startTime, endTime) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timestamp < startTime) low = middle + 1;
    else high = middle;
  }

  let end = low;
  while (end < points.length && points[end].timestamp <= endTime) end += 1;
  return points.slice(low, end);
}

function downsampleMinMax(points, targetCount) {
  if (points.length <= targetCount || targetCount < 4) return points;

  const bucketCount = Math.max(1, Math.floor(targetCount / 2));
  const bucketSize = points.length / bucketCount;
  const sampled = [];

  for (let bucket = 0; bucket < bucketCount; bucket += 1) {
    const start = Math.floor(bucket * bucketSize);
    const end = Math.min(points.length, Math.floor((bucket + 1) * bucketSize));
    if (end <= start) continue;

    let minimum = points[start];
    let maximum = points[start];
    for (let index = start + 1; index < end; index += 1) {
      if (points[index].value < minimum.value) minimum = points[index];
      if (points[index].value > maximum.value) maximum = points[index];
    }

    if (minimum.timestamp <= maximum.timestamp) {
      sampled.push(minimum);
      if (maximum !== minimum) sampled.push(maximum);
    } else {
      sampled.push(maximum);
      if (maximum !== minimum) sampled.push(minimum);
    }
  }

  const lastPoint = points[points.length - 1];
  if (sampled[sampled.length - 1] !== lastPoint) sampled.push(lastPoint);
  return sampled;
}

function formatChartValue(value, unit = '') {
  if (!Number.isFinite(value)) return '--';
  const formatted = Math.abs(value) >= 100 || Number.isInteger(value)
    ? Math.round(value).toLocaleString()
    : value.toFixed(1);
  return unit ? `${formatted} ${unit}` : formatted;
}

function formatAxisTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatHoverTime(timestamp) {
  const date = new Date(timestamp);
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const milliseconds = String(date.getMilliseconds()).padStart(3, '0');
  const period = hours24 >= 12 ? 'PM' : 'AM';
  return `${hours12}:${minutes}:${seconds}.${milliseconds} ${period}`;
}

function drawTimeChart(canvas, seriesDefinitions, unit = '') {
  if (!canvas) return;

  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const styles = getComputedStyle(document.documentElement);
  const muted = styles.getPropertyValue('--muted').trim();
  const border = styles.getPropertyValue('--border').trim();
  const now = Date.now();
  const startTime = now - state.chartWindowMs;
  const plot = {
    left: 54,
    right: Math.max(64, rect.width - 10),
    top: 10,
    bottom: Math.max(34, rect.height - 28),
  };
  const plotWidth = Math.max(1, plot.right - plot.left);
  const plotHeight = Math.max(1, plot.bottom - plot.top);

  const series = seriesDefinitions.map((definition) => {
    const points = pointsInWindow(state.history[definition.key], startTime, now);
    return {
      ...definition,
      color: styles.getPropertyValue(definition.colorVariable).trim(),
      points,
      renderPoints: downsampleMinMax(points, Math.max(20, Math.floor(plotWidth * CHART_MAX_POINTS_PER_PIXEL))),
    };
  });
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  let valueCount = 0;
  for (const item of series) {
    for (const point of item.points) {
      minimum = Math.min(minimum, point.value);
      maximum = Math.max(maximum, point.value);
      valueCount += 1;
    }
  }

  ctx.font = '11px system-ui';
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';

  if (valueCount === 0) {
    ctx.fillStyle = muted;
    ctx.textAlign = 'left';
    ctx.fillText('Waiting for telemetry in the selected time span', plot.left, plot.top + 12);
    canvas._chartMeta = null;
    return;
  }
  if (maximum === minimum) {
    const padding = Math.max(1, Math.abs(maximum) * 0.05);
    minimum -= padding;
    maximum += padding;
  } else {
    const padding = (maximum - minimum) * 0.08;
    minimum -= padding;
    maximum += padding;
  }

  const yForValue = (value) => plot.bottom - ((value - minimum) / (maximum - minimum)) * plotHeight;
  const xForTime = (timestamp) => plot.left + ((timestamp - startTime) / state.chartWindowMs) * plotWidth;

  ctx.strokeStyle = border;
  ctx.fillStyle = muted;
  for (let tick = 0; tick <= 4; tick += 1) {
    const ratio = tick / 4;
    const y = plot.top + ratio * plotHeight;
    const value = maximum - ratio * (maximum - minimum);

    ctx.beginPath();
    ctx.moveTo(plot.left, y);
    ctx.lineTo(plot.right, y);
    ctx.stroke();

    ctx.textAlign = 'right';
    ctx.fillText(formatChartValue(value), plot.left - 7, y);
  }

  const xTickCount = rect.width < 480 ? 2 : 3;
  ctx.textBaseline = 'top';
  for (let tick = 0; tick < xTickCount; tick += 1) {
    const ratio = xTickCount === 1 ? 0 : tick / (xTickCount - 1);
    const x = plot.left + ratio * plotWidth;
    const timestamp = startTime + ratio * state.chartWindowMs;
    ctx.textAlign = tick === 0 ? 'left' : tick === xTickCount - 1 ? 'right' : 'center';
    ctx.fillText(formatAxisTime(timestamp), x, plot.bottom + 8);
  }

  ctx.textBaseline = 'middle';
  for (const item of series) {
    if (item.renderPoints.length === 0) continue;

    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    item.renderPoints.forEach((point, index) => {
      const x = xForTime(point.timestamp);
      const y = yForValue(point.value);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const latest = item.points[item.points.length - 1];
    if (latest) {
      ctx.beginPath();
      ctx.arc(xForTime(latest.timestamp), yForValue(latest.value), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  canvas._chartMeta = {
    startTime,
    endTime: now,
    plot,
    plotWidth,
    unit,
    series,
  };
}

function findNearestPoint(points, timestamp) {
  if (!points.length) return null;

  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }

  const candidate = points[low];
  const previous = low > 0 ? points[low - 1] : null;
  if (!previous) return candidate;
  return Math.abs(previous.timestamp - timestamp) <= Math.abs(candidate.timestamp - timestamp) ? previous : candidate;
}

function hideChartTooltip(canvas) {
  const wrapper = canvas.closest('.chart-wrap');
  if (!wrapper) return;
  const tooltip = $('.chart-tooltip', wrapper);
  const line = $('.chart-hover-line', wrapper);
  if (tooltip) tooltip.hidden = true;
  if (line) line.hidden = true;
}

function showChartTooltip(canvas, event) {
  const meta = canvas._chartMeta;
  const wrapper = canvas.closest('.chart-wrap');
  if (!meta || !wrapper) {
    hideChartTooltip(canvas);
    return;
  }

  const bounds = canvas.getBoundingClientRect();
  const pointerX = event.clientX - bounds.left;
  if (pointerX < meta.plot.left || pointerX > meta.plot.right) {
    hideChartTooltip(canvas);
    return;
  }

  const ratio = (pointerX - meta.plot.left) / meta.plotWidth;
  const targetTime = meta.startTime + ratio * (meta.endTime - meta.startTime);
  const samples = meta.series
    .map((series) => ({ series, point: findNearestPoint(series.points, targetTime) }))
    .filter((sample) => sample.point);

  if (!samples.length) {
    hideChartTooltip(canvas);
    return;
  }

  const referencePoint = samples.reduce((closest, sample) => {
    if (!closest) return sample.point;
    return Math.abs(sample.point.timestamp - targetTime) < Math.abs(closest.timestamp - targetTime)
      ? sample.point
      : closest;
  }, null);
  const lineX = meta.plot.left
    + ((referencePoint.timestamp - meta.startTime) / (meta.endTime - meta.startTime)) * meta.plotWidth;

  const tooltip = $('.chart-tooltip', wrapper);
  const line = $('.chart-hover-line', wrapper);
  tooltip.replaceChildren();

  const time = document.createElement('strong');
  time.className = 'chart-tooltip-time';
  time.textContent = formatHoverTime(referencePoint.timestamp);
  tooltip.append(time);

  for (const sample of samples) {
    const row = document.createElement('div');
    row.className = 'chart-tooltip-row';

    const label = document.createElement('span');
    label.className = 'chart-tooltip-label';
    const dot = document.createElement('span');
    dot.className = 'chart-tooltip-dot';
    dot.style.backgroundColor = sample.series.color;
    label.append(dot, document.createTextNode(sample.series.label));

    const value = document.createElement('span');
    value.className = 'chart-tooltip-value';
    value.textContent = formatChartValue(sample.point.value, meta.unit);
    row.append(label, value);
    tooltip.append(row);
  }

  line.hidden = false;
  line.style.left = `${lineX}px`;
  line.style.top = `${meta.plot.top}px`;
  line.style.height = `${meta.plot.bottom - meta.plot.top}px`;

  tooltip.hidden = false;
  let tooltipLeft = lineX + 12;
  const tooltipWidth = tooltip.offsetWidth;
  if (tooltipLeft + tooltipWidth > wrapper.clientWidth - 6) tooltipLeft = lineX - tooltipWidth - 12;
  tooltip.style.left = `${Math.max(6, tooltipLeft)}px`;
  tooltip.style.top = `${Math.max(6, meta.plot.top + 4)}px`;
}

function renderCharts() {
  drawTimeChart($('#loop-chart'), [
    { key: 'loopTimeAvg', label: 'Average', colorVariable: '--accent' },
    { key: 'loopTimeMax', label: 'Maximum', colorVariable: '--warning' },
  ], 'us');
  drawTimeChart($('#rssi-chart'), [
    { key: 'rssi', label: 'RSSI', colorVariable: '--accent' },
  ]);
}

function setMapStatus(message, tone = '') {
  const status = $('#map-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('has-fix', tone === 'success');
  status.classList.toggle('error', tone === 'error');
}

function isValidTelemetryPosition(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
}

function initializeMap() {
  const container = $('#telemetry-map');
  if (!container) return;

  if (!window.L) {
    setMapStatus('Map library failed to load. Check this client\'s internet connection.', 'error');
    return;
  }

  telemetryMap = window.L.map(container, {
    center: MAP_DEFAULT_CENTER,
    zoom: MAP_ZOOM,
    minZoom: 1,
    maxZoom: MAP_ZOOM,
    zoomControl: true,
    preferCanvas: true,
  });

  mapTileLayer = window.L.tileLayer(
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: '&copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      maxZoom: MAP_ZOOM,
      maxNativeZoom: 19,
    },
  ).addTo(telemetryMap);

  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#42b8ff';
  mapTrailLayer = window.L.polyline([], {
    color: accent,
    weight: 3,
    opacity: 0.85,
    interactive: false,
  }).addTo(telemetryMap);

  mapTileLayer.on('tileerror', () => {
    if (mapTileError) return;
    mapTileError = true;
    setMapStatus('Satellite imagery could not be loaded by this browser.', 'error');
  });

  telemetryMap.on('zoomend', () => setText('map-zoom', telemetryMap.getZoom()));
  setText('map-zoom', telemetryMap.getZoom());
  requestAnimationFrame(() => telemetryMap.invalidateSize({ pan: false }));
}

function setOrientationStatus(message, tone = '') {
  const status = $('#orientation-status');
  if (!status) return;
  if (message === null) {
    status.classList.add('hidden');
    return;
  }
  status.textContent = message;
  status.classList.remove('hidden');
  status.classList.toggle('error', tone === 'error');
}

async function initializeOrientationView() {
  const container = $('#orientation-canvas');
  if (!container) return;

  try {
    orientationModule = await import('./orientation-view.js');
  } catch {
    setOrientationStatus('3D library failed to load. Check this client\'s internet connection.', 'error');
    return;
  }

  orientationView = orientationModule.createOrientationView(container);
  orientationView.loadModel();
  setOrientationStatus('Loading 3D model...');

  const pollLoadStatus = () => {
    if (!orientationView) return;
    if (orientationView.state.loaded) {
      setOrientationStatus(null);
    } else if (orientationView.state.loadError) {
      setOrientationStatus(`Showing placeholder - model failed to load (${orientationView.state.loadError})`, 'error');
    } else if (orientationView.state.loading) {
      const percent = Math.round(orientationView.state.loadProgress * 100);
      setOrientationStatus(`Loading 3D model... ${percent}%`);
      window.setTimeout(pollLoadStatus, 200);
    }
  };
  window.setTimeout(pollLoadStatus, 200);
}

function cssColor(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

// Great-circle distance in metres. Used for the base-to-drone readout, which
// must work before the map (and Leaflet's own distance()) exists.
function distanceMeters(a, b) {
  const R = 6_371_008.8;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function droneGpsHasFix(gps) {
  return Boolean(gps?.flags?.fixValid)
    && gps.fixQuality !== GPS_FIX_QUALITY.NO_FIX
    && isValidTelemetryPosition(gps.latitude, gps.longitude);
}

function baseHasFix(base) {
  return Boolean(base?.flags?.positionValid) && isValidTelemetryPosition(base.latitude, base.longitude);
}

// Drone position comes only from DRONE_GPS (USB) / RF GPS (relay). The old
// TELEMETRY float lat/lon never carried a real fix and are now reserved.
function updateDroneMap(gps) {
  const latitude = Number(gps.latitude);
  const longitude = Number(gps.longitude);
  setText('map-latitude', Number.isFinite(latitude) ? latitude.toFixed(7) : '--');
  setText('map-longitude', Number.isFinite(longitude) ? longitude.toFixed(7) : '--');

  if (!droneGpsHasFix(gps)) {
    setMapStatus(lastMapPosition ? 'Drone GPS fix lost - showing the last fixed position' : 'Waiting for a drone GPS fix');
    return;
  }

  if (!telemetryMap) initializeMap();
  if (!telemetryMap) return;

  const position = window.L.latLng(latitude, longitude);
  if (!mapPositionMarker) {
    mapPositionMarker = window.L.circleMarker(position, {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: cssColor('--accent', '#42b8ff'),
      fillOpacity: 0.9,
      className: 'drone-position-marker',
    }).addTo(telemetryMap);
  } else {
    mapPositionMarker.setLatLng(position);
  }
  mapPositionMarker.bindTooltip(
    `Drone - ${escapeHtml(formatFixQuality(gps.fixQuality))}<br>${latitude.toFixed(7)}, ${longitude.toFixed(7)}`,
    { direction: 'top', offset: [0, -8] },
  );

  if (!lastMapPosition || telemetryMap.distance(lastMapPosition, position) >= 0.25) {
    mapTrailCoordinates.push(position);
    if (mapTrailCoordinates.length > MAP_MAX_TRAIL_POINTS) {
      mapTrailCoordinates.splice(0, mapTrailCoordinates.length - MAP_MAX_TRAIL_POINTS);
    }
    mapTrailLayer.setLatLngs(mapTrailCoordinates);
  }

  const firstFix = lastMapPosition === null;
  lastMapPosition = position;
  $('#map-recenter').disabled = false;

  if (firstFix || $('#map-follow').checked) {
    telemetryMap.setView(position, MAP_ZOOM, { animate: false });
  }

  setText('map-zoom', telemetryMap.getZoom());
  setMapStatus(
    mapTileError ? 'GPS position received; satellite imagery is unavailable.' : 'Tracking the drone GPS position',
    mapTileError ? 'error' : 'success',
  );
}

function updateBaseMarker(base) {
  if (!baseHasFix(base)) return;
  if (!telemetryMap) initializeMap();
  if (!telemetryMap) return;

  const position = window.L.latLng(base.latitude, base.longitude);
  if (!mapBaseMarker) {
    mapBaseMarker = window.L.circleMarker(position, {
      radius: 7,
      color: '#ffffff',
      weight: 2,
      fillColor: cssColor('--warning', '#ffbe55'),
      fillOpacity: 0.95,
      className: 'base-position-marker',
    }).addTo(telemetryMap);
  } else {
    mapBaseMarker.setLatLng(position);
  }
  mapBaseMarker.bindTooltip(
    `Base station - ${escapeHtml(formatRtkState(base.rtkState))}<br>${base.latitude.toFixed(7)}, ${base.longitude.toFixed(7)}`,
    { direction: 'top', offset: [0, -7] },
  );
  // Until the drone has a fix, the base is the best thing to look at.
  if (!lastMapPosition) {
    telemetryMap.setView(position, MAP_ZOOM, { animate: false });
    setText('map-zoom', telemetryMap.getZoom());
  }
}

// Fires once per connection, as soon as the first telemetry sample tells us
// whether the vehicle is flying - configuration reads (and especially writes)
// shouldn't happen in either flight state.
function maybeAutoReadConfig(currentMode) {
  if (!canTransmit() || state.autoConfigReadDone || currentMode === undefined || currentMode === null) return;
  state.autoConfigReadDone = true;

  if (isFlightState(currentMode)) {
    showToast(`Skipped automatic config read: vehicle is in ${formatDroneState(currentMode)}`, 'warning');
    return;
  }

  sendConfigRead();
}

function updateOrientationView(decoded) {
  const { qR, qI, qJ, qK, velX, velY, velZ, accelX, accelY, accelZ } = decoded;
  const hasQuaternion = [qR, qI, qJ, qK].every(Number.isFinite);
  const hasVelocity = [velX, velY, velZ].every(Number.isFinite);
  const hasAcceleration = [accelX, accelY, accelZ].every(Number.isFinite);

  if (hasQuaternion && orientationModule) {
    const euler = orientationModule.quaternionToEulerDegrees(qR, qI, qJ, qK);
    setText('orientation-roll', `${euler.roll.toFixed(1)}°`);
    setText('orientation-pitch', `${euler.pitch.toFixed(1)}°`);
    setText('orientation-yaw', `${euler.yaw.toFixed(1)}°`);
  }
  if (hasVelocity) {
    setText('orientation-velocity', `${Math.hypot(velX, velY, velZ).toFixed(2)} m/s`);
  }
  if (hasAcceleration) {
    setText('orientation-accel', `${Math.hypot(accelX, accelY, accelZ).toFixed(2)} m/s²`);
  }

  if (!orientationView) return;
  if (hasQuaternion) orientationView.updateOrientation(qR, qI, qJ, qK);
  if (hasVelocity) orientationView.updateVelocity(velX, velY, velZ);
  if (hasAcceleration) orientationView.updateAcceleration(accelX, accelY, accelZ);
}

function updateTelemetry(decoded) {
  state.lastTelemetry = decoded;
  state.lastTelemetryAt = performance.now();
  const chartTimestamp = Date.now();

  maybeAutoReadConfig(decoded.currentMode);
  applyReportedMode(decoded.currentMode);
  updateWatchdogStatus(decoded.watchDog);

  setText('metric-loop-avg', `${decoded.loopTimeAvg ?? '--'} us`);
  setText('metric-loop-max', `Max ${decoded.loopTimeMax ?? '--'} us`);
  // RSSI is a positive magnitude on every link (72 means -72 dBm).
  setText('metric-rssi', formatRssi(Number(decoded.rssi)));
  setTone('rssi-card', rssiTone(Number(decoded.rssi)));
  setText('metric-mode', formatDroneState(decoded.currentMode));
  setText('metric-runtime', formatRuntime(decoded.runTime));
  setText('metric-voltage', formatVoltage(Number(decoded.voltage)));
  updateBatteryStatus(Number(decoded.voltage));
  renderModeStatus();
  updateModeRequestControl();
  setText('metric-motors', `${decoded.motor1Set ?? '--'} / ${decoded.motor2Set ?? '--'}`);
  setText('metric-gimbal', `${decoded.gimbalPitch ?? '--'} / ${decoded.gimbalYaw ?? '--'}`);
  setText('loop-chart-latest-avg', formatChartValue(Number(decoded.loopTimeAvg), 'us'));
  setText('loop-chart-latest-max', formatChartValue(Number(decoded.loopTimeMax), 'us'));
  setText('rssi-chart-latest', formatChartValue(Number(decoded.rssi)));
  updateOrientationView(decoded);

  const telemetryTable = $('#telemetry-table-body');
  telemetryTable.innerHTML = '';
  for (const field of telemetrySchema.fields.filter((field) => !field.hidden)) {
    const row = document.createElement('tr');
    row.dataset.group = field.group;
    const displayValue = field.key === 'currentMode'
      ? formatDroneState(decoded[field.key])
      : formatFieldValue(field, decoded[field.key]);
    row.innerHTML = `
      <td>${escapeHtml(field.group)}</td>
      <td>${escapeHtml(field.label)}</td>
      <td class="value-cell">${escapeHtml(displayValue)}</td>
      <td>${escapeHtml(field.unit || '')}</td>
    `;
    telemetryTable.append(row);
  }

  addHistory('loopTimeAvg', decoded.loopTimeAvg, chartTimestamp);
  addHistory('loopTimeMax', decoded.loopTimeMax, chartTimestamp);
  addHistory('rssi', decoded.rssi, chartTimestamp);
  renderCharts();
}

function updatePacketRate() {
  const now = performance.now();
  state.packetTimes = state.packetTimes.filter((time) => now - time <= 1000);
  setText('metric-packet-rate', `${state.packetTimes.length} pkt/s`);
  setText('metric-rx', state.rxPackets);
  setText('metric-tx', state.txPackets);
  setText('metric-errors', state.badFrames);
  setText('last-telemetry-age', formatAge(state.lastTelemetryAt));

  const stale = !state.lastTelemetryAt || now - state.lastTelemetryAt > TELEMETRY_STALE_MS;
  for (const chip of [$('#header-battery'), $('#header-mode')]) {
    chip.classList.toggle('stale', stale);
    chip.title = stale ? `No telemetry for over ${TELEMETRY_STALE_MS / 1000} s` : '';
  }

  const live = state.connected || state.demoRunning;
  if (stale && live && state.lastTelemetryAt && !state.linkLossReleased) releaseRequestOnLinkLoss();
  if (!stale) state.linkLossReleased = false;
  // Keeps the "requested" detail line honest while a request sits
  // unacknowledged, which no telemetry sample would otherwise refresh.
  if (state.pendingModeRequest !== null) renderModeStatus();
  checkLogCommandTimeout();
  renderLogPanel();
  checkGpsControlTimeout();
  renderGpsPanel();
  renderIndicatorCard();
}

// MARK: SD log

function logStatusFresh() {
  return state.lastLogStatusAt !== null && performance.now() - state.lastLogStatusAt <= LOG_STATUS_STALE_MS;
}

function updateLogStatus(decoded) {
  state.lastLogStatus = decoded;
  state.lastLogStatusAt = performance.now();

  const cardRemoved = Boolean(decoded.flags?.cardRemoved);
  if (cardRemoved && !state.lastLogCardRemoved) {
    const buffering = decoded.state === LOG_STATES.CARD_OUT;
    showToast(buffering
      ? 'SD card lost contact - buffering in RAM. The log continues as soon as the card is back, in flight too.'
      : 'SD card removed from the drone. Reinsert it on the ground to log again.', 'error');
    appendTerminal(buffering
      ? 'SD card LOST: buffering in RAM (about 2.5 s) until the card is back'
      : 'SD card REMOVED', 'system');
  } else if (!cardRemoved && state.lastLogCardRemoved && decoded.state !== LOG_STATES.NO_CARD) {
    appendTerminal(`SD card back: log continues in ${formatLogFileName(decoded.fileIndex)}`, 'system');
  }
  state.lastLogCardRemoved = cardRemoved;

  const pending = state.pendingLogCommand;
  // Over the radio, commandCount arrives in LOG_STATUS2 only; until the first
  // one it is undefined, which must not read as "changed".
  if (pending && Number.isInteger(decoded.commandCount) && decoded.commandCount !== pending.commandCount) {
    state.pendingLogCommand = null;
    const verb = LOG_ACTION_VERBS[pending.action] ?? 'Command';
    const label = LOG_RESULT_LABELS[decoded.commandResult] ?? `Result ${decoded.commandResult}`;
    if (decoded.commandResult === LOG_RESULTS.OK && pending.action === LOG_ACTIONS.MARK) {
      const text = pending.label ? `Mark ${decoded.marks ?? ''} "${pending.label}"` : `Mark ${decoded.marks ?? ''}`;
      setText('log-command-status', `${text.replace(/\s+/g, ' ')} written at ${new Date().toLocaleTimeString()}`);
      appendTerminal(`SD log: ${text} written`, 'system');
      const input = $('#log-mark-label');
      if (input.value === pending.label) input.value = '';
    } else if (decoded.commandResult === LOG_RESULTS.OK) {
      setText('log-command-status', `${verb} accepted at ${new Date().toLocaleTimeString()}`);
      appendTerminal(`SD log ${verb.toLowerCase()} accepted`, 'system');
    } else {
      setText('log-command-status', `${verb} refused: ${label}`);
      showToast(`Log ${verb.toLowerCase()} refused: ${label}`, 'error');
      appendTerminal(`SD log ${verb.toLowerCase()} refused: ${label}`, 'system');
    }
  }
  renderLogPanel();
}

const LOG_ACTION_VERBS = {
  [LOG_ACTIONS.START]: 'Start',
  [LOG_ACTIONS.STOP]: 'Stop',
  [LOG_ACTIONS.MARK]: 'Mark',
};

function checkLogCommandTimeout() {
  const pending = state.pendingLogCommand;
  if (!pending || performance.now() - pending.sentAt < LOG_COMMAND_TIMEOUT_MS) return;
  state.pendingLogCommand = null;
  setText('log-command-status', 'No response from the drone');
  showToast('The drone did not answer the log command. Its firmware may predate SD logging.', 'error');
}

function setTone(id, tone) {
  const element = document.getElementById(id);
  if (element) element.dataset.tone = tone;
}

function renderLogPanel() {
  const panel = $('.log-panel');
  if (!panel) return;

  const relay = state.linkMode === 'relay';
  const fresh = logStatusFresh();
  const status = state.lastLogStatus;
  panel.classList.toggle('stale', Boolean(status) && !fresh);

  if (status && !fresh) {
    setText('log-subtitle', `No logger status for over ${LOG_STATUS_STALE_MS / 1000} s`);
  } else if (!status && state.connected) {
    setText('log-subtitle', 'Waiting for logger status (needs firmware with SD logging)');
  } else if (relay) {
    setText('log-subtitle', 'Over the radio relay - sizes to the nearest KB, time to the minute');
  } else {
    setText('log-subtitle', "Flight data recorded to the drone's SD card");
  }

  // Start/stop are blocked in flight, not merely when armed. Marks are never
  // blocked.
  const inFlight = isFlightState(state.lastReportedMode);
  const canCommand = (state.connected || state.demoRunning) && fresh && !state.pendingLogCommand;
  const startButton = $('#log-start');
  const stopButton = $('#log-stop');
  startButton.disabled = !canCommand || inFlight || status?.state !== LOG_STATES.IDLE;
  stopButton.disabled = !canCommand || inFlight
    || ![LOG_STATES.LOGGING, LOG_STATES.RECOVERING, LOG_STATES.CARD_OUT].includes(status?.state);
  const armedNote = inFlight ? 'Log start/stop is blocked while the vehicle is in flight. Marks still work.' : '';
  startButton.title = armedNote || 'Begin a new LOGnnn.BIN file';
  stopButton.title = armedNote || 'Flush the buffer, write the end marker and close the file';

  // Marks are cheap for the drone, so unlike start/stop they work in flight.
  const markInput = $('#log-mark-label');
  const markButton = $('#log-mark');
  // Marks go into the RAM buffer, so they still work while the card is out.
  const markable = [LOG_STATES.LOGGING, LOG_STATES.RECOVERING, LOG_STATES.CARD_OUT].includes(status?.state);
  const canMark = canCommand && markable;
  markButton.disabled = !canMark;
  markInput.disabled = !(state.connected || state.demoRunning) || !fresh || !markable;
  markInput.maxLength = relay ? RADIO_LOG_MARK_LABEL_MAX : LOG_MARK_LABEL_MAX;
  markInput.placeholder = relay ? `Mark label (${RADIO_LOG_MARK_LABEL_MAX} chars)` : 'Mark label (optional)';
  markButton.title = 'Write a named marker into the log at this moment';

  renderLogHeaderChip(status, fresh);

  if (!status) {
    setText('log-state', '--');
    setText('log-state-detail', 'No status received');
    for (const id of ['log-file-size', 'log-file-name', 'log-free', 'log-capacity', 'log-remaining', 'log-rate', 'log-dropped', 'log-health-detail']) {
      setText(id, '--');
    }
    for (const id of ['log-state-card', 'log-remaining-card', 'log-health-card']) setTone(id, '');
    return;
  }

  const flags = status.flags ?? {};
  const cardOut = status.state === LOG_STATES.CARD_OUT;
  const noCard = status.state === LOG_STATES.NO_CARD || cardOut;

  setText('log-state', formatLogState(status.state));
  let stateDetail = '';
  let stateTone = '';
  if (cardOut) {
    stateDetail = status.dropped > 0
      ? 'Buffer full, records being dropped until the card is back'
      : 'Buffering in RAM - continues as soon as the card is back';
    stateTone = 'danger';
  } else if (noCard && flags.cardRemoved) {
    setText('log-state', 'Card removed');
    stateDetail = 'Pulled while mounted - reinsert on the ground';
    stateTone = 'danger';
  } else if (noCard && flags.cardUnmountable) {
    stateDetail = 'Card will not mount - format it exFAT';
    stateTone = 'danger';
  } else if (noCard) {
    stateDetail = 'Insert a card while the drone is on the ground';
    stateTone = 'warning';
  } else if (status.state === LOG_STATES.RECOVERING) {
    stateDetail = 'Card write failed; still buffering and retrying';
    stateTone = 'danger';
  } else if (status.state === LOG_STATES.LOGGING) {
    stateDetail = flags.slowFilesystem ? 'Recording - FAT32 card, exFAT stalls less' : 'Recording';
    stateTone = 'ok';
  } else {
    stateDetail = 'Card mounted; not recording';
    stateTone = 'warning';
  }
  setText('log-state-detail', stateDetail);
  setTone('log-state-card', stateTone);

  if (flags.haveFile) {
    setText('log-file-size', formatBytes(status.fileBytes));
    setText('log-file-name', `${formatLogFileName(status.fileIndex)}${flags.fileOpen ? '' : ' (closed)'}`);
  } else {
    setText('log-file-size', '--');
    setText('log-file-name', 'No file this session');
  }

  if (noCard) {
    setText('log-free', '--');
    setText('log-capacity', flags.cardRemoved ? 'Card removed' : 'No card');
    setText('log-remaining', '--');
    setText('log-rate', '--');
    setTone('log-remaining-card', '');
  } else {
    const freeBytes = status.freeKiB * 1024;
    const cardBytes = status.cardKiB * 1024;
    setText('log-free', formatBytes(freeBytes));
    const recycled = status.filesRecycled > 0
      ? ` - ${status.filesRecycled} old log${status.filesRecycled === 1 ? '' : 's'} overwritten`
      : '';
    setText('log-capacity', cardBytes > 0
      ? `${Math.min(100, Math.round((freeBytes / cardBytes) * 100))}% of ${formatBytes(cardBytes)}${recycled}`
      : '--');
    setText('log-remaining', formatDuration(status.secondsRemaining));
    let rateText = 'Estimated; not recording now';
    if (status.bytesPerSec === undefined) rateText = 'Before the oldest log is overwritten';
    else if (status.bytesPerSec > 0) rateText = `At ${formatBytes(status.bytesPerSec)}/s, then overwrites oldest`;
    setText('log-rate', rateText);
    let remainingTone = 'ok';
    if (status.secondsRemaining <= LOG_REMAINING_CRITICAL_S) remainingTone = 'danger';
    else if (status.secondsRemaining <= LOG_REMAINING_WARNING_S) remainingTone = 'warning';
    setTone('log-remaining-card', remainingTone);
  }

  setText('log-dropped', `${status.dropped} dropped`);
  const marks = status.marks > 0 ? ` - ${status.marks} mark${status.marks === 1 ? '' : 's'} since boot` : '';
  setText('log-health-detail', `${status.writeErrors} write errors - buffer peak ${status.bufferPeakPct}%${marks}`);
  let healthTone = 'ok';
  if (status.writeErrors > 0 || status.bufferPeakPct >= 90) healthTone = 'danger';
  else if (status.dropped > 0 || status.bufferPeakPct >= 50) healthTone = 'warning';
  setTone('log-health-card', noCard && !cardOut ? '' : healthTone);
}

function renderLogHeaderChip(status, fresh) {
  const chip = $('#header-log');
  if (!chip) return;
  chip.classList.toggle('stale', Boolean(status) && !fresh);

  if (!status) {
    setText('header-log-state', '--');
    setText('header-log-detail', 'No status');
    chip.dataset.tone = '';
    chip.title = 'No logger status received';
    return;
  }

  const flags = status.flags ?? {};
  let text = formatLogState(status.state);
  let detail = '';
  let tone = '';
  switch (status.state) {
    case LOG_STATES.LOGGING:
      text = 'REC';
      detail = `${formatDuration(status.secondsRemaining)} left`;
      tone = 'ok';
      break;
    case LOG_STATES.IDLE:
      detail = 'Not recording';
      tone = 'warning';
      break;
    case LOG_STATES.RECOVERING:
      detail = 'Card error';
      tone = 'danger';
      break;
    case LOG_STATES.CARD_OUT:
      text = 'Removed';
      detail = 'Buffering - reinsert card';
      tone = 'danger';
      break;
    default:
      text = flags.cardRemoved ? 'Removed' : formatLogState(status.state);
      detail = flags.cardUnmountable ? 'Format card' : flags.cardRemoved ? 'Reinsert card' : 'Insert card';
      tone = 'danger';
      break;
  }
  setText('header-log-state', text);
  setText('header-log-detail', detail);
  chip.dataset.tone = tone;
  chip.title = fresh ? 'SD card flight log - details on the Dashboard tab' : `No logger status for over ${LOG_STATUS_STALE_MS / 1000} s`;
}

async function sendLogControl(action, label = '') {
  const status = state.lastLogStatus;
  if (!status || state.pendingLogCommand) return;
  try {
    const relay = state.linkMode === 'relay';
    const values = { action, label: label.slice(0, relay ? RADIO_LOG_MARK_LABEL_MAX : LOG_MARK_LABEL_MAX) };
    const name = `Log ${LOG_ACTION_VERBS[action]}`;
    if (relay) {
      await sendFrame(USB_MESSAGE_TYPES.RADIO_PACKET, encodeRadioLogControlEnvelope(values), values, `Radio ${name}`);
    } else {
      const schema = getSchemaById(USB_MESSAGE_TYPES.LOG_CONTROL);
      await sendFrame(schema.id, encodePayload(schema, values), values, name);
    }
    state.pendingLogCommand = {
      action,
      label: values.label,
      commandCount: status.commandCount,
      sentAt: performance.now(),
    };
    if (state.demoRunning && !state.connected) applyDemoLogControl(action);
    setText('log-command-status', { [LOG_ACTIONS.START]: 'Starting...', [LOG_ACTIONS.STOP]: 'Stopping...', [LOG_ACTIONS.MARK]: 'Marking...' }[action]);
  } catch (error) {
    showToast(error.message, 'error');
    setText('log-command-status', error.message);
  }
  renderLogPanel();
}

// MARK: GPS, RTK and the base station's status LED

const RSSI_TONES = { ok: 'ok', weak: 'warning', critical: 'danger' };

function rssiTone(magnitude) {
  return RSSI_TONES[rssiLevel(magnitude)] ?? '';
}

function formatRssi(magnitude) {
  return Number.isFinite(magnitude) && magnitude > 0 ? `-${magnitude} dBm` : '--';
}

function isFresh(at, staleMs) {
  return at !== null && performance.now() - at <= staleMs;
}

function formatMeters(meters, digits = 2) {
  if (!Number.isFinite(meters)) return '--';
  if (Math.abs(meters) >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${meters.toFixed(digits)} m`;
}

// RTK fixed is the goal; float and plain fixes work but are not RTK grade.
function fixQualityTone(quality) {
  if (quality === GPS_FIX_QUALITY.RTK_INT) return 'ok';
  if (quality === GPS_FIX_QUALITY.RTK_FLOAT) return 'active';
  if (quality === GPS_FIX_QUALITY.NO_FIX) return 'danger';
  if (Number.isFinite(quality)) return 'warning';
  return '';
}

function satsText(record) {
  const hdop = Number.isFinite(record.hdop) ? ` - HDOP ${record.hdop.toFixed(2)}` : '';
  return `${record.satsUsed ?? '--'} used / ${record.satsInView ?? '--'} in view${hdop}`;
}

function updateBaseStatus(decoded) {
  const first = state.baseStatusAt === null;
  state.baseStatus = decoded;
  state.baseStatusAt = performance.now();
  if (first) appendTerminal('Base station GPS status received - status LED signals enabled', 'system');
  updateBaseMarker(decoded);
  renderGpsPanel();
}

function updateDroneGps(decoded) {
  state.droneGps = decoded;
  state.droneGpsAt = performance.now();
  updateDroneMap(decoded);

  const pending = state.pendingGpsControl;
  if (pending && Number.isInteger(decoded.controlCount) && decoded.controlCount !== pending.controlCount) {
    state.pendingGpsControl = null;
    const label = GPS_CONTROL_RESULT_LABELS[decoded.controlResult] ?? `Result ${decoded.controlResult}`;
    if (decoded.controlResult === GPS_CONTROL_RESULTS.OK) {
      setText('gps-command-status', `Start height set at ${new Date().toLocaleTimeString()}`);
      appendTerminal(`GPS start height set (MSL ${formatMeters(decoded.altitudeMsl)})`, 'system');
    } else {
      setText('gps-command-status', `Start height refused: ${label}`);
      showToast(`Start height refused: ${label}`, 'error');
      appendTerminal(`GPS start height refused: ${label}`, 'system');
    }
  }
  renderGpsPanel();
}

function checkGpsControlTimeout() {
  const pending = state.pendingGpsControl;
  if (!pending || performance.now() - pending.sentAt < GPS_CONTROL_TIMEOUT_MS) return;
  state.pendingGpsControl = null;
  setText('gps-command-status', 'No response from the drone');
  showToast('The drone did not answer the start-height request. Its firmware may predate GPS support.', 'error');
}

function renderGpsPanel() {
  const panel = $('.gps-panel');
  if (!panel) return;

  const gps = state.droneGps;
  const gpsFresh = isFresh(state.droneGpsAt, DRONE_GPS_STALE_MS);
  const base = state.baseStatus;
  const baseFresh = isFresh(state.baseStatusAt, BASE_STATUS_STALE_MS);
  panel.classList.toggle('stale', (Boolean(gps) && !gpsFresh) || (Boolean(base) && !baseFresh));

  // Drone side.
  if (!gps) {
    setText('drone-fix', '--');
    setText('drone-fix-detail', state.connected || state.demoRunning ? 'Waiting for drone GPS (needs GPS firmware)' : 'No drone GPS');
    setText('drone-correction-age', '--');
    setText('drone-correction-detail', 'Time since the last RTK correction');
    setText('drone-height', '--');
    setText('drone-height-detail', '--');
    for (const id of ['drone-fix-card', 'drone-correction-card', 'drone-height-card']) setTone(id, '');
  } else {
    setText('drone-fix', formatFixQuality(gps.fixQuality));
    setText('drone-fix-detail', gpsFresh ? satsText(gps) : `No drone GPS for over ${DRONE_GPS_STALE_MS / 1000} s`);
    setTone('drone-fix-card', gps.flags?.fixValid ? fixQualityTone(gps.fixQuality) : 'danger');

    setText('drone-correction-age', formatAgeMs(gps.correctionAgeMs));
    let correctionTone = 'ok';
    if (gps.correctionAgeMs >= GPS_AGE_NEVER) correctionTone = 'danger';
    else if (gps.correctionAgeMs > 5000) correctionTone = 'danger';
    else if (gps.correctionAgeMs > 2000) correctionTone = 'warning';
    setTone('drone-correction-card', correctionTone);
    setText('drone-correction-detail', gps.correctionAgeMs >= GPS_AGE_NEVER
      ? 'No RTK correction received yet'
      : 'Since the last RTK correction from the base');

    const startSet = Boolean(gps.flags?.startHeightSet);
    setText('drone-height', startSet ? formatMeters(gps.heightAboveStart) : 'Not set');
    setText('drone-height-detail', `MSL ${formatMeters(gps.altitudeMsl)}`);
    setTone('drone-height-card', startSet ? '' : 'warning');
  }

  // Base side.
  if (!base) {
    setText('base-fix', '--');
    setText('base-fix-detail', state.linkMode === 'relay' ? 'Waiting for base status (needs GPS base firmware)' : 'Base station not connected');
    setText('base-rtk', '--');
    setText('base-rtk-detail', '--');
    setText('base-distance', '--');
    setText('base-link-detail', '--');
    for (const id of ['base-fix-card', 'base-rtk-card', 'base-link-card']) setTone(id, '');
  } else {
    const flags = base.flags ?? {};
    setText('base-fix', flags.gnssPresent === false ? 'No GNSS' : formatFixQuality(base.fixQuality));
    const position = baseHasFix(base) ? ` - MSL ${formatMeters(base.altitudeMsl)}` : '';
    setText('base-fix-detail', baseFresh ? `${satsText(base)}${position}` : `No base status for over ${BASE_STATUS_STALE_MS / 1000} s`);
    // The base is the RTK reference, so it never has an RTK fix itself: any
    // valid fix is good.
    const baseFixBad = flags.gnssPresent === false || base.fixQuality === GPS_FIX_QUALITY.NO_FIX || !flags.positionValid;
    setTone('base-fix-card', baseFixBad ? 'danger' : 'ok');

    setText('base-rtk', formatRtkState(base.rtkState));
    let rtkDetail = '';
    let rtkTone = '';
    if (base.rtkState === RTK_STATES.SURVEYING) {
      rtkDetail = `Survey-in ${formatDuration(base.surveyInSeconds)}`;
      rtkTone = 'active';
    } else if (base.rtkState === RTK_STATES.BROADCASTING) {
      rtkDetail = `${base.correctionBytesPerSec} B/s - last sent ${formatAgeMs(base.correctionAgeMs)} ago`;
      rtkTone = base.correctionAgeMs > 2000 ? 'warning' : 'ok';
    } else if (base.rtkState === RTK_STATES.SURVEY_FAILED) {
      rtkDetail = `Survey-in failed after ${formatDuration(base.surveyInSeconds)}`;
      rtkTone = 'danger';
    } else {
      rtkDetail = 'No corrections going to the drone';
      rtkTone = 'warning';
    }
    setText('base-rtk-detail', rtkDetail);
    setTone('base-rtk-card', rtkTone);

    const distance = gps && droneGpsHasFix(gps) && baseHasFix(base) ? distanceMeters(base, gps) : null;
    setText('base-distance', distance === null ? '--' : formatMeters(distance, 1));
    setText('base-link-detail', base.droneRxAgeMs >= GPS_AGE_NEVER
      ? 'No packet from the drone yet'
      : `Last drone packet ${formatAgeMs(base.droneRxAgeMs)} ago`);
    setTone('base-link-card', base.droneRxAgeMs > 1000 ? 'warning' : '');
  }
  setText('map-base-distance', $('#base-distance')?.textContent ?? '--');

  // Start height: blocked in flight, needs a current GPS record, one at a time.
  const button = $('#gps-set-start');
  const inFlight = isFlightState(state.lastReportedMode);
  const live = state.connected || state.demoRunning;
  button.disabled = !live || !gpsFresh || inFlight || Boolean(state.pendingGpsControl) || state.confirmingStartHeight;
  button.title = inFlight
    ? 'The start height cannot be reset while the vehicle is in flight'
    : 'Store the drone\'s current MSL altitude as height zero';
  if (inFlight && state.confirmingStartHeight) hideStartHeightConfirm();

  renderGpsHeaderChip(gps, gpsFresh);
}

function renderGpsHeaderChip(gps, fresh) {
  const chip = $('#header-gps');
  if (!chip) return;
  chip.classList.toggle('stale', Boolean(gps) && !fresh);
  if (!gps) {
    setText('header-gps-state', '--');
    setText('header-gps-detail', 'No GPS');
    chip.dataset.tone = '';
    chip.title = 'No drone GPS received';
    return;
  }
  setText('header-gps-state', formatFixQuality(gps.fixQuality));
  setText('header-gps-detail', gps.correctionAgeMs >= GPS_AGE_NEVER ? 'No corrections' : `Corr ${formatAgeMs(gps.correctionAgeMs)}`);
  chip.dataset.tone = gps.flags?.fixValid ? fixQualityTone(gps.fixQuality) : 'danger';
  chip.title = fresh ? 'Drone GPS - details on the Dashboard tab' : `No drone GPS for over ${DRONE_GPS_STALE_MS / 1000} s`;
}

// In-page confirmation, never window.confirm: a native dialog would freeze
// the heartbeat timer and trip the drone's watchdog.
function showStartHeightConfirm() {
  state.confirmingStartHeight = true;
  $('#gps-confirm').hidden = false;
  renderGpsPanel();
}

function hideStartHeightConfirm() {
  state.confirmingStartHeight = false;
  $('#gps-confirm').hidden = true;
}

async function sendStartHeightReset() {
  hideStartHeightConfirm();
  const gps = state.droneGps;
  if (!gps || state.pendingGpsControl) return;
  if (isFlightState(state.lastReportedMode)) {
    showToast('The start height cannot be reset while the vehicle is in flight', 'warning');
    renderGpsPanel();
    return;
  }
  try {
    const values = { action: GPS_CONTROL_ACTIONS.SET_START_HEIGHT };
    if (state.linkMode === 'relay') {
      await sendFrame(USB_MESSAGE_TYPES.RADIO_PACKET, encodeRadioGpsControlEnvelope(values), values, 'Radio GPS Control');
    } else {
      const schema = getSchemaById(USB_MESSAGE_TYPES.GPS_CONTROL);
      await sendFrame(schema.id, encodePayload(schema, values), values, 'GPS Control');
    }
    state.pendingGpsControl = { controlCount: gps.controlCount, sentAt: performance.now() };
    setText('gps-command-status', 'Setting start height...');
    if (state.demoRunning && !state.connected) applyDemoGpsControl();
  } catch (error) {
    showToast(error.message, 'error');
    setText('gps-command-status', error.message);
  }
  renderGpsPanel();
}

// The worst RSSI currently known: the drone's uplink reading and, in relay
// mode, the base station's downlink reading. Magnitudes, so larger is worse.
function worstRssi() {
  const readings = [];
  const telemetryFresh = isFresh(state.lastTelemetryAt, TELEMETRY_STALE_MS);
  if (telemetryFresh && Number(state.lastTelemetry?.rssi) > 0) readings.push(Number(state.lastTelemetry.rssi));
  if (isFresh(state.downlinkRssiAt, DOWNLINK_RSSI_STALE_MS) && state.downlinkRssi > 0) readings.push(state.downlinkRssi);
  return readings.length ? Math.max(...readings) : null;
}

// What the dashboard would tell the base station's LED right now.
function currentIndicator() {
  const telemetryFresh = isFresh(state.lastTelemetryAt, TELEMETRY_STALE_MS);
  const logStatus = state.lastLogStatus;
  const summary = summarizeWarnings({
    batteryMillivolts: telemetryFresh ? Number(state.lastTelemetry?.voltage) : null,
    rssi: worstRssi(),
    // No telemetry at all counts too: the drone link is not up.
    telemetryStale: !telemetryFresh,
    watchdogTripped: state.lastWatchdogTripped,
    estop: state.estopAt !== null && performance.now() - state.estopAt <= ESTOP_INDICATOR_HOLD_MS,
  });
  return {
    droneMode: telemetryFresh && Number.isFinite(state.lastReportedMode) ? state.lastReportedMode : INDICATOR_UNKNOWN_MODE,
    requestedMode: state.requestedDroneState,
    severity: summary.severity,
    reasons: summary.reasons,
    dashFlags: {
      controllerPresent: true,
      logging: logStatusFresh() && logStatus?.state === LOG_STATES.LOGGING,
    },
  };
}

// Only the controller sends it, only to a base station that has announced
// itself with a BASE_STATUS (so an older relay never sees an unknown type).
function indicatorWillSend() {
  return link.isController && state.connected && state.linkMode === 'relay' && state.baseStatusAt !== null;
}

function sendIndicator() {
  if (!indicatorWillSend()) return;
  const indicator = currentIndicator();
  const key = JSON.stringify(indicator);
  const now = performance.now();
  if (key === state.lastIndicatorKey && now - state.lastIndicatorSentAt < INDICATOR_INTERVAL_MS) return;

  state.lastIndicatorKey = key;
  state.lastIndicatorSentAt = now;
  state.indicatorSequence = (state.indicatorSequence + 1) & 0xff;
  const schema = getSchemaById(USB_MESSAGE_TYPES.BASE_INDICATOR);
  const payload = encodePayload(schema, { ...indicator, sequence: state.indicatorSequence });
  // The server echoes it to the packet monitors only when its content changes.
  link.send(schema.id, payload).catch(() => { /* link dropped; status resets state */ });
}

const SEVERITY_LABELS = {
  [INDICATOR_SEVERITY.OK]: 'OK',
  [INDICATOR_SEVERITY.WARNING]: 'Warning',
  [INDICATOR_SEVERITY.CRITICAL]: 'Critical',
};
const SEVERITY_TONES = {
  [INDICATOR_SEVERITY.OK]: 'ok',
  [INDICATOR_SEVERITY.WARNING]: 'warning',
  [INDICATOR_SEVERITY.CRITICAL]: 'danger',
};

// Shows every client what the base station's LED is being told, whether or
// not this tab is the one sending it.
function renderIndicatorCard() {
  if (!$('#led-signal')) return;
  const live = state.connected || state.demoRunning;
  if (!live) {
    setText('led-signal', '--');
    setText('led-signal-detail', 'Not connected');
    setTone('led-signal-card', '');
    return;
  }
  const indicator = currentIndicator();
  const active = INDICATOR_REASONS.filter((reason) => indicator.reasons[reason.key]).map((reason) => reason.label);
  setText('led-signal', SEVERITY_LABELS[indicator.severity]);
  let route;
  if (indicatorWillSend()) route = 'Sent to the base station';
  else if (state.linkMode !== 'relay') route = 'Not sent - no base station on this link';
  else if (state.baseStatusAt === null) route = 'Not sent - base has not reported GPS status';
  else route = 'Sent by the controller';
  setText('led-signal-detail', active.length ? `${active.join(', ')} - ${route}` : route);
  setTone('led-signal-card', SEVERITY_TONES[indicator.severity]);
}

// The drone latches TRIPPED rather than reporting the SAFE transition alone,
// precisely so the event survives the outage that caused it - over the radio
// nothing arrives while the link is down, so the currentMode change and the
// drone's own DEBUG_TEXT are already history by the time packets resume.
// Alert on the latch.
function updateWatchdogStatus(watchDog) {
  const stat = $('#telemetry-watchdog');
  if (!stat) return;

  if (!watchDog) {
    setText('metric-watchdog', '--');
    stat.title = 'No telemetry';
    stat.dataset.tone = '';
    return;
  }

  const tripped = Boolean(watchDog.tripped);
  const fed = Boolean(watchDog.fed);
  setText('metric-watchdog', tripped ? 'Tripped' : fed ? 'Fed' : 'Starved');
  stat.title = tripped
    ? 'The watchdog expired while movement was allowed. Latched until the mode request is released to Safe.'
    : fed
      ? `A heartbeat arrived within the last ${WATCHDOG_TIMEOUT_MS} ms.`
      : `No heartbeat for ${WATCHDOG_TIMEOUT_MS} ms.`;
  stat.dataset.tone = tripped ? 'danger' : fed ? 'ok' : 'warning';

  if (tripped && !state.lastWatchdogTripped) {
    showToast('Comm watchdog tripped - the drone dropped to Safe. Request the flight mode again to resume.', 'error');
    appendTerminal('Comm watchdog TRIPPED: the drone fell back to Safe', 'system');
  }
  state.lastWatchdogTripped = tripped;
}

function updateBatteryStatus(millivolts) {
  const percent = batteryPercent(millivolts);
  setText('header-voltage', formatVoltage(millivolts));
  setText('header-battery-percent', percent === null ? 'No reading' : `${Math.round(percent)}%`);

  let tone = '';
  if (percent !== null && percent <= BATTERY_CRITICAL_PERCENT) tone = 'danger';
  else if (percent !== null && percent <= BATTERY_LOW_PERCENT) tone = 'warning';
  else if (percent !== null) tone = 'ok';
  $('#header-battery').dataset.tone = tone;
}

const DRONE_STATE_TONES = {
  [DRONE_STATES.SAFE]: 'ok',
  [DRONE_STATES.READY_ARMED]: 'warning',
  [DRONE_STATES.MAN_FLIGHT]: 'active',
  [DRONE_STATES.AUTO_FLIGHT]: 'active',
  [DRONE_STATES.FAULT_ERROR]: 'danger',
};

// Folds one telemetry sample's currentMode into the selector state. The
// selector follows the drone whenever the drone moves on its own, and holds
// the operator's request until the drone either honors it or overrules it.
function applyReportedMode(mode) {
  if (!Number.isFinite(mode)) return;
  const previous = state.lastReportedMode;
  state.lastReportedMode = mode;
  if (mode === previous) return;
  updateFlightLockedControls();

  if (mode === state.pendingModeRequest) {
    // Honored: from here the selector simply mirrors telemetry again.
    clearPendingModeRequest();
    return;
  }

  // Still moving through the armed states toward what was asked for (e.g.
  // SAFE -> READY_ARMED on the way to MAN_FLIGHT) - the request stands, and
  // repeating it in the heartbeat is a harmless keepalive.
  if (state.pendingModeRequest !== null && ARMED_DRONE_STATES.includes(mode)) return;

  clearPendingModeRequest();

  // The drone moved by itself: a watchdog trip, a fault, its boot sequence,
  // or a refused escalation. Release the heartbeat request to SAFE. That is
  // not just cosmetic - TRIPPED only clears when the client asks for SAFE,
  // and the SAFE -> flight edge needed to resume cannot exist until we do.
  //
  // An armed state is never adopted automatically. If the drone reports one
  // while nothing is pending, the operator has to ask for it explicitly;
  // adopting it would turn a telemetry gap into a silent re-arm.
  if (!ARMED_DRONE_STATES.includes(mode)) state.requestedDroneState = DRONE_STATES.SAFE;
}

function clearPendingModeRequest() {
  state.pendingModeRequest = null;
  state.pendingModeRequestAt = null;
}

// Telemetry silence is treated as link loss: drop the request back to SAFE
// and keep asserting SAFE while the link is down, per the firmware's
// edge-triggered contract. Fires once per outage.
function releaseRequestOnLinkLoss() {
  state.linkLossReleased = true;
  clearPendingModeRequest();
  // Force the next sample through applyReportedMode's "changed" path so the
  // selector resynchronizes with whatever the drone reports on return.
  state.lastReportedMode = null;

  if (state.requestedDroneState !== DRONE_STATES.SAFE) {
    state.requestedDroneState = DRONE_STATES.SAFE;
    showToast('Telemetry lost - the mode request was released to Safe. Request the flight mode again to resume.', 'warning');
    appendTerminal('Link loss: requested state released to Safe', 'system');
  }
  updateModeRequestControl();
  renderModeStatus();
  updateFlightLockedControls();
}

function renderModeStatus() {
  const reported = state.lastReportedMode;
  const hasReported = Number.isFinite(reported);
  const pending = state.pendingModeRequest;
  // The dashboard automatically holds SAFE after a release, so an armed
  // report with nothing pending means the drone has not acted on it yet.
  // Viewers hold no request of their own, so only the controller (or demo)
  // can be "requesting Safe".
  const releasing = canTransmit()
    && pending === null
    && hasReported
    && state.requestedDroneState === DRONE_STATES.SAFE
    && ARMED_DRONE_STATES.includes(reported);

  const chip = $('#header-mode');
  chip.dataset.tone = hasReported ? (DRONE_STATE_TONES[reported] ?? '') : '';
  chip.classList.toggle('pending', pending !== null || releasing);

  let detail;
  if (pending !== null) {
    const reportedText = hasReported ? formatDroneState(reported) : 'no telemetry';
    const waited = state.pendingModeRequestAt === null ? 0 : performance.now() - state.pendingModeRequestAt;
    detail = waited > MODE_REQUEST_SLOW_MS
      ? `Requested - drone still reports ${reportedText}, holding the request`
      : `Requested - drone reports ${reportedText}`;
  } else if (releasing) {
    detail = `Requesting Safe - drone still reports ${formatDroneState(reported)}`;
  } else if (!hasReported) {
    detail = 'No telemetry';
  } else {
    detail = 'Reported by drone';
  }
  setText('header-mode-detail', detail);
}

function renderModeRequestOptions() {
  const select = $('#mode-request');
  for (const value of REQUESTABLE_DRONE_STATES) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = formatDroneState(value);
    select.append(option);
  }
}

// REQUESTABLE_DRONE_STATES cannot cover BOOT, the setup states or
// FAULT_ERROR, but the selector is the only place the flight mode is shown,
// so one disabled option is grafted in (and kept current) whenever the drone
// reports a state the ground is not allowed to ask for.
function syncReportedOnlyOption(select, value) {
  const existing = $('option[data-reported-only]', select);
  if (isRequestableState(value)) {
    existing?.remove();
    return;
  }
  const option = existing ?? document.createElement('option');
  option.dataset.reportedOnly = 'true';
  option.disabled = true;
  option.value = String(value);
  option.textContent = `${formatDroneState(value)} (reported)`;
  if (!existing) select.prepend(option);
}

function updateModeRequestControl() {
  const select = $('#mode-request');
  select.disabled = !canTransmit();

  // With nothing pending the selector mirrors telemetry exactly; with a
  // request outstanding it shows what was asked for until the drone answers.
  const displayed = state.confirmingMode
    ?? state.pendingModeRequest
    ?? (Number.isFinite(state.lastReportedMode) ? state.lastReportedMode : state.requestedDroneState);
  syncReportedOnlyOption(select, displayed);
  select.value = String(displayed);
}

// Flight-state requests are confirmed with an in-page bar, never
// window.confirm: a native dialog blocks the main thread, which stops the
// heartbeat timer and trips the drone's 100 ms watchdog while it is armed.
// The heartbeat keeps asserting the current request until Confirm is pressed.
function handleModeRequestChange(event) {
  const value = Number(event.target.value);
  if (!isRequestableState(value)) {
    hideModeConfirm();
    updateModeRequestControl();
    return;
  }
  if (isFlightState(value)) {
    showModeConfirm(value);
    return;
  }
  hideModeConfirm();
  requestDroneState(value);
}

function showModeConfirm(value) {
  state.confirmingMode = value;
  setText('mode-confirm-text', `Request ${formatDroneState(value)}? The drone may start driving its motors and gimbal toward the last commanded target.`);
  $('#mode-confirm').hidden = false;
}

function hideModeConfirm() {
  state.confirmingMode = null;
  $('#mode-confirm').hidden = true;
}

function confirmModeRequest() {
  const value = state.confirmingMode;
  hideModeConfirm();
  if (value !== null && isRequestableState(value)) requestDroneState(value);
}

function cancelModeRequest() {
  hideModeConfirm();
  updateModeRequestControl();
}

function requestDroneState(value) {
  // Leaving (or never entering) flight: the sliders go back to zero at once.
  if (!isFlightState(value)) zeroMotorSliders();
  state.requestedDroneState = value;
  // Asking for the state the drone already reports is a no-op for the
  // firmware (no edge), so it is never shown as pending.
  const alreadyThere = value === state.lastReportedMode;
  state.pendingModeRequest = alreadyThere ? null : value;
  state.pendingModeRequestAt = alreadyThere ? null : performance.now();
  state.demoBootDone = true;

  updateModeRequestControl();
  renderModeStatus();
  // Assert the new request now rather than on the next timer tick.
  sendHeartbeat();
}

// Heartbeats bypass sendFrame's packet-monitor logging on every tick - tens of
// rows a second would flush the 250-row log almost immediately - and are only
// logged when the request they carry changes. Heartbeats wait for the identify
// handshake, since the frame differs between direct and relay links.
//
// The requested state is re-asserted on every tick even though the firmware
// acts on it only when it changes: a repeat is a pure keepalive, and it is
// the keepalive that feeds the watchdog.
async function sendHeartbeat() {
  if (!state.connected || !state.linkMode || !link.isController) return;

  // Mirror the request to the server so a successor can inherit it.
  if (state.requestedDroneState !== state.lastAnnouncedRequest) {
    state.lastAnnouncedRequest = state.requestedDroneState;
    link.announceRequestedState(state.requestedDroneState);
  }

  const values = { requestedState: state.requestedDroneState };
  const relay = state.linkMode === 'relay';
  const type = relay ? USB_MESSAGE_TYPES.RADIO_PACKET : USB_MESSAGE_TYPES.HEARTBEAT;
  const payload = relay ? encodeRadioHeartbeatEnvelope(values) : encodePayload(heartbeatSchema, values);

  try {
    if (values.requestedState !== state.lastLoggedHeartbeatRequest) {
      state.lastLoggedHeartbeatRequest = values.requestedState;
      await sendFrame(type, payload, values, relay ? 'Radio Heartbeat' : 'Heartbeat');
    } else {
      await link.send(type, payload);
    }
  } catch {
    // The link dropped between ticks; the status event resets link state.
  }
}

function resolvePacketSchema(packet) {
  return { effectiveType: packet.type, schema: getSchemaById(packet.type) };
}

function handlePacket(packet) {
  state.rxPackets += 1;
  state.packetTimes.push(performance.now());

  const { effectiveType, schema } = resolvePacketSchema(packet);
  let decoded = null;
  let decodeError = '';

  try {
    decoded = decodePayload(schema, packet.payload);
  } catch (error) {
    decodeError = error.message;
    state.badFrames += 1;
  }

  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.TELEMETRY) updateTelemetry(decoded);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.DEBUG_TEXT) appendTerminal(decoded.text, 'rx');
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.CONFIG) updateConfigFromResponse(decoded);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.RADIO_PACKET) handleRadioPacket(decoded);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.RAW) handleRawPacket(packet.payload);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.LOG_STATUS) updateLogStatus(decoded);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.BASE_STATUS) updateBaseStatus(decoded);
  if (!decodeError && effectiveType === USB_MESSAGE_TYPES.DRONE_GPS) updateDroneGps(decoded);

  addPacketRow({
    direction: 'RX',
    packetNumber: packet.packetNumber,
    type: packet.type,
    effectiveType,
    typeName: schema?.name ?? `Unknown (${packet.type})`,
    length: packet.payloadLength,
    payload: packet.payload,
    decoded,
    version: packet.version ?? PROTOCOL_VERSION,
    crc: packet.crc ?? null,
    crcValid: packet.crcValid ?? true,
    raw: packet.raw ?? null,
    note: decodeError,
    timestamp: new Date(),
  });
  updatePacketRate();
}

function handleRawPacket(payload) {
  // The only thing dashboard-inbound RAW frames mean right now is an
  // identify-handshake reply (a single device-kind byte).
  if (payload.length !== 1 || !state.pendingIdentifyResolve) return;
  state.pendingIdentifyResolve(payload[0]);
  state.pendingIdentifyResolve = null;
}

function handleRadioPacket(decoded) {
  const { radioMessageType, decodedMessage, direction, rssi } = decoded;
  if (direction !== 'received') return; // ignore the relay's own sent-confirmation mirrors

  if (rssi !== null && rssi > 0) {
    state.downlinkRssi = rssi;
    state.downlinkRssiAt = performance.now();
    setText('metric-downlink-rssi', formatRssi(rssi));
    setTone('downlink-rssi-card', rssiTone(rssi));
  }

  // One RF message carries the whole DRONE_GPS record.
  if (radioMessageType === RADIO_MESSAGE_TYPES.GPS) updateDroneGps(decodedMessage);

  if (radioMessageType >= RADIO_MESSAGE_TYPES.STATUS0 && radioMessageType <= RADIO_MESSAGE_TYPES.STATUS6) {
    applyRadioStatusToTelemetry(state.relayTelemetry, radioMessageType, decodedMessage);
    updateTelemetry(state.relayTelemetry);
  }

  if (radioMessageType >= RADIO_MESSAGE_TYPES.LOG_STATUS0 && radioMessageType <= RADIO_MESSAGE_TYPES.LOG_STATUS2) {
    applyRadioLogStatus(state.relayLogStatus, radioMessageType, decodedMessage);
    // Wait for LOG_STATUS0, which carries the state everything else hangs off.
    if (state.relayLogStatus.state !== undefined) updateLogStatus({ ...state.relayLogStatus });
  }

  if (radioMessageType === RADIO_MESSAGE_TYPES.CONFIG && state.pendingRadioConfigResolve) {
    state.pendingRadioConfigResolve(decodedMessage);
    state.pendingRadioConfigResolve = null;
  }
}

function summarizeDecoded(decoded) {
  if (!decoded) return '';
  if (typeof decoded.text === 'string') return decoded.text.replace(/\s+/g, ' ').slice(0, 80);
  return Object.entries(decoded)
    .slice(0, 4)
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`)
    .join(', ');
}

function addPacketRow(packet) {
  state.packetRows.unshift(packet);
  if (state.packetRows.length > 250) state.packetRows.length = 250;
  renderPacketRows();
}

function renderPacketRows() {
  const tbody = $('#packet-table-body');
  const filter = $('#packet-filter').value;
  tbody.innerHTML = '';

  const rows = state.packetRows.filter((row) => filter === 'all' || row.direction.toLowerCase() === filter);
  for (const row of rows.slice(0, 100)) {
    const tr = document.createElement('tr');
    const typeLabel = row.type === row.effectiveType ? `${row.typeName} (${row.type})` : `${row.typeName} (${row.type}->${row.effectiveType})`;
    tr.innerHTML = `
      <td>${row.timestamp.toLocaleTimeString()}</td>
      <td><span class="direction-pill ${row.direction.toLowerCase()}">${row.direction}</span></td>
      <td>${row.packetNumber}</td>
      <td>${escapeHtml(typeLabel)}</td>
      <td>${row.length}</td>
      <td class="packet-summary">${escapeHtml(row.note || summarizeDecoded(row.decoded) || bytesToHex(row.payload).slice(0, 80))}</td>
      <td><button class="secondary small inspect-packet" type="button">Inspect</button></td>
    `;
    $('.inspect-packet', tr).addEventListener('click', () => inspectPacket(row));
    tbody.append(tr);
  }
}

function inspectPacket(row) {
  $('#packet-dialog-title').textContent = `${row.direction} ${row.typeName} packet #${row.packetNumber}`;
  const crcText = row.crc === null || row.crc === undefined
    ? 'CRC unavailable'
    : `CRC 0x${row.crc.toString(16).padStart(4, '0').toUpperCase()} ${row.crcValid ? 'valid' : 'invalid'}`;
  $('#packet-dialog-meta').textContent = `${row.length} payload bytes | Version ${row.version ?? PROTOCOL_VERSION} | Type ${row.type} | ${crcText}`;
  $('#packet-dialog-frame').textContent = row.raw ? bytesToHex(row.raw) : '(complete frame unavailable)';
  $('#packet-dialog-hex').textContent = bytesToHex(row.payload) || '(empty payload)';
  $('#packet-dialog-decoded').textContent = row.decoded ? JSON.stringify(row.decoded, null, 2) : row.note || 'No schema available';
  $('#packet-dialog').showModal();
}

function appendTerminal(text, direction = 'system') {
  const terminal = $('#terminal-output');
  const line = document.createElement('div');
  line.className = `terminal-line ${direction}`;
  const prefix = direction === 'rx' ? 'RX' : direction === 'tx' ? 'TX' : '--';
  line.innerHTML = `<span class="terminal-time">${new Date().toLocaleTimeString()}</span><span class="terminal-direction">${prefix}</span><span>${escapeHtml(String(text))}</span>`;
  terminal.append(line);
  while (terminal.children.length > 500) terminal.firstElementChild.remove();
  terminal.scrollTop = terminal.scrollHeight;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// Frames are logged from the server's echo of what it actually put on the
// wire (handleTxPacket), so every tab shows the same TX rows with the real,
// server-assigned packet numbers - including other clients' traffic. Only
// demo mode, which never reaches the server, logs locally.
async function sendFrame(type, payload, decoded = null, label = null) {
  if (state.demoRunning && !state.connected) {
    const packetNumber = state.txPackets & 0xffff;
    const frame = buildPacket(packetNumber, type, payload);
    state.txPackets += 1;
    addPacketRow({
      direction: 'TX',
      packetNumber,
      type,
      effectiveType: type,
      typeName: label || getSchemaById(type)?.name || `Unknown (${type})`,
      length: payload.length,
      payload,
      decoded,
      version: PROTOCOL_VERSION,
      crc: new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint16(frame.byteLength - CRC_SIZE, true),
      crcValid: true,
      raw: frame,
      note: 'Demo mode - not transmitted',
      timestamp: new Date(),
    });
    updatePacketRate();
    return frame;
  }
  return link.send(type, payload);
}

// One TX row per frame the server forwarded, labelled from the frame itself.
function handleTxPacket({ packet, by }) {
  state.txPackets += 1;
  const schema = getSchemaById(packet.type);
  let decoded = null;
  try { decoded = schema ? decodePayload(schema, packet.payload) : null; } catch { /* shown raw */ }

  let typeName = schema?.name ?? `Unknown (${packet.type})`;
  if (packet.type === USB_MESSAGE_TYPES.RADIO_PACKET && decoded) typeName = `Radio ${decoded.radioMessageTypeName}`;
  if (packet.type === USB_MESSAGE_TYPES.RAW && packet.payload[0] === RADIO_HANDSHAKE.IDENTIFY_QUERY) typeName = 'Identify query';

  addPacketRow({
    direction: 'TX',
    packetNumber: packet.packetNumber,
    type: packet.type,
    effectiveType: packet.type,
    typeName,
    length: packet.payloadLength,
    payload: packet.payload,
    decoded,
    version: packet.version ?? PROTOCOL_VERSION,
    crc: packet.crc ?? null,
    crcValid: packet.crcValid ?? true,
    raw: packet.raw ?? null,
    note: by === 'viewer' ? 'Sent by a viewer' : '',
    timestamp: new Date(),
  });
  updatePacketRate();
}

// The motor sliders are in percent so the operator thinks in throttle, but the
// command payload carries the raw uint8 the flight loop expects.
const MOTOR_COMMAND_MAX = 255;

function motorPercentToCommand(percent) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  return Math.round((clamped / 100) * MOTOR_COMMAND_MAX);
}

function commandValuesFromForm(forceMotorsOff = false) {
  return {
    flags: {
      targSlot: Number($('input[name="target-slot"]:checked').value) === 1,
      activeSlot: Number($('input[name="active-slot"]:checked').value) === 1,
    },
    gimbalPitch: Number($('#gimbal-pitch').value),
    gimbalYaw: Number($('#gimbal-yaw').value),
    motorTopSpeed: forceMotorsOff || !motorsAllowed() ? 0 : motorPercentToCommand($('#motor-top').value),
    motorBottomSpeed: forceMotorsOff || !motorsAllowed() ? 0 : motorPercentToCommand($('#motor-bottom').value),
    unused: 0,
  };
}

// COMMAND frames carry gimbal targets, which only move when the vehicle is
// Ready/Armed or flying. The server enforces the same rule; an unknown mode
// (no telemetry yet) is not blocked.
function commandsAllowed() {
  const mode = state.lastReportedMode;
  return !Number.isFinite(mode) || ARMED_DRONE_STATES.includes(mode);
}

const COMMANDS_BLOCKED_NOTE = 'Nothing moves in Safe: commands are only accepted when the vehicle is Ready/Armed or flying.';

// Parks both motor sliders at 0 so nothing is left set to spin up on the next
// flight request.
function zeroMotorSliders() {
  for (const id of ['motor-top', 'motor-top-number', 'motor-bottom', 'motor-bottom-number']) {
    $(`#${id}`).value = '0';
  }
}

// The motors turn only in flight. While merely armed the gimbal still moves,
// but every command goes out with zero motor speed (the server insists).
function motorsAllowed() {
  const mode = state.lastReportedMode;
  return !Number.isFinite(mode) || isFlightState(mode);
}

async function sendCommand(forceMotorsOff = false) {
  if (!commandsAllowed()) {
    // Continuous send ticks land here repeatedly, so only say it in the status.
    setText('last-command-status', COMMANDS_BLOCKED_NOTE);
    return false;
  }
  try {
    if (!state.connected && !state.demoRunning) throw new Error('Connect the server serial port or start demo mode first');
    const values = commandValuesFromForm(forceMotorsOff);
    if (state.linkMode === 'relay') {
      const envelope = encodeRadioCommandEnvelope(values);
      await sendFrame(USB_MESSAGE_TYPES.RADIO_PACKET, envelope, values, 'Radio Command');
    } else {
      const payload = encodePayload(commandSchema, values);
      await sendFrame(commandSchema.id, payload, values);
    }
    setText('last-command-status', `Sent at ${new Date().toLocaleTimeString()}`);
    return true;
  } catch (error) {
    showToast(error.message, 'error');
    setText('last-command-status', error.message);
    return false;
  }
}

function syncRangePair(rangeId, numberId) {
  const range = document.getElementById(rangeId);
  const number = document.getElementById(numberId);
  range.addEventListener('input', () => { number.value = range.value; });
  number.addEventListener('input', () => { range.value = number.value; });
}

function updateLiveSend() {
  window.clearInterval(state.liveTimer);
  state.liveTimer = null;
  const enabled = $('#live-send').checked;
  const rate = Math.max(1, Math.min(50, Number($('#live-rate').value) || 10));
  if (enabled) state.liveTimer = window.setInterval(() => sendCommand(false), 1000 / rate);
}

async function emergencyStop() {
  $('#live-send').checked = false;
  zeroMotorSliders();
  updateLiveSend();
  const sent = await sendCommand(true);
  showToast(sent
    ? 'Zero-speed command sent and live transmission disabled'
    : 'Live transmission disabled (no command sent - the vehicle is not armed)', 'warning');
}

function renderGenericBuilder() {
  const select = $('#schema-select');
  select.innerHTML = '';
  for (const schema of getOutboundSchemas()) {
    const option = document.createElement('option');
    option.value = String(schema.id);
    option.textContent = `${schema.name} (type ${schema.id})`;
    select.append(option);
  }
  const rawOption = document.createElement('option');
  rawOption.value = 'raw-custom';
  rawOption.textContent = 'Raw payload';
  select.append(rawOption);
  renderSchemaFields();
}

function renderSchemaFields() {
  const container = $('#schema-fields');
  container.innerHTML = '';
  const selection = $('#schema-select').value;

  if (selection === 'raw-custom') {
    container.innerHTML = `
      <label class="field">
        <span>Packet type</span>
        <input id="raw-type" type="number" min="0" max="255" value="0">
      </label>
      <label class="field field-span-2">
        <span>Payload bytes (hex)</span>
        <textarea id="raw-payload" rows="4" placeholder="01 02 ff 10"></textarea>
      </label>
    `;
    return;
  }

  const schema = getSchemaById(Number(selection));
  for (const field of schema.fields ?? []) {
    if (field.hidden) continue;
    if (field.type === 'bitfield8') {
      const group = document.createElement('fieldset');
      group.className = 'field bitfield-group';
      group.dataset.fieldKey = field.key;
      group.innerHTML = `<legend>${escapeHtml(field.label)}</legend>`;
      for (const bit of field.bits ?? []) {
        const label = document.createElement('label');
        label.className = 'check-row';
        label.innerHTML = `<input type="checkbox" data-bit-key="${escapeHtml(bit.key)}" ${bit.default ? 'checked' : ''}><span>${escapeHtml(bit.label)} (bit ${bit.bit})</span>`;
        group.append(label);
      }
      container.append(group);
      continue;
    }

    const label = document.createElement('label');
    label.className = 'field';
    label.dataset.fieldKey = field.key;
    label.dataset.fieldType = field.type;
    const inputType = field.type === 'string' || field.type === 'bytes' ? 'text' : 'number';
    const value = field.default ?? 0;
    label.innerHTML = `
      <span>${escapeHtml(field.label)}</span>
      <input type="${inputType}" value="${escapeHtml(value)}"
        ${field.min !== undefined ? `min="${field.min}"` : ''}
        ${field.max !== undefined ? `max="${field.max}"` : ''}
        ${field.step !== undefined ? `step="${field.step}"` : ''}>
    `;
    container.append(label);
  }
}

function genericBuilderValues(schema) {
  const values = {};
  for (const field of schema.fields ?? []) {
    if (field.hidden) {
      values[field.key] = field.default ?? 0;
      continue;
    }
    if (field.type === 'bitfield8') {
      const group = $(`[data-field-key="${field.key}"]`, $('#schema-fields'));
      values[field.key] = {};
      for (const bit of field.bits ?? []) {
        values[field.key][bit.key] = $(`[data-bit-key="${bit.key}"]`, group).checked;
      }
    } else {
      const wrapper = $(`[data-field-key="${field.key}"]`, $('#schema-fields'));
      const input = $('input, textarea', wrapper);
      values[field.key] = field.type === 'string' || field.type === 'bytes' ? input.value : Number(input.value);
    }
  }
  return values;
}

async function sendGenericPacket() {
  try {
    if (!state.connected && !state.demoRunning) throw new Error('Connect the server serial port or start demo mode first');
    const selection = $('#schema-select').value;
    let type;
    let payload;
    let decoded;
    let label;

    if (selection === 'raw-custom') {
      type = Number($('#raw-type').value);
      payload = hexToBytes($('#raw-payload').value);
      decoded = { raw: bytesToHex(payload) };
      label = 'Raw payload';
    } else {
      const schema = getSchemaById(Number(selection));
      decoded = genericBuilderValues(schema);
      payload = encodePayload(schema, decoded);
      type = schema.id;
      label = schema.name;
    }

    const frame = await sendFrame(type, payload, decoded, label);
    $('#builder-preview').textContent = bytesToHex(frame);
    showToast(`${label} packet sent`, 'success');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function renderConfigForm() {
  const tbody = $('#config-table-body');
  tbody.innerHTML = '';
  for (const entry of CONFIG_KEYS) {
    const tr = document.createElement('tr');
    tr.dataset.configId = String(entry.id);

    const nameCell = document.createElement('td');
    nameCell.textContent = entry.unit ? `${entry.label} (${entry.unit})` : entry.label;

    const effectCell = document.createElement('td');
    effectCell.className = 'config-effect';
    effectCell.textContent = entry.effect;

    const currentCell = document.createElement('td');
    currentCell.className = 'value-cell config-current';
    currentCell.textContent = '--';

    const inputCell = document.createElement('td');
    inputCell.className = 'config-input-cell';
    const input = document.createElement('input');
    if (entry.kind === 'bool') {
      input.type = 'checkbox';
      input.checked = Boolean(entry.default);
    } else {
      input.type = 'number';
      input.min = String(entry.min);
      input.max = String(entry.max);
      input.step = '1';
      input.value = String(entry.default);
    }
    input.addEventListener('input', () => state.configTouched.add(entry.id));
    inputCell.append(input);

    const statusCell = document.createElement('td');
    const statusPill = document.createElement('span');
    statusPill.className = 'config-status';
    statusPill.textContent = 'Unknown';
    statusCell.append(statusPill);

    tr.append(nameCell, effectCell, currentCell, inputCell, statusCell);
    tbody.append(tr);
  }
}

function configInput(id) {
  return $(`tr[data-config-id="${id}"] .config-input-cell input`, $('#config-table-body'));
}

function configStatusPill(id) {
  return $(`tr[data-config-id="${id}"] .config-status`, $('#config-table-body'));
}

function configCurrentCell(id) {
  return $(`tr[data-config-id="${id}"] .config-current`, $('#config-table-body'));
}

function setConfigStatus(id, text, tone = '') {
  const pill = configStatusPill(id);
  if (!pill) return;
  pill.textContent = text;
  pill.className = `config-status ${tone}`;
}

// UNKNOWN_VERSION means the firmware threw the request away on its version
// byte alone, before looking at any key. Both the USB and radio handlers stamp
// their own CONFIG_VERSION onto that rejection, so name both numbers: the bare
// label gives no hint that the fix is reflashing one side or the other.
function formatConfigResult(result, reportedVersion) {
  const label = CONFIG_RESULT_LABELS[result] ?? `Unknown (${result})`;
  if (result !== CONFIG_RESULTS.UNKNOWN_VERSION) return label;
  const reported = Number.isInteger(reportedVersion) ? `v${reportedVersion}` : 'nothing usable';
  return `${label} (sent v${CONFIG_VERSION}, firmware reports ${reported})`;
}

function configEntryValue(entry) {
  const input = configInput(entry.id);
  return entry.kind === 'bool' ? (input.checked ? 1 : 0) : Number(input.value);
}

// Radio CONFIG only carries one key per message. requestRadioConfigEntry
// sends one such request and resolves with the decoded single-key reply, or
// null if every retry times out - sendRadioConfigSequence (radio-relay.js)
// calls this once per key, sequentially, awaiting each reply before sending
// the next.
async function requestRadioConfigEntryOnce(operation, key, value) {
  const envelope = encodeRadioConfigEnvelope(operation, key, value);
  const replyPromise = new Promise((resolve) => {
    state.pendingRadioConfigResolve = resolve;
  });
  await sendFrame(USB_MESSAGE_TYPES.RADIO_PACKET, envelope, { operation, key, value }, 'Radio Config');

  const timeoutPromise = new Promise((resolve) => {
    window.setTimeout(() => resolve(null), RADIO_CONFIG_REQUEST_TIMEOUT_MS);
  });
  const reply = await Promise.race([replyPromise, timeoutPromise]);
  state.pendingRadioConfigResolve = null;
  return reply;
}

async function requestRadioConfigEntry(operation, key, value) {
  let reply = null;
  for (let attempt = 0; attempt < RADIO_CONFIG_MAX_ATTEMPTS && reply === null; attempt += 1) {
    reply = await requestRadioConfigEntryOnce(operation, key, value);
  }
  return reply;
}

// Shows one config value in the table, without clobbering an edit in progress.
function applyConfigValue(entry, value) {
  const currentCell = configCurrentCell(entry.id);
  if (currentCell) currentCell.textContent = String(value);
  if (state.configTouched.has(entry.id)) return;
  const input = configInput(entry.id);
  if (!input) return;
  if (entry.kind === 'bool') input.checked = Boolean(value);
  else input.value = String(value);
}

// Hands confirmed values to the server's cache. The client that talked to the
// drone is the one that knows what each reply meant, so it does the pushing.
function shareConfigValues(entries) {
  if (state.demoRunning && !state.connected) return;
  try { link.announceConfigCache(entries); } catch { /* server gone */ }
}

function renderConfigCacheStatus() {
  if (!state.configCache.size) return;
  const when = state.configCacheAt ? new Date(state.configCacheAt * 1000).toLocaleTimeString() : '--';
  setText('config-sync-status', `Server cache: ${state.configCache.size} values, updated ${when}`);
}

function handleConfigCache({ entries, reset, updatedAt }) {
  if (reset) state.configCache.clear();
  for (const { key, value } of entries) {
    state.configCache.set(key, value);
    const entry = getConfigKeyById(key);
    if (entry) applyConfigValue(entry, value);
  }
  state.configCacheAt = updatedAt;
  if (!state.configCache.size) setText('config-sync-status', 'Never synced');
  else renderConfigCacheStatus();
}

// Config and log changes are blocked in flight for everyone; the server
// enforces it, this just keeps the controls honest.
function updateFlightLockedControls() {
  const motorsOk = motorsAllowed();
  if (!motorsOk) zeroMotorSliders();
  for (const id of ['motor-top', 'motor-top-number', 'motor-bottom', 'motor-bottom-number']) {
    const input = $(`#${id}`);
    input.disabled = !motorsOk;
    input.title = motorsOk ? '' : 'Motors only run in flight';
  }
  const allowed = commandsAllowed();
  $('#send-command').disabled = !allowed;
  $('#send-command').title = allowed ? '' : COMMANDS_BLOCKED_NOTE;
  $('#live-send').disabled = !allowed;
  if (!allowed) {
    if ($('#live-send').checked) {
      $('#live-send').checked = false;
      updateLiveSend();
    }
    setText('last-command-status', COMMANDS_BLOCKED_NOTE);
  } else if ($('#last-command-status').textContent === COMMANDS_BLOCKED_NOTE) {
    setText('last-command-status', 'No command sent');
  }
  const locked = isFlightState(state.lastReportedMode);
  const note = locked ? 'Blocked while the vehicle is in flight' : '';
  for (const id of ['config-apply', 'config-zero-all']) {
    const button = $(`#${id}`);
    button.disabled = locked;
    button.title = note;
  }
  renderLogPanel();
  renderGpsPanel();
}

function applyRadioConfigReply(operation, key, reply) {
  const entry = getConfigKeyById(key);
  if (!entry) return;

  if (!reply) {
    setConfigStatus(entry.id, 'No response', 'error');
    return;
  }

  const result = reply.state;
  const tone = result === CONFIG_RESULTS.OK ? 'ok' : 'error';
  setConfigStatus(entry.id, formatConfigResult(result, reply.version), tone);

  if (operation === CONFIG_OPS.READ && result === CONFIG_RESULTS.OK) {
    applyConfigValue(entry, reply.value);
    shareConfigValues([{ key: entry.id, value: reply.value }]);
  } else if (operation === CONFIG_OPS.SET && result === CONFIG_RESULTS.OK) {
    // The drone accepted what the form held when this was applied.
    shareConfigValues([{ key: entry.id, value: configEntryValue(entry) }]);
  }
}

async function sendConfigRead() {
  if (state.configSequenceBusy) {
    showToast('A config request is already in progress', 'warning');
    return;
  }
  state.configSequenceBusy = true;
  try {
    if (!state.connected && !state.demoRunning) throw new Error('Connect the server serial port or start demo mode first');
    for (const entry of CONFIG_KEYS) setConfigStatus(entry.id, 'Reading...', 'pending');

    if (state.linkMode === 'relay') {
      const entries = CONFIG_KEYS.map((entry) => ({ key: entry.id }));
      await sendRadioConfigSequence(CONFIG_OPS.READ, entries, requestRadioConfigEntry,
        (key, reply) => applyRadioConfigReply(CONFIG_OPS.READ, key, reply));
      return;
    }

    // usb_config_read_response carries at most CONFIG_READ_ENTRY_MAX entries
    // (4 + 8 * 7 fills the 60-byte payload), so a full read of the V2 key set
    // does not fit in one request. Send it as chunks; updateConfigFromResponse
    // matches each reply's statuses by key, so the replies need no ordering.
    const chunks = [];
    for (let index = 0; index < CONFIG_KEYS.length; index += CONFIG_READ_ENTRY_MAX) {
      chunks.push(CONFIG_KEYS.slice(index, index + CONFIG_READ_ENTRY_MAX));
    }

    state.pendingDirectConfigResponses = chunks.length;
    for (const chunk of chunks) {
      const values = { operation: CONFIG_OPS.READ, entries: chunk.map((entry) => ({ key: entry.id })) };
      const payload = encodePayload(configSchema, values);
      await sendFrame(configSchema.id, payload, values, 'Config Read');
    }
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    state.configSequenceBusy = false;
  }
}

function validateConfigForm() {
  let valid = true;
  for (const entry of CONFIG_KEYS) {
    const input = configInput(entry.id);
    if (entry.kind === 'bool') {
      input.classList.remove('invalid');
      continue;
    }
    const value = Number(input.value);
    const outOfRange = !Number.isFinite(value) || value < entry.min || value > entry.max;
    input.classList.toggle('invalid', outOfRange);
    if (outOfRange) valid = false;
  }
  return valid;
}

async function sendConfigApply() {
  if (isFlightState(state.lastReportedMode)) {
    showToast('Config changes are blocked while the vehicle is in flight', 'warning');
    return;
  }
  if (state.configSequenceBusy) {
    showToast('A config request is already in progress', 'warning');
    return;
  }
  state.configSequenceBusy = true;
  try {
    if (!state.connected && !state.demoRunning) throw new Error('Connect the server serial port or start demo mode first');
    if (!validateConfigForm()) throw new Error('Fix out-of-range values before applying');
    for (const entry of CONFIG_KEYS) setConfigStatus(entry.id, 'Sending...', 'pending');

    if (state.linkMode === 'relay') {
      const entries = CONFIG_KEYS.map((entry) => ({ key: entry.id, value: configEntryValue(entry) }));
      await sendRadioConfigSequence(CONFIG_OPS.SET, entries, requestRadioConfigEntry,
        (key, reply) => applyRadioConfigReply(CONFIG_OPS.SET, key, reply));
      return;
    }

    // usb_config_set carries at most CONFIG_SET_ENTRY_MAX entries (3 + 9 * 6
    // fills the 60-byte payload), so the V3 key set no longer fits in one
    // request. Chunk it like the read path; updateConfigFromResponse matches
    // each reply's statuses by key, so the replies need no ordering.
    const chunks = [];
    for (let index = 0; index < CONFIG_KEYS.length; index += CONFIG_SET_ENTRY_MAX) {
      chunks.push(CONFIG_KEYS.slice(index, index + CONFIG_SET_ENTRY_MAX));
    }

    state.pendingDirectConfigResponses = chunks.length;
    for (const chunk of chunks) {
      const values = {
        operation: CONFIG_OPS.SET,
        entries: chunk.map((entry) => ({ key: entry.id, value: configEntryValue(entry) })),
      };
      const payload = encodePayload(configSchema, values);
      await sendFrame(configSchema.id, payload, values, 'Config Set');
    }
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    state.configSequenceBusy = false;
  }
}

async function sendConfigZeroAll() {
  if (isFlightState(state.lastReportedMode)) {
    showToast('Config changes are blocked while the vehicle is in flight', 'warning');
    return;
  }
  if (!window.confirm('Reset every persistent configuration value to its firmware default?')) return;
  if (state.configSequenceBusy) {
    showToast('A config request is already in progress', 'warning');
    return;
  }
  state.configSequenceBusy = true;
  try {
    if (!state.connected && !state.demoRunning) throw new Error('Connect the server serial port or start demo mode first');
    for (const entry of CONFIG_KEYS) setConfigStatus(entry.id, 'Resetting...', 'pending');

    if (state.linkMode === 'relay') {
      // Radio CONFIG has no batch form; send one placeholder zero-all request.
      // The firmware doesn't implement ZERO_ALL over radio yet either, so
      // this predictably comes back UNKNOWN_OP - same as direct mode today.
      await sendRadioConfigSequence(CONFIG_OPS.ZERO_ALL, [{ key: 0 }], requestRadioConfigEntry,
        (key, reply) => applyRadioConfigReply(CONFIG_OPS.ZERO_ALL, key, reply));
      return;
    }

    const values = { operation: CONFIG_OPS.ZERO_ALL, entries: [] };
    const payload = encodePayload(configSchema, values);
    state.pendingDirectConfigResponses = 1;
    await sendFrame(configSchema.id, payload, values, 'Config Zero All');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    state.configSequenceBusy = false;
  }
}

function updateConfigFromResponse(decoded) {
  // The firmware's COMMAND handler can fall through into the CONFIG handler
  // on old builds, emitting a spurious type-5 reply after a plain command -
  // and that spurious reply's operation tag is indistinguishable from a real
  // one. Only act on it if we actually asked for a direct config response.
  if (state.pendingDirectConfigResponses <= 0) return;
  if (decoded.operation !== CONFIG_OPS.READ_RESPONSE && decoded.operation !== CONFIG_OPS.SET_RESPONSE) return;
  state.pendingDirectConfigResponses -= 1;

  state.configSyncedAt = performance.now();
  setText('config-sync-status', `Synced ${new Date().toLocaleTimeString()}`);

  const shared = [];
  for (const status of decoded.statuses) {
    const entry = getConfigKeyById(status.key);
    if (!entry) continue;

    const tone = status.result === CONFIG_RESULTS.OK ? 'ok' : 'error';
    setConfigStatus(entry.id, formatConfigResult(status.result, decoded.version), tone);

    if (decoded.operation === CONFIG_OPS.READ_RESPONSE && status.value !== undefined) {
      applyConfigValue(entry, status.value);
      shared.push({ key: entry.id, value: status.value });
    } else if (decoded.operation === CONFIG_OPS.SET_RESPONSE && status.result === CONFIG_RESULTS.OK) {
      shared.push({ key: entry.id, value: configEntryValue(entry) });
    }
  }
  shareConfigValues(shared);

  if (decoded.result !== CONFIG_RESULTS.OK) {
    showToast(`Config request rejected: ${formatConfigResult(decoded.result, decoded.version)}`, 'error');
  }
}

// The demo walks the boot sequence into SAFE so the header chip and mode
// table exercise the non-contiguous state values, then follows requests.
const DEMO_MODE_CYCLE = [
  DRONE_STATES.BOOT,
  DRONE_STATES.RADIO_SETUP,
  DRONE_STATES.SENSOR_SETUP,
  DRONE_STATES.CONTROL_SETUP,
  DRONE_STATES.SAFE,
];

// Mirrors the firmware closely enough to exercise the selector: the boot
// walk runs until the first request, and requests are honored after a short
// lag so the pending state is actually visible without hardware.
function advanceDemoMode() {
  const pending = state.pendingModeRequest;
  if (pending !== null) {
    const waited = performance.now() - (state.pendingModeRequestAt ?? 0);
    if (waited >= DEMO_MODE_ACK_DELAY_MS) state.demoMode = pending;
    return state.demoMode;
  }

  if (!state.demoBootDone) {
    const index = Math.floor((performance.now() - state.demoStartedAt) / 2000);
    state.demoMode = DEMO_MODE_CYCLE[Math.min(index, DEMO_MODE_CYCLE.length - 1)];
    if (index >= DEMO_MODE_CYCLE.length - 1) state.demoBootDone = true;
  }
  // Once the boot walk is done the simulated drone honors whatever the
  // dashboard is asserting, including a release back to SAFE.
  else state.demoMode = state.requestedDroneState;

  return state.demoMode;
}

function generateDemoTelemetry() {
  const t = performance.now() / 1000;
  const values = {
    loopTimeAvg: Math.round(920 + Math.sin(t * 1.7) * 35),
    loopTimeMax: Math.round(1320 + Math.sin(t * 0.8) * 95),
    runTime: Math.floor(t) & 0xffff,
    rssi: Math.round(72 + Math.sin(t * 0.4) * 7),
    currentMode: advanceDemoMode(),
    // The simulated drone is always being fed, and never trips.
    watchDog: { fed: true, tripped: false },
    gimbalPitch: Math.round(Math.sin(t * 0.7) * 1200),
    gimbalYaw: Math.round(Math.cos(t * 0.6) * 1600),
    topServoSet: Math.round(Math.sin(t * 0.7) * 900),
    bottomServoSet: Math.round(Math.cos(t * 0.6) * 900),
    motor1Set: Math.round(80 + Math.sin(t * 0.5) * 15),
    motor2Set: Math.round(82 + Math.cos(t * 0.5) * 15),
    // Millivolts, draining 16.4 V to 13.0 V every 170 s to cycle the header's
    // battery tones.
    voltage: Math.round(16400 - ((t * 20) % 3400)),
    // A slowly-tumbling, genuinely normalized quaternion (axis-angle about a
    // fixed diagonal axis) - qR/qI/qJ/qK are dimensionless [-1, 1], scaled to
    // Q15 on the wire by encodePayload.
    ...(() => {
      const angle = t * 0.4;
      const axis = { x: 0.5, y: 0.5, z: 1 / Math.sqrt(2) }; // already unit length
      const half = Math.sin(angle / 2);
      return {
        qR: Math.cos(angle / 2),
        qI: axis.x * half,
        qJ: axis.y * half,
        qK: axis.z * half,
      };
    })(),
    // World-frame, gravity-compensated (per gyro.cpp) - oscillates around
    // zero rather than showing a standing 1g offset. Units: m/s^2, m/s.
    accelX: Math.sin(t) * 1.8,
    accelY: Math.cos(t * 0.9) * 1.6,
    accelZ: Math.sin(t * 1.3) * 0.6,
    velX: Math.sin(t * 0.4) * 2.5,
    velY: Math.cos(t * 0.4) * 2.5,
    velZ: Math.sin(t * 0.2) * 0.4,
    posX: Math.round(Math.sin(t * 0.1) * 100),
    posY: Math.round(Math.cos(t * 0.1) * 100),
    posZ: 15,
  };
  injectDemoPacket(USB_MESSAGE_TYPES.TELEMETRY, encodePayload(telemetrySchema, values));

  // The drone reports GPS at 5 Hz, the base station at 2 Hz.
  const gps = state.demoGps;
  if (gps) {
    const tick = performance.now();
    if (tick - gps.lastDroneAt >= 200) {
      gps.lastDroneAt = tick;
      injectDemoDroneGps();
    }
    if (tick - gps.lastBaseAt >= 500) {
      gps.lastBaseAt = tick;
      injectDemoBaseStatus();
    }
  }

  // The real drone reports its logger once a second.
  const log = state.demoLog;
  const now = performance.now();
  if (log && now - log.lastReportAt >= 1000) {
    advanceDemoLog(log, now);
    injectDemoLogStatus();
  }
}

// Demo-only: a base station surveying in beside the default map centre, and a
// drone circling it whose fix walks No fix -> GPS -> RTK float -> RTK fixed.
const DEMO_BASE = { latitude: 47.1163, longitude: -88.5387, altitudeMsl: 190.5 };
const DEMO_SURVEY_S = 20;

function createDemoGps() {
  const now = performance.now();
  return { startedAt: now, lastDroneAt: 0, lastBaseAt: 0, controlCount: 0, controlResult: GPS_CONTROL_RESULTS.OK, startAltitude: null };
}

function demoGpsElapsed() {
  return (performance.now() - state.demoGps.startedAt) / 1000;
}

function demoDroneGpsValues() {
  const gps = state.demoGps;
  const t = demoGpsElapsed();
  let fixQuality = GPS_FIX_QUALITY.NO_FIX;
  if (t >= 30) fixQuality = GPS_FIX_QUALITY.RTK_INT;
  else if (t >= DEMO_SURVEY_S) fixQuality = GPS_FIX_QUALITY.RTK_FLOAT;
  else if (t >= 4) fixQuality = GPS_FIX_QUALITY.SPS;
  const fixValid = fixQuality !== GPS_FIX_QUALITY.NO_FIX;
  const angle = t * 0.25;
  const altitudeMsl = DEMO_BASE.altitudeMsl + 3 + Math.sin(t * 0.3) * 2;
  return {
    latitude: DEMO_BASE.latitude + Math.sin(angle) * 0.00012,
    longitude: DEMO_BASE.longitude + Math.cos(angle) * 0.00018,
    altitudeMsl,
    heightAboveStart: gps.startAltitude === null ? 0 : altitudeMsl - gps.startAltitude,
    hdop: fixValid ? (fixQuality === GPS_FIX_QUALITY.RTK_INT ? 0.6 : 1.1) : 99.99,
    correctionAgeMs: t >= DEMO_SURVEY_S ? Math.round(200 + ((t * 1000) % 700)) : GPS_AGE_NEVER,
    fixQuality,
    satsUsed: fixValid ? 14 : 0,
    satsInView: Math.min(24, Math.floor(t * 2)),
    flags: { fixValid, startHeightSet: gps.startAltitude !== null },
    controlCount: gps.controlCount,
    controlResult: gps.controlResult,
    gpsTimeMs: Math.floor(Date.now() % 86_400_000),
  };
}

function injectDemoDroneGps() {
  if (!state.demoGps || !state.demoRunning) return;
  const schema = getSchemaById(USB_MESSAGE_TYPES.DRONE_GPS);
  injectDemoPacket(schema.id, encodePayload(schema, demoDroneGpsValues()));
}

function injectDemoBaseStatus() {
  const t = demoGpsElapsed();
  const surveyed = t >= DEMO_SURVEY_S;
  const schema = getSchemaById(USB_MESSAGE_TYPES.BASE_STATUS);
  injectDemoPacket(schema.id, encodePayload(schema, {
    ...DEMO_BASE,
    hdop: 0.8,
    fixQuality: GPS_FIX_QUALITY.SPS,
    satsUsed: 16,
    satsInView: 22,
    rtkState: surveyed ? RTK_STATES.BROADCASTING : RTK_STATES.SURVEYING,
    correctionBytesPerSec: surveyed ? 520 : 0,
    correctionAgeMs: surveyed ? Math.round((t * 1000) % 1000) : GPS_AGE_NEVER,
    droneRxAgeMs: 40,
    gpsTimeMs: Math.floor(Date.now() % 86_400_000),
    flags: { gnssPresent: true, positionValid: true },
    surveyInSeconds: Math.min(Math.floor(t), DEMO_SURVEY_S),
  }));
}

// Mirrors the firmware: every request is counted, refused in flight or with
// no fix, otherwise the current MSL altitude becomes height zero.
function applyDemoGpsControl() {
  const gps = state.demoGps;
  if (!gps) return;
  const current = demoDroneGpsValues();
  gps.controlCount = (gps.controlCount + 1) & 0xff;
  if (isFlightState(state.demoMode)) gps.controlResult = GPS_CONTROL_RESULTS.IN_FLIGHT;
  else if (!current.flags.fixValid) gps.controlResult = GPS_CONTROL_RESULTS.NO_FIX;
  else {
    gps.controlResult = GPS_CONTROL_RESULTS.OK;
    gps.startAltitude = current.altitudeMsl;
  }
  window.setTimeout(injectDemoDroneGps, 150);
}

function injectDemoPacket(type, payload) {
  const raw = buildPacket(state.rxPackets & 0xffff, type, payload);
  handlePacket({
    version: PROTOCOL_VERSION,
    packetNumber: state.rxPackets & 0xffff,
    type,
    payloadLength: payload.length,
    payload,
    crc: new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint16(raw.byteLength - CRC_SIZE, true),
    crcValid: true,
    raw,
    receivedAt: performance.now(),
  });
}

// Demo-only: a 32 GB FAT32 card recording 1 kHz telemetry records.
const DEMO_LOG_RATE = 104_000;
const DEMO_CARD_KIB = 31_166_976;

function createDemoLog() {
  return {
    state: LOG_STATES.LOGGING,
    fileOpen: true,
    haveFile: true,
    fileIndex: 3,
    fileBytes: 512,
    usedKiB: 2_400_000,
    marks: 0,
    commandCount: 0,
    commandResult: LOG_RESULTS.OK,
    lastReportAt: performance.now(),
  };
}

function advanceDemoLog(log, now) {
  const elapsed = (now - log.lastReportAt) / 1000;
  log.lastReportAt = now;
  if (log.state !== LOG_STATES.LOGGING) return;
  const written = Math.round(DEMO_LOG_RATE * elapsed);
  log.fileBytes += written;
  log.usedKiB += written / 1024;
}

function applyDemoLogControl(action) {
  const log = state.demoLog;
  if (!log) return;
  advanceDemoLog(log, performance.now());
  log.commandCount = (log.commandCount + 1) & 0xff;

  if (action === LOG_ACTIONS.MARK) {
    // Like the drone, marks are accepted in flight but need an open log.
    log.commandResult = log.state === LOG_STATES.LOGGING ? LOG_RESULTS.OK : LOG_RESULTS.WRONG_STATE;
    if (log.commandResult === LOG_RESULTS.OK) log.marks = (log.marks + 1) & 0xff;
  } else if (ARMED_DRONE_STATES.includes(state.demoMode)) {
    log.commandResult = LOG_RESULTS.IN_FLIGHT;
  } else if (action === LOG_ACTIONS.START && log.state === LOG_STATES.IDLE) {
    Object.assign(log, { state: LOG_STATES.LOGGING, fileOpen: true, fileIndex: log.fileIndex + 1, fileBytes: 512 });
    log.commandResult = LOG_RESULTS.OK;
  } else if (action === LOG_ACTIONS.STOP && log.state === LOG_STATES.LOGGING) {
    Object.assign(log, { state: LOG_STATES.IDLE, fileOpen: false });
    log.commandResult = LOG_RESULTS.OK;
  } else {
    log.commandResult = LOG_RESULTS.WRONG_STATE;
  }
  // The firmware answers a command at once rather than at the next second.
  window.setTimeout(injectDemoLogStatus, 150);
}

function injectDemoLogStatus() {
  const log = state.demoLog;
  if (!log || !state.demoRunning) return;
  const freeKiB = Math.max(0, Math.round(DEMO_CARD_KIB - log.usedKiB));
  const values = {
    state: log.state,
    flags: { fileOpen: log.fileOpen, haveFile: log.haveFile, cardUnmountable: false, slowFilesystem: true },
    fileIndex: log.fileIndex,
    cardKiB: DEMO_CARD_KIB,
    freeKiB,
    fileBytes: log.fileBytes,
    bytesPerSec: log.state === LOG_STATES.LOGGING ? DEMO_LOG_RATE : 0,
    secondsRemaining: Math.floor((freeKiB * 1024) / DEMO_LOG_RATE),
    dropped: 0,
    writeErrors: 0,
    bufferPeakPct: 4,
    commandCount: log.commandCount,
    commandResult: log.commandResult,
    filesRecycled: 0,
    marks: log.marks,
  };
  injectDemoPacket(USB_MESSAGE_TYPES.LOG_STATUS, encodePayload(getSchemaById(USB_MESSAGE_TYPES.LOG_STATUS), values));
}

function toggleDemo() {
  if (state.connected) {
    showToast('Disconnect the server serial port before starting demo mode', 'warning');
    return;
  }
  state.demoRunning = !state.demoRunning;
  window.clearInterval(state.demoTimer);
  state.demoTimer = null;

  if (state.demoRunning) {
    state.linkMode = 'direct';
    state.linkModeKnown = true;
    state.demoMode = DRONE_STATES.BOOT;
    state.demoBootDone = false;
    state.demoStartedAt = performance.now();
    state.demoLog = createDemoLog();
    state.demoGps = createDemoGps();
    updateLinkModeDisplay();
    state.demoTimer = window.setInterval(generateDemoTelemetry, 100);
    $('#demo-button').textContent = 'Stop Demo';
    setConnectionStatus(false, 'Demo');
    generateDemoTelemetry();
    appendTerminal('Demo telemetry started', 'system');
  } else {
    resetLinkMode();
    state.demoLog = null;
    state.demoGps = null;
    $('#demo-button').textContent = 'Demo Data';
    setConnectionStatus(false, 'Disconnected');
    appendTerminal('Demo telemetry stopped', 'system');
  }
}

function exportPacketLog() {
  const data = state.packetRows.map((row) => ({
    timestamp: row.timestamp.toISOString(),
    direction: row.direction,
    version: row.version,
    packetNumber: row.packetNumber,
    type: row.type,
    effectiveType: row.effectiveType,
    typeName: row.typeName,
    length: row.length,
    crc: row.crc,
    crcValid: row.crcValid,
    frameHex: row.raw ? bytesToHex(row.raw) : null,
    payloadHex: bytesToHex(row.payload),
    decoded: row.decoded,
    note: row.note,
  }));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aere-usb-packets-${new Date().toISOString().replaceAll(':', '-')}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function bindTabs() {
  $$('.tab-button').forEach((button) => {
    button.addEventListener('click', () => {
      $$('.tab-button').forEach((item) => item.classList.toggle('active', item === button));
      $$('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.id === `tab-${button.dataset.tab}`));
      if (button.dataset.tab === 'dashboard') {
        renderCharts();
        if (telemetryMap) window.setTimeout(() => telemetryMap.invalidateSize({ pan: false }), 0);
      } else if (button.dataset.tab === 'orientation') {
        if (orientationView) window.setTimeout(() => orientationView.resize(), 0);
      }
    });
  });
}

function bindEvents() {
  $('#role-take').addEventListener('click', () => {
    // Asking never disturbs the pilot: nothing changes until they approve,
    // or this tab overrides from the bar that appears.
    try {
      link.requestControl();
      state.controlWaiting = state.controllerPresent;
      setText('control-wait-text', 'Waiting for the pilot to approve the handoff...');
      applyRole();
    } catch (error) { showToast(error.message, 'error'); }
  });
  $('#control-wait-cancel').addEventListener('click', () => {
    state.controlWaiting = false;
    try { link.cancelControlRequest(); } catch { /* server gone */ }
    applyRole();
  });
  $('#control-wait-override').addEventListener('click', () => {
    // Blocking is fine here: a viewer tab sends no heartbeats to starve.
    if (!window.confirm('Override the pilot and take control now? Their dashboard becomes read-only. The current flight mode carries over unchanged.')) return;
    try { link.overrideControl(); } catch (error) { showToast(error.message, 'error'); }
  });
  $('#control-request-accept').addEventListener('click', () => {
    state.controlRequestIncoming = false;
    try { link.respondControl(true); } catch (error) { showToast(error.message, 'error'); }
    applyRole();
  });
  $('#control-request-decline').addEventListener('click', () => {
    state.controlRequestIncoming = false;
    try { link.respondControl(false); } catch (error) { showToast(error.message, 'error'); }
    applyRole();
  });
  $('#role-release').addEventListener('click', () => {
    try { link.releaseControl(); } catch (error) { showToast(error.message, 'error'); }
  });
  $('#connect-button').addEventListener('click', () => {
    try {
      if (state.connected) {
        link.disconnect();
      } else {
        if (state.demoRunning) toggleDemo();
        const port = $('#serial-port').value;
        link.connect(port, Number($('#baud-rate').value));
        setText('metric-connection', 'Connecting...');
      }
    } catch (error) {
      showToast(error.message, 'error');
      appendTerminal(error.message, 'system');
    }
  });
  $('#refresh-ports').addEventListener('click', () => {
    try {
      link.listPorts();
    } catch (error) {
      showToast(error.message, 'error');
    }
  });
  $('#serial-port').addEventListener('change', () => setConnectionStatus(state.connected));
  $('#demo-button').addEventListener('click', toggleDemo);
  $('#mode-request').addEventListener('change', handleModeRequestChange);
  $('#mode-confirm-ok').addEventListener('click', confirmModeRequest);
  $('#mode-confirm-cancel').addEventListener('click', cancelModeRequest);
  $('#send-command').addEventListener('click', () => sendCommand(false));
  $('#emergency-stop').addEventListener('click', emergencyStop);
  $('#log-start').addEventListener('click', () => sendLogControl(LOG_ACTIONS.START));
  $('#log-stop').addEventListener('click', () => sendLogControl(LOG_ACTIONS.STOP));
  $('#log-mark').addEventListener('click', () => sendLogControl(LOG_ACTIONS.MARK, $('#log-mark-label').value.trim()));
  $('#log-mark-label').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !$('#log-mark').disabled) $('#log-mark').click();
  });
  $('#gps-set-start').addEventListener('click', showStartHeightConfirm);
  $('#gps-confirm-ok').addEventListener('click', sendStartHeightReset);
  $('#gps-confirm-cancel').addEventListener('click', () => { hideStartHeightConfirm(); renderGpsPanel(); });
  $('#live-send').addEventListener('change', updateLiveSend);
  $('#live-rate').addEventListener('change', updateLiveSend);
  $('#schema-select').addEventListener('change', renderSchemaFields);
  $('#send-generic').addEventListener('click', sendGenericPacket);
  $('#config-read').addEventListener('click', sendConfigRead);
  $('#config-apply').addEventListener('click', sendConfigApply);
  $('#config-zero-all').addEventListener('click', sendConfigZeroAll);
  $('#packet-filter').addEventListener('change', renderPacketRows);
  $('#clear-packets').addEventListener('click', () => { state.packetRows = []; renderPacketRows(); });
  $('#export-packets').addEventListener('click', exportPacketLog);
  $('#clear-terminal').addEventListener('click', () => { $('#terminal-output').innerHTML = ''; });
  $('#packet-dialog-close').addEventListener('click', () => $('#packet-dialog').close());
  $('#map-recenter').addEventListener('click', () => {
    if (telemetryMap && lastMapPosition) telemetryMap.setView(lastMapPosition, MAP_ZOOM, { animate: false });
  });
  $('#map-follow').addEventListener('change', (event) => {
    if (event.target.checked && telemetryMap && lastMapPosition) {
      telemetryMap.setView(lastMapPosition, MAP_ZOOM, { animate: false });
    }
  });
  $('#map-clear-trail').addEventListener('click', () => {
    mapTrailCoordinates = lastMapPosition ? [lastMapPosition] : [];
    if (mapTrailLayer) mapTrailLayer.setLatLngs(mapTrailCoordinates);
  });

  $$('.chart-window-select').forEach((select) => {
    select.addEventListener('change', (event) => {
      state.chartWindowMs = Number(event.target.value) || 30_000;
      $$('.chart-window-select').forEach((otherSelect) => {
        otherSelect.value = String(state.chartWindowMs);
      });
      $$('.chart').forEach(hideChartTooltip);
      renderCharts();
    });
  });

  $$('.chart').forEach((canvas) => {
    canvas.addEventListener('pointermove', (event) => showChartTooltip(canvas, event));
    canvas.addEventListener('pointerleave', () => hideChartTooltip(canvas));
  });

  window.addEventListener('resize', () => {
    renderCharts();
    if (telemetryMap) telemetryMap.invalidateSize({ pan: false });
    if (orientationView) orientationView.resize();
  });

  syncRangePair('gimbal-pitch', 'gimbal-pitch-number');
  syncRangePair('gimbal-yaw', 'gimbal-yaw-number');
  syncRangePair('motor-top', 'motor-top-number');
  syncRangePair('motor-bottom', 'motor-bottom-number');
}

link.addEventListener('bridge', (event) => {
  const wasConnected = state.bridgeConnected;
  setBridgeStatus(event.detail.connected);
  if (event.detail.connected && !wasConnected) {
    appendTerminal('Connected to the server-side serial bridge', 'system');
  } else if (!event.detail.connected && wasConnected) {
    appendTerminal('Lost connection to the server-side serial bridge', 'system');
  }
});
link.addEventListener('controlrequest', (event) => {
  state.controlRequestIncoming = event.detail.active && state.isController;
  if (state.controlRequestIncoming) {
    showToast('Another client is asking for control.', 'warning');
    alertOutOfFocus('Another client is asking for control');
  }
  applyRole();
});
link.addEventListener('controlrequeststate', (event) => {
  const { state: requestState } = event.detail;
  if (requestState === 'waiting') {
    state.controlWaiting = true;
    setText('control-wait-text', 'Waiting for the pilot to approve the handoff...');
  } else if (requestState === 'declined') {
    // Keep the bar up so the override stays one click away.
    state.controlWaiting = true;
    setText('control-wait-text', 'The pilot declined the handoff. You can still override.');
  } else {
    state.controlWaiting = false;
  }
  applyRole();
});
link.addEventListener('tx', (event) => handleTxPacket(event.detail));
link.addEventListener('configcache', (event) => handleConfigCache(event.detail));
link.addEventListener('role', (event) => handleRoleChange(event.detail));
link.addEventListener('estop', () => {
  // A viewer (or this tab itself) pulled the E-STOP; this tab holds the link.
  if (link.isController) performEmergencyStop();
});
link.addEventListener('estopnotice', (event) => {
  // Sent to every client, so tabs in the background learn of it too.
  state.estopAt = performance.now();
  const message = event.detail.by === 'viewer'
    ? 'EMERGENCY STOP triggered by a viewer'
    : 'EMERGENCY STOP triggered by the pilot';
  showToast(message, 'error');
  alertOutOfFocus(message, { urgent: true });
  appendTerminal(message, 'system');
});
link.addEventListener('estop', () => {
  // A viewer (or this tab itself) pulled the E-STOP; this tab holds the link.
  if (link.isController) performEmergencyStop();
});
link.addEventListener('estopnotice', (event) => {
  if (event.detail.by === 'viewer') {
    showToast('EMERGENCY STOP triggered by a viewer', 'error');
    alertOutOfFocus('EMERGENCY STOP triggered by a viewer', { urgent: true });
    appendTerminal('Emergency stop triggered by a viewer', 'system');
  }
});
link.addEventListener('estopresult', (event) => {
  if (!event.detail.delivered) {
    showToast('No controller is transmitting - the drone watchdog has already disarmed it if it was flying.', 'warning');
  }
});
link.addEventListener('linkmode', (event) => {
  // The controller owns the handshake; viewers just adopt its verdict.
  if (link.isController) return;
  state.linkMode = event.detail.mode;
  state.linkModeKnown = event.detail.known;
  updateLinkModeDisplay();
});
link.addEventListener('ports', (event) => renderSerialPorts(event.detail.ports));
link.addEventListener('status', (event) => {
  const wasConnected = state.connected;
  state.currentPort = event.detail.port;
  setConnectionStatus(event.detail.connected);
  if (event.detail.connected) {
    if (!wasConnected) appendTerminal(`Server opened ${event.detail.port} at ${event.detail.baudRate} baud`, 'system');
    // Re-verify relay vs. direct on every connected status, even a redundant
    // one for an already-connected link - never assume a prior result still
    // applies (e.g. a new tab joining a session another client already
    // connected would otherwise never run the handshake at all).
    // Only the controller may transmit, so only it probes. Viewers learn the
    // result from the server's linkMode broadcast.
    if (link.isController) runIdentifyHandshake();
  } else if (wasConnected) {
    appendTerminal('Server serial port disconnected', 'system');
    resetLinkMode();
  }
});
link.addEventListener('packet', (event) => handlePacket(event.detail));
link.addEventListener('parseerror', (event) => {
  state.badFrames += event.detail.count;
  updatePacketRate();

  const details = [];
  if (event.detail.crcErrors) details.push(`${event.detail.crcErrors} CRC error(s)`);
  if (event.detail.versionErrors) details.push(`${event.detail.versionErrors} unsupported-version frame(s)`);
  const suffix = details.length ? `; ${details.join(', ')}` : '';
  appendTerminal(`Parser discarded ${event.detail.count} byte(s) while resynchronizing${suffix}`, 'system');

  for (const diagnostic of event.detail.diagnostics ?? []) {
    if (diagnostic.kind !== 'crc') continue;
    const received = diagnostic.receivedCrc.toString(16).padStart(4, '0').toUpperCase();
    const calculated = diagnostic.calculatedCrc.toString(16).padStart(4, '0').toUpperCase();
    appendTerminal(
      `CRC mismatch packet=${diagnostic.packetNumber} type=${diagnostic.type} length=${diagnostic.payloadLength} `
        + `received=0x${received} calculated=0x${calculated} input=[${bytesToHex(diagnostic.crcInput)}] `
        + `frame=[${bytesToHex(diagnostic.raw)}]`,
      'system',
    );
  }
});
link.addEventListener('error', (event) => {
  showToast(event.detail.message || String(event.detail), 'error');
  appendTerminal(event.detail.message || String(event.detail), 'system');
});

// Background tabs clamp main-thread timers to ~1 s, far beyond the 100 ms
// watchdog. Timers inside a dedicated worker are not throttled that way, so
// the worker supplies the tick; the page falls back to setInterval if workers
// are unavailable.
// The LED signal rides the same unthrottled tick, so a background controller
// tab keeps the base station from showing "no dashboard".
function onHeartbeatTick() {
  sendHeartbeat();
  sendIndicator();
}

function startHeartbeatTimer() {
  try {
    const source = `setInterval(() => postMessage(0), ${HEARTBEAT_INTERVAL_MS});`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = onHeartbeatTick;
    worker.onerror = () => { worker.terminate(); window.setInterval(onHeartbeatTick, HEARTBEAT_INTERVAL_MS); };
    return;
  } catch {
    // fall through
  }
  window.setInterval(onHeartbeatTick, HEARTBEAT_INTERVAL_MS);
}

function initialize() {
  bindTabs();
  bindEvents();
  renderModeRequestOptions();
  renderModeStatus();
  updateWatchdogStatus(null);
  renderLogPanel();
  renderGpsPanel();
  renderGenericBuilder();
  renderConfigForm();
  initializeMap();
  initializeOrientationView();
  setConnectionStatus(false);
  updatePacketRate();
  renderCharts();

  window.setInterval(updatePacketRate, 250);
  startHeartbeatTimer();
  appendTerminal('Dashboard ready. Connecting to the server-side serial bridge...', 'system');
  appendTerminal(`Loaded ${PACKET_SCHEMAS.length} packet schemas.`, 'system');
  link.start();
}

initialize();
