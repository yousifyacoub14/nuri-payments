// POST /api/approve  { accessToken, paymentId }
// Server-side approval. The payment is read back from Pi and checked against the
// signed-in player, the action in its metadata and the price we charge before approving.

const {
  setCors,
  readBody,
  shortDetail,
  apiKey,
  piRequest,
  verifyAccessToken,
  readCredentials,
  checkPayment,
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

  const problem = checkPayment(payment.data, uid);
  if (problem) return res.status(problem.status).json({ error: problem.error });

  let approved;
  try {
    approved = await piRequest("POST", path + "/approve", key);
  } catch (err) {
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!approved.ok) {
    return res.status(approved.status).json({
      error: "pi_approve_failed",
      upstream_status: approved.status,
      detail: shortDetail(approved.text),
    });
  }

  return res.status(200).json({
    ok: true,
    paymentId: credentials.paymentId,
    action: payment.data.metadata.action,
    amount: Number(payment.data.amount),
  });
};
