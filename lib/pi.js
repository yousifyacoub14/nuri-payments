// Shared helpers for the nuri-payments backend.
// The Pi API key is read only from process.env.PI_API_KEY and is never logged or returned.

const PI_API = "https://api.minepi.com/v2";
const ALLOWED_ORIGIN = "https://yousifyacoub14.github.io";

// The only purchases this backend will approve, and the only prices it accepts.
// metadata.action must be one of these keys, and payment.amount must equal its price.
// A price sent by the client is never trusted. Add new purchases here.
const ACTIONS = {
  buy_tokens: 1,
  rotate: 0.3,
  "delete": 0.5,
};

// Internal token economy: 1 Pi buys 100 tokens, an assist spends tokens.
const TOKENS_PER_PURCHASE = 100;
const SPEND_COSTS = {
  rotate: 10,
  "delete": 20,
};

const MAX_BODY_BYTES = 1000000;
const MAX_TOKEN_LENGTH = 4096;
const MAX_PAYMENT_ID_LENGTH = 200;
const AMOUNT_EPSILON = 1e-6;
const MEMORY_KEY = "__nuriFulfilledPayments";

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Vary", "Origin");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) reject(new Error("body_too_large"));
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", () => reject(new Error("body_read_failed")));
  });
}

function shortDetail(text) {
  try {
    const parsed = JSON.parse(text);
    const msg = parsed.error || parsed.message || text;
    return String(msg).slice(0, 200);
  } catch (err) {
    return String(text).slice(0, 200);
  }
}

function apiKey() {
  const key = process.env.PI_API_KEY;
  return typeof key === "string" && key.length > 0 ? key : null;
}

async function piRequest(method, pathname, key, body) {
  const headers = { Authorization: "Key " + key };
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await fetch(PI_API + pathname, init);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  return { ok: response.ok, status: response.status, data, text };
}

