import { z } from "zod";

/**
 * AS VARIAÇÕES DO PRODUTO — o schema central das colunas
 * `catalog_products.variacoes` e `catalog_products.estoque_variantes`.
 *
 * Uma variação é um NOME com uma lista de OPÇÕES: "Cor: preta, vermelha",
 * "Tamanho: 38, 39, 40". Cada opção pode ter uma COR (a bolinha da tela) e uma
 * FOTO (um dos caminhos de `fotos` do próprio produto): clicar na bolinha troca
 * a foto mostrada.
 *
 * O preço é do PRODUTO. O estoque, quando o produto tem variações, é por
 * COMBINAÇÃO de opções ("preta / 40": 2) e a `quantidade` do produto passa a
 * ser a soma — quem garante isso é `quantidadeDoEstoque`, chamada pelas rotas.
 *
 * As colunas são jsonb, e jsonb sem dono é o anti-pattern 6 do CLAUDE.md. O dono
 * é este arquivo: a rota valida com os schemas daqui, a tela edita pelos
 * rascunhos daqui e o agente lê pelos resumos daqui. Ninguém lê o path direto.
 */

/** Teto de nomes por produto — o mesmo do CHECK da 0579. */
export const MAXIMO_DE_VARIACOES = 10;
/** Teto de opções por nome: lista maior que isso é catálogo, não variação. */
export const MAXIMO_DE_OPCOES = 30;
/** Teto de combinações com estoque próprio (ex.: 6 cores × 12 tamanhos = 72). */
export const MAXIMO_DE_COMBINACOES = 300;

const texto = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .transform((v) => v.replace(/\s+/g, " "));

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "cor inválida");
const caminhoDeFoto = z.string().trim().min(1).max(300);

export const variacaoSchema = z
  .object({
    nome: texto(40),
    opcoes: z.array(texto(60)).min(1).max(MAXIMO_DE_OPCOES),
    /** Opção → cor da bolinha ("#111111"). Só opção que existe fica. */
    cores: z.record(z.string(), hex).optional(),
    /** Opção → caminho de uma das fotos do produto. */
    fotos: z.record(z.string(), caminhoDeFoto).optional(),
  })
  .transform((v) => {
    // Chave que não é opção (a opção foi renomeada ou tirada) é sobra: some
    // aqui em vez de ficar no banco esperando alguém tropeçar nela.
    const so = (mapa?: Record<string, string>) => {
      const fica = Object.entries(mapa ?? {}).filter(([k]) => v.opcoes.includes(k));
      return fica.length > 0 ? Object.fromEntries(fica) : undefined;
    };
    const cores = so(v.cores);
    const fotos = so(v.fotos);
    return { nome: v.nome, opcoes: v.opcoes, ...(cores ? { cores } : {}), ...(fotos ? { fotos } : {}) };
  });

/**
 * A lista inteira. Nome repetido (sem diferenciar maiúscula) e opção repetida
 * dentro do mesmo nome são recusados: "Cor" duas vezes não é duas variações,
 * é a mesma escrita em dois lugares, e o agente leria as duas.
 */
export const variacoesSchema = z
  .array(variacaoSchema)
  .max(MAXIMO_DE_VARIACOES)
  .superRefine((lista, ctx) => {
    const nomes = new Set<string>();
    lista.forEach((v, i) => {
      const chave = v.nome.toLowerCase();
      if (nomes.has(chave)) {
        ctx.addIssue({ code: "custom", path: [i, "nome"], message: `variação repetida: ${v.nome}` });
      }
      nomes.add(chave);
      const opcoes = new Set<string>();
      for (const o of v.opcoes) {
        const k = o.toLowerCase();
        if (opcoes.has(k)) {
          ctx.addIssue({ code: "custom", path: [i, "opcoes"], message: `opção repetida em ${v.nome}: ${o}` });
        }
        opcoes.add(k);
      }
    });
  });

export type Variacao = z.infer<typeof variacaoSchema>;

