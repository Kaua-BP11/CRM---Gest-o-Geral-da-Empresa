import {
  comFotosDasCores,
  estoqueParaRascunho,
  fotosParaRascunho,
  lerEstoqueVariantes,
  lerVariacoes,
  linhasParaVariacoes,
  mesmasVariacoes,
  quantidadeDoEstoque,
  rascunhoParaEstoque,
  variacoesParaLinhas,
  type EstoqueVariante,
  type FotosDasCombinacoes,
  type LinhaDeVariacao,
  type RascunhoDoEstoque,
  type Variacao,
} from "@/lib/catalogo/variacoes";
import { precoParaCentavos, type LinkCondicional, type Produto } from "@/lib/schemas/produtos";

/**
 * EDITAR O PRODUTO PELA TELA — o texto de quem digita vira o corpo do PATCH.
 *
 * ─── Por que isto mora FORA do componente ────────────────────────────────
 *
 * A tela só oferecia criar, importar, desativar e fotos: para corrigir um
 * preço era preciso reimportar a planilha (que de propósito não grava
 * `descricao` nem `ativo`). O `PATCH /api/v1/products/:id` já aceita mudanças
 * parciais desde sempre — faltava quem mandasse.
 *
 * Duas regras vivem aqui, e as duas precisam de teste sem DOM:
 *
 *  1. **Só o que mudou.** O PATCH é parcial, e a rota recusa corpo vazio com
 *     422 ("Nada para alterar."). Mandar o formulário inteiro a cada clique
 *     regravaria `updated_at` e geraria auditoria de mutação que não houve.
 *     Por isso o corpo é um DIFF contra a linha que está na tela — e a única
 *     coisa que não dá pra comparar é o preço em texto, que passa pela mesma
 *     régua fechada de sempre (`precoParaCentavos`).
 *
 *  2. **`origem` manda.** Vocabulário de `origem` é ABERTO (sem CHECK no
 *     banco): "manual" e "planilha" são escritos por quem opera este CRM,
 *     qualquer outra linha veio de uma integração que vai SOBRESCREVER o que
 *     for editado aqui na próxima sincronização. Então origem externa abre o
 *     formulário somente leitura com o aviso de que o lugar de editar é a
 *     origem — e as fotos continuam livres, porque a integração não as toca.
 */

/** O formulário: texto na tela, centavos e booleanos no PATCH. */
export interface RascunhoDaEdicao {
  codigo: string;
  nome: string;
  descricao: string;
  marca: string;
  categoria: string;
  preco: string;
  custo: string;
  quantidade: string;
  controla_estoque: boolean;
  /** Uma linha por variação, com cor e foto por opção (`lib/catalogo/variacoes.ts`). */
  variacoes: LinhaDeVariacao[];
  /** Quantidade por combinação, quando há variações e o estoque é controlado. */
  estoque: RascunhoDoEstoque;
  /** Foto (opcional) de cada combinação de cor e tamanho. */
  fotos_variacoes: FotosDasCombinacoes;
  /** Link de pagamento do produto (https) — vazio = sem link. */
  link_pagamento: string;
  /** Links extras com condição (0582): substituem o principal quando a condição se aplica. */
  links_condicionais: LinkCondicional[];
}

/** Origens que ESTE CRM escreve. Todo o resto veio de fora. */
const ORIGENS_DO_CRM = new Set(["manual", "planilha"]);

/**
 * `true` quando a linha é de uma fonte externa e editar aqui não vale.
 *
 * Origem vazia NÃO conta: linha antiga sem `origem` não indica fonte nenhuma,
 * e trancar a edição de catálogo legado por causa de um campo em branco seria
 * pior que deixar editar. Já um valor desconhecido CONTA — vocabulário aberto
 * significa que alguém escreveu aquilo de propósito, e o conservador aqui é
 * não prometer edição que a sincronização apaga.
 */
export function sincronizadoDeOrigem(origem: string): boolean {
  const valor = origem.trim().toLowerCase();
  if (valor === "") return false;
  return !ORIGENS_DO_CRM.has(valor);
}

