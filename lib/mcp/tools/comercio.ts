/**
 * Capacidades de COMÉRCIO — o que o cliente já comprou e o que existe à venda.
 *
 * Ficou de fora do épico até ser cobrado, e era a lacuna mais direta do pilar 1:
 * um agente de vendas que não enxerga o catálogo nem o histórico de pedidos
 * negocia no escuro — promete o que não existe, ou repete uma oferta que o
 * cliente já comprou.
 *
 * Service role bypassa RLS: TODA query filtra `organization_id` manualmente, e a
 * fonte é sempre `ctx.organizationId` (token/cookie), NUNCA o input.
 */
import { z } from "zod";

import type { McpToolDefinition } from "../types";
import { buscarComRelaxamento } from "@/lib/catalogo/busca";
import {
  estoqueParaResumo,
  disponiveisParaResumo,
  fotosParaResumo,
  lerEstoqueVariantes,
  lerVariacoes,
  variacoesParaResumo,
} from "@/lib/catalogo/variacoes";
import { casarCategoria, linkDoCatalogo } from "@/lib/catalogo/publico";
import { env } from "@/lib/env";
import { formatCents } from "@/lib/money";
import { linkCondicionalSchema } from "@/lib/schemas/produtos";

// ---------------------------------------------------------------------------
// pedidos de um cliente
// ---------------------------------------------------------------------------

const pedidosInputShape = {
  contact_id: z.string().uuid().describe("O cliente cujos pedidos se quer ver."),
  limite: z.number().int().min(1).max(20).optional().default(10),
};

export const crmListContactOrders: McpToolDefinition<typeof pedidosInputShape> = {
  name: "crm_list_contact_orders",
  description:
    "Lista os pedidos de um contato, do mais recente para o mais antigo, com status, valor, " +
    "forma de pagamento, situação de entrega e código de rastreio. Use antes de prometer prazo " +
    "ou repetir oferta: o cliente pode já ter comprado." +
    " Em conversa de atendimento, devolve apenas os pedidos do contato desta conversa.",
  inputSchema: pedidosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // ── OS PEDIDOS DE QUEM NÃO É DESTA CONVERSA NÃO SÃO DESTA LEITURA (#2178) ─
    //
    // A mesma recusa de `crm_get_contact` (#2158), e ANTES da consulta: a
    // chamada é por `contact_id`, então o pedido de OUTRO cliente da mesma
    // organização é recusado com motivo em texto e a linha nunca sai do
    // banco. Pedidos são valor, entrega e rastreio — dado que, uma vez lido,
    // vai para o WhatsApp do cliente A encaminhável, sem volta.
    //
    // RECUSA, e não tradução: trocar o `contact_id` pelo do turno faria o
    // modelo perguntar pelo pedido de um cliente e receber o de outro.
    //
    // `ctx.contatoDoTurno` é contexto de CONFIANÇA (injetado por
    // `lib/ai/runtime/tools.ts`, nunca escrito pelo modelo); sem ele — rota
    // HTTP, MCP externo, agente sem conversa — os pedidos de qualquer
    // contato da organização seguem vindo como antes. O Operador recebe o
    // contato do turno e também fica escopado.
    if (ctx.contatoDoTurno && input.contact_id !== ctx.contatoDoTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "esta conversa é com outra pessoa — os pedidos de um cliente que não é o desta " +
          "conversa não são seus para ver; siga a conversa com quem está falando.",
      };
    }
    const { data, error } = await ctx.supabase
      .from("orders")
      .select(
        "id, external_id, external_provider, status, total_cents, currency, payment_method, fulfillment_status, tracking_code, ordered_at, is_anonymized",
      )
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", input.contact_id)
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(input.limite);

    if (error) throw new Error(`listar_pedidos_falhou: ${error.message}`);

    return {
      pedidos: (data ?? []).map((p) => ({
        ...p,
        // Pedido anonimizado por LGPD continua contando para histórico, mas o
        // conteúdo não volta: dizer isso é melhor que devolver campos vazios e
        // deixar o modelo concluir que o cliente nunca comprou.
        ...(p.is_anonymized ? { aviso: "pedido anonimizado a pedido do titular" } : {}),
      })),
    };
  },
};

// ---------------------------------------------------------------------------
// buscar no catálogo
// ---------------------------------------------------------------------------