/**
 * Uma combinação: uma opção de cada variação, na ordem delas, com a quantidade
 * e — opcional — a FOTO daquela combinação ("Preta / M" → a foto da preta).
 * A foto é um dos caminhos de `fotos` do próprio produto; é ela que o agente
 * manda quando o cliente pede aquela cor e tamanho (`fotosDaVariacao`).
 */
export const estoqueVarianteSchema = z.object({
  opcoes: z.array(texto(60)).min(1).max(MAXIMO_DE_VARIACOES),
  quantidade: z.number().int().min(0),
  foto: caminhoDeFoto.optional(),
});
export const estoqueVariantesSchema = z.array(estoqueVarianteSchema).max(MAXIMO_DE_COMBINACOES);
export type EstoqueVariante = z.infer<typeof estoqueVarianteSchema>;

/**
 * O que veio do banco, lido com segurança. A coluna tem CHECK de lista, mas
 * linha escrita por fora da rota pode ter formato estranho — aqui ela vira
 * lista vazia em vez de derrubar a tela.
 */
export function lerVariacoes(bruto: unknown): Variacao[] {
  const r = variacoesSchema.safeParse(bruto);
  return r.success ? r.data : [];
}

export function lerEstoqueVariantes(bruto: unknown): EstoqueVariante[] {
  const r = estoqueVariantesSchema.safeParse(bruto);
  return r.success ? r.data : [];
}

// ─── Combinações ───────────────────────────────────────────────────────────

/** Todas as combinações, uma opção de cada variação: Cor × Tamanho. */
export function combinacoes(variacoes: Variacao[]): string[][] {
  if (variacoes.length === 0) return [];
  return variacoes.reduce<string[][]>(
    (acc, v) => acc.flatMap((parcial) => v.opcoes.map((o) => [...parcial, o])),
    [[]],
  );
}

/** A chave de uma combinação ("preta / 40"), sem diferenciar maiúscula. */
export function chaveDaCombinacao(opcoes: string[]): string {
  return opcoes.map((o) => o.toLowerCase()).join(" / ");
}

/**
 * O estoque guardado, alinhado às combinações de HOJE. Combinação nova nasce
 * com 0; combinação que deixou de existir (opção apagada) some. É o que impede
 * uma soma com estoque de uma cor que o produto não tem mais.
 */
export function estoqueAlinhado(variacoes: Variacao[], estoque: EstoqueVariante[]): EstoqueVariante[] {
  const guardado = new Map(estoque.map((e) => [chaveDaCombinacao(e.opcoes), e]));
  return combinacoes(variacoes).map((opcoes) => {
    const antes = guardado.get(chaveDaCombinacao(opcoes));
    return {
      opcoes,
      quantidade: antes?.quantidade ?? 0,
      ...(antes?.foto ? { foto: antes.foto } : {}),
    };
  });
}

/** A `quantidade` do produto quando o estoque é por combinação: a soma. */
export function quantidadeDoEstoque(estoque: EstoqueVariante[]): number {
  return estoque.reduce((s, e) => s + e.quantidade, 0);
}

/**
 * Quanto há com ESTA opção escolhida (somando as outras variações): "preta" em
 * Cor × Tamanho é a soma de preta/38, preta/39, preta/40…
 */
export function quantidadeDaOpcao(
  variacoes: Variacao[],
  estoque: EstoqueVariante[],
  indiceDaVariacao: number,
  opcao: string,
): number {
  const alvo = opcao.toLowerCase();
  return estoqueAlinhado(variacoes, estoque)
    .filter((e) => e.opcoes[indiceDaVariacao]?.toLowerCase() === alvo)
    .reduce((s, e) => s + e.quantidade, 0);
}

// ─── Cores das bolinhas ──────────────────────────────────────────────────────

/** Variação que se mostra em bolinhas: tem cor marcada ou se chama "Cor". */
export function ehVariacaoDeCor(v: Variacao): boolean {
  return Boolean(v.cores && Object.keys(v.cores).length > 0) || nomeDeCor(v.nome);
}

