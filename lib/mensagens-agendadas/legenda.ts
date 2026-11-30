/**
 * O TEXTO QUE ACOMPANHA O PRODUTO na mensagem agendada — puro, sem banco.
 *
 * Sai como legenda da primeira foto (ou como texto, se o produto não tem foto):
 *
 *   *Jaqueta corta-vento*
 *   Leve e impermeável.
 *   💰 R$ 189,90
 *   Cor: preta, azul
 *   Tamanho: P, M, G
 *   🛒 Comprar: https://…
 *
 * A legenda do WhatsApp tem teto de 1024 caracteres; a descrição é a parte que
 * encolhe para caber.
 */
import { formatCents } from "@/lib/money";

export const LIMITE_DA_LEGENDA = 1024;
const LIMITE_DA_DESCRICAO = 400;

export interface ProdutoDaLegenda {
  nome: string;
  descricao: string | null;
  preco_cents: number;
  moeda: string;
  variacoes: Array<{ nome: string; opcoes: string[] }> | null;
  link_pagamento: string | null;
}

function encurtar(texto: string, max: number): string {
  const t = texto.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function legendaDoProduto(p: ProdutoDaLegenda): string {
  const fixas: string[] = [];
  fixas.push(`💰 ${formatCents(p.preco_cents, p.moeda)}`);
  for (const v of p.variacoes ?? []) {
    if (v.nome && v.opcoes.length > 0) fixas.push(`${v.nome}: ${v.opcoes.join(", ")}`);
  }
  if (p.link_pagamento) fixas.push(`🛒 Comprar: ${p.link_pagamento}`);

  const titulo = `*${encurtar(p.nome, 120)}*`;
  const semDescricao = [titulo, ...fixas].join("\n");
  const sobra = LIMITE_DA_LEGENDA - semDescricao.length - 1;
  const descricao =
    p.descricao && p.descricao.trim() && sobra > 20
      ? encurtar(p.descricao, Math.min(LIMITE_DA_DESCRICAO, sobra))
      : null;

  const linhas = descricao ? [titulo, descricao, ...fixas] : [titulo, ...fixas];
  return encurtar(linhas.join("\n"), LIMITE_DA_LEGENDA);
}

/**
 * `{nome}` no texto vira o primeiro nome do contato. Em grupo (ou contato sem
 * nome) o marcador some junto com o espaço/vírgula que o acompanhava.
 */
export function personalizar(texto: string, nome: string | null): string {
  const primeiro = nome?.trim().split(/\s+/)[0] ?? "";
  if (primeiro) return texto.replace(/\{nome\}/gi, primeiro);
  return texto
    .replace(/[ \t]*,?[ \t]*\{nome\}/gi, "")
    .replace(/\{nome\}/gi, "")
    .trim();
}
