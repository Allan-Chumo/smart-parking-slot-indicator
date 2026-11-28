// Unit tests for the JavaScript inside the Node-RED function nodes.
// Run with: node --test tests/unit/*.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const flows = require(path.join(__dirname, "..", "..", "node-red", "flows.json"));
const byName = (name) => flows.find((n) => n.name === name);

function makeFunction(name) {
  const node = byName(name);
  assert.ok(node, `function node "${name}" not found`);
  const store = {};
  const flow = { get: (k) => store[k], set: (k, v) => { store[k] = v; } };
  const fn = new Function("msg", "flow", node.func);
  return (payload, topic, retain = false) => fn({ payload: structuredClone(payload), topic, retain }, flow);
}

const status = (slot, s, distance = 8.5, uptime = 12000) =>
  ({ slot, status: s, distance_cm: distance, uptime_ms: uptime });

test("Prepare Live Parking Log builds an insert for a valid status", () => {
  const prepare = makeFunction("Prepare Live Parking Log");
  const msg = prepare(status(2, "OCCUPIED", 6.04, 4000.9));
  assert.match(msg.topic, /^INSERT INTO parking_logs/);
  assert.match(msg.topic, /VALUES \(2, 'OCCUPIED', 6\.04, 4000, datetime\('now', 'localtime'\)\);$/);
});

test("Prepare Live Parking Log skips repeated statuses but logs changes", () => {
  const prepare = makeFunction("Prepare Live Parking Log");
  assert.ok(prepare(status(1, "AVAILABLE")));
  assert.strictEqual(prepare(status(1, "AVAILABLE", 30, 20000)), null);
  assert.ok(prepare(status(2, "AVAILABLE")));
  assert.ok(prepare(status(1, "OCCUPIED")));
});

test("Prepare Live Parking Log ignores retained messages replayed on connect", () => {
  const prepare = makeFunction("Prepare Live Parking Log");
  assert.strictEqual(prepare(status(1, "OCCUPIED"), undefined, true), null);
  // The next live message with the same status is still logged.
  assert.ok(prepare(status(1, "OCCUPIED")));
});

test("Status inputs mark only broker replays as retained", () => {
  for (const input of flows.filter((n) => n.type === "mqtt in")) {
    assert.strictEqual(input.rap, false, input.name);
  }
});

test("Parking Summary marks retained messages as last known, not live", () => {
  const summary = makeFunction("Parking Summary");
  const replayed = summary(status(1, "OCCUPIED"), undefined, true).payload;
  assert.strictEqual(replayed.slots[0].retained, true);
  assert.strictEqual(replayed.device, "UNKNOWN");
  const live = summary(status(1, "OCCUPIED")).payload;
  assert.strictEqual(live.slots[0].retained, false);
  assert.strictEqual(live.device, "ONLINE");
});

test("Prepare Live Parking Log rejects invalid messages", () => {
  const prepare = makeFunction("Prepare Live Parking Log");
  for (const bad of [
    null,
    status(0, "OCCUPIED"),
    status(4, "OCCUPIED"),
    status(1, "SENSOR_ERROR"),
    status(1, "UNKNOWN"),
    status(1, "OCCUPIED'); DROP TABLE parking_logs; --"),
    status(1, "OCCUPIED", "abc"),
    { slot: 1, status: "OCCUPIED", distance_cm: 5 },
  ]) {
    assert.strictEqual(prepare(bad), null, JSON.stringify(bad));
  }
});

test("Parking Summary counts available and occupied slots", () => {
  const summary = makeFunction("Parking Summary");
  summary(status(1, "OCCUPIED"));
  const msg = summary(status(2, "AVAILABLE"));
  assert.strictEqual(msg.available, 1);
  assert.strictEqual(msg.occupied, 1);
  assert.strictEqual(msg.payload.unknown, 1);
  assert.strictEqual(msg.payload.full, false);
  assert.deepStrictEqual(msg.payload.slots.map((s) => s.status), ["OCCUPIED", "AVAILABLE", "UNKNOWN"]);
});

test("Parking Summary alerts when all slots are occupied", () => {
  const summary = makeFunction("Parking Summary");
  [1, 2, 3].forEach((s) => summary(status(s, "OCCUPIED")));
  const msg = summary(status(3, "OCCUPIED"));
  assert.strictEqual(msg.occupied, 3);
  assert.strictEqual(msg.payload.full, true);
});

test("Parking Summary ignores unknown slots", () => {
  assert.strictEqual(makeFunction("Parking Summary")(status(9, "OCCUPIED")), null);
});

test("Parking Summary keeps distance and when the status started", () => {
  const summary = makeFunction("Parking Summary");
  const first = summary(status(1, "OCCUPIED", 8.46)).payload.slots[0];
  assert.strictEqual(first.distance, 8.5);
  const heartbeat = summary(status(1, "OCCUPIED", 9)).payload.slots[0];
  assert.strictEqual(heartbeat.since, first.since);
  assert.ok(heartbeat.updated >= first.updated);
  assert.strictEqual(summary(status(1, "SENSOR_ERROR", -1)).payload.slots[0].distance, null);
  assert.strictEqual(summary(status(1, "<script>")).payload.slots[0].status, "UNKNOWN");
});

test("Parking Summary tracks the ESP32 connection", () => {
  const summary = makeFunction("Parking Summary");
  const topic = "smartparking/system/connection";
  assert.strictEqual(summary("OFFLINE", topic).payload.device, "OFFLINE");
  assert.strictEqual(summary("garbage", topic), null);
  assert.strictEqual(summary(status(2, "AVAILABLE")).payload.device, "ONLINE");
});

test("Live view template receives the summary", () => {
  const view = byName("Live Parking View");
  assert.strictEqual(view.type, "ui-template");
  assert.ok(byName("Parking Summary").wires[0].includes(view.id));
});

test("Refresh button sends a non-retained REFRESH command", () => {
  const button = byName("Refresh Button");
  assert.strictEqual(button.payload, "REFRESH");
  const out = flows.find((n) => n.id === button.wires[0][0]);
  assert.strictEqual(out.type, "mqtt out");
  assert.strictEqual(out.topic, "smartparking/command");
  assert.strictEqual(out.retain, "false");
});

test("Recent activity shows the latest 10 logged rows", () => {
  const msg = new Function("msg", byName("Query Recent Activity").func)({});
  assert.match(msg.topic, /^SELECT .* FROM parking_logs ORDER BY id DESC LIMIT 10;$/);
});

test("Flow subscribes to all three slot status topics", () => {
  const topics = flows.filter((n) => n.type === "mqtt in" && n.topic.endsWith("/status")).map((n) => n.topic).sort();
  assert.deepStrictEqual(topics, [1, 2, 3].map((s) => `smartparking/slot${s}/status`));
});

test("Database path is not tied to one computer", () => {
  const db = flows.find((n) => n.type === "sqlitedb").db;
  assert.ok(!/^[A-Za-z]:\\|^\//.test(db), db);
});
