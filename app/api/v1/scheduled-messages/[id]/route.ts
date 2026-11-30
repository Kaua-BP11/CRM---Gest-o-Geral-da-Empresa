import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/scheduled-messages/:id — o agendamento, seus destinos e os
 *        últimos envios (para a tela de detalhe/edição).
 * PUT    /api/v1/scheduled-messages/:id — edita (substitui conteúdo, destinos
 *        e horário). Só agendamento ativo ou pausado.
 * PATCH  /api/v1/scheduled-messages/:id — { acao: pausar | retomar | cancelar | enviar_agora }.
 * DELETE /api/v1/scheduled-messages/:id — apaga o agendamento e o histórico dele.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { prepararAgendamento } from "@/lib/mensagens-agendadas/gravar";
import { proximaRodada } from "@/lib/mensagens-agendadas/recorrencia";
import { escalonar, regraDoAgendamento } from "@/lib/mensagens-agendadas/rodada";
import {
  COLUNAS_DO_AGENDAMENTO,
  acaoSchema,
  agendamentoSchema,
  type AgendamentoRow,
} from "@/lib/mensagens-agendadas/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!UUID.test(id)) return fail("not_found", "Agendamento não encontrado.", 404, { requestId });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("scheduled_messages")
    .select(COLUNAS_DO_AGENDAMENTO)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler o agendamento.", 500, { requestId });
  if (!data) return fail("not_found", traduzir("Agendamento não encontrado.", authz.user.idioma), 404, { requestId });

  const [{ data: destinos }, { data: envios }] = await Promise.all([
    supabase
      .from("scheduled_message_destinos")
      .select("id, tipo, contact_id, group_chat_id, nome")
      .eq("scheduled_message_id", id)
      .eq("organization_id", authz.org.orgId)
      .order("created_at", { ascending: true }),
    supabase
      .from("scheduled_message_envios")
      .select("id, destino_nome, rodada_em, enviar_apos, status, mensagens, erro, concluido_em")
      .eq("scheduled_message_id", id)
      .eq("organization_id", authz.org.orgId)
      .order("rodada_em", { ascending: false })
      .order("enviar_apos", { ascending: true })
      .limit(300),
  ]);

  return ok({ ...(data as object), destinos: destinos ?? [], envios: envios ?? [] }, { requestId });
}

