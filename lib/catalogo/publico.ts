/**
 * O CATÁLOGO PÚBLICO — a vitrine da loja que abre sem login, num link que o
 * agente manda no WhatsApp (`/catalogo/<slug>?categoria=...`).
 *
 * Regras puras, compartilhadas pela página, pela ferramenta do agente e pela
 * tela de Produtos (que mostra o link para copiar). Nada aqui toca o banco.
 *
 * ─── O link de pagamento na vitrine ─────────────────────────────────────────
 *
 * A regra da loja (links condicionais, migration 0582) é: o link principal só
 * sai DEPOIS de confirmar a localidade, e um link condicional SUBSTITUI o
 * principal — um link só. A condição é texto livre escrito pela loja ("fora de
 * Cuité, sem frete grátis"), então a página não tenta adivinhar a cidade: ela
 * PERGUNTA, mostrando as condições como opções, mais "nenhuma destas" (que é o
 * link principal). O comprador escolhe e recebe exatamente um link.
 */
import { linkCondicionalSchema } from "@/lib/schemas/produtos";

/** O mesmo formato de `organizations.slug`. Âncora inteira: nada de sub-path. */
export const FORMA_DO_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function slugValido(slug: string): boolean {
  return FORMA_DO_SLUG.test(slug);
}

/**
 * O que o link mostra: o catálogo inteiro, SÓ uma categoria, ou SÓ um produto
 * (com as variações dele). Produto vence categoria.
 */
export interface RecorteDoCatalogo {
  categoria?: string | null;
  /** `catalog_products.id` — nunca o código interno. */
  produtoId?: string | null;
  /**
   * Só com `produtoId`: a variante já marcada quando o link abre — nome da
   * variação → opção ("Cor" → "Preta", "Tamanho" → "M"). Vai na URL como
   * `&cor=Preta&tamanho=M` (nome da variação sem acento e em minúsculas),
   * legível para quem recebe. Quem abre ainda pode trocar.
   */
  escolhas?: Record<string, string> | null;
}

/** Nomes de parâmetro que já têm dono na URL da vitrine. */
const PARAMETROS_DA_VITRINE = new Set(["produto", "categoria"]);

/**
 * O nome da variação como parâmetro de URL: sem acento, minúsculo, espaços e
 * símbolos viram "-" ("Cor do Tecido" → "cor-do-tecido"). Nome que colide com
 * `produto`/`categoria` ganha o prefixo "v-".
 */
export function parametroDaVariacao(nome: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const p = base === "" ? "variacao" : base;
  return PARAMETROS_DA_VITRINE.has(p) ? `v-${p}` : p;
}

/**
 * O caminho inverso: dos parâmetros da URL, as opções que o link marcou —
 * casadas com as variações QUE O PRODUTO TEM, sem diferenciar maiúscula nem
 * acento. Opção que não existe (renomeada, tirada) some em silêncio: o link
 * velho abre o produto sem marcar nada, em vez de quebrar.
 */
export function escolhasDoLink(
  parametros: Record<string, string | string[] | undefined>,
  variacoes: readonly { nome: string; opcoes: readonly (string | { nome: string })[] }[],
): Record<string, string> {
  const n = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const fora: Record<string, string> = {};
  for (const v of variacoes) {
    const bruto = parametros[parametroDaVariacao(v.nome)];
    const pedido = ((Array.isArray(bruto) ? bruto[0] : bruto) ?? "").trim();
    if (pedido === "") continue;
    const nomes = v.opcoes.map((o) => (typeof o === "string" ? o : o.nome));
    const achada = nomes.find((o) => n(o) === n(pedido));
    if (achada) fora[v.nome] = achada;
  }
  return fora;
}

function lerRecorte(recorte?: string | RecorteDoCatalogo | null): RecorteDoCatalogo {
  return typeof recorte === "string" || recorte == null ? { categoria: recorte ?? null } : recorte;
}

/** O caminho da vitrine, sem domínio. Sem recorte = catálogo inteiro. */
export function caminhoDoCatalogo(slug: string, recorte?: string | RecorteDoCatalogo | null): string {
  const base = `/catalogo/${slug}`;
  const r = lerRecorte(recorte);
  const p = (r.produtoId ?? "").trim();
  if (p !== "") {
    const partes = [`produto=${encodeURIComponent(p)}`];
    for (const [nome, opcao] of Object.entries(r.escolhas ?? {})) {
      const o = (opcao ?? "").trim();
      if (nome.trim() === "" || o === "") continue;
      partes.push(`${parametroDaVariacao(nome)}=${encodeURIComponent(o)}`);
    }
    return `${base}?${partes.join("&")}`;
  }
  const c = (r.categoria ?? "").trim();
  return c === "" ? base : `${base}?categoria=${encodeURIComponent(c)}`;
}

/** O link completo, com o domínio da instalação (sem barra no fim). */
export function linkDoCatalogo(
  urlDoApp: string,
  slug: string,
  recorte?: string | RecorteDoCatalogo | null,
): string {
  return `${urlDoApp.replace(/\/+$/, "")}${caminhoDoCatalogo(slug, recorte)}`;
}

/**
 * A categoria que o agente pediu, casada com as que a loja tem — sem acento e
 * sem caixa ("macacao" → "Macacão"). Nenhuma casa = `null`: o agente não pode
 * mandar um link de categoria que abre vazio.
 */
