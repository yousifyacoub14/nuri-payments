// POST /api/approve  { paymentId }
// Server-side approval step of the Pi payment flow.
// The Pi API key is read only from process.env.PI_API_KEY and is never returned or logged.

const PI_API = "https://api.minepi.com/v2";
const ALLOWED_ORIGIN = "https://yousifyacoub14.github.io";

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
      if (raw.length > 1000000) reject(new Error("body_too_large"));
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

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });

  const key = process.env.PI_API_KEY;
  if (!key) return res.status(500).json({ error: "missing_api_key" });

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const paymentId = body && body.paymentId;
  if (!paymentId || typeof paymentId !== "string") {
    return res.status(400).json({ error: "missing_payment_id" });
  }

  try {
    const upstream = await fetch(
      PI_API + "/payments/" + encodeURIComponent(paymentId) + "/approve",
      { method: "POST", headers: { Authorization: "Key " + key } }
    );
    const text = await upstream.text();
    if (!upstream.ok) {
      return res
        .status(upstream.status)
        .json({ error: "pi_approve_failed", upstream_status: upstream.status, detail: shortDetail(text) });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
};