const produtosInputShape = {
  termo: z
    .string()
    .trim()
    .min(2)
    .describe("o que a pessoa disse — pode ser o nome, a marca, o código ou tudo junto"),
  limite: z.number().int().min(1).max(20).optional().default(8),
  somente_disponiveis: z.boolean().optional().default(true),
};

/**
 * O aviso que a busca manda junto com o resultado.
 *
 * ⚠️ OS DOIS SOMAM, NÃO SE EXCLUEM — e a ordem importa. Eram `if/else` com o
 * empate ganhando, e a precedência reabria justamente o buraco que o
 * relaxamento veio fechar. Medido: "iphone 15 pro 512" numa loja sem nenhum 512
 * relaxa, acha o 128 e o 256, os dois empatam em 1.000 — e o agente recebia
 * "pergunte qual é" em vez de "não há 512 aqui". Ele perguntaria "128 ou 256?"
 * a quem pediu 512.
 *
 * E não é coincidência rara: os dois coincidem SEMPRE que a variante ausente
 * empata os candidatos restantes, que é o formato do caso.
 *
 * O relaxamento vem primeiro porque é a restrição mais forte: saber que a loja
 * não tem o que foi pedido muda a resposta inteira; saber qual dos dois é
 * apenas a próxima pergunta.
 */
/**
 * Tamanho da página da varredura do catálogo.
 *
 * 1000 é o `max_rows` declarado em `supabase/config.toml:12` — pedir mais numa
 * página não traz mais nada, o servidor corta de qualquer jeito.
 */
const TAMANHO_DA_PAGINA = 1000;

/**
 * Teto DECLARADO da varredura: 10 páginas = 10 000 produtos.
 *
 * O teto existe porque a pontuação roda em memória e um catálogo sem limite
 * puxaria a loja inteira a cada pergunta de preço. O que muda em relação ao
 * `.limit(2000)` anterior não é só o número: é que estourar este teto agora
 * PRODUZ UM SINAL (`varreduraParcial`) em vez de virar silêncio.
 */
const PAGINAS_MAXIMAS = 10;

export function avisosDaBusca(input: { empate: boolean; ignorados: readonly string[] }): string {
  const avisos: string[] = [];
  if (input.ignorados.length > 0) {
    avisos.push(
      `não há produto com ${input.ignorados.join(" nem ")} no catálogo desta loja. ` +
        "O que está aqui foi encontrado IGNORANDO esse número. Se ele era a capacidade, o " +
        "tamanho ou o modelo que a pessoa pediu, diga que a loja não tem essa opção — " +
        "NÃO responda o preço destes como se fossem o que ela pediu. Se era quantidade ou " +
        "orçamento, siga normalmente.",
    );
  }
  if (input.empate) {
    avisos.push(
      "mais de um produto casa igualmente o que a pessoa disse, e o preço deles é diferente. " +
        "Pergunte qual é antes de responder valor.",
    );
  }
  return avisos.join(" ");
}

/**
 * O vocabulário fechado do vazio desta busca. Quem contar "não achei" depois —
 * por loja, por termo — conta por estes valores, não por texto de mensagem.
 */
export type MotivoDeVazio = "sem_estoque" | "varredura_parcial" | "nao_encontrado";

/**
 * "Não achei" NÃO é sucesso.
 *
 * A busca já sabe distinguir "não achei" de "falhei" — é o que as três respostas
 * vazias dizem ao modelo. O que faltava era DIZER ISSO À AUDITORIA: a chamada
 * terminava bem, `metadata.success` virava `true`, e o painel de capacidades
 * (`fn_agent_tool_usage`) contava `falhas: 0` enquanto o agente nunca achava um
 * produto e o dono lia "nenhuma falha" (issue #484). A busca que não acha nada é
 * exatamente a que o dono precisa ver.
 *
 * Quem lê este predicado é a auditoria em `lib/ai/runtime/tools.ts`. Vazio
 * declarado = o vazio que carrega `motivo`; resposta com item = sucesso, como
 * sempre foi.
 */
export function motivoDoVazioDaBusca(resultado: unknown): string | null {
  if (resultado === null || typeof resultado !== "object") return null;
  const r = resultado as { produtos?: unknown; motivo?: unknown };
  if (!Array.isArray(r.produtos) || r.produtos.length > 0) return null;
  return typeof r.motivo === "string" && r.motivo.length > 0 ? r.motivo : null;
}