export function casarCategoria(pedida: string, daLoja: readonly string[]): string | null {
  const n = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  const alvo = n(pedida);
  if (alvo === "") return null;
  return (
    daLoja.find((c) => n(c) === alvo) ??
    // plural/singular simples: "conjuntos" × "Conjunto"
    daLoja.find((c) => n(c).replace(/s$/, "") === alvo.replace(/s$/, "")) ??
    null
  );
}

export interface OpcaoDePagamento {
  /** O que o comprador lê no botão. */
  rotulo: string;
  link: string;
  /** `true` = é o link principal do produto. */
  principal: boolean;
}

/**
 * As opções que a vitrine oferece no "Comprar".
 *
 * - sem link nenhum → lista vazia (a página manda falar com a loja);
 * - só o principal → uma opção, sem pergunta;
 * - com condicionais → uma opção por condição + "nenhuma destas" (o principal),
 *   e a página PERGUNTA antes de mostrar qualquer link.
 *
 * Item condicional malformado é descartado: link quebrado nunca chega ao cliente.
 */
export function opcoesDePagamento(
  linkPrincipal: string | null | undefined,
  condicionaisBrutos: unknown,
): OpcaoDePagamento[] {
  const condicionais = Array.isArray(condicionaisBrutos)
    ? condicionaisBrutos.flatMap((item) => {
        const lido = linkCondicionalSchema.safeParse(item);
        return lido.success ? [{ rotulo: lido.data.condicao, link: lido.data.link, principal: false }] : [];
      })
    : [];
  const principal =
    linkPrincipal && /^https:\/\/\S+$/i.test(linkPrincipal)
      ? [
          {
            rotulo: condicionais.length > 0 ? "Nenhuma destas situações" : "Pagar agora",
            link: linkPrincipal,
            principal: true,
          },
        ]
      : [];
  return [...condicionais, ...principal];
}

/** A página precisa perguntar a localidade antes de mostrar o link? */
export function precisaPerguntar(opcoes: readonly OpcaoDePagamento[]): boolean {
  return opcoes.some((o) => !o.principal);
}

// ─── A COMPRA PELA VITRINE: o link sai do ENDEREÇO, não de um clique ──────────
//
// O comprador preenche nome, WhatsApp e endereço na própria página. O servidor
// (nunca o navegador) escolhe o link: a vitrine não recebe mais os links de
// pagamento no HTML — senão quem é de fora pegaria o link do frete grátis só
// lendo o código da página.

/** "Cuité - PB", "cuite/pb", "  CUITÉ " → "cuite". Sem acento, sem caixa, sem UF. */
export function normalizarCidade(cidade: string): string {
  return cidade
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s*[-/,(]\s*[a-z]{2}\)?\s*$/, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type DecisaoDePagamento =
  | { tipo: "link"; opcao: OpcaoDePagamento }
  | { tipo: "perguntar"; opcoes: OpcaoDePagamento[] }
  | { tipo: "sem_link" };

/**
 * Qual link este endereço recebe.
 *
 * 1. Link condicional COM regra de cidade, na ordem da tela: o primeiro cuja
 *    regra casa ("é uma destas" / "não é nenhuma destas") vence.
 * 2. Sobrou link condicional SÓ com texto (a regra a máquina não lê): pergunta,
 *    como antes, com "Nenhuma destas situações" = principal.
 * 3. Senão, o principal. 4. Sem link nenhum: combinar com a loja.
 */
export function decidirPagamento(
  linkPrincipal: string | null | undefined,
  condicionaisBrutos: unknown,
  cidade: string,
): DecisaoDePagamento {
  const alvo = normalizarCidade(cidade);
  const lidos = Array.isArray(condicionaisBrutos)
    ? condicionaisBrutos.flatMap((item) => {
        const r = linkCondicionalSchema.safeParse(item);
        return r.success ? [r.data] : [];
      })
    : [];
  for (const c of lidos) {
    const cidades = (c.cidades ?? []).map(normalizarCidade).filter((x) => x !== "");
    if (cidades.length === 0) continue;
    const esta = alvo !== "" && cidades.includes(alvo);
    if (esta !== (c.fora === true)) {
      return { tipo: "link", opcao: { rotulo: c.nome, link: c.link, principal: false } };
    }
  }
  const soTexto = lidos.filter((c) => (c.cidades ?? []).every((x) => x.trim() === ""));
  const opcoes = opcoesDePagamento(linkPrincipal, soTexto);
  if (precisaPerguntar(opcoes)) return { tipo: "perguntar", opcoes };
  const principal = opcoes[0];
  return principal ? { tipo: "link", opcao: principal } : { tipo: "sem_link" };
}

/** O que a loja recebe no WhatsApp quando o comprador toca "Enviar pedido". */
export function textoDoPedido(p: {
  codigo: string;
  produto: string;
  preco: string;
  quantidade: number;
  escolhas: Record<string, string>;
  nome: string;
  telefone: string;
  endereco: string;
  pagamento: string | null;
}): string {
  const escolhas = Object.entries(p.escolhas)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
  return [
    `Olá! Fiz um pedido pelo catálogo (nº ${p.codigo}).`,
    `Produto: ${p.produto}${escolhas ? ` (${escolhas})` : ""}`,
    `Quantidade: ${p.quantidade} · ${p.preco} cada`,
    `Nome: ${p.nome}`,
    `WhatsApp: ${p.telefone}`,
    `Entrega: ${p.endereco}`,
    p.pagamento ? `Pagamento: ${p.pagamento}` : "Pagamento: combinar com a loja",
  ].join("\n");
}
