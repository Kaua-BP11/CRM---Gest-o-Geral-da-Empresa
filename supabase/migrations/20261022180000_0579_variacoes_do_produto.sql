-- manifest: produto do catálogo ganha variações (opções por nome, com cor e foto por opção) e estoque por combinação em jsonb validado por lib/catalogo/variacoes.ts, até 10 fotos, e fn_categorias_do_catalogo para a tela agrupar e filtrar por categoria.
-- ============================================================================
-- 0579 — O PRODUTO GANHA VARIAÇÕES
--
-- Uma variação é um NOME com uma lista de OPÇÕES: "Modelo: 2024, 2025",
-- "Cor: azul, preta". Cada opção pode ter cor (a bolinha da tela) e foto (um
-- dos caminhos de `fotos`). O preço continua do produto; o estoque, quando há
-- variações, é por combinação (`estoque_variantes`) e `quantidade` é a soma.
--
-- ─── Por que jsonb, e não tabela
--
-- O que a tela faz é a mesma coisa que faz com as fotos (0390): editar a lista
-- inteira de uma vez. Uma tabela à parte repetiria RLS, grants e cascata que a
-- linha do produto já tem. O formato NÃO é livre: o único escritor é a rota de
-- produtos, que valida com o Zod de `lib/catalogo/variacoes.ts` (o schema
-- central; quem lê usa o mesmo módulo). O CHECK abaixo é só o piso — garante
-- que é uma lista — e o teto de 10 nomes.
--
-- Idempotente e aditiva: `add column if not exists`, constraint recriada, e o
-- default satisfaz o CHECK em toda linha existente.
-- ============================================================================

alter table public.catalog_products
  add column if not exists variacoes jsonb not null default '[]'::jsonb;

alter table public.catalog_products
  drop constraint if exists catalog_products_variacoes_lista;
alter table public.catalog_products
  add constraint catalog_products_variacoes_lista
  check (jsonb_typeof(variacoes) = 'array' and jsonb_array_length(variacoes) <= 10);

comment on column public.catalog_products.variacoes is
  'Lista de {nome, opcoes[], cores?, fotos?} (ex.: [{"nome":"Cor","opcoes":["preta","vermelha"],"cores":{"preta":"#111111"}}]). Formato validado por lib/catalogo/variacoes.ts. O preço é do produto.';

-- Estoque por combinação de opções: [{"opcoes":["preta","40"],"quantidade":2}].
-- A rota regrava `quantidade` com a soma, então o número do produto (que o
-- agente e a busca já leem) continua sendo o total.
alter table public.catalog_products
  add column if not exists estoque_variantes jsonb not null default '[]'::jsonb;

alter table public.catalog_products
  drop constraint if exists catalog_products_estoque_variantes_lista;
alter table public.catalog_products
  add constraint catalog_products_estoque_variantes_lista
  check (jsonb_typeof(estoque_variantes) = 'array' and jsonb_array_length(estoque_variantes) <= 300);

comment on column public.catalog_products.estoque_variantes is
  'Estoque por combinação de opções das variações. Formato validado por lib/catalogo/variacoes.ts; quantidade do produto = soma.';

-- Fotos: de 5 para 10 por produto — cada cor costuma ter a sua. O CHECK novo é
-- mais largo que o antigo, então toda linha existente já o cumpre.
alter table public.catalog_products
  drop constraint if exists catalog_products_fotos_no_maximo_5;
alter table public.catalog_products
  drop constraint if exists catalog_products_fotos_no_maximo_10;
alter table public.catalog_products
  add constraint catalog_products_fotos_no_maximo_10 check (cardinality(fotos) <= 10);

-- As categorias que a organização já usa, para a tela agrupar, filtrar e
-- sugerir. Uma função porque o PostgREST não faz DISTINCT e a leitura das
-- linhas inteiras para tirar o distinto esbarra no teto de linhas da API num
-- catálogo grande. `security invoker`: a RLS de catalog_products continua
-- valendo — quem não lê o catálogo da organização recebe lista vazia.
create or replace function public.fn_categorias_do_catalogo(p_org uuid)
returns setof text
language sql
stable
security invoker
set search_path = public
as $$
  select distinct categoria
    from public.catalog_products
   where organization_id = p_org
     and categoria is not null
     and btrim(categoria) <> ''
   order by categoria;
$$;

revoke execute on function public.fn_categorias_do_catalogo(uuid) from public, anon;
grant execute on function public.fn_categorias_do_catalogo(uuid) to authenticated, service_role;