export const crmSearchProducts: McpToolDefinition<typeof produtosInputShape> = {
  name: "crm_search_products",
  description:
    "Busca no catálogo da loja e devolve o PREÇO EXATO, o que está disponível e o código de cada " +
    "produto. Use SEMPRE que a pessoa perguntar preço, e responda com o valor que voltar aqui — " +
    "nunca com um valor que você lembra ou estima: preço errado dito a um cliente é promessa que a " +
    "loja terá de cumprir ou desfazer. " +
    "Passe o que a pessoa escreveu, do jeito que ela escreveu: a busca entende erro de digitação " +
    "('ifone') e acha por marca, categoria ou código. " +
    "⚠️ SE VOLTAR MAIS DE UM produto com `empate: true`, NÃO escolha por conta própria — os dois " +
    "casam igualmente o que ela disse, e a diferença entre eles é de preço. Pergunte qual é. " +
    "Lista vazia só significa que a loja não tem esse item quando a busca conseguiu varrer o " +
    "catálogo INTEIRO: se a resposta disser que a varredura foi parcial, não afirme que a loja não " +
    "tem — diga que vai confirmar com a equipe. Em qualquer caso, não invente preço e nunca " +
    "invente um valor que você lembra. " +
    "Produto com `fotos` tem foto cadastrada: ao apresentá-lo, passe o `codigo` dele em " +
    "`produto_codigo` no send_message, e a foto vai junto com o texto. " +
    "Produto com `variacoes` (ex.: 'Cor: Preta, Rosé · Tamanho: P, M, G') tem essas opções: pergunte " +
    "a cor e o tamanho que a pessoa quer, e não ofereça opção que não está na lista. O preço é o mesmo " +
    "para todas. " +
    "Produto com `variacoes_disponiveis` (ex.: 'Preta / M (2) · Rosé / P (1)') lista as ÚNICAS " +
    "combinações de cor e tamanho com estoque, com a quantidade: só ofereça essas; combinação que não " +
    "está ali está esgotada (`estoque_por_variacao` traz todas, inclusive as zeradas). " +
    "Produto com `fotos_por_variacao` (ex.: 'Preta / M · Rosé') tem foto própria dessas combinações: " +
    "quando a pessoa pedir ou escolher uma cor/tamanho, passe no send_message o `produto_codigo` E " +
    "`variacao` com a combinação (ex.: 'Preta / M', ou só 'Preta') — vai só a foto dela. " +
    "Produto com `link_pagamento` tem link de pagamento da loja: quando a pessoa decidir comprar " +
    "aquele produto, mande o link EXATAMENTE como veio, sem encurtar nem montar outro. Sem esse " +
    "campo, não invente link — diga que a equipe envia a forma de pagamento. Nunca confirme que um " +
    "pagamento foi feito: quem confirma é a equipe, no meio de pagamento. " +
    "Produto com `links_condicionais` tem links extras, cada um com `quando_enviar` (regra escrita " +
    "pela loja). Nesse caso, ANTES de mandar qualquer link, confirme com a pessoa a informação que " +
    "as regras pedem (ex.: cidade/localidade de entrega) — não mande o link principal antes disso. " +
    "Depois mande UM link só: o do link condicional cuja `quando_enviar` se aplica (ele SUBSTITUI o " +
    "`link_pagamento`); se nenhuma se aplica, o `link_pagamento`. Nunca mande os dois, nunca escolha " +
    "por palpite: na dúvida, pergunte.",
  inputSchema: produtosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  // Vazio aqui não é sucesso: `produtos: []` com motivo é "não achei" e passa a
  // ser auditado como falha, para o painel parar de dizer "nenhuma falha"
  // enquanto ninguém acha nada (#484). Tool sem este campo segue tratando vazio
  // como sucesso — agenda vazia numa janela é resposta, não falha.
  motivoDoVazio: motivoDoVazioDaBusca,
  handler: async (input, ctx) => {
    // Traz os ativos da org e pontua em memória. A busca por token (palavra
    // difusa, número exato) não é exprimível num `ilike` — e é ela que impede o
    // 128GB de aparecer para quem pediu 256GB. O corte por org acontece no
    // banco, que é o que importa para o isolamento.
    //
    // ⚠️ O TETO PEDIDO NÃO ERA O TETO APLICADO. `supabase/config.toml:12`
    // declara `max_rows = 1000`: o PostgREST corta a resposta nesse número, e o
    // `.limit(2000)` que estava aqui nunca trouxe 2000 — trouxe no máximo 1000.
    // Por isso a truncagem NÃO pode ser deduzida de `linhas.length === limite`:
    // o corte é do servidor e o cliente não sabe qual é. Quem sabe é o `count`,
    // que a consulta passa a pedir — varredura parcial vira DADO, não palpite.
    //
    // E sem `ORDER BY` o Postgres devolve linhas ARBITRÁRIAS: a ordem é a que o
    // plano der, e muda com o tempo e com o vacuum. Numa loja acima do teto, o
    // produto pedido podia não estar no lote que veio, e a busca respondia "não
    // há nada com esse nome" para um produto que a loja TEM. (issue #480)
    // ⚠️ `count` é `number | null`, e o `null` NÃO significa zero: significa que
    // o servidor não disse quantos há (cabeçalho `Content-Range` ausente ou não
    // parseável — proxy, gateway, versão). A versão anterior fazia
    // `total = count ?? total` com `total` iniciado em 0, e a parada
    // `linhas.length >= total` virava `>= 0` — verdadeira já na primeira página.
    // Resultado: varria 1 página de uma loja de 3000, não achava, e ainda dizia
    // "não há nada com esse nome" com `varreduraParcial` FALSO, porque
    // `0 > 1000` é falso. O defeito da issue #480 voltava inteiro e em silêncio.
    //
    // Agora quem prova o fim é uma PÁGINA VAZIA, que é fato independente do
    // count: não há linha depois de `de`. O count, quando vem, só antecipa a
    // parada. E `varreduraParcial` passa a ser "não cheguei ao fim", em vez de
    // uma comparação com um total que pode nunca ter existido.
    const linhas: unknown[] = [];
    let total: number | null = null;
    let alcancouOFim = false;
    for (let pagina = 0; pagina < PAGINAS_MAXIMAS; pagina++) {
      const de = pagina * TAMANHO_DA_PAGINA;
      const { data: lote, error, count } = await ctx.supabase
        .from("catalog_products")
        .select(
          "id, codigo, nome, descricao, marca, categoria, preco_cents, moeda, controla_estoque, quantidade, ativo, fotos, variacoes, estoque_variantes, link_pagamento, links_condicionais",
          { count: "exact" },
        )
        .eq("organization_id", ctx.organizationId)
        .eq("ativo", true)
        // Ordem estável e única: o corte, quando houver, é reproduzível — e a
        // paginação por `range` só é correta sobre uma ordem determinística.
        .order("codigo", { ascending: true })
        .range(de, de + TAMANHO_DA_PAGINA - 1);

      if (error) throw new Error(`buscar_produtos_falhou: ${error.message}`);
      if (count !== null) total = count;
      const recebidas = lote ?? [];
      linhas.push(...recebidas);
      // Página vazia = não há mais nada. Vale mesmo sem count.
      if (recebidas.length === 0) {
        alcancouOFim = true;
        break;
      }
      // Com count, dá para parar sem gastar a ida que confirmaria o vazio —
      // que é o caso da esmagadora maioria das lojas, pequenas e numa página só.
      if (total !== null && linhas.length >= total) {
        alcancouOFim = true;
        break;
      }
    }

    const data = linhas;
    // A varredura foi parcial? Isso é o que separa "não achei no que varri" de
    // "a loja não tem" — e só a segunda pode ser dita ao cliente.
    const varreduraParcial = !alcancouOFim;

    type Linha = {
      id: string;
      codigo: string;
      nome: string;
      descricao: string | null;
      marca: string | null;
      categoria: string | null;
      preco_cents: number;
      moeda: string;
      controla_estoque: boolean;
      quantidade: number;
      fotos: string[] | null;
      variacoes: unknown;
      estoque_variantes: unknown;
      link_pagamento: string | null;
      links_condicionais: unknown;
    };

    const { achados, ignorados } = buscarComRelaxamento((data ?? []) as Linha[], input.termo);

    // `controla_estoque` é o conserto de uma armadilha da versão anterior, que
    // filtrava por quantidade sempre: numa loja que não conta estoque (decant de
    // perfume, item sob encomenda) o catálogo INTEIRO ficava invisível.
    const disponiveis = input.somente_disponiveis
      ? achados.filter((a) => !a.produto.controla_estoque || a.produto.quantidade > 0)
      : achados;

    const topo = disponiveis.slice(0, input.limite);

    if (topo.length === 0) {
      if (achados.length > 0) {
        return {
          produtos: [],
          // Existe, mas ninguém pode comprar. Para a auditoria isto é vazio
          // declarado — "não achei um produto que dê para vender" —, não sucesso.
          motivo: "sem_estoque" satisfies MotivoDeVazio,
          mensagem:
            "esse produto existe no catálogo, mas está sem estoque. Não prometa: ofereça avisar quando chegar.",
        };
      }
      // Afirmar ausência exige ter varrido o catálogo inteiro. Sobre uma
      // amostra, a frase honesta é outra — e ela leva o agente a uma conduta
      // diferente com o cliente, que é o ponto.
      //
      // ⚠️ E O TAMANHO ENTRA NA MESMA REGRA: `total` é `number | null` e o
      // `null` é "o servidor não disse os quantos", não "zero". Interpolar
      // `${total}` sem olhar entregava ao agente a frase "o catálogo desta
      // loja tem null" — uma afirmação sobre o tamanho que ninguém mediu, no
      // lugar exato onde a regra é declarar a dúvida. Quando o count não veio,
      // o tamanho desconhecido é DITO como desconhecido: medido, o agente
      // repetia "tem null" (tests/unit/catalogo-nao-corta-cego.test.ts).
      return {
        produtos: [],
        // Os dois vazios NÃO são o mesmo vazio, e a auditoria agora os separa:
        // varredura parcial é "não sei", ausência é "não tem" (#484).
        motivo: (varreduraParcial ? "varredura_parcial" : "nao_encontrado") satisfies MotivoDeVazio,
        mensagem: varreduraParcial
          ? `não encontrei entre os ${linhas.length} produtos que consegui consultar, e ` +
            (total === null
              ? "o servidor não informou quantos produtos o catálogo desta loja tem ao todo: " +
                "eu não sei. "
              : `o catálogo desta loja tem ${total}. `) +
            "NÃO diga que a loja não tem — diga que vai confirmar com a equipe. Se a pessoa souber " +
            "o código ou o nome exato, peça: com ele a busca acha."
          : "não há nada com esse nome no catálogo da loja. Não invente preço — diga que vai confirmar com a equipe.",
      };
    }

    // Empate é o sinal de que a pessoa precisa escolher. Ex.: "iphone 15 pro 256"
    // casa o Pro e o Pro Max igualmente, e a diferença entre eles é o preço.
    const empate = topo.length > 1 && topo[0]!.nota === topo[1]!.nota;

    const mensagem = avisosDaBusca({ empate, ignorados });

    return {
      produtos: topo.map(({ produto }) => {
        const listaDeVariacoes = lerVariacoes(produto.variacoes);
        const variacoes = variacoesParaResumo(listaDeVariacoes);
        const combinacoesDoProduto = lerEstoqueVariantes(produto.estoque_variantes);
        const estoquePorVariacao = produto.controla_estoque
          ? estoqueParaResumo(listaDeVariacoes, combinacoesDoProduto)
          : "";
        const disponiveis = produto.controla_estoque
          ? disponiveisParaResumo(listaDeVariacoes, combinacoesDoProduto)
          : "";
        const fotosPorVariacao =
          produto.fotos && produto.fotos.length > 0 ? fotosParaResumo(listaDeVariacoes, combinacoesDoProduto) : "";
        return {
          codigo: produto.codigo,
          nome: produto.nome,
          preco: formatCents(produto.preco_cents, produto.moeda),
          preco_cents: produto.preco_cents,
          ...(produto.marca ? { marca: produto.marca } : {}),
          ...(produto.categoria ? { categoria: produto.categoria } : {}),
          ...(produto.descricao ? { descricao: produto.descricao } : {}),
          disponivel: !produto.controla_estoque || produto.quantidade > 0,
          // Quantas fotos, e não quais: o caminho é vocabulário interno e a URL
          // assinada expira. Quem manda a foto é o `send_message` do agente, com
          // `produto_codigo` — ele acha as fotos pelo código (migration 0390).
          ...(produto.fotos && produto.fotos.length > 0 ? { fotos: produto.fotos.length } : {}),
          // Uma linha legível, não o jsonb: o formato mora em `lib/catalogo/variacoes.ts`.
          ...(variacoes ? { variacoes } : {}),
          // Quantas há de cada combinação ("preta / 40: 2"): é o que impede o
          // agente de oferecer a cor que acabou só porque o total é > 0.
          ...(estoquePorVariacao ? { estoque_por_variacao: estoquePorVariacao } : {}),
          // Só as combinações com estoque: o agente não precisa filtrar zero.
          ...(estoquePorVariacao ? { variacoes_disponiveis: disponiveis || "nenhuma — todas esgotadas" } : {}),
          // Quais combinações têm foto própria — o send_message manda só ela com `variacao`.
          ...(fotosPorVariacao ? { fotos_por_variacao: fotosPorVariacao } : {}),
          // O link que a loja colou na tela (migration 0580) — o agente o repassa, nunca o monta.
          ...(produto.link_pagamento ? { link_pagamento: produto.link_pagamento } : {}),
          // Links extras (0582): o agente manda UM deles no lugar do principal quando a regra se aplica.
          ...linksCondicionaisParaAgente(produto.links_condicionais),
        };
      }),
      empate,
      // Relaxamento é o irmão do empate: nos dois a busca sabe que a resposta
      // NÃO é exatamente o que foi pedido, e nos dois quem decide é a pessoa.
      // A diferença é o que falta — no empate, qual das opções; aqui, se o
      // número que sumiu importava.
      ...(ignorados.length > 0 ? { numeros_ignorados: ignorados } : {}),
      ...(mensagem ? { mensagem } : {}),
    };
  },
};

