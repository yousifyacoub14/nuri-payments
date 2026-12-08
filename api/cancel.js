// POST /api/cancel  { accessToken, paymentId }
// Developer-side cancel, allowed only for the signed-in player's own payment.

const {
  setCors,
  readBody,
  shortDetail,
  apiKey,
  piRequest,
  verifyAccessToken,
  readCredentials,
} = require("../lib/pi");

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

  const credentials = readCredentials(body);
  if (credentials.error) return res.status(400).json({ error: credentials.error });

  let uid;
  try {
    uid = await verifyAccessToken(credentials.accessToken);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!uid) return res.status(401).json({ error: "invalid_access_token" });

  const path = "/payments/" + encodeURIComponent(credentials.paymentId);
  let payment;
  try {
    payment = await piRequest("GET", path, key);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (payment.status === 404) return res.status(404).json({ error: "payment_not_found" });
  if (!payment.ok) {
    return res.status(payment.status).json({
      error: "pi_payment_lookup_failed",
      upstream_status: payment.status,
      detail: shortDetail(payment.text),
    });
  }
  if (!payment.data || payment.data.user_uid !== uid) {
    return res.status(403).json({ error: "payment_not_yours" });
  }
  if (payment.data.status && payment.data.status.developer_completed) {
    return res.status(409).json({ error: "already_completed" });
  }

  let cancelled;
  try {
    cancelled = await piRequest("POST", path + "/cancel", key);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!cancelled.ok) {
    return res.status(cancelled.status).json({
      error: "pi_cancel_failed",
      upstream_status: cancelled.status,
      detail: shortDetail(cancelled.text),
    });
  }

  return res.status(200).json({ ok: true, paymentId: credentials.paymentId });
};
