/**
 * GET /api/v1/scheduled-messages/opcoes — o que a tela de agendamento oferece:
 *
 *   ?numeros=1                       números da organização (não arquivados)
 *   ?grupos=<channel_session_id>     grupos do WhatsApp daquele número (WAHA)
 *   ?contatos=<busca>                contatos (pessoas) por nome ou telefone
 *
 * Só leitura. Os grupos vêm direto do WhatsApp do número — não precisam estar
 * ligados em Conexões › Grupos.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient } from "@/lib/waha/client";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "scheduled_messages" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const params = req.nextUrl.searchParams;
  const supabase = await createClient();

  if (params.get("numeros")) {
    const { data, error } = await supabase
      .from("channel_sessions")
      .select("id, provider, status, display_name, phone_number")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("created_at", { ascending: true });
    if (error) return fail("internal_error", "Erro ao listar os números.", 500, { requestId });
    return ok(data ?? [], { requestId });
  }

  const sessaoId = params.get("grupos");
  if (sessaoId) {
    if (!UUID.test(sessaoId)) return fail("validation_failed", "Número inválido.", 422, { requestId });
    const { data: sessao } = await supabase
      .from("channel_sessions")
      .select("provider, waha_session_name, status")
      .eq("id", sessaoId)
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .maybeSingle();
    const s = sessao as { provider: string; waha_session_name: string | null; status: string } | null;
    if (!s) return fail("not_found", "Número não encontrado.", 404, { requestId });
    if (s.provider !== "waha" || !s.waha_session_name) {
      return ok({ grupos: [], aviso: "Grupos só funcionam em número conectado por QR Code." }, { requestId });
    }
    if (s.status !== "WORKING") {
      return ok({ grupos: [], aviso: "Este número está desconectado. Conecte-o para ver os grupos." }, { requestId });
    }
    const waha = getWahaClient();
    if (!waha) return ok({ grupos: [], aviso: "WhatsApp não configurado no servidor." }, { requestId });
    try {
      const grupos = await waha.listarGrupos(s.waha_session_name);
      grupos.sort((a, b) => (a.subject ?? "").localeCompare(b.subject ?? "", "pt-BR"));
      return ok({ grupos: grupos.map((g) => ({ group_chat_id: g.chatId, nome: g.subject ?? g.chatId })) }, { requestId });
    } catch {
      return ok({ grupos: [], aviso: "Não foi possível ler os grupos agora. Tente de novo em instantes." }, { requestId });
    }
  }

  const busca = (params.get("contatos") ?? "").trim().slice(0, 80);
  let q = supabase
    .from("contacts")
    .select("id, name, display_name, phone_number")
    .eq("organization_id", orgId)
    .eq("kind", "person")
    .eq("is_anonymized", false)
    .is("is_merged_into", null)
    .not("phone_number", "is", null);
  if (busca) {
    const termo = busca.replace(/[%,()*\\]/g, " ").trim();
    const digitos = termo.replace(/\D/g, "");
    const filtros = [`name.ilike.%${termo}%`, `display_name.ilike.%${termo}%`];
    if (digitos.length >= 4) filtros.push(`phone_number.ilike.%${digitos}%`);
    q = q.or(filtros.join(","));
  }
  const { data, error } = await q.order("updated_at", { ascending: false }).limit(30);
  if (error) return fail("internal_error", "Erro ao buscar os contatos.", 500, { requestId });
  return ok(
    ((data ?? []) as Array<{ id: string; name: string | null; display_name: string | null; phone_number: string | null }>).map((c) => ({
      contact_id: c.id,
      nome: nomeDoContato(c) ?? c.phone_number ?? "Contato",
      telefone: c.phone_number,
    })),
    { requestId },
  );
}
