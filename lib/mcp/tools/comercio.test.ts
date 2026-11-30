import { describe, expect, it } from "vitest";

import { crmSearchProducts } from "./comercio";
import type { McpContext } from "../types";

/** Só o formato do campo que este arquivo mede — não o contrato inteiro. */
interface RespostaBusca {
  produtos: Array<{ preco: string }>;
}

/**
 * O PREÇO QUE O AGENTE COTA AO CLIENTE — NA CONVENÇÃO DA MOEDA DA LOJA.
 *
 * `precoLegivel()` era uma SEXTA cópia de formatador de dinheiro, não
 * declarada no comentário de `lib/money.ts` que lista as cinco conhecidas — e
 * a mais grave das seis: é o texto que `crm_search_products` devolve ao
 * agente, que é quem fala com o cliente por WhatsApp. A pantalla de Produtos
 * já mostrava `$249.90` para uma loja em MXN; o agente, com `precoLegivel`,
 * continuava dizendo `MXN 249,90` — o mesmo defeito que a migration 0208
 * documenta ter corrigido, sobrevivendo no único canal que fala com o
 * cliente de verdade.
 */

function ctxCom(produtos: Array<Record<string, unknown>>): McpContext {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: async () => ({ data: produtos, error: null, count: produtos.length }),
  };
  return {
    organizationId: "22222222-2222-4222-8222-222222222222",
    role: "agent",
    actor: { type: "ai_agent", id: "run-1", agent_id: "agent-1" },
    apiTokenId: "33333333-3333-4333-8333-333333333333",
    requestId: "44444444-4444-4444-8444-444444444444",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: { from: () => query } as any,
  } as McpContext;
}


/** O `Intl` emite NBSP (U+00A0) ou narrow NBSP (U+202F) entre símbolo e número. */
const semNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

const PRODUTO_MXN = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "IP15",
  nome: "iPhone 15",
  descricao: null,
  marca: null,
  categoria: null,
  preco_cents: 24990,
  moeda: "MXN",
  controla_estoque: false,
  quantidade: 0,
  ativo: true,
};

describe("crm_search_products — preço na convenção da moeda", () => {
  it("cota o preço em MXN como um comerciante mexicano lê, não em pt-BR", async () => {
    const resultado = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([PRODUTO_MXN]),
    )) as RespostaBusca;

    expect(resultado.produtos).toHaveLength(1);
    // Ponto decimal e cifrão — não `MXN 249,90`, que era o que precoLegivel()
    // devolvia (vírgula decimal brasileira com o código colado na frente).
    expect(resultado.produtos[0]!.preco).toBe("$249.90");
    expect(resultado.produtos[0]!.preco).not.toContain("MXN 249,90");
  });

  it("continua certo em BRL — a troca não pode mudar o que já funcionava", async () => {
    const resultado = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([{ ...PRODUTO_MXN, moeda: "BRL" }]),
    )) as RespostaBusca;

    expect(semNbsp(resultado.produtos[0]!.preco)).toBe("R$ 249,90");
  });
});

describe("crm_search_products — variações e categoria (migration 0579)", () => {
  it("devolve as variações numa linha legível e a categoria", async () => {
    const resultado = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([
        {
          ...PRODUTO_MXN,
          categoria: "Celulares",
          variacoes: [
            { nome: "Modelo", opcoes: ["128 GB", "256 GB"] },
            { nome: "Cor", opcoes: ["preto", "azul"] },
          ],
        },
      ]),
    )) as { produtos: Array<{ variacoes?: string; categoria?: string }> };

    expect(resultado.produtos[0]!.variacoes).toBe("Modelo: 128 GB, 256 GB · Cor: preto, azul");
    expect(resultado.produtos[0]!.categoria).toBe("Celulares");
  });

  it("com estoque por cor, o agente vê quanto há de cada uma", async () => {
    const resultado = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([
        {
          ...PRODUTO_MXN,
          controla_estoque: true,
          quantidade: 5,
          variacoes: [{ nome: "Cor", opcoes: ["preta", "vermelha"] }],
          estoque_variantes: [
            { opcoes: ["preta"], quantidade: 2 },
            { opcoes: ["vermelha"], quantidade: 3 },
          ],
        },
      ]),
    )) as { produtos: Array<{ estoque_por_variacao?: string }> };

    expect(resultado.produtos[0]!.estoque_por_variacao).toBe("preta: 2 · vermelha: 3");
  });

  it("com link de pagamento, o agente recebe o link como a loja colou; sem, o campo não aparece", async () => {
    const comLink = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([{ ...PRODUTO_MXN, link_pagamento: "https://mpago.la/2xYz" }]),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(comLink.produtos[0]!.link_pagamento).toBe("https://mpago.la/2xYz");

    const semLink = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([{ ...PRODUTO_MXN, link_pagamento: null }]),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(semLink.produtos[0]).not.toHaveProperty("link_pagamento");
  });

  it("links condicionais chegam ao agente com quando_enviar; item malformado é descartado", async () => {
    const com = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([
        {
          ...PRODUTO_MXN,
          link_pagamento: "https://mpago.la/principal",
          links_condicionais: [
            { nome: "Com frete", link: "https://mpago.la/frete", condicao: "fora de Cuité-PB" },
            { nome: "Quebrado", link: "http://inseguro", condicao: "x" },
          ],
        },
      ]),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(com.produtos[0]!.links_condicionais).toEqual([
      { nome: "Com frete", link: "https://mpago.la/frete", quando_enviar: "fora de Cuité-PB" },
    ]);

    const sem = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([{ ...PRODUTO_MXN, links_condicionais: [] }]),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(sem.produtos[0]).not.toHaveProperty("links_condicionais");
  });

  it("sem variações (ou com formato estranho no banco), o campo não aparece", async () => {
    const resultado = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxCom([{ ...PRODUTO_MXN, variacoes: "lixo" }]),
    )) as { produtos: Array<Record<string, unknown>> };

    expect(resultado.produtos[0]).not.toHaveProperty("variacoes");
  });
});
