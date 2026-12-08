# League Coach web service (Render)

A small web app for your own recorded matches: Progress, matches, notes and AI reviews.
The desktop app still does the recording (League's data is only reachable on your PC);
it uploads finished matches to this service.

## Deploy on Render
1. Put this folder (the one with `render.yaml`) in a GitHub repo.
2. Render dashboard > New > Blueprint > pick the repo.
3. When asked, set `COACH_TOKEN` (any random string, 16+ characters) and `GROQ_API_KEY`.
4. Deploy. Open the service URL and log in with the token.

The blueprint uses the paid `starter` plan because a persistent disk (`/var/data`, 1 GB)
needs a paid instance. Without the disk, data is lost on every deploy. With a disk the
service runs as a single instance.

## Connect the desktop app
Desktop app > "Web service sync": enter the service URL and the same token, Save,
then Sync now (the first call can take a minute if the service was asleep).
Tick "Sync automatically" to upload after every saved match.

## Notes
- Sync is one way: desktop to web. The web service only fills empty notes, reviews and results.
- Reviews on the web use the server's `GROQ_API_KEY`.
- Run locally: `COACH_TOKEN=some-long-random-token DATA_DIR=./data npm start`
- Tests: `npm test`
