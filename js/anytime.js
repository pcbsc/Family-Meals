// Optional asynchronous transport. Each phone replaces one signed NIP-78
// document. Relays can see ciphertext and traffic metadata, never the invite.
// A fresh upload is only confirmed after a relay acknowledges the event.
import { finalizeEvent, verifyEvent, getPublicKey } from "../vendor/nostr.mjs";
import { STARTER_DISHES } from "./seed.js";

const HOSTS = ["relay.primal.net", "relay.nostr.com"];
const KIND = 30078, DAY = 86400;
const utf8 = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const starters = new Map(STARTER_DISHES.map(d => ["seed-" + d.seedKey, d]));
const hash = async input => new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(input)));
function base64(data) {
  let s = "";
  for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(s);
}
async function transform(bytes, codec) {
  const stream = new Blob([bytes]).stream().pipeThrough(codec);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function mailbox(secret) {
  // The invite is 256 random bits. Use separate domain labels for signing,
  // storage encryption and the existing direct channel.
  const derive = label => hash("family-menu:mail:v1:" + label + ":" + secret);
  const signing = await derive("sign");
  const author = getPublicKey(signing);
  const key = await crypto.subtle.importKey("raw", await derive("encrypt"), "AES-GCM", false, ["encrypt", "decrypt"]);
  const tags = await Promise.all([0, 1].map(async role => base64(await derive("slot-" + role))));
  const params = (role, iv) => ({ name: "AES-GCM", iv, additionalData: utf8.encode(tags[role]) });
  return {
    filter: { kinds: [KIND], authors: [author], "#d": tags, limit: 2 },
    async seal(role, text, created) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      let data = utf8.encode(text);
      const gzip = typeof globalThis.CompressionStream === "function";
      if (gzip) data = await transform(data, new globalThis.CompressionStream("gzip"));
      const body = new Uint8Array(data.length + 1);
      body[0] = gzip ? 1 : 0;
      body.set(data, 1);
      const encrypted = new Uint8Array(await crypto.subtle.encrypt(params(role, iv), key, body));
      const content = base64(iv) + base64(encrypted);
      return finalizeEvent({ kind: KIND, created_at: created, content,
        tags: [["d", tags[role]], ["expiration", String(created + 30 * DAY)]] }, signing);
    },
    async open(event) {
      if (event?.pubkey !== author || event.kind !== KIND || !Number.isSafeInteger(event.created_at) ||
        event.created_at > now() + 600 || event.created_at < now() - 30 * DAY ||
        typeof event.content !== "string" || event.content.length > 980000 ||
        !Array.isArray(event.tags) || !verifyEvent(event)) throw new Error("Invalid update");
      const role = tags.indexOf(event.tags.find(t => t[0] === "d")?.[1]);
      if (role < 0) throw new Error("Unrecognized slot");
      const bytes = Uint8Array.from(atob(event.content), c => c.charCodeAt(0));
      const body = new Uint8Array(await crypto.subtle.decrypt(params(role, bytes.slice(0, 12)), key, bytes.slice(12)));
      let data = body.slice(1);
      if (body[0] === 1) data = await transform(data, new globalThis.DecompressionStream("gzip"));
      const msg = JSON.parse(new globalThis.TextDecoder().decode(data));
      if (msg.version !== 1 || msg.role !== role || !msg.rows || !Array.isArray(msg.cards)) throw new Error("Unsupported snapshot");
      for (const card of msg.cards) if (starters.has(card.id) && !card.name) Object.assign(card, starters.get(card.id));
      return msg;
    },
  };
}

export function snapshotText(role, { rows, cards, week }) {
  // Rebuild stock cards from the bundled catalog on receipt. Both devices
  // already have those recipes, even if one has removed them from its menu.
  const compact = cards.map(d => starters.has(d.id) ? { id: d.id } : d);
  return JSON.stringify({ version: 1, role, week, rows, cards: compact });
}

