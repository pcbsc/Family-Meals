// Direct mode uses a private two-phone link. Optional online mode uses anytime.js. PeerJS handles discovery and WebRTC negotiation.
// Only opaque IDs reach signaling. Use STUN only, never a TURN data relay.
import { db, state, refresh } from "./store.js";
import { capture, cardsFor, merge } from "./pair-data.js";

const KEY = "pair-sync";
const encoder = new TextEncoder();
const random = n => crypto.getRandomValues(new Uint8Array(n));
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const listeners = new Set();
let config, mail, peer, channel, retry, timer, status = "", generation = 0;
let pending = Promise.resolve();
const notify = text => { status = text; for (const fn of listeners) fn(text); };
export function watchPair(fn) {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}
export const paired = () => !!config;
export const onlineSync = () => !!config?.anytime;
export const invite = () => config?.role === 1 ? "https://pcbsc.github.io/Family-Meals/#/pair?k=" + config.secret + (onlineSync() ? "&mode=online" : "") : "";
export const readInvite = text => text.trim().match(/^(?:https:\/\/pcbsc\.github\.io\/Family-Meals\/)?#\/pair\?k=([a-f0-9]{64})(?:&mode=online)?$/)?.[1];
const save = c => db.put("settings", c, { quiet: true });
const waiting = "Waiting for the other phone. Keep Family Menu open on both phones.";
const current = () => document.visibilityState !== "hidden" && navigator.onLine;
function queue(fn) {
  pending = pending.then(fn).catch(() => {
    notify("Sync paused. Check free space and try connecting again.");
    channel?.close();
  });
  return pending;
}

function stop() {
  generation++;
  mail?.close();
  mail = null;
  clearTimeout(retry);
  clearTimeout(timer);
  channel = null;
  const old = peer;
  peer = null;
  old?.destroy();
}

export async function disconnectPair() {
  stop();
  config = null;
  await pending;
  await db.remove("settings", KEY, { quiet: true });
  notify("");
}

export async function switchMode(anytime) {
  const c = config;
  if (!c) return;
  stop();
  await queue(async () => {
    if (config !== c) return;
    capture(state, c);
    c.anytime = anytime;
    await save(c);
  });
  await reconnect();
}

export async function pairPhones(secret, anytime = false) {
  if (state.settings.share || paired()) throw new Error("Disconnect the current phone link first.");
  if (!crypto.subtle || (!anytime && !window.RTCPeerConnection)) throw new Error("Open Family Menu in Chrome or Safari to connect.");
  if (secret !== undefined && !/^[a-f0-9]{64}$/.test(secret)) throw new Error("Use a complete, private Family Menu link.");
  const c = { key: KEY, anytime, secret: secret || hex(random(32)), role: secret ? 0 : 1, rows: {} };
  capture(state, c, true);
  await save(c);
  config = c;
  reconnect();
}

async function push(force = false) {
  const c = config;
  if (!c) return;
  const changed = capture(state, c);
  if (changed) await save(c);
  if ((changed || force) && config === c) mail?.schedule();
  if ((changed || force) && channel?.ready && config === c) await channel.snapshot();
}

export async function startPair() {
  if (!state.settings.share) config = await db.get("settings", KEY);
  db.onChange((name, value) => {
    if (!config || (name === "settings" && value?.key !== "main")) return;
    if (config.anytime) {
      queue(() => push());
    } else {
      clearTimeout(timer);
      timer = setTimeout(() => queue(() => push()), 180);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!config) return;
    if (!current()) { queue(() => push()); stop(); }
    else reconnect();
  });
  window.addEventListener("offline", () => { if (config) { stop(); notify("Offline. Changes stay on this phone until you reconnect."); } });
  window.addEventListener("online", () => { if (config) reconnect(); });
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", () => { if (config && !peer && !mail) reconnect(); });
  if (config) reconnect();
}

// Capture edits made while a message was in flight before comparing versions.
async function receive(c, msg) {
  const local = capture(state, c);
  const { rows, writes, changed } = merge(state, c, msg.rows, msg.cards);
  if (!changed) {
    if (local) await save(c);
    return local;
  }
  const next = { ...c, rows };
  writes.settings.set(KEY, next);
  await db.applyPairChanges(writes, state);
  c.rows = rows;
  if (location.hash.startsWith("#/shop")) window.dispatchEvent(new Event("paired-shopping"));
  else if (!location.hash.startsWith("#/settings")) refresh();
  return local || c.anytime;
}

function attach(conn, key, c, gen) {
  if (gen !== generation || channel || conn.serialization !== "raw") { conn.close(); return; }
  channel = conn;
  const live = () => channel === conn && generation === gen;
  const myNonce = hex(random(16));
  let otherNonce = "", got = false, ack = false, seq = 0, last = 0, expires = Date.now() + 22000;
  const check = setInterval(() => {
    if (!live()) return clearInterval(check);
    if (Date.now() > expires) return drop();
    if (conn.ready) queue(() => send({ ping: true }));
  }, 7000);
  function drop() {
    clearInterval(check);
    if (!live()) return;
    channel = null;
    conn.close();
    notify(waiting);
  }
  conn.drop = drop;
  conn.on("close", drop);
  conn.on("error", drop);

  // Ordered 12 KiB frames stay below mobile data-channel message limits.
  async function send(body) {
    if (!live() || !conn.open) return;
    const iv = random(12);
    const plain = encoder.encode(JSON.stringify({ role: c.role, to: otherNonce, seq: ++seq, ...body }));
    const bytes = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
    if (!live()) return;
    const frame = new Uint8Array(12 + bytes.length);
    frame.set(iv);
    frame.set(bytes, 12);
    conn.send(String(frame.length));
    for (let i = 0; i < frame.length; i += 12288) conn.send(frame.slice(i, i + 12288).buffer);
  }
  let version = 0;
  conn.snapshot = async () => {
    ack = false;
    notify("Updating both phones…");
    await send({ version: ++version, rows: c.rows, cards: cardsFor(state, c.rows), week: state.settings.weekStartsOn });
  };
  conn.on("open", () => queue(() => send({ hello: myNonce })));
  let frame, offset = 0, week;
  async function handle(data) {
    if (!live()) return;
    if (typeof data === "string") {
      if (frame || !/^\d+$/.test(data) || +data < 28 || +data > 16000000) return drop();
      frame = new Uint8Array(+data);
      offset = 0;
      return;
    }
    if (!frame || !data.byteLength || offset + data.byteLength > frame.length) return drop();
    frame.set(new Uint8Array(data), offset);
    offset += data.byteLength;
    if (offset !== frame.length) return;
    const packet = frame;
    frame = null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: packet.slice(0, 12) }, key, packet.slice(12));
    const msg = JSON.parse(new window.TextDecoder().decode(plain));
    if (!live() || msg.role !== 1 - c.role || msg.seq !== ++last) return drop();
    expires = Date.now() + 30000;
    if (msg.hello && !otherNonce) {
      otherNonce = msg.hello;
      await send({ ready: true });
      return;
    }
    if (!otherNonce || msg.to !== myNonce) return drop();
    if (msg.ready && !conn.ready) {
      conn.ready = true;
      return push(true);
    }
    if (!conn.ready) return drop();
    if (msg.rows) {
      week = msg.week;
      const local = await receive(c, msg);
      if (!live()) return;
      got = true;
      await send({ ack: msg.version });
      if (local) await conn.snapshot();
    }
    if (msg.ack === version) ack = true;
    if (live() && got && ack) notify(week === state.settings.weekStartsOn
      ? "Connected • Both phones are up to date"
      : "Connected. Set the same week start in Settings on both phones to see the same shopping week.");
  }
  conn.on("data", data => queue(() => handle(data).catch(drop)));
}

