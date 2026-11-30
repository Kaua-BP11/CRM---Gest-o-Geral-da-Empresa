-- manifest: mensagens agendadas — texto e/ou produtos do catálogo para grupos do WhatsApp ou contatos, numa data e hora, uma vez ou repetindo (diária, dias da semana, mensal).
-- ============================================================================
-- 0581 — MENSAGENS AGENDADAS
--
-- Três tabelas, todas por organização:
--
--   scheduled_messages          o agendamento: número que envia, texto,
--                               produtos, quando e se repete.
--   scheduled_message_destinos  para quem: contato (pessoa do CRM) ou grupo do
--                               WhatsApp (chat id @g.us do número escolhido).
--   scheduled_message_envios    o recibo de cada destino em cada rodada. A
--                               chave única (destino, rodada) é a idempotência:
--                               a mesma rodada nunca sai duas vezes.
--
-- Quem envia é o cron `api/v1/cron/scheduled-messages` (service role), que
-- abre as rodadas vencidas e manda um destino por vez, com 20–60 s de
-- intervalo entre destinos para proteger o número.
--
-- Escrita pela tela exige papel `agent` (todo usuário que atende); os envios
-- só o service role escreve.
--
-- Idempotente e aditiva.
-- ============================================================================

create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel_session_id uuid not null references public.channel_sessions(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,

  titulo text not null,
  texto text,
  produto_ids uuid[] not null default '{}',

  repeticao text not null default 'nenhuma',
  dias_semana smallint[] not null default '{}',
  hora text not null,
  fuso text not null default 'America/Sao_Paulo',
  primeiro_envio_em timestamptz not null,
  proximo_envio_em timestamptz,
  ultimo_envio_em timestamptz,
  rodadas integer not null default 0,

  status text not null default 'ativo',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint scheduled_messages_titulo_len check (length(btrim(titulo)) between 1 and 120),
  constraint scheduled_messages_texto_len check (texto is null or length(texto) <= 4000),
  constraint scheduled_messages_tem_conteudo check (
    (texto is not null and length(btrim(texto)) > 0) or cardinality(produto_ids) > 0
  ),
  constraint scheduled_messages_produtos_max check (cardinality(produto_ids) <= 10),
  constraint scheduled_messages_repeticao check (repeticao in ('nenhuma','diaria','semanal','mensal')),
  constraint scheduled_messages_dias check (
    dias_semana <@ array[0,1,2,3,4,5,6]::smallint[]
    and (repeticao <> 'semanal' or cardinality(dias_semana) > 0)
  ),
  constraint scheduled_messages_hora check (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint scheduled_messages_status check (status in ('ativo','pausado','concluido','cancelado'))
);

create index if not exists scheduled_messages_vencidos_idx
  on public.scheduled_messages (proximo_envio_em)
  where status = 'ativo';
create index if not exists scheduled_messages_org_idx
  on public.scheduled_messages (organization_id, created_at desc);

create table if not exists public.scheduled_message_destinos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  scheduled_message_id uuid not null references public.scheduled_messages(id) on delete cascade,
  tipo text not null,
  contact_id uuid references public.contacts(id) on delete cascade,
  group_chat_id text,
  nome text not null default '',
  created_at timestamptz not null default now(),

  constraint scheduled_message_destinos_tipo check (
    (tipo = 'contato' and contact_id is not null and group_chat_id is null)
    or (tipo = 'grupo' and group_chat_id ~ '^[0-9-]+@g\.us$' and contact_id is null)
  )
);

create unique index if not exists scheduled_message_destinos_contato_key
  on public.scheduled_message_destinos (scheduled_message_id, contact_id) where tipo = 'contato';
create unique index if not exists scheduled_message_destinos_grupo_key
  on public.scheduled_message_destinos (scheduled_message_id, group_chat_id) where tipo = 'grupo';