/** Cor conhecida pelo nome, para a bolinha nascer certa sem a pessoa escolher. */
const CORES_PELO_NOME: Record<string, string> = {
  preto: "#111111", preta: "#111111", negro: "#111111", negra: "#111111",
  branco: "#ffffff", branca: "#ffffff", blanco: "#ffffff", blanca: "#ffffff",
  vermelho: "#d32f2f", vermelha: "#d32f2f", rojo: "#d32f2f", roja: "#d32f2f",
  azul: "#1e63d6", "azul marinho": "#1b2a4a", marinho: "#1b2a4a", "azul claro": "#7cb8f2",
  verde: "#2e9d4a", "verde militar": "#4b5320", "verde claro": "#9bd38a",
  amarelo: "#f5c400", amarela: "#f5c400", amarillo: "#f5c400",
  laranja: "#f07c1b", naranja: "#f07c1b",
  rosa: "#ec6fa8", pink: "#ec6fa8",
  roxo: "#7b3fb5", roxa: "#7b3fb5", lilas: "#b48be0", "lilás": "#b48be0", morado: "#7b3fb5",
  cinza: "#8a8f98", gris: "#8a8f98", grafite: "#3f4249", chumbo: "#4a4d52",
  marrom: "#6d4326", "café": "#6d4326", cafe: "#6d4326", caramelo: "#b26b2c",
  bege: "#d9c3a0", nude: "#e3bc9a", creme: "#f3e7cf", "off white": "#f5f1e6", "off-white": "#f5f1e6",
  vinho: "#6e1a2b", bordo: "#6e1a2b", "bordô": "#6e1a2b",
  dourado: "#c9a227", dourada: "#c9a227", ouro: "#c9a227",
  prata: "#c0c4c8", prateado: "#c0c4c8", prateada: "#c0c4c8",
  "rosé": "#e8b4b0", rose: "#e8b4b0", turquesa: "#1fb5ad", "verde água": "#7fd6c2",
};

/** A cor que o nome sugere ("preta" → "#111111"), ou nenhuma. */
export function corPeloNome(opcao: string): string | null {
  return CORES_PELO_NOME[opcao.trim().toLowerCase()] ?? null;
}

/** A cor da bolinha: a escolhida, senão a do nome, senão nenhuma (vira texto). */
export function corDaOpcao(v: Variacao, opcao: string): string | null {
  return v.cores?.[opcao] ?? corPeloNome(opcao);
}

/** O nome diz que é cor? ("Cor", "Cores", "Color") — a tela oferece a bolinha. */
export function nomeDeCor(nome: string): boolean {
  return /^(cor|cores|color|colores)$/i.test(nome.trim());
}

/** O nome diz que é tamanho? ("Tamanho", "Tamanhos", "Numeração", "Size"). */
export function nomeDeTamanho(nome: string): boolean {
  return /^(tamanho|tamanhos|tam|numera[çc][ãa]o|talla|tallas|size|sizes)$/i.test(nome.trim());
}

// ─── Rascunho da tela ───────────────────────────────────────────────────────

/** Uma opção como a tela edita: cor e foto em texto, "" quando não há. */
export interface OpcaoDoRascunho {
  nome: string;
  cor: string;
  foto: string;
}

/** Uma variação como a tela edita. */
export interface LinhaDeVariacao {
  nome: string;
  opcoes: OpcaoDoRascunho[];
}

/** Banco → formulário. */
export function variacoesParaLinhas(variacoes: Variacao[]): LinhaDeVariacao[] {
  return variacoes.map((v) => ({
    nome: v.nome,
    opcoes: v.opcoes.map((o) => ({ nome: o, cor: v.cores?.[o] ?? "", foto: v.fotos?.[o] ?? "" })),
  }));
}

/**
 * Texto digitado → opções novas. Aceita várias de uma vez ("P, M, G"); a que
 * já existe (sem diferenciar maiúscula) não entra de novo.
 */