/** Centavos do banco → o texto que a pessoa digita (24990 → "249,90"). */
export function centavosParaTexto(centavos: number | null): string {
  if (centavos === null) return "";
  const inteiro = Math.floor(centavos / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimal = (centavos % 100).toString().padStart(2, "0");
  return `${inteiro},${decimal}`;
}

/** O formulário já preenchido com a linha que está na tela. */
export function rascunhoDaEdicao(produto: Produto): RascunhoDaEdicao {
  return {
    codigo: produto.codigo,
    nome: produto.nome,
    descricao: produto.descricao ?? "",
    marca: produto.marca ?? "",
    categoria: produto.categoria ?? "",
    preco: centavosParaTexto(produto.preco_cents),
    custo: centavosParaTexto(produto.custo_cents),
    quantidade: String(produto.quantidade),
    controla_estoque: produto.controla_estoque,
    variacoes: variacoesParaLinhas(lerVariacoes(produto.variacoes)),
    estoque: estoqueParaRascunho(lerVariacoes(produto.variacoes), lerEstoqueVariantes(produto.estoque_variantes)),
    fotos_variacoes: fotosParaRascunho(lerVariacoes(produto.variacoes), lerEstoqueVariantes(produto.estoque_variantes)),
    link_pagamento: produto.link_pagamento ?? "",
    links_condicionais: (produto.links_condicionais ?? []).map((l) => ({ ...l })),
  };
}

export interface ResultadoDaEdicao {
  /** O corpo do PATCH: vazio quando nada mudou. */
  corpo: Record<string, unknown>;
  /** Motivo para não ir ao servidor, já traduzido para quem lê. */
  erro?: string;
}

type Tradutor = (texto: string) => string;

/**
 * O diff do formulário contra a linha. Só campos DIFERENTES entram — é o que
 * faz "sem mudança" virar `{}` (e a tela avisar) em vez de um PATCH que
 * regrava tudo igual.
 */
export function corpoDaEdicao(
  rascunho: RascunhoDaEdicao,
  produto: Produto,
  t: Tradutor,
): ResultadoDaEdicao {
  // Preço e custo falham FECHADO, como na criação: texto que não dá pra ler é
  // erro com motivo, não um número chutado.
  const preco = precoParaCentavos(rascunho.preco);
  if (preco === null) return { corpo: {}, erro: t("Preço inválido. Escreva assim: 5.499,00") };
  const custo = rascunho.custo.trim() === "" ? null : precoParaCentavos(rascunho.custo);
  if (rascunho.custo.trim() !== "" && custo === null) {
    return { corpo: {}, erro: t("Custo inválido.") };
  }

  // Variações falham fechado pelo mesmo motivo: linha pela metade é erro com
  // motivo, não uma variação sem opções gravada.
  const lidas = linhasParaVariacoes(rascunho.variacoes, t);
  if ("erro" in lidas) return { corpo: {}, erro: lidas.erro };

  const link = lerLinkDePagamento(rascunho.link_pagamento, t);
  if (typeof link === "object" && link !== null) return { corpo: {}, erro: link.erro };
  const extras = lerLinksCondicionais(rascunho.links_condicionais, t);
  if ("erro" in extras) return { corpo: {}, erro: extras.erro };

  // O código é identidade: mesma normalização do schema (espaço duplo vira
  // um), senão "IP15  " pareceria mudança e a rota devolveria 409.
  const codigo = rascunho.codigo.trim().replace(/\s+/g, " ");
  const nome = rascunho.nome.trim();
  const descricao = rascunho.descricao.trim();
  const marca = rascunho.marca.trim();
  const categoria = rascunho.categoria.trim();
  const { estoque, quantidade } = estoqueDoRascunho(
    lidas.variacoes,
    rascunho.estoque,
    rascunho.controla_estoque,
    rascunho.quantidade,
    rascunho.fotos_variacoes,
  );
  const variacoes = comFotosDasCores(lidas.variacoes, estoque);

  const corpo: Record<string, unknown> = {};
  if (codigo !== produto.codigo) corpo.codigo = codigo;
  if (nome !== produto.nome) corpo.nome = nome;
  if (descricao !== (produto.descricao ?? "")) corpo.descricao = descricao;
  if (marca !== (produto.marca ?? "")) corpo.marca = marca;
  if (categoria !== (produto.categoria ?? "")) corpo.categoria = categoria;
  if (preco !== produto.preco_cents) corpo.preco_cents = preco;
  if (custo !== produto.custo_cents) corpo.custo_cents = custo;
  if (rascunho.controla_estoque !== produto.controla_estoque) {
    corpo.controla_estoque = rascunho.controla_estoque;
  }
  if (quantidade !== produto.quantidade) corpo.quantidade = quantidade;
  if (!mesmasVariacoes(variacoes, lerVariacoes(produto.variacoes))) corpo.variacoes = variacoes;
  if (!mesmasVariacoes(estoque, lerEstoqueVariantes(produto.estoque_variantes))) {
    corpo.estoque_variantes = estoque;
  }
  if (link !== (produto.link_pagamento ?? null)) corpo.link_pagamento = link;
  if (JSON.stringify(extras.links) !== JSON.stringify(produto.links_condicionais ?? [])) {
    corpo.links_condicionais = extras.links;
  }

  return { corpo };
}

/**
 * As combinações que o rascunho grava. Com variações, é sempre uma linha por
 * combinação — ela guarda a FOTO da combinação mesmo quando o estoque não é
 * controlado — e a quantidade do produto é a soma (a rota faz a mesma conta).
 * Sem variações, a lista fica vazia e vale a quantidade digitada.
 */
export function estoqueDoRascunho(
  variacoes: Variacao[],
  estoque: RascunhoDoEstoque,
  controlaEstoque: boolean,
  quantidadeDigitada: string,
  fotos: FotosDasCombinacoes = {},
): { estoque: EstoqueVariante[]; quantidade: number } {
  // Sem estoque controlado e sem foto escolhida, as combinações não guardam
  // nada: a lista fica vazia, como sempre foi (e abrir e salvar não muda nada).
  const temFoto = Object.values(fotos).some((f) => f !== "");
  if (variacoes.length > 0 && (controlaEstoque || temFoto)) {
    const linhas = rascunhoParaEstoque(variacoes, estoque, fotos);
    return { estoque: linhas, quantidade: quantidadeDoEstoque(linhas) };
  }
  return {
    estoque: [],
    quantidade: Math.max(0, Math.trunc(Number(quantidadeDigitada.replace(",", ".")) || 0)),
  };
}

/** O formulário em branco do "Novo produto". */
export const RASCUNHO_VAZIO: RascunhoDaEdicao = {
  codigo: "",
  nome: "",
  descricao: "",
  marca: "",
  categoria: "",
  preco: "",
  custo: "",
  quantidade: "0",
  controla_estoque: true,
  variacoes: [],
  estoque: {},
  fotos_variacoes: {},
  link_pagamento: "",
  links_condicionais: [],
};

/**
 * O link digitado → o valor do corpo. Vazio é `null` (sem link); qualquer
 * coisa que não seja https é erro com motivo, a mesma régua do schema e do
 * CHECK da 0580 — o link vai ao cliente em nome da loja.
 */
export function lerLinkDePagamento(texto: string, t: Tradutor): string | null | { erro: string } {
  const link = texto.trim();
  if (link === "") return null;
  if (!/^https:\/\/\S+$/i.test(link) || link.length > 2000) {
    return { erro: t("Link de pagamento inválido. Cole o link completo, começando com https://") };
  }
  return link;
}

/** Um link condicional em branco, para o botão "Adicionar link condicional". */
export const LINK_CONDICIONAL_VAZIO: LinkCondicional = { nome: "", link: "", condicao: "" };

/**
 * As linhas de links condicionais → a lista gravada. Linha toda em branco é
 * ignorada (botão clicado sem querer); linha pela metade é erro com motivo,
 * a mesma régua do Zod de `lib/schemas/produtos.ts`.
 */
export function lerLinksCondicionais(
  linhas: LinkCondicional[],
  t: Tradutor,
): { links: LinkCondicional[] } | { erro: string } {
  const links: LinkCondicional[] = [];
  for (const linha of linhas) {
    const nome = linha.nome.trim();
    const link = linha.link.trim();
    const cidades = [
      ...new Set((linha.cidades ?? []).map((c) => c.trim().replace(/\s+/g, " ").slice(0, 80)).filter((c) => c !== "")),
    ].slice(0, 50);
    const fora = linha.fora === true;
    // Com cidades, a condição em texto pode ficar em branco: ela nasce da regra
    // (é o que a IA lê no WhatsApp, e tem de dizer o mesmo que a vitrine decide).
    const condicao =
      linha.condicao.trim() ||
      (cidades.length > 0
        ? `${fora ? "Cidade de entrega FORA de" : "Cidade de entrega é"} ${cidades.join(", ")}`
        : "");
    if (nome === "" && link === "" && condicao === "") continue;
    if (nome === "") return { erro: t("Todo link condicional precisa de um nome.") };
    if (!/^https:\/\/\S+$/i.test(link) || link.length > 2000) {
      return { erro: `${t("Link condicional inválido. Cole o link completo, começando com https://")} (${nome})` };
    }
    if (condicao === "") return { erro: `${t("Escreva quando este link deve ser enviado.")} (${nome})` };
    links.push({
      nome: nome.slice(0, 60),
      link,
      condicao: condicao.slice(0, 300),
      ...(cidades.length > 0 ? { cidades, ...(fora ? { fora: true } : {}) } : {}),
    });
  }
  if (links.length > 10) return { erro: t("No máximo 10 links condicionais por produto.") };
  return { links };
}

/**
 * O corpo do POST do "Novo produto": as mesmas réguas da edição (preço falha
 * fechado, variação pela metade é erro), sem diff — tudo é novo.
 */
export function corpoDaCriacao(rascunho: RascunhoDaEdicao, t: Tradutor): ResultadoDaEdicao {
  const preco_cents = precoParaCentavos(rascunho.preco);
  if (preco_cents === null) return { corpo: {}, erro: t("Preço inválido. Escreva assim: 5.499,00") };
  const custo_cents = rascunho.custo.trim() === "" ? null : precoParaCentavos(rascunho.custo);
  if (rascunho.custo.trim() !== "" && custo_cents === null) return { corpo: {}, erro: t("Custo inválido.") };
  const lidas = linhasParaVariacoes(rascunho.variacoes, t);
  if ("erro" in lidas) return { corpo: {}, erro: lidas.erro };
  const link = lerLinkDePagamento(rascunho.link_pagamento, t);
  if (typeof link === "object" && link !== null) return { corpo: {}, erro: link.erro };
  const extras = lerLinksCondicionais(rascunho.links_condicionais, t);
  if ("erro" in extras) return { corpo: {}, erro: extras.erro };
  const { estoque, quantidade } = estoqueDoRascunho(
    lidas.variacoes,
    rascunho.estoque,
    rascunho.controla_estoque,
    rascunho.quantidade,
    rascunho.fotos_variacoes,
  );
  const variacoes = comFotosDasCores(lidas.variacoes, estoque);
  const opcional = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    corpo: {
      codigo: rascunho.codigo.trim(),
      nome: rascunho.nome.trim(),
      ...(opcional(rascunho.descricao) ? { descricao: opcional(rascunho.descricao) } : {}),
      ...(opcional(rascunho.marca) ? { marca: opcional(rascunho.marca) } : {}),
      ...(opcional(rascunho.categoria) ? { categoria: opcional(rascunho.categoria) } : {}),
      preco_cents,
      custo_cents,
      controla_estoque: rascunho.controla_estoque,
      quantidade,
      ...(variacoes.length > 0 ? { variacoes } : {}),
      ...(estoque.length > 0 ? { estoque_variantes: estoque } : {}),
      ...(link ? { link_pagamento: link } : {}),
      ...(extras.links.length > 0 ? { links_condicionais: extras.links } : {}),
    },
  };
}
