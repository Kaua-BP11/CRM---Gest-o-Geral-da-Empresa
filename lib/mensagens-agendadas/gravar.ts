/**
 * Validação de posse + gravação de um agendamento (criar e editar).
 *
 * O corpo vem do usuário; número, contatos e produtos são conferidos DENTRO da
 * organização ativa antes de gravar — a FK sozinha não sabe de organização.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

import { instanteDaData, proximaRodada } from "./recorrencia";
import type { AgendamentoInput } from "./schemas";

export type Recusa = { ok: false; campo: string; mensagem: string };
export type Pronto = {
  ok: true;
  linha: Record<string, unknown>;
  destinos: Array<{ tipo: "contato" | "grupo"; contact_id: string | null; group_chat_id: string | null; nome: string }>;
};

export async function prepararAgendamento(
  supabase: SupabaseClient,
  orgId: string,
  input: AgendamentoInput,
  agora: Date = new Date(),
): Promise<Recusa | Pronto> {
  const { data: sessao } = await supabase
    .from("channel_sessions")
    .select("id, provider")
    .eq("id", input.channel_session_id)
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .maybeSingle();
  if (!sessao) return { ok: false, campo: "channel_session_id", mensagem: "Número não encontrado." };

  const temGrupo = input.destinos.some((d) => d.tipo === "grupo");
  if (temGrupo && (sessao as { provider: string }).provider !== "waha") {
    return { ok: false, campo: "destinos", mensagem: "Grupos só funcionam em número conectado por QR Code." };
  }

  if (input.produto_ids.length > 0) {
    const { data: produtos } = await supabase
      .from("catalog_products")
      .select("id")
      .eq("organization_id", orgId)
      .in("id", input.produto_ids);
    if ((produtos ?? []).length !== new Set(input.produto_ids).size) {
      return { ok: false, campo: "produto_ids", mensagem: "Algum produto escolhido não existe mais." };
    }
  }

  const idsDeContato = [...new Set(input.destinos.flatMap((d) => (d.tipo === "contato" ? [d.contact_id] : [])))];
  const nomes = new Map<string, string>();
  if (idsDeContato.length > 0) {
    const { data: contatos } = await supabase
      .from("contacts")
      .select("id, name, display_name, phone_number, kind")
      .eq("organization_id", orgId)
      .eq("kind", "person")
      .in("id", idsDeContato);
    for (const c of (contatos ?? []) as Array<{ id: string; name: string | null; display_name: string | null; phone_number: string | null }>) {
      nomes.set(c.id, nomeDoContato(c) ?? c.phone_number ?? "Contato");
    }
    if (nomes.size !== idsDeContato.length) {
      return { ok: false, campo: "destinos", mensagem: "Algum contato escolhido não existe mais." };
    }
  }

  const vistos = new Set<string>();
  const destinos: Pronto["destinos"] = [];
  for (const d of input.destinos) {
    const chave = d.tipo === "contato" ? `c:${d.contact_id}` : `g:${d.group_chat_id}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    destinos.push(
      d.tipo === "contato"
        ? { tipo: "contato", contact_id: d.contact_id, group_chat_id: null, nome: nomes.get(d.contact_id)! }
        : { tipo: "grupo", contact_id: null, group_chat_id: d.group_chat_id, nome: (d.nome ?? "").slice(0, 200) || "Grupo" },
    );
  }

  const primeiro = instanteDaData(input.data, input.hora, input.fuso);
  const regra = {
    repeticao: input.repeticao,
    dias_semana: input.repeticao === "semanal" ? input.dias_semana : [],
    hora: input.hora,
    fuso: input.fuso,
    primeiro_envio_em: primeiro,
  };
  // Um minuto de tolerância: "agora" escolhido na tela já passou quando chega aqui.
  const proximo = proximaRodada(regra, new Date(agora.getTime() - 60_000));
  if (!proximo) {
    return { ok: false, campo: "data", mensagem: "Essa data e hora já passaram. Escolha um horário futuro." };
  }

  const texto = input.texto && input.texto.trim() ? input.texto.trim() : null;
  return {
    ok: true,
    linha: {
      channel_session_id: input.channel_session_id,
      titulo: input.titulo,
      texto,
      produto_ids: input.produto_ids,
      repeticao: input.repeticao,
      dias_semana: regra.dias_semana,
      hora: input.hora,
      fuso: input.fuso,
      primeiro_envio_em: primeiro.toISOString(),
      proximo_envio_em: proximo.toISOString(),
    },
    destinos,
  };
}
