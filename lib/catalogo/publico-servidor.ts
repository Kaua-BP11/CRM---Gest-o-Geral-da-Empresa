import "server-only";

import { BUCKET_DAS_FOTOS, fotoPertenceAoProduto } from "@/lib/catalogo/fotos";
import { opcoesDePagamento, slugValido } from "@/lib/catalogo/publico";
import { corDaOpcao, ehVariacaoDeCor, lerEstoqueVariantes, lerVariacoes } from "@/lib/catalogo/variacoes";
import { logger } from "@/lib/logger";
import { formatCents } from "@/lib/money";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A LEITURA DA VITRINE PÚBLICA — quem abre não tem sessão, então a leitura é
 * por service role, e TODA consulta filtra `organization_id` resolvido do slug
 * no próprio servidor (nunca de outro parâmetro).
 *
 * O que sai daqui é só o que a loja já mostra a qualquer cliente no WhatsApp:
 * nome, descrição, preço, fotos, variações e se tem estoque. Custo, código
 * interno, quantidade exata e origem NÃO saem.
 */

/** Teto da vitrine: uma página só, leve no celular. */
const MAXIMO_NA_VITRINE = 300;
/** As fotos são assinadas por 6 h — quem deixa a aba aberta e volta depois ainda vê. */
const VALIDADE_DA_FOTO_S = 6 * 3600;

export interface OpcaoDeVariacaoPublica {
  nome: string;
  cor: string | null;
}

export interface VariacaoPublica {
  nome: string;
  ehCor: boolean;
  opcoes: OpcaoDeVariacaoPublica[];
}

export interface ProdutoPublico {
  id: string;
  nome: string;
  descricao: string | null;
  marca: string | null;
  categoria: string | null;
  preco: string;
  esgotado: boolean;
  fotos: string[];
  /** "Preta / M" → URL da foto da combinação, quando a loja marcou. */
  fotosDasCombinacoes: Record<string, string>;
  variacoes: VariacaoPublica[];
  /**
   * Tem link de pagamento cadastrado? Os LINKS não saem para o navegador: quem
   * escolhe o link é o servidor, pelo endereço do pedido (`_pedido.ts`).
   */
  temPagamento: boolean;
}

export interface VitrinePublica {
  orgId: string;
  slug: string;
  nomeDaLoja: string;
  categorias: string[];
  produtos: ProdutoPublico[];
  /** Só dígitos (ex.: 5511999998888) — o número conectado da loja, para o "Enviar pedido". */
  whatsappDaLoja: string | null;
}

type Linha = {
  id: string;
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

/**
 * `null` = loja não existe, está suspensa ou o slug é inválido — a página
 * responde 404 nos três casos, sem dizer qual (não confirma slug a curioso).
 */
export async function carregarVitrine(slug: string): Promise<VitrinePublica | null> {
  if (!slugValido(slug)) return null;
  const admin = createAdminClient();

  const { data: org, error: erroOrg } = await admin
    .from("organizations")
    .select("id, slug, display_name, suspended_at, redacted_at")
    .eq("slug", slug)
    .maybeSingle();
  if (erroOrg) {
    logger.warn("[catalogo-publico] leitura da loja falhou", { detalhe: erroOrg.message });
    throw new Error("catalogo_publico_indisponivel");
  }
  const loja = org as {
    id: string;
    slug: string;
    display_name: string | null;
    suspended_at: string | null;
    redacted_at: string | null;
  } | null;
  if (!loja || loja.suspended_at || loja.redacted_at) return null;

  const { data, error } = await admin
    .from("catalog_products")
    .select(
      "id, nome, descricao, marca, categoria, preco_cents, moeda, controla_estoque, quantidade, fotos, variacoes, estoque_variantes, link_pagamento, links_condicionais",
    )
    .eq("organization_id", loja.id)
    .eq("ativo", true)
    .order("categoria", { ascending: true, nullsFirst: false })
    .order("nome")
    .order("id")
    .limit(MAXIMO_NA_VITRINE);
  if (error) {
    logger.warn("[catalogo-publico] leitura do catálogo falhou", { detalhe: error.message });
    throw new Error("catalogo_publico_indisponivel");
  }
  const linhas = (data ?? []) as Linha[];

  // Só caminho que é DO produto (a coluna é gravável pelo PostgREST e a
  // assinatura é por service role — ver `fotoPertenceAoProduto`).
  const caminhos = linhas.flatMap((p) => (p.fotos ?? []).filter((c) => fotoPertenceAoProduto(c, loja.id, p.id)));
  const assinada: Record<string, string> = {};
  if (caminhos.length > 0) {
    const { data: urls, error: erroFotos } = await admin.storage
      .from(BUCKET_DAS_FOTOS)
      .createSignedUrls(caminhos, VALIDADE_DA_FOTO_S);
    if (erroFotos) logger.warn("[catalogo-publico] assinatura das fotos falhou", { detalhe: erroFotos.message });
    for (const u of urls ?? []) if (u.path && u.signedUrl) assinada[u.path] = u.signedUrl;
  }

  const produtos: ProdutoPublico[] = linhas.map((p) => {
    const variacoes = lerVariacoes(p.variacoes);
    const estoque = lerEstoqueVariantes(p.estoque_variantes);
    const fotosDasCombinacoes: Record<string, string> = {};
    for (const e of estoque) {
      const url = e.foto ? assinada[e.foto] : undefined;
      if (url) fotosDasCombinacoes[e.opcoes.join(" / ")] = url;
    }
    return {
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      marca: p.marca,
      categoria: (p.categoria ?? "").trim() || null,
      preco: formatCents(p.preco_cents, p.moeda),
      esgotado: p.controla_estoque && p.quantidade <= 0,
      fotos: (p.fotos ?? []).flatMap((c) => (assinada[c] ? [assinada[c]] : [])),
      fotosDasCombinacoes,
      variacoes: variacoes.map((v) => ({
        nome: v.nome,
        ehCor: ehVariacaoDeCor(v),
        opcoes: v.opcoes.map((o) => ({ nome: o, cor: corDaOpcao(v, o) })),
      })),
      temPagamento: opcoesDePagamento(p.link_pagamento, p.links_condicionais).length > 0,
    };
  });

  const categorias = [...new Set(produtos.flatMap((p) => (p.categoria ? [p.categoria] : [])))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );

  // O número que está atendendo agora. Sem conexão de pé, o botão do WhatsApp
  // some e o pedido fica só registrado no CRM.
  const { data: canais } = await admin
    .from("channel_sessions")
    .select("phone_number, status")
    .eq("organization_id", loja.id)
    .eq("status", "WORKING")
    .not("phone_number", "is", null)
    .limit(1);
  const numero = ((canais ?? [])[0] as { phone_number: string | null } | undefined)?.phone_number ?? null;
  const whatsappDaLoja = numero ? numero.replace(/\D/g, "") || null : null;

  return {
    whatsappDaLoja,
    orgId: loja.id,
    slug: loja.slug,
    nomeDaLoja: loja.display_name?.trim() || loja.slug,
    categorias,
    produtos,
  };
}
