-- manifest: produto do catálogo ganha link_pagamento (https, opcional) para a equipe copiar e o atendente de IA enviar ao cliente que quer comprar aquele produto.
-- ============================================================================
-- 0580 — O PRODUTO GANHA LINK DE PAGAMENTO
--
-- Um link por produto, gerado no meio de pagamento da loja (Mercado Pago,
-- Asaas, InfinitePay…). O CRM não cobra nem confere pagamento: guarda o link
-- para a tela oferecer "Copiar" e para `crm_search_products` devolvê-lo ao
-- agente, que o manda a quem já decidiu comprar.
--
-- ─── Por que só https
--
-- O link vai para o cliente pelo WhatsApp em nome da loja. `http://` é
-- interceptável, e `javascript:`/`data:` viram armadilha no botão "Abrir" da
-- tela. O CHECK é o piso; a rota valida o mesmo com o Zod de
-- `lib/schemas/produtos.ts`.
--
-- Idempotente e aditiva: coluna nula por padrão, constraint recriada.
-- ============================================================================

alter table public.catalog_products
  add column if not exists link_pagamento text;

alter table public.catalog_products
  drop constraint if exists catalog_products_link_pagamento_https;
alter table public.catalog_products
  add constraint catalog_products_link_pagamento_https
  check (link_pagamento is null or (link_pagamento ~* '^https://[^[:space:]]+$' and length(link_pagamento) <= 2000));

comment on column public.catalog_products.link_pagamento is
  'Link de pagamento do produto (https), gerado no meio de pagamento da loja. O CRM não confere pagamento.';
