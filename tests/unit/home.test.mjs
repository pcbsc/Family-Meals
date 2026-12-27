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
