import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { marcaDaSaida } from "@/lib/branding/saida";
import { carregarVitrine } from "@/lib/catalogo/publico-servidor";
import { escolhasDoLink, slugValido } from "@/lib/catalogo/publico";

import { Vitrine } from "./_vitrine";

export const dynamic = "force-dynamic";

/**
 * A VITRINE PÚBLICA DA LOJA — `/catalogo/<slug>`, `?categoria=...` (só a
 * categoria) ou `?produto=<id>` (só o produto e as variações dele).
 *
 * Abre sem login (entrada própria em `lib/auth/public-paths.ts`). É o link que
 * o agente manda pela ferramenta `crm_catalog_link`, e o que a tela de Produtos
 * oferece para copiar. Mostra os produtos ATIVOS — os sem estoque aparecem com
 * o selo "Esgotado" e sem botão de compra. O pagamento pergunta a localidade
 * antes de mostrar o link (ver `lib/catalogo/publico.ts`).
 */

type Props = {
  params: Promise<{ loja: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { loja } = await params;
  // Só o título: não lê o banco duas vezes. `noindex` — vitrine de link, não de busca.
  return {
    title: slugValido(loja) ? "Catálogo" : "Não encontrado",
    robots: { index: false, follow: false },
  };
}

export default async function CatalogoPublicoPage({ params, searchParams }: Props) {
  const { loja } = await params;
  if (!slugValido(loja)) notFound();

  // Rota pública: limite por IP, para a vitrine não virar raspador do catálogo.
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || null;
  if (ip && !(await checkRateLimit(`catalogo:${loja}:${ip}`, 60, 60)).allowed) {
    return (
      <main className="mx-auto max-w-md p-8 text-center text-sm text-muted-foreground">
        Muitos acessos em pouco tempo. Aguarde um minuto e abra o link de novo.
      </main>
    );
  }

  const vitrine = await carregarVitrine(loja);
  if (!vitrine) notFound();

  const marca = await marcaDaSaida(vitrine.orgId);
  const sp = await searchParams;
  const primeiro = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim();

  // O RECORTE do link: `?produto=<id>` mostra SÓ aquele produto (com as
  // variações dele); `?categoria=X` mostra SÓ aquela categoria; sem nada, a
  // loja inteira. Produto que não existe (ou saiu do ar) cai na loja inteira —
  // melhor que uma página vazia para quem tocou no link.
  const produtoPedido = primeiro(sp.produto);
  const doLink = produtoPedido ? vitrine.produtos.find((p) => p.id === produtoPedido) : undefined;
  const pedida = primeiro(sp.categoria);
  const categoria = !doLink && vitrine.categorias.includes(pedida) ? pedida : "";
  const produtos = doLink
    ? [doLink]
    : categoria
      ? vitrine.produtos.filter((p) => p.categoria === categoria)
      : vitrine.produtos;
  const recortado = Boolean(doLink) || categoria !== "";
  // Link de uma VARIANTE (`&cor=Preta&tamanho=M`): o cartão já abre com ela marcada.
  const escolhasIniciais = doLink ? escolhasDoLink(sp, doLink.variacoes) : {};
  const nomeDaVariante = Object.values(escolhasIniciais).join(" / ");

  return (
    <Vitrine
      slug={vitrine.slug}
      nomeDaLoja={vitrine.nomeDaLoja}
      logoUrl={marca.logoUrl || null}
      accent={marca.accent}
      accentFg={marca.accentFg}
      // Link de um produto ou de uma categoria não mostra o filtro: a pessoa vê
      // só o que foi mandado.
      categorias={recortado ? [] : vitrine.categorias}
      categoriaInicial={recortado ? "" : categoria}
      titulo={doLink ? (nomeDaVariante ? `${doLink.nome} · ${nomeDaVariante}` : doLink.nome) : categoria || null}
      produtos={produtos}
      escolhasIniciais={escolhasIniciais}
      whatsappDaLoja={vitrine.whatsappDaLoja}
    />
  );
}