create table if not exists public.scheduled_message_envios (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  scheduled_message_id uuid not null references public.scheduled_messages(id) on delete cascade,
  destino_id uuid references public.scheduled_message_destinos(id) on delete set null,
  destino_nome text not null default '',
  rodada_em timestamptz not null,
  enviar_apos timestamptz not null,
  status text not null default 'pendente',
  mensagens integer not null default 0,
  erro text,
  tentado_em timestamptz,
  concluido_em timestamptz,
  created_at timestamptz not null default now(),

  constraint scheduled_message_envios_status check (status in ('pendente','enviando','enviado','falhou','pulado'))
);

create unique index if not exists scheduled_message_envios_rodada_key
  on public.scheduled_message_envios (destino_id, rodada_em);
create index if not exists scheduled_message_envios_fila_idx
  on public.scheduled_message_envios (enviar_apos)
  where status = 'pendente';
create index if not exists scheduled_message_envios_agendamento_idx
  on public.scheduled_message_envios (scheduled_message_id, rodada_em desc);

-- ─── RLS ─────────────────────────────────────────────────────────────────────

alter table public.scheduled_messages enable row level security;
alter table public.scheduled_message_destinos enable row level security;
alter table public.scheduled_message_envios enable row level security;

drop policy if exists scheduled_messages_select on public.scheduled_messages;
create policy scheduled_messages_select on public.scheduled_messages
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or (select public.fn_is_platform_admin())
  );
drop policy if exists scheduled_messages_insert on public.scheduled_messages;
create policy scheduled_messages_insert on public.scheduled_messages
  for insert with check (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );
drop policy if exists scheduled_messages_update on public.scheduled_messages;
create policy scheduled_messages_update on public.scheduled_messages
  for update using (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  )
  with check (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );
drop policy if exists scheduled_messages_delete on public.scheduled_messages;
create policy scheduled_messages_delete on public.scheduled_messages
  for delete using (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );

drop policy if exists scheduled_message_destinos_select on public.scheduled_message_destinos;
create policy scheduled_message_destinos_select on public.scheduled_message_destinos
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or (select public.fn_is_platform_admin())
  );
drop policy if exists scheduled_message_destinos_insert on public.scheduled_message_destinos;
create policy scheduled_message_destinos_insert on public.scheduled_message_destinos
  for insert with check (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );
drop policy if exists scheduled_message_destinos_delete on public.scheduled_message_destinos;
create policy scheduled_message_destinos_delete on public.scheduled_message_destinos
  for delete using (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );

-- Envios: leitura pela organização; escrita só pelo service role (sem policy
-- de escrita para os papéis do PostgREST). A exceção é o cancelamento pela
-- tela, que marca os pendentes como `pulado` — por isso o UPDATE para `agent`.
drop policy if exists scheduled_message_envios_select on public.scheduled_message_envios;
create policy scheduled_message_envios_select on public.scheduled_message_envios
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or (select public.fn_is_platform_admin())
  );
drop policy if exists scheduled_message_envios_update on public.scheduled_message_envios;
create policy scheduled_message_envios_update on public.scheduled_message_envios
  for update using (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  )
  with check (
    (select public.fn_is_platform_admin_full())
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  );

grant select, insert, update, delete on public.scheduled_messages to authenticated;
grant select, insert, delete on public.scheduled_message_destinos to authenticated;
grant select, update on public.scheduled_message_envios to authenticated;
grant all on public.scheduled_messages, public.scheduled_message_destinos, public.scheduled_message_envios to service_role;
revoke all on public.scheduled_messages, public.scheduled_message_destinos, public.scheduled_message_envios from anon;

comment on table public.scheduled_messages is
  'Mensagens agendadas (0581): texto e/ou produtos para grupos ou contatos, uma vez ou repetindo.';
comment on table public.scheduled_message_envios is
  'Recibo por destino e rodada da mensagem agendada. Único (destino_id, rodada_em) = a mesma rodada nunca sai duas vezes.';