/**
 * `links_condicionais` (jsonb, 0582) → o que o agente lê. Item malformado é
 * descartado em silêncio: link quebrado nunca chega ao cliente.
 */
export function linksCondicionaisParaAgente(
  bruto: unknown,
): { links_condicionais?: { nome: string; link: string; quando_enviar: string }[] } {
  if (!Array.isArray(bruto)) return {};
  const links = bruto.flatMap((item) => {
    const lido = linkCondicionalSchema.safeParse(item);
    return lido.success ? [{ nome: lido.data.nome, link: lido.data.link, quando_enviar: lido.data.condicao }] : [];
  });
  return links.length > 0 ? { links_condicionais: links } : {};
}

// ---------------------------------------------------------------------------
// link do catálogo público
// ---------------------------------------------------------------------------

const linkDoCatalogoInputShape = {
  produto_codigo: z
    .string()
    .trim()
    .max(80)
    .optional()
    .describe(
      "o `codigo` de UM produto (o mesmo do crm_search_products), quando a pessoa quer saber mais " +
        "daquele produto: o link abre só ele, com as cores e tamanhos. Vence `categoria`.",
    ),
  categoria: z
    .string()
    .trim()
    .max(80)
    .optional()
    .describe(
      "uma categoria da loja (ex.: 'Macacão'), quando a pessoa quer ver só aquele tipo de produto: " +
        "o link abre só essa categoria. Omita as duas para o catálogo inteiro.",
    ),
  cliente_pediu: z
    .boolean()
    .optional()
    .describe(
      "true quando a PESSOA pediu para ver mais, saber mais detalhes, ver o catálogo ou as opções. " +
        "false/omitido quando é você que quer oferecer o link por conta própria.",
    ),
};

