// GET /api/health -> {"ok":true,"store":"up"|"down"|"unconfigured"}
// Confirms the deployment and the token store are working before Pi is involved.

const { setCors, storeStatus } = require("../lib/pi");

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "method_not_allowed" });
  }
  const store = await storeStatus();
  return res.status(200).json({ ok: true, store: store });
};
