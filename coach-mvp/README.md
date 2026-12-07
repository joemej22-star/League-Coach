# League Coach MVP v0.8

A small Windows desktop prototype that records your own League of Legends stats and generates a retrospective AI review after a match. AI reviews use Groq's API.

## What it does

### During a match

- Reads Riot's local Live Client Data API at `https://127.0.0.1:2999/liveclientdata/allgamedata`.
- Displays your champion, role, game clock, level, gold, K/D/A, CS/min, health, and items.
- Records your own stats every 30 seconds and saves a final sample when a `GameEnd` event is available.
- Makes no AI requests while a match is active.
- Does not provide live tactical advice, enemy tracking, cooldown tracking, automated actions, screen capture, voice, or an overlay that hides from capture.

### After a match

- Detects Riot's `GameEnd` event when available.
- If the local game API disconnects without a `GameEnd` event, waits 60 seconds before saving the session as **unconfirmed / possibly incomplete**.
- Keeps up to 10 local match records.
- Lets you select a saved match, add notes, and request a retrospective AI review.
- Saves the generated review with the match.
- Records Win/Loss from Riot's `GameEnd` event when present.
- Records your own vision score (Riot's ward score) and includes the final score and per-minute rate in the review. Matches saved before v0.8 have no vision data and show none.
- Computes CS at 10 and 15 minutes (only if the recording reached them) and the times deaths were first seen, from your own snapshots, and includes them in the review.
- Sends a one-line summary (champion, result, KDA, CS, CS@10/15, vision/min, deaths) of up to 3 earlier complete matches with each review request, so the AI can mention a pattern only if it clearly shows. Partial captures are left out.
- Review requests use `reasoning_effort: low` and a 2000-token limit, because `gpt-oss` reasoning tokens share the output budget and a small limit can return an empty review.

### AI provider

- Uses Groq's Chat Completions API: `https://api.groq.com/openai/v1/chat/completions`.
- Default model: `openai/gpt-oss-20b`.
- Accepts Groq API keys beginning with `gsk_`.
- Stores the key encrypted with Electron `safeStorage` in `groq-key.enc`.
- Uses the Groq Free plan when your Groq account is on that plan. Free usage has rate limits and can be temporarily unavailable after you reach them; it is not unlimited.
- The API key is only used in the Electron main process. It is not exposed to the renderer page.

## Run on Windows

1. Install Node.js 22.12 or newer.
2. Create a Groq API key from [Groq Console](https://console.groq.com/keys).
3. Extract the project folder.
4. Double-click `start.bat`. The first launch installs Electron; let it finish.
5. Open League of Legends and enter a live match.
6. Open **Groq API key settings**, paste your Groq key (`gsk_...`), and save it.
7. After the match ends, select the saved match and press **Analyze Selected Match**.

Manual setup from this folder:

```bash
npm install
npm test
npm start
```

## Data and privacy

- Game data is read from Riot's local Game Client API. The app extracts and stores the active player's stats; it does not save the full all-player response.
- The local game client uses a self-signed HTTPS certificate. Certificate validation is disabled only for the fixed loopback host `127.0.0.1` and fixed game-data endpoint.
- Up to 10 match records are stored locally in Electron's user-data directory (`match-history.json`).
- Match data, notes and short summaries of up to 3 earlier matches are sent to Groq only when you explicitly request a review after a match.
- The Groq key is encrypted locally using Electron `safeStorage`.
- The app does not read game memory, inject code, automate inputs, capture screenshots, hide from screen capture, or ask for Riot account credentials.

## Riot policy note

Riot's developer documentation describes the Live Client Data API and requires products using League APIs to be registered in the Developer Portal. Riot's policies can change; review the current requirements and submit this product for review before public distribution or adding features. This prototype is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

References:

- https://developer.riotgames.com/docs/lol
- https://developer.riotgames.com//policies/general
- https://console.groq.com/docs/quickstart
- https://console.groq.com/docs/rate-limits
- https://console.groq.com/docs/models
- https://console.groq.com/docs/api-reference

## Verification and limitations

- Run `npm test` to execute the local automated tests.
- JavaScript syntax and UI/IPC wiring are checked in the test suite.
- This ZIP is source code, not a signed Windows installer.
- The actual Electron install, Windows launch, League connection, and Groq API request still need to be tested on a Windows PC.
- Sampling every 30 seconds is not a replay. The AI cannot determine the cause of a death, enemy actions, lane state, or events between snapshots.
- The local API may temporarily disconnect. If no `GameEnd` event is received, a 60-second disconnect window is used and the saved session is labelled as potentially incomplete.