export function acrescentarOpcoes(atuais: OpcaoDoRascunho[], digitado: string): OpcaoDoRascunho[] {
  const ja = new Set(atuais.map((o) => o.nome.trim().toLowerCase()));
  const novas: OpcaoDoRascunho[] = [];
  for (const parte of digitado.split(/[,;\n]/)) {
    const nome = parte.trim().replace(/\s+/g, " ");
    if (nome === "" || ja.has(nome.toLowerCase())) continue;
    ja.add(nome.toLowerCase());
    novas.push({ nome, cor: "", foto: "" });
  }
  return [...atuais, ...novas];
}

/**
 * O EDITOR SIMPLES: a tela pergunta só duas coisas — quais TAMANHOS e quais
 * CORES o produto tem. Esta função acha as duas linhas no que veio do banco
 * (ou as cria vazias) e devolve à parte qualquer outra variação antiga
 * ("Modelo"), que a tela mantém sem perder.
 *
 * A ordem gravada é sempre Cor e depois Tamanho: a combinação lê "Preta / M",
 * que é como o cliente pede e como o agente repete.
 */
export function separarLinhasDoEditor(linhas: LinhaDeVariacao[]): {
  cores: LinhaDeVariacao;
  tamanhos: LinhaDeVariacao;
  outras: LinhaDeVariacao[];
} {
  const cores = linhas.find((l) => nomeDeCor(l.nome));
  const tamanhos = linhas.find((l) => nomeDeTamanho(l.nome));
  return {
    cores: { nome: "Cor", opcoes: cores?.opcoes ?? [] },
    tamanhos: { nome: "Tamanho", opcoes: tamanhos?.opcoes ?? [] },
    outras: linhas.filter((l) => l !== cores && l !== tamanhos),
  };
}

/** As três partes de volta numa lista, na ordem que fica gravada. */
export function juntarLinhasDoEditor(partes: {
  cores: LinhaDeVariacao;
  tamanhos: LinhaDeVariacao;
  outras: LinhaDeVariacao[];
}): LinhaDeVariacao[] {
  return [partes.cores, partes.tamanhos, ...partes.outras];
}

/**
 * Formulário → banco. Linha sem opções é ignorada (o editor simples sempre
 * mostra Cores e Tamanhos, e produto só de tamanho deixa Cores vazio); linha
 * com opções e sem nome é erro com motivo.
 */
export function linhasParaVariacoes(
  linhas: LinhaDeVariacao[],
  t: (s: string) => string,
): { variacoes: Variacao[] } | { erro: string } {
  const bruto: Array<{
    nome: string;
    opcoes: string[];
    cores?: Record<string, string>;
    fotos?: Record<string, string>;
  }> = [];
  for (const l of linhas) {
    const nome = l.nome.trim();
    const opcoes = l.opcoes.map((o) => ({ ...o, nome: o.nome.trim() })).filter((o) => o.nome !== "");
    if (opcoes.length === 0) continue;
    if (nome === "") return { erro: t("Toda variação precisa de um nome (ex.: Modelo, Cor).") };
    const cores = opcoes.filter((o) => o.cor !== "").map((o) => [o.nome.replace(/\s+/g, " "), o.cor]);
    const fotos = opcoes.filter((o) => o.foto !== "").map((o) => [o.nome.replace(/\s+/g, " "), o.foto]);
    bruto.push({
      nome,
      opcoes: opcoes.map((o) => o.nome),
      ...(cores.length > 0 ? { cores: Object.fromEntries(cores) } : {}),
      ...(fotos.length > 0 ? { fotos: Object.fromEntries(fotos) } : {}),
    });
  }
  const r = variacoesSchema.safeParse(bruto);
  if (!r.success) {
    const motivo = r.error.issues[0]?.message ?? "";
    return { erro: `${t("Variações inválidas:")} ${motivo}` };
  }
  if (combinacoes(r.data).length > MAXIMO_DE_COMBINACOES) {
    return { erro: `${t("Combinações demais. O máximo é")} ${MAXIMO_DE_COMBINACOES}.` };
  }
  return { variacoes: r.data };
}

