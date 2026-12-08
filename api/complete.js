// POST /api/complete  { accessToken, paymentId, txid }
// Server-side completion. Runs the same checks as approve, refuses a payment that is
// already completed, and grants what was bought only once per payment id.
// A buy_tokens payment credits TOKENS_PER_PURCHASE tokens to the player.

const {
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
  creditTokens,
  TOKENS_PER_PURCHASE,
} = require("../lib/pi");

async function creditOnce(paymentId, uid) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await creditTokens(paymentId, uid, TOKENS_PER_PURCHASE);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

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

  const txid = body && body.txid;
  if (!txid || typeof txid !== "string" || txid.length > 200) {
    return res.status(400).json({ error: "missing_txid" });
  }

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

  const action = payment.data.metadata.action;
  const alreadyCompleted = Boolean(payment.data.status && payment.data.status.developer_completed);

  if (action === "buy_tokens") {
    // Pi already has this payment as completed: the money is in, so make sure the
    // tokens exist. creditOnce is keyed by payment id, so this cannot double credit.
    if (alreadyCompleted) {
      let credited;
      try {
        credited = await creditOnce(credentials.paymentId, uid);
      } catch (err) {
        return res.status(502).json({ error: "credit_failed", paymentId: credentials.paymentId });
      }
      return res.status(200).json({
        ok: true,
        paymentId: credentials.paymentId,
        action: action,
        amount: Number(payment.data.amount),
        tokens: credited.tokens,
        credited: credited.credited,
        replay: true,
      });
    }

    let claim;
    try {
      claim = await claimFulfilment(credentials.paymentId);
    } catch (err) {
      return res.status(502).json({ error: "fulfilment_store_unavailable" });
    }
    if (!claim.claimed) {
      if (claim.error) return res.status(502).json({ error: claim.error });
      // Another call is completing this payment right now: credit idempotently and answer.
      let credited;
      try {
        credited = await creditOnce(credentials.paymentId, uid);
      } catch (err) {
        return res.status(502).json({ error: "credit_failed", paymentId: credentials.paymentId });
      }
      return res.status(200).json({
        ok: true,
        paymentId: credentials.paymentId,
        action: action,
        amount: Number(payment.data.amount),
        tokens: credited.tokens,
        credited: credited.credited,
        replay: true,
      });
    }

    let completed;
    try {
      completed = await piRequest("POST", path + "/complete", key, { txid: txid });
    } catch (err) {
      await releaseFulfilment(credentials.paymentId);
      return res.status(502).json({ error: "pi_unreachable" });
    }
    if (!completed.ok) {
      await releaseFulfilment(credentials.paymentId);
      return res.status(completed.status).json({
        error: "pi_complete_failed",
        upstream_status: completed.status,
        detail: shortDetail(completed.text),
      });
    }

    let credited;
    try {
      credited = await creditOnce(credentials.paymentId, uid);
    } catch (err) {
      // Pi has the payment completed. The claim stays so a retry cannot complete twice;
      // a retry hits the alreadyCompleted branch above and credits then.
      return res.status(502).json({ error: "credit_failed", paymentId: credentials.paymentId });
    }

    return res.status(200).json({
      ok: true,
      paymentId: credentials.paymentId,
      action: action,
      amount: Number(payment.data.amount),
      tokens: credited.tokens,
      credited: credited.credited,
      replay_guard: claim.durable ? "durable" : "process_memory",
    });
  }

  // Any other purchase: same completion path as before, no tokens involved.
  if (alreadyCompleted) {
    return res.status(409).json({ error: "already_fulfilled" });
  }

  let claim;
  try {
    claim = await claimFulfilment(credentials.paymentId);
  } catch (err) {
    return res.status(502).json({ error: "fulfilment_store_unavailable" });
  }
  if (!claim.claimed) {
    if (claim.error) return res.status(502).json({ error: claim.error });
    return res.status(409).json({ error: "already_fulfilled" });
  }

  let completed;
  try {
    completed = await piRequest("POST", path + "/complete", key, { txid: txid });
  } catch (err) {
    await releaseFulfilment(credentials.paymentId);
    return res.status(502).json({ error: "pi_unreachable" });
  }
  if (!completed.ok) {
    await releaseFulfilment(credentials.paymentId);
    return res.status(completed.status).json({
      error: "pi_complete_failed",
      upstream_status: completed.status,
      detail: shortDetail(completed.text),
    });
  }

  return res.status(200).json({
    ok: true,
    paymentId: credentials.paymentId,
    action: action,
    amount: Number(payment.data.amount),
    replay_guard: claim.durable ? "durable" : "process_memory",
  });
};
