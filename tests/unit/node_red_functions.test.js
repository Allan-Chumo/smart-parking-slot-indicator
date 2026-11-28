// Unit tests for the JavaScript inside the Node-RED function nodes (flow v2.0).
// Run with: node --test tests/unit/*.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const path = require("node:path");

const flows = require(path.join(__dirname, "..", "..", "node-red", "flows.json"));
const byName = (name) => flows.find((n) => n.name === name);
const SECRET = "unit-test-secret";

// Runs a function node's code the way Node-RED does, with fake flow/env/node objects.
function makeFunction(name, store = {}) {
  const def = byName(name);
  assert.ok(def, `function node "${name}" not found`);
  const flow = { get: (k) => store[k], set: (k, v) => { store[k] = v; } };
  const env = { get: (k) => ({ SMARTPARKING_HMAC_SECRET: SECRET, SLOT_COUNT: "3" })[k] };
  const node = { warn() {}, error() {}, status() {}, outputCount: def.outputs };
  const fn = new Function("msg", "flow", "env", "node", "crypto", def.func);
  return (msg) => fn(structuredClone(msg), flow, env, node, crypto);
}

// Builds a status message signed exactly like the ESP32 firmware does.
let seq = 0;
function signedStatus(slot, status, { distance = 8.5, uptime = 12000, boot = "3f19937d", key = SECRET, n } = {}) {
  const d = { slot, status, distance_cm: distance, uptime_ms: uptime, boot, seq: n ?? ++seq };
  const canonical = ["status", slot, status, distance.toFixed(1), uptime, boot, d.seq].join("|");
  d.sig = crypto.createHmac("sha256", key).update(canonical).digest("hex");
  return d;
}
const mqttMsg = (slot, payload, extra = {}) =>
  ({ topic: `smartparking/slot${slot}/status`, payload: typeof payload === "string" ? payload : JSON.stringify(payload), ...extra });
const outputIndex = (result) => (result ? result.findIndex((m) => m) : -1);

// ---------------------------------------------------------------- security gate
const VERIFY = "Verify signature, replay & schema";

test("Verify accepts a correctly signed status and strips the signature", () => {
  const verify = makeFunction(VERIFY);
  const out = verify(mqttMsg(2, signedStatus(2, "OCCUPIED", { distance: 6.04 })));
  assert.strictEqual(outputIndex(out), 0);
  assert.strictEqual(out[0].payload.status, "OCCUPIED");
  assert.strictEqual(out[0].payload.sig, undefined);
});

test("Verify rejects forged, modified and malformed messages", () => {
  const tampered = signedStatus(1, "AVAILABLE");
  tampered.status = "OCCUPIED";
  const injected = signedStatus(1, "OCCUPIED");
  injected.status = "OCCUPIED'); DROP TABLE parking_logs; --";
  const cases = {
    "unsigned v1 message": mqttMsg(1, { slot: 1, status: "OCCUPIED", distance_cm: 5, uptime_ms: 1 }),
    "status changed after signing": mqttMsg(1, tampered),
    "signed with the wrong key": mqttMsg(1, signedStatus(1, "OCCUPIED", { key: "wrong" })),
    "SQL injection in status": mqttMsg(1, injected),
    "not JSON": mqttMsg(1, "not json"),
    "slot does not match topic": mqttMsg(1, signedStatus(2, "OCCUPIED")),
    "slot out of range": mqttMsg(4, signedStatus(4, "OCCUPIED")),
    "distance out of range": mqttMsg(1, signedStatus(1, "OCCUPIED", { distance: 900 })),
  };
  for (const [label, msg] of Object.entries(cases)) {
    const out = makeFunction(VERIFY)(msg);
    assert.strictEqual(outputIndex(out), 3, label);
    assert.ok(out[3].payload.reason, label);
  }
});

test("Verify rejects a replayed message but silently ignores a retained copy", () => {
  const verify = makeFunction(VERIFY);
  const original = signedStatus(3, "OCCUPIED");
  assert.strictEqual(outputIndex(verify(mqttMsg(3, original))), 0);
  assert.strictEqual(verify(mqttMsg(3, original, { retain: true })), null);
  const replay = verify(mqttMsg(3, original));
  assert.strictEqual(outputIndex(replay), 3);
  assert.match(replay[3].payload.reason, /replay/);
});

test("Verify routes signed connection and event messages", () => {
  const verify = makeFunction(VERIFY);
  const conn = { state: "ONLINE", boot: "3f19937d", seq: 1 };
  conn.sig = crypto.createHmac("sha256", SECRET).update(["conn", "ONLINE", conn.boot, 1].join("|")).digest("hex");
  assert.strictEqual(outputIndex(verify({ topic: "smartparking/system/connection", payload: JSON.stringify(conn) })), 2);

  const ev = { slot: 1, from: "AVAILABLE", to: "OCCUPIED", distance_cm: 8, uptime_ms: 5, boot: "3f19937d", seq: 2 };
  ev.sig = crypto.createHmac("sha256", SECRET)
    .update(["event", 1, "AVAILABLE", "OCCUPIED", "8.0", 5, ev.boot, 2].join("|")).digest("hex");
  assert.strictEqual(outputIndex(verify({ topic: "smartparking/slot1/event", payload: JSON.stringify(ev) })), 1);
});

test("Verify rejects the old plain-text ONLINE connection message", () => {
  const out = makeFunction(VERIFY)({ topic: "smartparking/system/connection", payload: "ONLINE" });
  assert.strictEqual(outputIndex(out), 3);
});

// ---------------------------------------------------------------- storage
const STORE = "Store state change (parameterised)";
const verified = (slot, status, distance = 8.5) =>
  ({ payload: { slot, status, distance_cm: distance, uptime_ms: 12000, boot: "3f19937d", seq: 1 } });

