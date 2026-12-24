# Callflow

Call sync and AI call scoring for a sales team. Agents' Android phones send their calls and recordings (phone calls and,
where it is set up, WhatsApp calls); the server transcribes and scores them; managers see calls, leads and scores on the web.

- **Set it up (database, server, people, phone app):** [clients/dsk/README.md](clients/dsk/README.md)
- **Where everything is in the code:** [docs/CODEMAP.md](docs/CODEMAP.md)
- **WhatsApp recorder:** [docs/whatsapp-recorder.md](docs/whatsapp-recorder.md). It contains GPL-3.0 code: see `android/recorder/NOTICE.md`.

```
npm ci
npm run dev              # the website; needs .env.local (copy .env.example)
npm test                 # unit and whole-journey tests, in memory
npm run android:build    # the phone app
```
