// POST /api/spend  { accessToken, action: "rotate" | "delete", requestId }
// Spends tokens for one assist. Idempotent per requestId, so a retry never charges twice.

const { setCors, readBody, apiKey, verifyAccessToken, spendTokens, SPEND_COSTS } = require("../lib/pi");

const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });

  const key = apiKey();
  if (!key) return res.status(500).json({ error: "missing_api_key" });

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const accessToken = body && body.accessToken;
  if (!accessToken || typeof accessToken !== "string" || accessToken.length > 4096) {
    return res.status(400).json({ error: "missing_access_token" });
  }

  const action = body && body.action;
  if (!action || typeof action !== "string" || !Object.prototype.hasOwnProperty.call(SPEND_COSTS, action)) {
    return res.status(400).json({ error: "unknown_action" });
  }

  const requestId = body && body.requestId;
  if (!requestId || typeof requestId !== "string" || !REQUEST_ID.test(requestId)) {
    return res.status(400).json({ error: "missing_request_id" });
  }

  let uid;
  try {
    uid = await verifyAccessToken(accessToken);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!uid) return res.status(401).json({ error: "invalid_access_token" });

  let result;
  try {
    result = await spendTokens(uid, action, requestId);
  } catch (err) {
    return res.status(502).json({ error: err.code === "store_unconfigured" ? "store_unconfigured" : "store_unavailable" });
  }

  if (result.status === "insufficient") {
    return res.status(402).json({ error: "insufficient_tokens", tokens: result.tokens });
  }
  if (result.status !== "ok" && result.status !== "replay") {
    return res.status(502).json({ error: "store_unavailable" });
  }

  const payload = { ok: true, tokens: result.tokens, action: action, cost: result.cost };
  if (result.replay) payload.replay = true;
  return res.status(200).json(payload);
};
