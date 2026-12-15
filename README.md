# Short Drama Factory

A control room for making short vertical AI dramas: plan a series, make every shot, pick takes and export finished 9:16 episodes. It is a hosted take on the "local AI drama studio" workflow, with cloud models in place of a gaming PC.

## What it does

- **Dramas**: a title, a one-line story and a look that is added to every picture.
- **Cast**: character sheets made once and used as the reference for every shot, plus a voice per character with a demo.
- **Memory**: places, props and rules that every episode reuses.
- **Episodes**: an AI writer turns a brief into a shot list. Each shot has a plan (picture, motion, line, delivery) that you edit and approve.
- **Storyboard**: drop in your own pictures and each becomes a shot frame, with its script beside it. An uploaded picture is the shot's frame and also a reference when new versions are generated. Shots can be reordered by dragging or with arrows, and the writer can fill in the script from the pictures. A board can start from a template, and can be shared by a view-only link that prints as a PDF.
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

## Working with it from an assistant (MCP)

The app is also an MCP server, so Claude, ChatGPT or any tool that speaks MCP can plan dramas, queue runs and check progress.

1. In the app, open Settings, then Connect, and create an access token.
2. Point the assistant at `https://<your-app>/api/mcp`, sending the token as a Bearer header. For a tool that only takes an address, use `https://<your-app>/api/mcp/<token>`.

In Claude Code:

```bash
claude mcp add --transport http short-drama-factory https://<your-app>/api/mcp --header "Authorization: Bearer <token>"
```

The tools cover dramas, cast, memory, episodes, shots, takes and status. A paid run only starts when the assistant passes the cost the person agreed to (`approved_cents`), and the monthly budget still applies. The server is in `src/server/mcp.ts`.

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

## Storyboard extras

- **Canvas layout**: on an episode's storyboard, switch from Grid to Canvas to place panels and notes anywhere. Positions never change the shot order.
- **Picture library**: set `PEXELS_API_KEY` (free at pexels.com/api) to switch on stock-photo search in the picture dialog. Without it the tab explains how to switch it on.
- **Comments**: people with an episode's share link can comment on a shot or the whole board. The maker reads and deletes them from the storyboard.