export async function PUT(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await params;
  if (!UUID.test(id)) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });

  const parsed = agendamentoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const { data: atual } = await supabase
    .from("scheduled_messages")
    .select("id, status")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!atual) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });
  const statusAtual = (atual as { status: string }).status;
  if (statusAtual !== "ativo" && statusAtual !== "pausado") {
    return fail("conflict", t("Agendamento encerrado não pode ser editado. Crie um novo."), 409, { requestId });
  }

  const pronto = await prepararAgendamento(supabase, authz.org.orgId, parsed.data);
  if (!pronto.ok) {
    return fail("validation_failed", t(pronto.mensagem), 422, { requestId, details: { [pronto.campo]: [t(pronto.mensagem)] } });
  }

  const { error } = await supabase
    .from("scheduled_messages")
    .update({ ...pronto.linha, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", authz.org.orgId);
  if (error) return fail("internal_error", "Erro ao salvar o agendamento.", 500, { requestId });

  // Destinos: substitui a lista. O histórico dos envios fica (destino_id vira
  // null e o nome está gravado no próprio envio).
  await supabase.from("scheduled_message_destinos").delete().eq("scheduled_message_id", id).eq("organization_id", authz.org.orgId);
  const { error: erroDestinos } = await supabase
    .from("scheduled_message_destinos")
    .insert(pronto.destinos.map((d) => ({ ...d, organization_id: authz.org.orgId, scheduled_message_id: id })));
  if (erroDestinos) return fail("internal_error", "Erro ao salvar os destinos.", 500, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "scheduled_message.updated",
    resourceType: "scheduled_messages",
    resourceId: id,
    requestId,
    metadata: { edicao: true, destinos: pronto.destinos.length },
  });
  return ok({ id }, { requestId });
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await params;
  if (!UUID.test(id)) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });

  const parsed = acaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const acao = parsed.data.acao;

  const supabase = await createClient();
  const { data } = await supabase
    .from("scheduled_messages")
    .select(COLUNAS_DO_AGENDAMENTO)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const ag = data as unknown as AgendamentoRow | null;
  if (!ag) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });
  const agora = new Date();

  if (acao === "enviar_agora") {
    if (ag.status === "cancelado") return fail("conflict", t("Agendamento cancelado."), 409, { requestId });
    const { data: destinos } = await supabase
      .from("scheduled_message_destinos")
      .select("id, nome")
      .eq("scheduled_message_id", id)
      .eq("organization_id", authz.org.orgId)
      .order("created_at", { ascending: true });
    const lista = (destinos ?? []) as Array<{ id: string; nome: string }>;
    if (lista.length === 0) return fail("conflict", t("Agendamento sem destinos."), 409, { requestId });
    const horarios = escalonar(agora, lista.length);
    // Envios só o service role grava (sem policy de INSERT); a org é a da sessão.
    const { error } = await createAdminClient()
      .from("scheduled_message_envios")
      .insert(
        lista.map((d, i) => ({
          organization_id: authz.org.orgId,
          scheduled_message_id: id,
          destino_id: d.id,
          destino_nome: d.nome,
          rodada_em: agora.toISOString(),
          enviar_apos: horarios[i]!.toISOString(),
          status: "pendente",
        })),
      );
    if (error) return fail("internal_error", "Erro ao enfileirar o envio.", 500, { requestId });
    // "Enviar agora" num agendamento pausado precisa sair mesmo assim.
    if (ag.status === "pausado" || ag.status === "concluido") {
      await supabase
        .from("scheduled_messages")
        .update({ status: ag.status === "concluido" ? "concluido" : "ativo", updated_at: agora.toISOString() })
        .eq("id", id)
        .eq("organization_id", authz.org.orgId);
    }
  } else {
    let mudanca: Record<string, unknown> | null = null;
    if (acao === "pausar" && ag.status === "ativo") mudanca = { status: "pausado" };
    if (acao === "cancelar" && (ag.status === "ativo" || ag.status === "pausado")) {
      mudanca = { status: "cancelado", proximo_envio_em: null };
    }
    if (acao === "retomar" && ag.status === "pausado") {
      // A rodada perdida enquanto pausado não sai atrasada: retoma na próxima.
      const proximo =
        ag.proximo_envio_em && new Date(ag.proximo_envio_em) > agora
          ? new Date(ag.proximo_envio_em)
          : proximaRodada(regraDoAgendamento(ag), agora);
      mudanca = proximo ? { status: "ativo", proximo_envio_em: proximo.toISOString() } : { status: "concluido", proximo_envio_em: null };
    }
    if (!mudanca) return fail("conflict", t("Essa ação não vale para a situação atual do agendamento."), 409, { requestId });

    const { error } = await supabase
      .from("scheduled_messages")
      .update({ ...mudanca, updated_at: agora.toISOString() })
      .eq("id", id)
      .eq("organization_id", authz.org.orgId);
    if (error) return fail("internal_error", "Erro ao atualizar o agendamento.", 500, { requestId });

    if (acao === "cancelar" || acao === "pausar") {
      await supabase
        .from("scheduled_message_envios")
        .update({ status: "pulado", erro: acao === "cancelar" ? "Agendamento cancelado." : "Agendamento pausado.", concluido_em: agora.toISOString() })
        .eq("scheduled_message_id", id)
        .eq("organization_id", authz.org.orgId)
        .eq("status", "pendente");
    }
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "scheduled_message.updated",
    resourceType: "scheduled_messages",
    resourceId: id,
    requestId,
    metadata: { acao },
  });
  return ok({ id, acao }, { requestId });
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await params;
  if (!UUID.test(id)) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("scheduled_messages")
    .delete()
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("id");
  if (error) return fail("internal_error", "Erro ao apagar o agendamento.", 500, { requestId });
  if (!data || data.length === 0) return fail("not_found", t("Agendamento não encontrado."), 404, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "scheduled_message.deleted",
    resourceType: "scheduled_messages",
    resourceId: id,
    requestId,
  });
  return ok({ id }, { requestId });
}
