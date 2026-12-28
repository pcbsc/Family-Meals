// Our home on two phones: document keys, which settings travel, and which
// version wins when both phones changed something.
import { test } from "node:test";
import assert from "node:assert/strict";
import { docKey, parseKey, familySettings, takeTheirs, DEVICE_KEYS, HOME_STORES } from "../../js/home.js";
import { joinLink, parseJoin } from "../../js/share.js";

test("document keys survive any id, slashes included", () => {
  for (const [store, id] of [["dishes", "seed-bulgogi"], ["plan", "2026-12-27|dinner"], ["photos", "p/odd id?#1"], ["settings", "members"]]) {
    const key = docKey(store, id);
    assert.ok(!key.includes("/"), "Firestore ids can't have slashes");
    assert.deepEqual(parseKey(key), { store, id });
  }
  assert.equal(parseKey("no-store-here"), null);
  assert.equal(parseKey("dishes~%E0%A4%A"), null, "a broken key is ignored");
});

test("the Claude key, PIN and sharing setup never leave the phone", () => {
  const shared = familySettings({ apiKey: "sk-ant-x", pin: "1234", share: { familyId: "x" }, members: [{ name: "Mom" }], servings: 4, onboarded: true, gone: undefined });
  assert.deepEqual(shared, { members: [{ name: "Mom" }], servings: 4 });
  for (const k of ["apiKey", "pin", "share", "lastBackupAt", "onboarded", "starterBatch"]) assert.ok(DEVICE_KEYS.has(k));
  assert.deepEqual(HOME_STORES, ["dishes", "photos", "plan", "wishes", "shopping"]);
});

test("the later change wins", () => {
  assert.equal(takeTheirs({ theirAt: 200 }), true, "something new from the other phone");
  assert.equal(takeTheirs({ theirAt: 200, knownAt: 200 }), false, "already have it");
  assert.equal(takeTheirs({ theirAt: 200, knownAt: 300 }), false, "ours is newer");
  assert.equal(takeTheirs({ theirAt: 200, pendingAt: 250 }), false, "our unsent change is newer");
  assert.equal(takeTheirs({ theirAt: 300, pendingAt: 250 }), true, "theirs is newer than our unsent change");
});

test("a home join link says so; a list-only link doesn't", () => {
  const cfg = { apiKey: "AIzaSyD-abcdefghijklmnopqrstuvwxyz012", projectId: "our-family-menu", familyId: "A".repeat(32) };
  const home = joinLink({ ...cfg, home: true }, "https://example.com/meals/");
  assert.match(home, /&h=1$/);
  assert.deepEqual(parseJoin(new URLSearchParams(home.split("?")[1])), { ...cfg, home: true });
  const list = joinLink(cfg, "https://example.com/meals/");
  assert.deepEqual(parseJoin(new URLSearchParams(list.split("?")[1])), cfg);
});

test("page continuation includes both timestamp and the tie-breaking document", async () => {
  const { changeQuery, homeDocName } = await import("../../js/share.js");
  const cfg = { projectId: "family", familyId: "A".repeat(32) };
  const cursor = { sv: "2026-01-01T00:00:00.234Z", key: "dishes~last" };
  const query = changeQuery(cfg, cursor, 300);
  assert.deepEqual(query.orderBy.map((o) => o.field.fieldPath), ["sv", "__name__"]);
  assert.deepEqual(query.startAt, { before: false, values: [{ timestampValue: cursor.sv }, { referenceValue: homeDocName(cfg, cursor.key) }] });
  assert.equal(changeQuery(cfg, cursor.sv, 300).startAt, undefined);
});

test("pairing merges groceries and checkmarks without duplicating a dish or extra", async () => {
  const { mergeList } = await import("../../js/home.js");
  const a = { checked: { onion: true }, extras: [{ id: "a", text: "Milk" }], recipes: [{ dishId: "a" }] };
  const b = { checked: { rice: true }, extras: [{ id: "b", text: "milk", checked: true }, { id: "c", text: "Oil" }], recipes: [{ dishId: "a" }, { dishId: "b" }] };
  const merged = mergeList(a, b);
  assert.deepEqual(merged.checked, { onion: true, rice: true });
  assert.equal(merged.extras.length, 2);
  assert.equal(merged.extras[0].checked, true);
  assert.equal(merged.recipes.length, 2);
});
