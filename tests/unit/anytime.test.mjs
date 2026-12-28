import { test } from "node:test";
import assert from "node:assert/strict";
import { mailbox, snapshotText } from "../../js/anytime.js";
import { readInvite } from "../../js/pair.js";

const time = Math.floor(Date.now() / 1000);
const seed = "12".repeat(32);
const text = snapshotText(1, { rows: { secret: [1, 1, true] },
  cards: [{ id: "seed-bulgogi", name: "Beef Bulgogi" }, { id: "family", name: "Grandma's stew" }], week: 0 });
test("an online invitation preserves the existing pairing secret", () => {
  const link = "https://pcbsc.github.io/Family-Meals/#/pair?k=" + seed;
  assert.equal(readInvite(link), seed);
  assert.equal(readInvite(link + "&mode=online"), seed);
  assert.equal(readInvite(link + "&mode=online&send=1"), undefined);
  assert.equal(readInvite(link.replace("pcbsc.github.io", "example.org")), undefined);
});
test("a new session opens just its encrypted snapshot, with stock and custom cards", async () => {
  const a = await mailbox(seed), b = await mailbox(seed);
  const event = await a.seal(1, text, time);
  const raw = JSON.stringify(event);
  assert.ok(!raw.includes(seed));
  assert.doesNotMatch(raw, /Grandma|Bulgogi|secret|family-menu/);
  const decoded = await b.open(JSON.parse(raw));
  assert.equal(decoded.cards[0].name, "Beef Bulgogi");
  assert.equal(decoded.cards[1].name, "Grandma's stew");
  assert.equal(decoded.role, 1);
  assert.deepEqual(decoded.rows.secret, [1, 1, true]);
  assert.notEqual(event.content, (await a.seal(1, text, time)).content);
  assert.equal(+event.tags[1][1], time + 30 * 86400);
  assert.notEqual(b.filter["#d"][0], b.filter["#d"][1]);
});
test("a different pairing, changed contents and expired events cannot be imported", async () => {
  const a = await mailbox(seed), stranger = await mailbox("23".repeat(32));
  const raw = JSON.stringify(await a.seal(1, text, time));
  await assert.rejects(stranger.open(JSON.parse(raw)));
  const altered = JSON.parse(raw);
  altered.content += "AAAA";
  await assert.rejects(a.open(altered));
  await assert.rejects(a.open(await a.seal(1, text, time - 31 * 86400)));
});
