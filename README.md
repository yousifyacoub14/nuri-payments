# nuri-payments

Small serverless backend for Pi Testnet payments in the Nuri Blocks game.

The game page stays on GitHub Pages. This project holds the server calls Pi requires
(approve and complete) plus a cancel helper, because the Pi API key must never be in the public page.

## Setup

1. Create a Vercel account and import this repository as a new project.
2. In the Vercel project, open Settings -> Environment Variables and add:
   - `PI_API_KEY` (required): the server API key from the Pi Developer Portal (Settings -> API key).
   - `PI_APP_WALLET_ADDRESS` (recommended): the app wallet address from the Developer Portal.
     When set, a payment is approved only if it pays this address.
   - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (optional): a free Redis REST store.
     When set, the one-reward-per-payment rule survives restarts and runs across instances.
3. Redeploy so the variables are picked up.
4. Check `https://<your-project>.vercel.app/api/health` returns `{"ok":true}`.

No secret is ever written to this repo, logged, or returned in a response.

## What the page must send

The page must sign the player in with the payments scope:

```js
const auth = await Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
```

and start the payment with metadata that names the purchase:

```js
Pi.createPayment({
  amount: 0.3,
  memo: "Nuri Blocks: extra rotate",
  metadata: { action: "rotate" },
}, {
  onReadyForServerApproval: (paymentId) => post("/api/approve", { accessToken: auth.accessToken, paymentId }),
  onReadyForServerCompletion: (paymentId, txid) => post("/api/complete", { accessToken: auth.accessToken, paymentId, txid }),
  onCancel: (paymentId) => post("/api/cancel", { accessToken: auth.accessToken, paymentId }),
  onError: (error, payment) => { /* show an error, do not unlock anything */ },
});
```

Unlock only after `/api/complete` returns 200, and unlock the `action` the response names.

## Endpoints

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/health` | - | `{"ok":true}` |
| POST | `/api/approve` | `{"accessToken":"...","paymentId":"..."}` | `{"ok":true,"action":"rotate","amount":0.3}` |
| POST | `/api/complete` | `{"accessToken":"...","paymentId":"...","txid":"..."}` | `{"ok":true,...}` once per payment |
| POST | `/api/cancel` | `{"accessToken":"...","paymentId":"..."}` | `{"ok":true}` |

## Checks made before anything is approved or completed

- `accessToken` is verified with `GET /me`, which returns the player's app uid.
- The payment is read back from Pi with `GET /payments/{id}`; a payment of another app is a 404 there.
- `payment.user_uid` must equal the uid from the access token (`payment_not_yours`).
- The payment must not be cancelled.
- `metadata.action` must be a known action in `lib/pi.js` (`unknown_action`).
- `payment.amount` must equal that action's price in `lib/pi.js` (`amount_mismatch`). A client-supplied price is never trusted.
- If `PI_APP_WALLET_ADDRESS` is set, `payment.to_address` must match it (`wrong_wallet`).
- `/api/complete` refuses a payment Pi already reports as completed, and claims the payment id once
  before calling Pi, so a replayed call gets `409 already_fulfilled` instead of a second reward.

Errors: 400 for a missing or malformed body field, 401 `invalid_access_token`, 403 `payment_not_yours`,
404 `payment_not_found`, 409 `already_fulfilled` or `payment_cancelled`, 500 `missing_api_key`,
502 when Pi or the fulfilment store cannot be reached.

## Prices

`lib/pi.js` holds the only price list:

```js
const ACTIONS = {
  rotate: 0.3,
  "delete": 0.5,
};
```

Those two are the only paid actions. Change prices there if they ever change. The page's `metadata.action` and the amount it charges must match.

## Notes

- No npm dependencies. Uses the global `fetch` in Vercel's Node 18+ runtime.
- `api/health.js` is standalone; the other three share `lib/pi.js`.
