# Short Drama Factory

A control room for making short vertical AI dramas: plan a series, make every shot, pick takes and export finished 9:16 episodes. It is a hosted take on the "local AI drama studio" workflow, with cloud models in place of a gaming PC.

## What it does

- **Dramas**: a title, a one-line story and a look that is added to every picture.
- **Cast**: character sheets made once and used as the reference for every shot, plus a voice per character with a demo.
- **Memory**: places, props and rules that every episode reuses.
- **Episodes**: an AI writer turns a brief into a shot list. Each shot has a plan (picture, motion, line, delivery) that you edit and approve.
- **Making**: pictures first, then videos, voices and lip-sync. Several takes per shot, a pick per kind, and a note on any take that the "Redo noted" button turns into a new take.
- **Queue and Monitor**: everything runs as background jobs. The Monitor shows what is rendering, what is waiting, what failed and what it cost.
- **Cost before you run**: every run shows its job count and estimated cost first, and a monthly budget stops the queue from overspending.
- **Export**: ffmpeg cuts the picked takes together at 1080 × 1920 with captions and music.

## Models

Every step runs through OpenRouter with the studio's own key. Defaults, all changeable in Settings:

| Step | Default model |
|---|---|
| Writing | `anthropic/claude-sonnet-5.5` |
| Pictures | `google/gemini-3.1-flash-image` |
| Moving shots | `google/veo-3.1-lite` (any OpenRouter video model that takes a first frame at 9:16) |
| Voices | `google/gemini-3.8-flash-tts` |
| Lip-sync | `heygen/avatar-iv` |
| Music | `google/lyria-3-clip-preview` |

Moving shots can also run on **MAGI-2 through fal** with a fal key. MAGI-2 makes the picture and the spoken line in one pass, so those shots need no separate voice or lip-sync take.

## Running it

Needs Node 22, Postgres and ffmpeg.

```bash
cp .env.example .env.local
```

```bash
pnpm install
```

```bash
pnpm dev
```

The schema is created on first start. For production, build the `Dockerfile`, mount a volume at `/data`, and set `DATABASE_URL` and `APP_SECRET`.

## Layout

- `src/server/` holds the backend: `api.ts` (all routes), `jobs.ts` (queue and each generation step), `openrouter.ts` and `fal.ts` (providers), `ffmpeg.ts` (export), `db.ts` (schema).
- `src/app/` holds the pages. `src/app/api/[...path]/route.ts` hands every API request to `src/server/api.ts`.

## Check before publishing

Model licences and platform rules differ. Check each model's terms for commercial use in your country before you upload monetized episodes.
