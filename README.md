# nuri-payments

Small serverless backend for Pi Testnet payments in the Nuri Blocks game.

The game page stays on GitHub Pages. This project only holds the two server calls Pi requires
(approve and complete) plus a cancel helper, because the Pi API key must never be in the public page.

## Setup

1. Create a Vercel account and import this repository as a new project.
2. In the Vercel project, open Settings -> Environment Variables and add:
   - Name: `PI_API_KEY`
   - Value: the server API key from the Pi Developer Portal (Settings -> API key)
   - Environments: Production (and Preview if you want)
3. Redeploy so the variable is picked up.
4. Check `https://<your-project>.vercel.app/api/health` returns `{"ok":true}`.

The key is read only from `process.env.PI_API_KEY`. It is never written to the repo, never logged,
and never returned in a response.

## Endpoints

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/health` | - | `{"ok":true}` |
| POST | `/api/approve` | `{"paymentId":"..."}` | `{"ok":true}` or the upstream status |
| POST | `/api/complete` | `{"paymentId":"...","txid":"..."}` | `{"ok":true}` only when Pi returns 200 |
| POST | `/api/cancel` | `{"paymentId":"..."}` | `{"ok":true}` or the upstream status |

Requests from `https://yousifyacoub14.github.io` are allowed (CORS). Preflight `OPTIONS` returns 204.
Missing `PI_API_KEY` returns 500 `{"error":"missing_api_key"}`. Missing `paymentId` or `txid` returns 400.

## Notes

- No npm dependencies. Uses the global `fetch` in Vercel's Node 18+ runtime.
- Only deliver the thing the player paid for after `/api/complete` returns 200.