export async function reconnect() {
  stop();
  const gen = generation, c = config;
  if (!c) return;
  if (!current()) { notify(c.anytime ? "Offline. Updates will send when you reconnect." : "Open both phones online to sync."); return; }
  if (c.anytime) {
    notify("Checking for encrypted updates…");
    const live = () => gen === generation && config === c && c.anytime;
    try {
      const { openMail } = await import("./anytime.js");
      await queue(async () => {
        if (!live()) return;
        if (capture(state, c)) await save(c);
        const transport = await openMail(c, {
          live, save, notify, queue, apply: receive,
          snapshot: () => ({ rows: c.rows, cards: cardsFor(state, c.rows), week: state.settings.weekStartsOn }),
        });
        if (live()) mail = transport;
        else transport?.close();
      });
    } catch {
      if (live()) {
        notify("Saved on this phone • Retrying online automatically");
        retry = setTimeout(reconnect, 12000);
      }
    }
    return;
  }
  notify(waiting);
  const again = () => {
    if (gen !== generation) return;
    stop();
    notify("Trying again automatically. Open both phones on the same Wi-Fi if needed.");
    retry = setTimeout(reconnect, 6000);
  };
  try {
    const { Peer } = await import("../vendor/peerjs.mjs");
    const id = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode("family-menu-v1:" + c.secret))));
    const bytes = new Uint8Array(c.secret.match(/../g).map(b => parseInt(b, 16)));
    const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    if (gen !== generation) return;
    const p = new Peer("fm-" + id + c.role, { secure: true, config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] } });
    peer = p;
    const target = "fm-" + id + (1 - c.role);
    p.on("connection", conn => {
      if (c.role === 1 && conn.peer === target) attach(conn, key, c, gen);
      else conn.close();
    });
    p.on("call", call => call.close());
    p.on("disconnected", again);
    p.on("error", e => {
      if (gen !== generation) return;
      if (e.type === "peer-unavailable") channel?.drop();
      else again();
    });
    let attempts = 0;
    const dial = () => {
      if (gen !== generation) return;
      if (!p.open && ++attempts >= 3) return again();
      if (p.open && !channel && c.role === 0) {
        const conn = p.connect(target, { reliable: true, serialization: "raw" });
        if (conn) attach(conn, key, c, gen);
      }
      if (gen === generation) retry = setTimeout(dial, 8000);
    };
    p.on("open", () => { clearTimeout(retry); dial(); });
    retry = setTimeout(dial, 8000);
  } catch { again(); }
}
