create table if not exists sale_config (
  sale_id text primary key,
  initial_stock integer not null check (initial_stock >= 0),
  start_time timestamptz not null,
  end_time timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  user_id text not null,
  sale_id text not null,
  reserved_at timestamptz not null,
  status text not null check (status in ('reserved', 'confirmed', 'failed')),
  created_at timestamptz not null default now(),
  primary key (user_id, sale_id)
);

create table if not exists audit_log (
  id bigserial primary key,
  sale_id text not null,
  user_id text,
  event text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
