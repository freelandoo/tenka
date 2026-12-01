-- A URL compartilhada de um produto excluído nunca pode passar a vender outro item.
create table if not exists public.store_retired_product_slugs (
  slug text primary key,
  retired_at timestamptz not null default now()
);