test("Store builds a parameterised insert with no values in the SQL text", () => {
  const msg = makeFunction(STORE)(verified(2, "OCCUPIED", 6.04));
  assert.match(msg.topic, /^INSERT INTO parking_logs/);
  assert.doesNotMatch(msg.topic, /OCCUPIED|6\.04/);
  assert.strictEqual(msg.topic.split("$").length - 1, msg.payload.length);
  assert.deepStrictEqual(msg.payload.slice(0, 3), [2, "OCCUPIED", 6.04]);
});

test("Store skips repeated statuses and UNKNOWN, but stores changes and sensor faults", () => {
  const store = makeFunction(STORE);
  assert.ok(store(verified(1, "AVAILABLE")));
  assert.strictEqual(store(verified(1, "AVAILABLE", 30)), null);
  assert.strictEqual(store(verified(1, "UNKNOWN")), null);
  assert.ok(store(verified(2, "AVAILABLE")));
  assert.ok(store(verified(1, "OCCUPIED")));
  assert.ok(store(verified(1, "SENSOR_ERROR", -1)));
});

// ---------------------------------------------------------------- dashboard
test("Live view model lists every slot with status and distance", () => {
  const live = makeFunction("Live view model");
  live(verified(1, "OCCUPIED", 8.46));
  const view = live(verified(3, "SENSOR_ERROR", -1)).payload;
  assert.strictEqual(view.total, 3);
  assert.deepStrictEqual(view.slots.map((s) => s.status), ["OCCUPIED", "UNKNOWN", "SENSOR_ERROR"]);
  assert.strictEqual(view.slots[0].distance, 8.5);
  assert.strictEqual(view.slots[2].distance, null, "-1 means no reading");
});

test("Live view model keeps when a status started across heartbeats", () => {
  const live = makeFunction("Live view model");
  const first = live(verified(2, "AVAILABLE")).payload.slots[1];
  const heartbeat = live(verified(2, "AVAILABLE", 30)).payload.slots[1];
  assert.strictEqual(heartbeat.since, first.since);
  assert.ok(heartbeat.updated >= first.updated);
});

test("Live view model marks retained copies as last known, not live", () => {
  const live = makeFunction("Live view model");
  assert.strictEqual(live({ ...verified(1, "OCCUPIED"), retain: true }).payload.slots[0].retained, true);
  assert.strictEqual(live(verified(1, "OCCUPIED")).payload.slots[0].retained, false);
});

test("Verified status messages reach the live view and the database", () => {
  const verify = byName(VERIFY);
  const targets = verify.wires[0].map((id) => flows.find((n) => n.id === id).name);
  assert.ok(targets.includes("Live view model"));
  assert.ok(targets.includes(STORE));
  const view = byName("Live Parking View");
  assert.strictEqual(view.type, "ui-template");
  assert.ok(byName("Live view model").wires[0].includes(view.id));
});

test("Refresh button sends a non-retained REFRESH over the TLS broker", () => {
  const button = byName("Refresh button");
  assert.strictEqual(button.payload, "REFRESH");
  const out = flows.find((n) => n.id === button.wires[0][0]);
  assert.strictEqual(out.type, "mqtt out");
  assert.strictEqual(out.topic, "smartparking/command");
  assert.strictEqual(out.retain, "false");
  assert.strictEqual(out.broker, flows.find((n) => n.type === "mqtt-broker").id);
});

test("Recent activity shows the latest 10 rows in local time", () => {
  const msg = makeFunction("Recent activity query")({});
  assert.match(msg.topic, /datetime\(timestamp, 'localtime'\)/);
  assert.match(msg.topic, /FROM parking_logs ORDER BY id DESC LIMIT 10$/);
  assert.ok(byName("Write parking_logs").wires[0].includes(byName("Recent activity query").id));
});

test("Security events are counted and stored with a parameterised query", () => {
  const record = makeFunction("Record security event");
  record({ payload: { reason: "signature check failed", topic: "smartparking/slot1/status", raw: "{}" } });
  const [count, , insert] = record({ payload: { reason: "replay", topic: "smartparking/slot1/status", raw: "{}" } });
  assert.strictEqual(count.payload, 2);
  assert.strictEqual(insert.topic.split("$").length - 1, insert.payload.length);
});

// ---------------------------------------------------------------- configuration
test("Flow subscribes only to the project's three topic patterns", () => {
  const topics = flows.filter((n) => n.type === "mqtt in").map((n) => n.topic).sort();
  assert.deepStrictEqual(topics, ["smartparking/+/event", "smartparking/+/status", "smartparking/system/connection"]);
});

test("Broker uses TLS on port 8883 with certificate checks and a clean host name", () => {
  const broker = flows.find((n) => n.type === "mqtt-broker");
  assert.strictEqual(broker.broker, broker.broker.trim(), "hidden whitespace in broker address");
  assert.strictEqual(broker.broker, "broker.emqx.io");
  assert.strictEqual(Number(broker.port), 8883);
  assert.strictEqual(broker.usetls, true);
  assert.strictEqual(broker.clientid, "", "fixed client IDs clash between teammates");
  assert.strictEqual(flows.find((n) => n.id === broker.tls).verifyservercert, true);
});

test("No secrets are stored in the flow", () => {
  const text = JSON.stringify(flows);
  assert.doesNotMatch(text, /[0-9a-f]{64}/, "looks like a hard-coded HMAC secret");
});

test("Database path is not tied to one computer", () => {
  const db = flows.find((n) => n.type === "sqlitedb").db;
  assert.ok(!/^[A-Za-z]:\\|^\//.test(db), db);
});
