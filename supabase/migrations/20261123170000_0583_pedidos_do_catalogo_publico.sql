-- manifest: orders aceita external_provider 'catalogo' — o pedido que o comprador faz na vitrine pública (/catalogo/<loja>) com nome, WhatsApp, endereço e variação escolhida, registrado como pending e ligado ao contato pelo telefone.
-- ============================================================================
-- 0583 — PEDIDOS DO CATÁLOGO PÚBLICO
--
-- A vitrine pública (sem login) passou a coletar os dados da compra na própria
-- página. O pedido mora em `orders`, a mesma tabela dos pedidos de loja
-- integrada — é ela que o painel do contato na Inbox e a ferramenta
-- `crm_list_contact_orders` já leem. `external_id` é gerado pelo servidor
-- (`catalogo-<código aleatório>`), então o único (org, provider, id) segue
-- valendo.
--
-- Idempotente: a constraint é recriada com o vocabulário inteiro.
-- ============================================================================

alter table public.orders
  drop constraint if exists orders_external_provider_check;
alter table public.orders
  add constraint orders_external_provider_check
  check (external_provider = any (array['nuvemshop'::text, 'vtex'::text, 'shopify'::text, 'catalogo'::text]));

notify pgrst, 'reload schema';
