# Setting up Callflow for DSK Printers

One company, Android call sync and AI scoring. Browser calling, CRM, billing and the settings pages are off.

**1. Supabase** (new, empty project, Mumbai region)
- SQL editor: run `supabase/saas/migrations/0001` to `0007` in order, each once, then `supabase/saas/seed.sql`.
- Authentication: turn off "Allow new users to sign up". Set the Site URL to the web address.

**2. Vercel** (new project on this branch; the AI job runs every minute, which needs a paid plan). Type the keys in yourself:

| Key | Value |
|---|---|
| `VITE_SUPABASE_URL`, `SUPABASE_URL` | Project address |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key. Server only |
| `CALLFLOW_SECRETS_KEY`, `CRON_SECRET` | Two different random values: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Changing the first signs every phone out |
| `OPENAI_API_KEY`, `ELEVENLABS_API_KEY` | AI scoring and transcription |
| `ELEVENLABS_WEBHOOK_ID`, `ELEVENLABS_WEBHOOK_SECRET` | From the webhook below. Without both, a long call can run out of time and get no transcript or score |
| `ELEVENLABS_KEYTERMS` | Optional: `on` sends DSK's own words (`key_terms` in `company.json`) with each call. ElevenLabs charges extra for it |

ElevenLabs webhook (dashboard, Developers, Webhooks): address `https://<web address>/api/analytics/elevenlabs-webhook`, HMAC, event "Transcription completed", retries on.

**3. DSK's details**
- `company.json`: fill in `site` (web address without `https://`). No personal details here: this file is in git.
- `team.csv` (not in git): columns `full_name,email,mobile,role,team`; role is `owner` (exactly one person), `admin`, `manager` or `agent`; team is `sales`, empty for the owner.
- `upload_all_calls: true` saves **every** call on an agent's phone after they agree in the app, except contacts they mark as personal. DSK has no company phone lines, so with `false` nothing uploads until an admin switches it on for a phone under Agents.

**4. Create the company**: put `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, then
```
npm run setup:company -- clients/dsk
```
It prints one set-password link per person. Run it again after changing `company.json` or adding somebody:
- Links already sent keep working. Only new people get one.
- Name, seats, modules, plan, time zone and AI profile follow the file. A paused company stays paused, and `upload_all_calls` stays as it is in the database; it tells you when they differ.
- A wrong owner email can be corrected in `team.csv` until the owner has signed in.

Somebody lost their link, didn't finish, or forgot their password:
```
npm run setup:company -- clients/dsk --link their@email
```

**5. Android app**: "Callflow", ID `ai.growbro.callflow.dsk`.
- Put the two `VITE_SUPABASE_` values in `.env.local`, then `npm run android:build` for a test app, or `npm run android:build Release` for the real one.
- It takes the server address from `site` in `company.json` and refuses any other server, so a new address means a new app.
- To try it on a phone with a USB cable before there is a web address: `npm run dev -- --port 5190 --host 127.0.0.1`, `adb reverse tcp:5190 tcp:5190`, then `npm run android:build Laptop`. That app only works with this computer.
- A release needs `android/keystore.properties` with this app's own signing key. Back that key up: without it nobody can update the installed app.

**6. Check with one real call**: upload, transcript, score, and that another agent can't see it.

**Lead scores**: the formula gives a deal under Rs 50,000 at most 70 out of 100. Small sticker orders will rarely show higher.
