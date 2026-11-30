"use server";

import { randomBytes } from "node:crypto";

import { headers } from "next/headers";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { decidirPagamento, slugValido, textoDoPedido, type DecisaoDePagamento } from "@/lib/catalogo/publico";
import { lerVariacoes } from "@/lib/catalogo/variacoes";
import { logger } from "@/lib/logger";
import { formatCents } from "@/lib/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";

/**
 * O PEDIDO FEITO NA VITRINE PÚBLICA — o "Comprar" de `/catalogo/<loja>`.
 *
 * Server Action (POST na própria rota pública da vitrine): quem chama não tem
 * sessão, então TUDO que vale vem do servidor — a organização sai do slug, o
 * preço e as variações saem do banco, e o link de pagamento é ESCOLHIDO aqui
 * pela cidade do endereço (`decidirPagamento`). O navegador manda só o que o
 * comprador digitou, validado por Zod, com limite por IP.
 *
 * O pedido vira uma linha de `orders` (`external_provider = 'catalogo'`,
 * migration 0583) com status `pending`, ligada ao contato quando o WhatsApp
 * digitado já é de um contato da loja — é como ele aparece no painel do
 * contato na Inbox e para o agente (`crm_list_contact_orders`).
 */

const texto = (max: number) => z.string().trim().min(1).max(max);

const pedidoSchema = z.object({
  loja: z.string().max(64),
  produtoId: z.string().uuid(),
  quantidade: z.number().int().min(1).max(50),
  escolhas: z.record(z.string().max(60), z.string().max(80)).default({}),
  nome: z.string().trim().min(3).max(120),
  telefone: z.string().trim().min(8).max(30),
  cep: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().length(8)),
  rua: texto(160),
  numero: texto(20),
  complemento: z.string().trim().max(120).default(""),
  bairro: texto(120),
  cidade: texto(120),
  uf: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
});

export type PedidoDaVitrine = z.input<typeof pedidoSchema>;

export type RespostaDoPedido =
  | {
      ok: true;
      codigo: string;
      pagamento: DecisaoDePagamento;
      mensagemParaALoja: string;
    }
  | { ok: false; erro: string };

const RECUSA = (erro: string): RespostaDoPedido => ({ ok: false, erro });

