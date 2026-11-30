import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/scheduled-messages — os agendamentos da organização ativa, com
 *      a contagem de destinos e o resumo da última rodada.
 * POST /api/v1/scheduled-messages — cria um agendamento.
 *
 * Escrita exige `agent` (todo usuário que atende): a decisão do dono foi deixar
 * a área aberta à equipe inteira.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { prepararAgendamento } from "@/lib/mensagens-agendadas/gravar";
import { COLUNAS_DO_AGENDAMENTO, agendamentoSchema } from "@/lib/mensagens-agendadas/schemas";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("scheduled_messages")
    .select(`${COLUNAS_DO_AGENDAMENTO}, scheduled_message_destinos(count)`)
    .eq("organization_id", authz.org.orgId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return fail("internal_error", "Erro ao listar os agendamentos.", 500, { requestId });

  const lista = (data ?? []) as unknown as Array<Record<string, unknown> & { id: string; scheduled_message_destinos: Array<{ count: number }> }>;
  const ids = lista.map((a) => a.id);
  const resumo = new Map<string, Record<string, number>>();
  if (ids.length > 0) {
    // Resumo dos envios dos últimos 30 dias, por agendamento e situação.
    const { data: envios } = await supabase
      .from("scheduled_message_envios")
      .select("scheduled_message_id, status")
      .eq("organization_id", authz.org.orgId)
      .in("scheduled_message_id", ids)
      .gte("rodada_em", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .limit(5000);
    for (const e of (envios ?? []) as Array<{ scheduled_message_id: string; status: string }>) {
      const r = resumo.get(e.scheduled_message_id) ?? {};
      r[e.status] = (r[e.status] ?? 0) + 1;
      resumo.set(e.scheduled_message_id, r);
    }
  }

  return ok(
    lista.map(({ scheduled_message_destinos, ...a }) => ({
      ...a,
      total_destinos: scheduled_message_destinos?.[0]?.count ?? 0,
      envios_30d: resumo.get(a.id) ?? {},
    })),
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = agendamentoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const pronto = await prepararAgendamento(supabase, authz.org.orgId, parsed.data);
  if (!pronto.ok) {
    return fail("validation_failed", t(pronto.mensagem), 422, { requestId, details: { [pronto.campo]: [t(pronto.mensagem)] } });
  }

  const { data, error } = await supabase
    .from("scheduled_messages")
    .insert({ ...pronto.linha, organization_id: authz.org.orgId, created_by: authz.user.id, status: "ativo" })
    .select("id")
    .single();
  if (error || !data) return fail("internal_error", "Erro ao salvar o agendamento.", 500, { requestId });
  const id = (data as { id: string }).id;

  const { error: erroDestinos } = await supabase
    .from("scheduled_message_destinos")
    .insert(pronto.destinos.map((d) => ({ ...d, organization_id: authz.org.orgId, scheduled_message_id: id })));
  if (erroDestinos) {
    // Sem destinos o agendamento não serve: desfaz para não deixar meio-registro.
    await supabase.from("scheduled_messages").delete().eq("id", id).eq("organization_id", authz.org.orgId);
    return fail("internal_error", "Erro ao salvar os destinos.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "scheduled_message.created",
    resourceType: "scheduled_messages",
    resourceId: id,
    requestId,
    metadata: { destinos: pronto.destinos.length, produtos: parsed.data.produto_ids.length, repeticao: parsed.data.repeticao },
  });

  return ok({ id }, { requestId, status: 201 });
}