/** Estoque como a tela edita: chave da combinação → quantidade em texto. */
export type RascunhoDoEstoque = Record<string, string>;

export function estoqueParaRascunho(variacoes: Variacao[], estoque: EstoqueVariante[]): RascunhoDoEstoque {
  return Object.fromEntries(
    estoqueAlinhado(variacoes, estoque).map((e) => [chaveDaCombinacao(e.opcoes), String(e.quantidade)]),
  );
}

/** Quantidade digitada → inteiro ≥ 0 (vazio e lixo viram 0). */
export function quantidadeDigitada(valor: string | undefined): number {
  return Math.max(0, Math.trunc(Number((valor ?? "").replace(",", ".")) || 0));
}

/** Formulário → banco: uma linha para CADA combinação de hoje, com a foto escolhida. */
export function rascunhoParaEstoque(
  variacoes: Variacao[],
  rascunho: RascunhoDoEstoque,
  fotos: FotosDasCombinacoes = {},
): EstoqueVariante[] {
  return combinacoes(variacoes).map((opcoes) => {
    const foto = fotos[chaveDaCombinacao(opcoes)];
    return {
      opcoes,
      quantidade: quantidadeDigitada(rascunho[chaveDaCombinacao(opcoes)]),
      ...(foto ? { foto } : {}),
    };
  });
}

/** Foto de cada combinação como a tela edita: chave da combinação → caminho. */
export type FotosDasCombinacoes = Record<string, string>;

/**
 * A foto de uma combinação: a dela; senão a de uma das opções (o formato
 * antigo guardava foto por COR, em `variacoes[].fotos`). É o que faz produto
 * cadastrado antes do editor simples continuar com a foto certa.
 */
export function fotoDaCombinacao(variacoes: Variacao[], combinacao: EstoqueVariante): string | null {
  if (combinacao.foto) return combinacao.foto;
  for (let i = 0; i < variacoes.length; i++) {
    const foto = variacoes[i]!.fotos?.[combinacao.opcoes[i] ?? ""];
    if (foto) return foto;
  }
  return null;
}

/** Banco → tela: a foto de cada combinação de hoje (com a herdada da cor). */
export function fotosParaRascunho(variacoes: Variacao[], estoque: EstoqueVariante[]): FotosDasCombinacoes {
  const fotos: FotosDasCombinacoes = {};
  for (const e of estoqueAlinhado(variacoes, estoque)) {
    const foto = fotoDaCombinacao(variacoes, e);
    if (foto) fotos[chaveDaCombinacao(e.opcoes)] = foto;
  }
  return fotos;
}

/**
 * A foto de cada COR no formato que o cartão lê (`variacoes[].fotos`): a da
 * primeira combinação daquela cor que tem foto. Mantém a bolinha do cartão
 * trocando a foto sem o cartão precisar saber de combinação.
 */
export function comFotosDasCores(variacoes: Variacao[], estoque: EstoqueVariante[]): Variacao[] {
  return variacoes.map((v, i) => {
    if (!nomeDeCor(v.nome)) return v;
    const fotos: Record<string, string> = {};
    for (const e of estoque) {
      const opcao = e.opcoes[i];
      if (opcao && e.foto && !fotos[opcao]) fotos[opcao] = e.foto;
    }
    const { fotos: _antigas, ...resto } = v;
    void _antigas;
    return Object.keys(fotos).length > 0 ? { ...resto, fotos } : resto;
  });
}

