-- manifest: produto do catálogo ganha links_condicionais (lista de links de pagamento extras, cada um com nome e condição em texto livre) que o atendente de IA envia NO LUGAR do link principal quando a condição se aplica.
-- ============================================================================
-- 0582 — LINKS DE PAGAMENTO CONDICIONAIS
--
-- O link principal (0580) é o caso padrão. Cada link condicional tem
-- {nome, link, condicao}: "condicao" é texto livre ("fora de Cuité, sem frete
-- grátis") que o agente de IA lê; quando ela se aplica à conversa, o agente
-- manda ESSE link em vez do principal — nunca os dois.
--
-- O formato de cada item é validado no Zod de `lib/schemas/produtos.ts`; o
-- CHECK aqui é o piso: array, no máximo 10 itens.
--
-- Idempotente e aditiva: coluna com default '[]', constraint recriada.
-- ============================================================================

alter table public.catalog_products
  add column if not exists links_condicionais jsonb not null default '[]'::jsonb;

alter table public.catalog_products
  drop constraint if exists catalog_products_links_condicionais_lista;
alter table public.catalog_products
  add constraint catalog_products_links_condicionais_lista
  check (jsonb_typeof(links_condicionais) = 'array' and jsonb_array_length(links_condicionais) <= 10);

comment on column public.catalog_products.links_condicionais is
  'Links de pagamento extras [{nome, link (https), condicao}]. O agente envia um deles NO LUGAR do link principal quando a condição se aplica (0582).';

notify pgrst, 'reload schema';