// The access token comes from Pi.authenticate() in the page. /me turns it into the
// app-specific uid, which is the only identity we trust.
async function verifyAccessToken(accessToken) {
  const response = await fetch(PI_API + "/me", {
    headers: { Authorization: "Bearer " + accessToken },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  if (!response.ok || !data || typeof data.uid !== "string" || data.uid.length === 0) return null;
  return data.uid;
}

function readCredentials(body) {
  const accessToken = body && body.accessToken;
  const paymentId = body && body.paymentId;
  if (!accessToken || typeof accessToken !== "string" || accessToken.length > MAX_TOKEN_LENGTH) {
    return { error: "missing_access_token" };
  }
  if (!paymentId || typeof paymentId !== "string" || paymentId.length > MAX_PAYMENT_ID_LENGTH) {
    return { error: "missing_payment_id" };
  }
  return { accessToken, paymentId };
}

// Returns null when the payment is safe to approve, otherwise {status, error}.
// Checks: it is this player's payment, it is not cancelled, it is a user-to-app payment,
// its metadata names a known action, its amount equals that action's price, and (when
// PI_APP_WALLET_ADDRESS is set) it pays our app wallet.
function checkPayment(payment, uid) {
  if (!payment || typeof payment !== "object") return { status: 502, error: "payment_unreadable" };
  if (payment.user_uid !== uid) return { status: 403, error: "payment_not_yours" };

  const status = payment.status || {};
  if (status.cancelled || status.user_cancelled) return { status: 409, error: "payment_cancelled" };
  if (payment.direction && /app[_ -]?to[_ -]?user|a2u/i.test(String(payment.direction))) {
    return { status: 400, error: "wrong_direction" };
  }

  const metadata = payment.metadata;
  const action = metadata && typeof metadata === "object" ? metadata.action : null;
  if (!action || typeof action !== "string" || !Object.prototype.hasOwnProperty.call(ACTIONS, action)) {
    return { status: 400, error: "unknown_action" };
  }

  const price = ACTIONS[action];
  const amount = Number(payment.amount);
  if (!isFinite(amount) || Math.abs(amount - price) > AMOUNT_EPSILON) {
    return { status: 400, error: "amount_mismatch" };
  }
  if (metadata.price !== undefined && Math.abs(Number(metadata.price) - price) > AMOUNT_EPSILON) {
    return { status: 400, error: "price_mismatch" };
  }

  const wallet = process.env.PI_APP_WALLET_ADDRESS;
  if (wallet && payment.to_address !== wallet) return { status: 403, error: "wrong_wallet" };

  return null;
}

function memorySet() {
  if (!globalThis[MEMORY_KEY]) globalThis[MEMORY_KEY] = new Set();
  return globalThis[MEMORY_KEY];
}

function storeConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (typeof url === "string" && url && typeof token === "string" && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

// One command against the Redis REST store. Throws when the store is missing or unhappy.
async function redis(command) {
  const store = storeConfig();
  if (!store) {
    const missing = new Error("store_unconfigured");
    missing.code = "store_unconfigured";
    throw missing;
  }
  const response = await fetch(store.url, {
    method: "POST",
    headers: { Authorization: "Bearer " + store.token, "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  if (!response.ok) {
    const failed = new Error("store_http_" + response.status);
    failed.code = "store_unavailable";
    throw failed;
  }
  if (!data || data.error) {
    const failed = new Error("store_error");
    failed.code = "store_unavailable";
    throw failed;
  }
  return data.result;
}

async function storeStatus() {
  if (!storeConfig()) return "unconfigured";
  try {
    const pong = await redis(["PING"]);
    return String(pong).toUpperCase() === "PONG" ? "up" : "down";
  } catch (err) {
    return "down";
  }
}

function balanceKey(uid) {
  return "nuri:tokens:" + uid;
}

async function getBalance(uid) {
  const raw = await redis(["GET", balanceKey(uid)]);
  const tokens = Number(raw);
  return Number.isFinite(tokens) && tokens > 0 ? tokens : 0;
}

const CREDIT_SCRIPT = [
  "local seen = redis.call('GET', KEYS[1])",
  "if seen then return {'replay', seen} end",
  "local balance = redis.call('INCRBY', KEYS[2], tonumber(ARGV[1]))",
  "redis.call('SET', KEYS[1], tostring(balance))",
  "return {'ok', tostring(balance)}",
].join("\n");

const SPEND_SCRIPT = [
  "local seen = redis.call('GET', KEYS[1])",
  "if seen then return {'replay', seen} end",
  "local balance = tonumber(redis.call('GET', KEYS[2]) or '0')",
  "local cost = tonumber(ARGV[1])",
  "if balance < cost then return {'insufficient', tostring(balance)} end",
  "local left = redis.call('DECRBY', KEYS[2], cost)",
  "redis.call('SET', KEYS[1], tostring(left), 'EX', 604800)",
  "return {'ok', tostring(left)}",
].join("\n");

// Credits a purchase once per payment id, atomically.
async function creditTokens(paymentId, uid, amount) {
  const result = await redis([
    "EVAL",
    CREDIT_SCRIPT,
    2,
    "nuri:credit:" + paymentId,
    balanceKey(uid),
    String(amount),
  ]);
  const status = Array.isArray(result) ? String(result[0]) : "error";
  const tokens = Array.isArray(result) ? Number(result[1]) : 0;
  return {
    credited: status === "ok" ? amount : 0,
    tokens: Number.isFinite(tokens) && tokens > 0 ? tokens : 0,
    replay: status === "replay",
  };
}

// Spends tokens once per request id, atomically.
async function spendTokens(uid, action, requestId) {
  const cost = SPEND_COSTS[action];
  if (!cost) throw new Error("unknown_spend_action");
  const result = await redis([
    "EVAL",
    SPEND_SCRIPT,
    2,
    "nuri:req:" + uid + ":" + requestId,
    balanceKey(uid),
    String(cost),
  ]);
  const status = Array.isArray(result) ? String(result[0]) : "error";
  const tokens = Array.isArray(result) ? Number(result[1]) : 0;
  return {
    status,
    tokens: Number.isFinite(tokens) && tokens >= 0 ? tokens : 0,
    cost,
    replay: status === "replay",
  };
}

// One reward per payment id. Durable when a Redis REST store is configured, otherwise
// per-instance memory; Pi's own developer_completed flag is checked before this too.
async function claimFulfilment(paymentId) {
  const key = "nuri:paid:" + paymentId;
  try {
    const result = await redis(["SET", key, "1", "NX"]);
    return { claimed: result === "OK", durable: true };
  } catch (err) {
    if (err.code === "store_unconfigured") {
      const set = memorySet();
      if (set.has(paymentId)) return { claimed: false, durable: false };
      set.add(paymentId);
      return { claimed: true, durable: false };
    }
    return { claimed: false, durable: true, error: "fulfilment_store_unavailable" };
  }
}

async function releaseFulfilment(paymentId) {
  const key = "nuri:paid:" + paymentId;
  try {
    await redis(["DEL", key]);
  } catch (err) {
    if (err.code === "store_unconfigured") memorySet().delete(paymentId);
  }
}

module.exports = {
  ACTIONS,
  TOKENS_PER_PURCHASE,
  SPEND_COSTS,
  storeStatus,
  getBalance,
  creditTokens,
  spendTokens,
  setCors,
  readBody,
  shortDetail,
  apiKey,
  piRequest,
  verifyAccessToken,
  readCredentials,
  checkPayment,
  claimFulfilment,
  releaseFulfilment,
};