/** Separa o que a pessoa escreveu ("preta / M", "M preta", "Preta - 38") em pedaços. */
function pedacosDoPedido(pedido: string): string[] {
  return pedido
    .toLowerCase()
    .split(/\s*[\/|,;·]\s*|\s+-\s+|\s+e\s+/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

/**
 * As fotos de uma variação pedida pelo agente ("Preta / M", ou só "Preta"):
 * as fotos das combinações que têm TODAS as opções citadas, sem repetir. Vazio
 * quando nada casa — quem chama decide mandar as fotos do produto.
 *
 * Casa por opção inteira, sem diferenciar maiúscula, em qualquer ordem; um
 * pedaço que não é opção de nenhuma variação ("tamanho") é ignorado.
 */
export function fotosDaVariacao(variacoes: Variacao[], estoque: EstoqueVariante[], pedido: string): string[] {
  const todas = new Set(variacoes.flatMap((v) => v.opcoes.map((o) => o.toLowerCase())));
  let pedacos = pedacosDoPedido(pedido).filter((p) => todas.has(p));
  if (pedacos.length === 0) {
    // "preta M" sem separador: tenta palavra por palavra.
    pedacos = pedido.toLowerCase().split(/\s+/).filter((p) => todas.has(p));
  }
  if (pedacos.length === 0) return [];
  const fotos: string[] = [];
  for (const e of estoqueAlinhado(variacoes, estoque)) {
    const opcoes = e.opcoes.map((o) => o.toLowerCase());
    if (!pedacos.every((p) => opcoes.includes(p))) continue;
    const foto = fotoDaCombinacao(variacoes, e);
    if (foto && !fotos.includes(foto)) fotos.push(foto);
  }
  return fotos;
}

/** Para o agente: quais combinações têm foto própria ("Preta / M · Rosé / P"). */
export function fotosParaResumo(variacoes: Variacao[], estoque: EstoqueVariante[]): string {
  if (variacoes.length === 0) return "";
  return estoqueAlinhado(variacoes, estoque)
    .filter((e) => fotoDaCombinacao(variacoes, e) !== null)
    .map((e) => e.opcoes.join(" / "))
    .join(" · ");
}

// ─── Comparação e leitura ───────────────────────────────────────────────────

/** Duas listas iguais? (para o PATCH mandar só o que mudou) */
export function mesmasVariacoes(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Uma linha legível: "Modelo: 2024, 2025 · Cor: azul, preta". */
export function variacoesParaResumo(variacoes: Variacao[]): string {
  return variacoes.map((v) => `${v.nome}: ${v.opcoes.join(", ")}`).join(" · ");
}

/**
 * O estoque por opção em uma linha, para o agente: "preta: 2 · vermelha: 0".
 * Vazio quando o produto não tem estoque por combinação.
 */
export function estoqueParaResumo(variacoes: Variacao[], estoque: EstoqueVariante[]): string {
  if (variacoes.length === 0 || estoque.length === 0) return "";
  return estoqueAlinhado(variacoes, estoque)
    .map((e) => `${e.opcoes.join(" / ")}: ${e.quantidade}`)
    .join(" · ");
}

/**
 * Só as combinações com quantidade > 0, para o agente não ter de filtrar:
 * "Preta / M (2) · Rosé / P (1)". Vazio quando nada tem estoque.
 */
export function disponiveisParaResumo(variacoes: Variacao[], estoque: EstoqueVariante[]): string {
  if (variacoes.length === 0 || estoque.length === 0) return "";
  return estoqueAlinhado(variacoes, estoque)
    .filter((e) => e.quantidade > 0)
    .map((e) => `${e.opcoes.join(" / ")} (${e.quantidade})`)
    .join(" · ");
}

/**
 * O corpo que a rota grava: com `estoque_variantes` não vazio, a `quantidade`
 * do produto é a soma das combinações — vinda da tela ou de quem chama a API.
 */
export function comQuantidadeDasVariantes<T extends { estoque_variantes?: EstoqueVariante[]; quantidade?: number }>(
  corpo: T,
): T {
  if (!corpo.estoque_variantes || corpo.estoque_variantes.length === 0) return corpo;
  return { ...corpo, quantidade: quantidadeDoEstoque(corpo.estoque_variantes) };
}
