"use server";

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { linkDoCatalogo } from "@/lib/catalogo/publico";
import { lerVariacoes } from "@/lib/catalogo/variacoes";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/**
 * O QUE O FUNCIONÁRIO PODE MANDAR como link do catálogo — na conversa (menu "+"
 * do composer → "Link do catálogo") e na tela Produtos (botões "Link"): a loja
 * inteira, uma categoria, um produto ou uma variante dele (cor/tamanho). O
 * domínio da instalação e o slug saem daqui, da organização ATIVA da sessão; a
 * tela só acrescenta a variante escolhida, pela mesma `linkDoCatalogo`.
 *
 * Leitura pelo cliente da sessão (RLS da organização): quem não é da loja não
 * vê produto nenhum.
 */
export interface OpcoesDoLinkDoCatalogo {
  /** O domínio + slug, para a tela montar o link de uma VARIANTE (`linkDoCatalogo`). */
  urlDoApp: string;
  slug: string;
  linkDaLoja: string;
  categorias: { nome: string; link: string }[];
  produtos: {
    id: string;
    nome: string;
    categoria: string | null;
    link: string;
    /** As variações do produto (Cor, Tamanho…), para escolher a variante do link. */
    variacoes: { nome: string; opcoes: string[] }[];
  }[];
}

export async function opcoesDoLinkDoCatalogo(): Promise<
  { ok: true; data: OpcoesDoLinkDoCatalogo } | { ok: false; error: string }
> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "no_active_org" };

  const supabase = await createClient();
  const [{ data: daOrg }, { data: linhas, error }] = await Promise.all([
    supabase.from("organizations").select("slug").eq("id", org.orgId).maybeSingle(),
    supabase
      .from("catalog_products")
      .select("id, nome, categoria, variacoes")
      .eq("organization_id", org.orgId)
      .eq("ativo", true)
      .order("nome")
      .limit(1000),
  ]);
  const slug = (daOrg as { slug?: string | null } | null)?.slug ?? null;
  if (error) return { ok: false, error: "leitura_falhou" };
  if (!slug) return { ok: false, error: "sem_slug" };

  const url = env.NEXT_PUBLIC_APP_URL;
  const produtos = (
    (linhas ?? []) as { id: string; nome: string; categoria: string | null; variacoes: unknown }[]
  ).map((p) => ({
    id: p.id,
    nome: p.nome,
    categoria: (p.categoria ?? "").trim() || null,
    link: linkDoCatalogo(url, slug, { produtoId: p.id }),
    variacoes: lerVariacoes(p.variacoes).map((v) => ({ nome: v.nome, opcoes: v.opcoes })),
  }));
  const categorias = [...new Set(produtos.flatMap((p) => (p.categoria ? [p.categoria] : [])))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"))
    .map((nome) => ({ nome, link: linkDoCatalogo(url, slug, nome) }));

  return { ok: true, data: { urlDoApp: url, slug, linkDaLoja: linkDoCatalogo(url, slug), categorias, produtos } };
}