export async function openMail(c, { live, queue, snapshot, apply, save, notify }) {
  const box = await mailbox(c.secret);
  if (!live()) return;
  const links = [];
  let stopped = false, scheduled, dirty = true, otherWeek, lastSent = 0, myLatest = 0;
  const active = () => !stopped && live();
  const report = () => {
    if (!active()) return;
    const saved = !dirty && links.some(l => l.ready && l.confirmed && l.confirmed === c.mail?.event.id);
    if (saved) notify(otherWeek != null && otherWeek !== snapshot().week
      ? "Saved online. Match your week start in Settings on both phones."
      : "Saved online • Ready for the other phone");
    else if (links.some(l => l.ready)) notify("Saving encrypted updates…");
    else notify("Connecting… Changes are safe on this phone.");
  };
  function schedule() {
    if (!active()) return;
    dirty = true;
    report();
    clearTimeout(scheduled);
    scheduled = setTimeout(() => queue(publish), Math.max(60, lastSent + 1200 - Date.now()));
  }
  async function publish() {
    if (!active() || !links.some(l => l.ready)) return;
    const text = snapshotText(c.role, snapshot());
    const digest = base64(await hash(text));
    if (!active()) return;
    if (digest !== c.mail?.digest || c.mail.event.created_at < Math.max(myLatest, now() - 7 * DAY)) {
      const created = Math.max(now(), myLatest + 1, (c.mail?.event.created_at || 0) + 1);
      const event = await box.seal(c.role, text, created);
      if (!active()) return;
      if (event.content.length > 980000) {
        notify("Update too large. Your data is safe here. Switch both phones to direct sync.");
        return;
      }
      c.mail = { digest, event };
      await save(c);
    }
    if (!active()) return;
    dirty = false;
    const event = c.mail.event;
    for (const link of links) {
      if (!link.ready || link.ws.readyState !== 1 || link.confirmed === event.id || link.sending === event.id) continue;
      if (link.host === "relay.nostr.com" && event.content.length > 128000) continue;
      link.sending = event.id;
      lastSent = Date.now();
      link.ws.send(JSON.stringify(["EVENT", event]));
      clearTimeout(link.timeout);
      link.timeout = setTimeout(() => link.ws.close(), 15000);
    }
    report();
  }

  function connect(link) {
    if (!active()) return;
    const ws = new globalThis.WebSocket("wss://" + link.host);
    Object.assign(link, { ws, ready: false, sending: "", confirmed: "" });
    const current = () => active() && link.ws === ws && ws.readyState === 1;
    link.timeout = setTimeout(() => ws.close(), 16000);
    ws.onopen = () => {
      if (current()) ws.send(JSON.stringify(["REQ", "sync", box.filter]));
    };
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 1000000) return;
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (!Array.isArray(m)) return;
      queue(async () => {
        if (!current()) return;
        const [type, id, item] = m;
        if (id === "check" && type === "EOSE") { clearTimeout(link.health); ws.send(JSON.stringify(["CLOSE", "check"])); return; }
        if (type === "CLOSED" && id === "sync") return ws.close();
        if (type === "EOSE" && id === "sync" && !link.ready) {
          clearTimeout(link.timeout);
          link.ready = true;
          schedule();
        } else if (type === "OK" && id === link.sending) {
          if (item !== true) return ws.close();
          clearTimeout(link.timeout);
          link.confirmed = id;
          link.sending = "";
          link.delay = 3000;
          report();
        } else if (type === "EVENT" && id === "sync") {
          let msg;
          try { msg = await box.open(item); } catch { return; }
          if (!current()) return;
          if (msg.role === c.role) myLatest = Math.max(myLatest, item.created_at);
          if (msg.role === c.role && item.id === c.mail?.event.id) {
            link.confirmed = item.id;
            report();
            return;
          }
          if (msg.role !== c.role) otherWeek = msg.week;
          const changed = await apply(c, msg);
          if (changed || msg.role === c.role) schedule();
          else report();
        }
      });
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      clearTimeout(link.health);
      clearTimeout(link.timeout);
      if (!active()) return;
      link.ready = false;
      report();
      if (!links.some(l => l.ready)) notify("Saved on this phone • Retrying online automatically");
      link.retry = setTimeout(() => connect(link), link.delay);
      link.delay = Math.min(link.delay * 2, 60000);
    };
  }
  for (const host of HOSTS) {
    const link = { host, delay: 3000 };
    links.push(link);
    connect(link);
  }
  // Detect stale sockets after network transitions even if no close arrives.
  const timer = setInterval(() => {
    for (const link of links) if (link.ready && link.ws.readyState === 1) {
      link.ws.send(JSON.stringify(["REQ", "check", { ...box.filter, since: now(), limit: 1 }]));
      clearTimeout(link.health);
      link.health = setTimeout(() => link.ws.close(), 18000);
    }
  }, 90000);
  return {
    schedule,
    close() {
      stopped = true;
      clearInterval(timer);
      clearTimeout(scheduled);
      for (const l of links) {
        clearTimeout(l.timeout);
        clearTimeout(l.health);
        clearTimeout(l.retry);
        l.ws.close();
      }
    },
  };
}
