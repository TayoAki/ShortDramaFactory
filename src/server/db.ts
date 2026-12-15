import postgres from "postgres";

const g = globalThis as unknown as { __sdfSql?: postgres.Sql; __sdfMigrated?: Promise<void> };

export const sql: postgres.Sql =
  g.__sdfSql ??
  (g.__sdfSql = postgres(process.env.DATABASE_URL || "postgres://sdf:sdf@127.0.0.1:5432/sdf", {
    max: 10,
    onnotice: () => {},
  }));

const SCHEMA = `
create extension if not exists pgcrypto;
create table if not exists workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  settings jsonb not null default '{}',
  openrouter_key_enc text,
  monthly_budget_cents int not null default 2000,
  created_at timestamptz not null default now()
);
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  name text,
  password_hash text not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null,
  mime text not null,
  path text not null,
  bytes int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists dramas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null,
  logline text not null default '',
  look text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists characters (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  drama_id uuid not null references dramas(id) on delete cascade,
  name text not null,
  role text not null default '',
  description text not null default '',
  voice_notes text not null default '',
  voice text,
  photo_asset_id uuid,
  sheet_asset_id uuid,
  voice_demo_asset_id uuid,
  created_at timestamptz not null default now()
);
create table if not exists memory_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  drama_id uuid not null references dramas(id) on delete cascade,
  kind text not null,
  name text not null,
  description text not null default '',
  asset_id uuid,
  created_at timestamptz not null default now()
);
create table if not exists episodes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  drama_id uuid not null references dramas(id) on delete cascade,
  number int not null,
  title text not null default '',
  brief text not null default '',
  synopsis text not null default '',
  target_seconds int not null default 75,
  video_model text,
  music_prompt text not null default '',
  music_asset_id uuid,
  final_asset_id uuid,
  export_note text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists shots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  episode_id uuid not null references episodes(id) on delete cascade,
  idx int not null,
  framing text not null default '',
  place_id uuid,
  character_ids uuid[] not null default '{}',
  picture text not null default '',
  motion text not null default '',
  line text not null default '',
  speaker_id uuid,
  delivery text not null default '',
  seconds int not null default 5,
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  type text not null,
  label text not null default '',
  payload jsonb not null default '{}',
  status text not null default 'queued',
  progress real not null default 0,
  detail text not null default '',
  est_cents numeric not null default 0,
  cost_cents numeric not null default 0,
  error text,
  provider_ref text,
  attempts int not null default 0,
  drama_id uuid,
  episode_id uuid,
  shot_id uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists jobs_status_idx on jobs(status, created_at);
create index if not exists jobs_ws_idx on jobs(workspace_id, created_at desc);
create table if not exists takes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  shot_id uuid not null references shots(id) on delete cascade,
  kind text not null,
  status text not null default 'queued',
  asset_id uuid,
  picked boolean not null default false,
  note text not null default '',
  prompt text not null default '',
  model text not null default '',
  error text,
  cost_cents numeric not null default 0,
  job_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists takes_shot_idx on takes(shot_id);
alter table workspaces add column if not exists fal_key_enc text;
alter table takes add column if not exists direction text not null default '';
alter table jobs add column if not exists dismissed boolean not null default false;
drop table if exists pending_signups;
alter table shots add column if not exists guide text not null default '';
alter table episodes add column if not exists share_token text unique;
alter table shots add column if not exists pos_x real;
alter table shots add column if not exists pos_y real;
create table if not exists board_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  episode_id uuid not null references episodes(id) on delete cascade,
  after_shot_id uuid references shots(id) on delete set null,
  body text not null default '',
  pos_x real,
  pos_y real,
  created_at timestamptz not null default now()
);
create table if not exists board_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  episode_id uuid not null references episodes(id) on delete cascade,
  shot_id uuid references shots(id) on delete set null,
  author text not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table board_comments add column if not exists parent_id uuid references board_comments(id) on delete cascade;
alter table board_comments add column if not exists from_maker boolean not null default false;
alter table board_comments add column if not exists done boolean not null default false;
alter table board_comments add column if not exists seen boolean not null default false;
create table if not exists api_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  token_hash text unique not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create table if not exists email_codes (
  purpose text not null,
  email text not null,
  code_hash text not null,
  attempts int not null default 0,
  payload jsonb not null default '{}',
  expires_at timestamptz not null,
  primary key (purpose, email)
);
`;

export function migrate(): Promise<void> {
  return (g.__sdfMigrated ??= sql.unsafe(SCHEMA).then(
    () => undefined,
    (e) => {
      g.__sdfMigrated = undefined;
      throw e;
    },
  ));
}
