# League Coach web service (MERN)

MongoDB + Express + React + Node. A small web app for your own recorded matches:
Progress, matches, notes and AI reviews. The desktop app still does the recording
(League's data is only reachable on your PC) and uploads finished matches here.

```
server/   Express API (api.js has all the rules, index.js connects it to Express)
web/      React app, built with Vite into web/dist and served by Express
```

## 1. Create the database (MongoDB Atlas, free)
1. Create a free cluster at mongodb.com (Atlas).
2. Database Access: add a database user with a password.
3. Network Access: allow access from anywhere (0.0.0.0/0). Render's addresses are not fixed.
4. Connect > Drivers: copy the connection string (`mongodb+srv://...`) and put your password in it.

## 2. Deploy on Render
1. Put this folder (the one with `render.yaml`) in a GitHub repo.
2. Render dashboard > New > Blueprint > pick the repo.
3. When asked, set:
   - `MONGODB_URI`: the connection string from step 1
   - `COACH_TOKEN`: any random string, 16+ characters (your login)
   - `GROQ_API_KEY`: your Groq key (for AI reviews)
4. Deploy, open the service URL and sign in with the token.

The blueprint uses Render's free plan. Free services sleep after 15 minutes without traffic,
so the first visit or sync afterwards can take 30 to 60 seconds. Data lives in MongoDB, so
nothing is lost when the service sleeps or redeploys. For an always-on service change `plan` to `starter`.

## 3. Connect the desktop app
Desktop app > "Web service sync": enter the service URL and the same token, Save, then Sync now.
Tick "Sync automatically" to upload after every saved match.

## Notes
- Sync is one way: desktop to web. The web service only fills empty notes, reviews and results.
- A match you delete on the web stays deleted: later syncs skip it (it remains on your PC).
- Up to 200 matches are kept; the oldest are dropped.
- "Download backup (JSON)" on the web app uses the desktop app's backup format; restore it there with the Restore button.
- Reviews on the web use the server's `GROQ_API_KEY`.
- Run locally: `npm install && npm run build`, then
  `COACH_TOKEN=some-long-random-token MONGODB_URI=mongodb://localhost:27017 npm start`
  (needs a local MongoDB). For UI work: `npm start` in one terminal, `npm run dev:web` in another.
- Tests: `npm test` (API rules, sync merge and the desktop modules; they use an in-memory store, not MongoDB).