export async function enviarPedidoDaVitrine(entrada: PedidoDaVitrine): Promise<RespostaDoPedido> {
  const lido = pedidoSchema.safeParse(entrada);
  if (!lido.success) return RECUSA("Confira os dados: nome, WhatsApp, CEP e endereço completos.");
  const d = lido.data;
  if (!slugValido(d.loja)) return RECUSA("Loja não encontrada.");

  const telefone = normalizePhoneBR(d.telefone);
  if (!telefone) return RECUSA("WhatsApp inválido. Escreva com DDD, ex.: (83) 99999-9999.");

  // Rota pública que ESCREVE: limite mais curto que o da leitura da vitrine.
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || null;
  if (ip && !(await checkRateLimit(`catalogo-pedido:${d.loja}:${ip}`, 8, 600)).allowed) {
    return RECUSA("Muitos pedidos em pouco tempo. Aguarde alguns minutos ou fale com a loja pelo WhatsApp.");
  }

  const admin = createAdminClient();
  const { data: org } = await admin
    .from("organizations")
    .select("id, suspended_at, redacted_at")
    .eq("slug", d.loja)
    .maybeSingle();
  const loja = org as { id: string; suspended_at: string | null; redacted_at: string | null } | null;
  if (!loja || loja.suspended_at || loja.redacted_at) return RECUSA("Loja não encontrada.");

  const { data: linha } = await admin
    .from("catalog_products")
    .select("id, nome, preco_cents, moeda, controla_estoque, quantidade, variacoes, link_pagamento, links_condicionais")
    .eq("organization_id", loja.id)
    .eq("id", d.produtoId)
    .eq("ativo", true)
    .maybeSingle();
  const produto = linha as {
    id: string;
    nome: string;
    preco_cents: number;
    moeda: string;
    controla_estoque: boolean;
    quantidade: number;
    variacoes: unknown;
    link_pagamento: string | null;
    links_condicionais: unknown;
  } | null;
  if (!produto) return RECUSA("Este produto não está mais disponível.");
  if (produto.controla_estoque && produto.quantidade <= 0) return RECUSA("Este produto esgotou.");

  // Toda variação do produto precisa de uma opção que EXISTE nela; chave a
  // mais (inventada no navegador) é descartada.
  const escolhas: Record<string, string> = {};
  for (const v of lerVariacoes(produto.variacoes)) {
    const escolhida = d.escolhas[v.nome]?.trim() ?? "";
    if (v.opcoes.length === 0) continue;
    if (!v.opcoes.includes(escolhida)) return RECUSA(`Escolha ${v.nome.toLowerCase()} antes de continuar.`);
    escolhas[v.nome] = escolhida;
  }

  const pagamento = decidirPagamento(produto.link_pagamento, produto.links_condicionais, d.cidade);
  const endereco = [
    `${d.rua}, ${d.numero}`,
    d.complemento || null,
    d.bairro,
    `${d.cidade}-${d.uf}`,
    `CEP ${d.cep.slice(0, 5)}-${d.cep.slice(5)}`,
  ]
    .filter(Boolean)
    .join(", ");

  // O contato, quando o número já conversa com a loja (com e sem o nono dígito).
  const semNono = telefone.replace(/^\+55(\d{2})9(\d{8})$/, "+55$1$2");
  const { data: contatos } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", loja.id)
    .in("phone_number", [...new Set([telefone, semNono])])
    .limit(1);
  const contactId = ((contatos ?? [])[0] as { id: string } | undefined)?.id ?? null;

  const codigo = randomBytes(4).toString("hex").toUpperCase();
  const { data: pedido, error } = await admin
    .from("orders")
    .insert({
      organization_id: loja.id,
      external_provider: "catalogo",
      external_id: `catalogo-${codigo}`,
      contact_id: contactId,
      status: "pending",
      total_cents: produto.preco_cents * d.quantidade,
      currency: (produto.moeda || "BRL").slice(0, 3).toUpperCase(),
      payment_method: pagamento.tipo === "link" ? "link" : null,
      ordered_at: new Date().toISOString(),
      payload: {
        origem: "catalogo_publico",
        codigo,
        produto: { id: produto.id, nome: produto.nome, preco_cents: produto.preco_cents },
        quantidade: d.quantidade,
        escolhas,
        cliente: { nome: d.nome, telefone },
        entrega: {
          cep: d.cep,
          rua: d.rua,
          numero: d.numero,
          complemento: d.complemento,
          bairro: d.bairro,
          cidade: d.cidade,
          uf: d.uf,
          texto: endereco,
        },
        pagamento:
          pagamento.tipo === "link"
            ? { link: pagamento.opcao.link, rotulo: pagamento.opcao.rotulo, principal: pagamento.opcao.principal }
            : { decisao: pagamento.tipo },
      },
    })
    .select("id")
    .single();
  if (error || !pedido) {
    logger.warn("[catalogo-publico] pedido não gravado", { detalhe: error?.message });
    return RECUSA("Não deu para registrar o pedido agora. Tente de novo ou fale com a loja pelo WhatsApp.");
  }

  void audit({
    action: "catalog_order.created",
    organizationId: loja.id,
    resourceType: "order",
    resourceId: (pedido as { id: string }).id,
    metadata: {
      codigo,
      produto_id: produto.id,
      quantidade: d.quantidade,
      contato_encontrado: contactId !== null,
      pagamento: pagamento.tipo === "link" ? (pagamento.opcao.principal ? "principal" : "condicional") : pagamento.tipo,
    },
    ip,
    userAgent: h.get("user-agent"),
    bypassedRls: true,
  });

  return {
    ok: true,
    codigo,
    pagamento,
    mensagemParaALoja: textoDoPedido({
      codigo,
      produto: produto.nome,
      preco: formatCents(produto.preco_cents, produto.moeda),
      quantidade: d.quantidade,
      escolhas,
      nome: d.nome,
      telefone,
      endereco,
      pagamento: pagamento.tipo === "link" ? pagamento.opcao.rotulo : null,
    }),
  };
}
