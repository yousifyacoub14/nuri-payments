# nuri-payments

Small serverless backend for the Nuri Blocks game: Pi Testnet payments and the token balance.

The game page stays on GitHub Pages. This project holds the server calls Pi requires
(approve and complete) plus a cancel helper, because the Pi API key must never be in the public page.
It also keeps each player's token balance in a Redis REST store.

## The token economy

- 100 tokens cost 1 Pi. That is the only Pi payment in the game.
- Rotating a piece costs 10 tokens.
- Deleting a piece costs 20 tokens.
- A balance belongs to the Pi player uid, one key per player (`nuri:tokens:<uid>`).

A purchase credits tokens once per payment id. A spend is charged once per `requestId`,
so a retry after a dropped connection never charges twice.

## Setup

1. Create a Vercel account and import this repository as a new project.
2. In the Vercel project, open Settings -> Environment Variables and add:
   - `PI_API_KEY` (required): the server API key from the Pi Developer Portal (Settings -> API key).
   - `PI_APP_WALLET_ADDRESS` (recommended): the app wallet address from the Developer Portal.
     When set, a payment is approved only if it pays this address.
   - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (required for balances): the REST URL and
     REST token of a Redis database from upstash.com. Vercel's KV variable names
     (`KV_REST_API_URL` and `KV_REST_API_TOKEN`) are also read.
3. Redeploy so the variables are picked up. A deployment keeps the environment it was built with, so
   after changing these variables you need a new deployment (Deployments -> Redeploy, or push a commit).
4. Check `https://<your-project>.vercel.app/api/health` returns `{"ok":true,"store":"up"}`.
   `store` is `"unconfigured"` when the Redis variables are missing and `"down"` when the store cannot be reached.

No secret is ever written to this repo, logged, or returned in a response.

## What the page must send

Sign the player in with the payments scope:

```js
const auth = await Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
```

Read the balance when the page loads:

```js
const { tokens } = await post("/api/balance", { accessToken: auth.accessToken });
```

Buy 100 tokens with 1 Pi:

```js
Pi.createPayment({
  amount: 1,
  memo: "Nuri Blocks: 100 tokens",
  metadata: { action: "buy_tokens" },
}, {
  onReadyForServerApproval: (paymentId) => post("/api/approve", { accessToken: auth.accessToken, paymentId }),
  onReadyForServerCompletion: (paymentId, txid) => post("/api/complete", { accessToken: auth.accessToken, paymentId, txid }),
  onCancel: (paymentId) => post("/api/cancel", { accessToken: auth.accessToken, paymentId }),
  onError: (error, payment) => { /* show an error, do not credit anything */ },
});
```

The `/api/complete` response carries the new balance, so the page does not need a second call after a purchase.

Spend tokens on an assist. Send a fresh `requestId` per tap (8-100 characters of `A-Z a-z 0-9 _ -`),
and reuse the same one when retrying that tap:

```js
const result = await post("/api/spend", { accessToken: auth.accessToken, action: "rotate", requestId });
if (result.ok) showTokens(result.tokens);
else if (result.error === "insufficient_tokens") offerTokens(result.tokens);
```

Unlock the assist only after `/api/spend` returns 200. Unlock the tokens only after `/api/complete` returns 200.

## Endpoints

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/health` | - | `{"ok":true,"store":"up"}` |
| GET or POST | `/api/balance` | `{"accessToken":"..."}` (`?accessToken=` on GET) | `{"ok":true,"tokens":120}` |
| POST | `/api/approve` | `{"accessToken":"...","paymentId":"..."}` | `{"ok":true,"action":"buy_tokens","amount":1}` |
| POST | `/api/complete` | `{"accessToken":"...","paymentId":"...","txid":"..."}` | `{"ok":true,"tokens":120,"credited":100}` |
| POST | `/api/spend` | `{"accessToken":"...","action":"rotate","requestId":"..."}` | `{"ok":true,"tokens":110,"action":"rotate","cost":10}` |
| POST | `/api/cancel` | `{"accessToken":"...","paymentId":"..."}` | `{"ok":true}` |

`/api/balance` is a GET for convenience. Prefer the POST form: a token in a query string can end up in
server logs and browser history.

## Checks made before anything is approved, completed or spent

- `accessToken` is verified with `GET /me`, which returns the player's app uid.
- The payment is read back from Pi with `GET /payments/{id}`; a payment of another app is a 404 there.
- `payment.user_uid` must equal the uid from the access token (`payment_not_yours`).
- The payment must not be cancelled.
- `metadata.action` must be a known action in `lib/pi.js` (`unknown_action`).
- `payment.amount` must equal that action's price in `lib/pi.js` (`amount_mismatch`). A client-supplied price is never trusted.
- If `PI_APP_WALLET_ADDRESS` is set, `payment.to_address` must match it (`wrong_wallet`).
- `/api/complete` credits once per payment id: the credit is a Redis script that also stores the payment id,
  so a replay returns the same balance with `"credited":0`. If Pi already reports the payment as
  `developer_completed`, the credit is applied without calling Pi again, and a second call credits nothing.
- `/api/spend` deducts with a Redis script that also stores the `requestId` (kept 7 days), so a repeated
  `requestId` returns the same balance with `"replay":true` and no second charge. A spend the player cannot
  afford changes nothing.

Errors: 400 for a missing or malformed body field (`missing_access_token`, `unknown_action`,
`missing_request_id`, `amount_mismatch`), 401 `invalid_access_token`, 402 `insufficient_tokens`
(with the current `tokens`), 403 `payment_not_yours`, 404 `payment_not_found`,
409 `already_fulfilled` or `payment_cancelled`, 500 `missing_api_key`,
502 `pi_unreachable`, `store_unavailable` or `store_unconfigured`.

## Prices

`lib/pi.js` holds the only price list:

```js
const ACTIONS = {
  buy_tokens: 1,
  rotate: 0.3,
  "delete": 0.5,
};

const TOKENS_PER_PURCHASE = 100;

const SPEND_COSTS = {
  rotate: 10,
  "delete": 20,
};
```

`buy_tokens` is the only action that takes Pi. `rotate` and `delete` are listed in `ACTIONS` at their old
Pi prices so an in-flight purchase started before the switch still completes; the page no longer charges
them. The page's `metadata.action` and the amount it charges must match this table.

## Notes

- No npm dependencies. Uses the global `fetch` in Vercel's Node 18+ runtime.
- `api/health.js` is standalone; the others share `lib/pi.js`.
- The Redis commands are plain REST calls (`GET`, `SET NX`, `DEL`, `EVAL`), so the store can be Upstash
  or any Redis server exposing the Upstash REST protocol.