/** Fotos que a loja precisa ter mandado na conversa antes de oferecer o link sem a pessoa pedir. */
export const FOTOS_ANTES_DO_LINK = 2;

/**
 * O link da vitrine pública (`/catalogo/<slug>`): a loja inteira, SÓ uma
 * categoria, ou SÓ um produto com as variações dele.
 *
 * O agente nunca monta este link: ele sai daqui, com o domínio da instalação e
 * o slug da organização do TOKEN (nunca do input). Categoria ou produto que a
 * loja não tem não vira link vazio — volta o que existe.
 *
 * Regra da loja: o link só sai por iniciativa do agente depois de pelo menos
 * {@link FOTOS_ANTES_DO_LINK} fotos já enviadas ao contato; quando a pessoa
 * PEDE para ver ou saber mais, sai na hora.
 */
export const crmCatalogLink: McpToolDefinition<typeof linkDoCatalogoInputShape> = {
  name: "crm_catalog_link",
  description:
    "Devolve o LINK DO CATÁLOGO da loja — uma página com fotos, preços, cores e tamanhos, que abre no " +
    "celular sem login e onde a pessoa já faz o pedido. Três recortes: (1) UM produto — passe " +
    "`produto_codigo` quando a pessoa quer saber mais daquele produto; (2) UMA categoria — passe " +
    "`categoria` quando ela quer ver um tipo (ex.: só os macacões); (3) a loja inteira — sem os dois, " +
    "quando ela quer ver tudo ou 'o que vocês têm'. QUANDO mandar: se a pessoa PEDIU para ver mais / " +
    "saber mais / ver o catálogo, passe `cliente_pediu: true` e mande o link do recorte do pedido. Por " +
    "conta própria, só depois de já ter mandado 2 fotos na conversa — se voltar `ainda_nao`, NÃO mande " +
    "link e siga mostrando os produtos. Mande o `link` EXATAMENTE como veio, sem encurtar nem montar " +
    "outro. Se voltar `categoria_inexistente` ou `produto_inexistente`, use o que a resposta oferece.",
  inputSchema: linkDoCatalogoInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const [{ data: org, error: erroOrg }, { data: linhas, error }] = await Promise.all([
      ctx.supabase.from("organizations").select("slug").eq("id", ctx.organizationId).maybeSingle(),
      ctx.supabase
        .from("catalog_products")
        .select("id, codigo, nome, categoria")
        .eq("organization_id", ctx.organizationId)
        .eq("ativo", true)
        .limit(1000),
    ]);
    if (erroOrg) throw new Error(`link_do_catalogo_falhou: ${erroOrg.message}`);
    if (error) throw new Error(`link_do_catalogo_falhou: ${error.message}`);
    const slug = (org as { slug?: string | null } | null)?.slug ?? null;
    const produtos = (linhas ?? []) as { id: string; codigo: string; nome: string; categoria: string | null }[];
    if (!slug || produtos.length === 0) {
      return {
        link: null,
        mensagem:
          "a loja ainda não tem produtos ativos no catálogo — não mande link; diga que a equipe envia as opções.",
      };
    }

    // A regra das fotos: sem pedido da pessoa, só depois de 2 fotos mandadas a ela.
    if (input.cliente_pediu !== true) {
      let fotos = 0;
      if (ctx.contatoDoTurno) {
        const { count } = await ctx.supabase
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", ctx.organizationId)
          .eq("contact_id", ctx.contatoDoTurno)
          .eq("direction", "outbound")
          .eq("type", "image")
          .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString());
        fotos = count ?? 0;
      }
      if (fotos < FOTOS_ANTES_DO_LINK) {
        return {
          link: null,
          ainda_nao: true,
          fotos_ja_enviadas: fotos,
          mensagem:
            `ainda não mande o link: só depois de ${FOTOS_ANTES_DO_LINK} fotos enviadas na conversa ` +
            "(ou se a pessoa pedir para ver mais). Siga apresentando os produtos com foto.",
        };
      }
    }

    const categorias = [
      ...new Set(produtos.flatMap((l) => ((l.categoria ?? "").trim() ? [(l.categoria ?? "").trim()] : []))),
    ].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const inteiro = linkDoCatalogo(env.NEXT_PUBLIC_APP_URL, slug);

    const codigo = (input.produto_codigo ?? "").trim();
    if (codigo !== "") {
      const achado =
        produtos.find((p) => p.codigo === codigo) ??
        produtos.find((p) => p.codigo.toLowerCase() === codigo.toLowerCase());
      if (!achado) {
        return {
          link: null,
          produto_inexistente: codigo,
          link_do_catalogo_inteiro: inteiro,
          mensagem: "nenhum produto ativo com esse código. Busque de novo no crm_search_products ou mande o catálogo inteiro.",
        };
      }
      return {
        link: linkDoCatalogo(env.NEXT_PUBLIC_APP_URL, slug, { produtoId: achado.id }),
        recorte: "produto",
        produto: achado.nome,
      };
    }

    const pedida = (input.categoria ?? "").trim();
    if (pedida !== "") {
      const casada = casarCategoria(pedida, categorias);
      if (!casada) {
        return {
          link: null,
          categoria_inexistente: pedida,
          categorias,
          link_do_catalogo_inteiro: inteiro,
          mensagem: "a loja não tem essa categoria. Ofereça uma das `categorias` ou o catálogo inteiro.",
        };
      }
      return { link: linkDoCatalogo(env.NEXT_PUBLIC_APP_URL, slug, casada), recorte: "categoria", categoria: casada };
    }
    return { link: inteiro, recorte: "loja_inteira", categorias };
  },
};
