// POST /api/balance  { accessToken }   (GET /api/balance?accessToken=... also works)
// Returns the signed-in player's token balance.

const { setCors, readBody, apiKey, verifyAccessToken, getBalance } = require("../lib/pi");

function tokenFromQuery(req) {
  try {
    const host = "http://localhost";
    const parsed = new URL(req.url || "/", host);
    return parsed.searchParams.get("accessToken") || "";
  } catch (err) {
    return "";
  }
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const key = apiKey();
  if (!key) return res.status(500).json({ error: "missing_api_key" });

  let accessToken = "";
  if (req.method === "GET") {
    accessToken = (req.query && req.query.accessToken) || tokenFromQuery(req);
  } else {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    accessToken = body && body.accessToken;
  }

  if (!accessToken || typeof accessToken !== "string" || accessToken.length > 4096) {
    return res.status(400).json({ error: "missing_access_token" });
  }

  let uid;
  try {
    uid = await verifyAccessToken(accessToken);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!uid) return res.status(401).json({ error: "invalid_access_token" });

  try {
    const tokens = await getBalance(uid);
    return res.status(200).json({ ok: true, tokens: tokens });
  } catch (err) {
    return res.status(502).json({ error: err.code === "store_unconfigured" ? "store_unconfigured" : "store_unavailable" });
  }
};
