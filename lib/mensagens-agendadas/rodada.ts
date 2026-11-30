/**
 * A RODADA DAS MENSAGENS AGENDADAS — chamada pelo cron
 * `api/v1/cron/scheduled-messages` a cada minuto (service role).
 *
 * Dois passos:
 *
 * 1. **Abrir rodadas vencidas.** Agendamento `ativo` com `proximo_envio_em`
 *    no passado ganha uma linha em `scheduled_message_envios` por destino, com
 *    `enviar_apos` escalonado de 20–60 s (aleatório) entre um destino e outro —
 *    o ritmo que protege o número. O avanço do agendamento é um UPDATE
 *    condicionado ao `proximo_envio_em` lido: duas rodadas concorrentes não
 *    abrem a mesma vez. A chave única (destino, rodada) é a segunda trava.
 *
 * 2. **Enviar o que venceu.** Um destino por vez, dentro de um orçamento de
 *    tempo menor que o intervalo do cron. Cada envio é "reservado"
 *    (`pendente` → `enviando`) antes de sair: envio em dobro é pior que
 *    não-envio — envio que cai no meio fica `enviando` e vira `falhou` na
 *    varredura de presos, sem reenviar.
 *
 * Contato (pessoa) sai pela cadeia normal do CRM (`sendMessageHandler`): fica
 * na conversa, respeita bloqueio, contato pessoal e organização suspensa.
 * Grupo sai direto pelo WAHA do número escolhido — o grupo não precisa estar
 * ligado em Conexões › Grupos (ligar traria toda a conversa do grupo para a
 * Inbox, que não é o que quem só divulga quer).
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { copiarFotoNoStorage } from "@/lib/agent-engine/agent/fotos-do-produto";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { BUCKET_DAS_FOTOS, fotoPertenceAoProduto, mimeDaFoto } from "@/lib/catalogo/fotos";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { OrgNaoOperanteError, ehOperante } from "@/lib/organizacao/operante";
import { getWahaClient } from "@/lib/waha/client";
import { wahaSendPlanFor } from "@/lib/waha/media-send";

import { legendaDoProduto, personalizar, type ProdutoDaLegenda } from "./legenda";
import { proximaRodada, type Repeticao } from "./recorrencia";
import { COLUNAS_DO_AGENDAMENTO, type AgendamentoRow } from "./schemas";

/** Intervalo aleatório entre um destino e o seguinte. */
export const INTERVALO_MIN_S = 20;
export const INTERVALO_MAX_S = 60;
/** Pausa entre as partes de um mesmo destino (texto, produto 1, produto 2…). */
const PAUSA_ENTRE_PARTES_MS: [number, number] = [2_000, 4_000];
/** Rodada que venceu há mais que isto (servidor fora do ar) é pulada, não enviada atrasada. */
export const ATRASO_MAXIMO_MS = 2 * 60 * 60 * 1000;
/** `enviando` há mais que isto = caiu no meio. Vira `falhou`, nunca reenvia. */
const ENVIANDO_PRESO_MS = 10 * 60 * 1000;

export interface ResultadoDaRodada {
  rodadas_abertas: number;
  enviados: number;
  falhas: number;
  pulados: number;
}

type Sleep = (ms: number) => Promise<void>;
const dormir: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const entre = (min: number, max: number) => min + Math.random() * (max - min);

// ─── Passo 1: abrir rodadas ─────────────────────────────────────────────────

export function regraDoAgendamento(a: AgendamentoRow) {
  return {
    repeticao: a.repeticao as Repeticao,
    dias_semana: a.dias_semana ?? [],
    hora: a.hora,
    fuso: a.fuso,
    primeiro_envio_em: new Date(a.primeiro_envio_em),
  };
}

/** Os `enviar_apos` de N destinos a partir de `inicio`: 0, +20–60 s, +20–60 s… */
export function escalonar(inicio: Date, n: number, sorteio: () => number = () => entre(INTERVALO_MIN_S, INTERVALO_MAX_S)): Date[] {
  const saida: Date[] = [];
  let t = inicio.getTime();
  for (let i = 0; i < n; i += 1) {
    if (i > 0) t += Math.round(sorteio() * 1000);
    saida.push(new Date(t));
  }
  return saida;
}

async function abrirRodadas(admin: SupabaseClient, agora: Date): Promise<{ abertas: number; puladas: number }> {
  const { data, error } = await admin
    .from("scheduled_messages")
    .select(`${COLUNAS_DO_AGENDAMENTO}, organizations:organization_id!inner(status)`)
    .eq("status", "ativo")
    .lte("proximo_envio_em", agora.toISOString())
    .order("proximo_envio_em", { ascending: true })
    .limit(20);
  if (error) {
    logger.error("[mensagens-agendadas] leitura dos vencidos falhou", { error: error.message });
    return { abertas: 0, puladas: 0 };
  }

  let abertas = 0;
  let puladas = 0;
  for (const linha of (data ?? []) as unknown as Array<AgendamentoRow & { organizations: { status: string } | { status: string }[] }>) {
    const org = Array.isArray(linha.organizations) ? linha.organizations[0] : linha.organizations;
    // Organização parada: a rodada fica para quando voltar (não avança).
    if (!ehOperante(org?.status)) continue;

    const rodada = new Date(linha.proximo_envio_em!);
    const seguinte = proximaRodada(regraDoAgendamento(linha), new Date(Math.max(agora.getTime(), rodada.getTime())));

    // Reserva da vez: só quem leu este `proximo_envio_em` avança.
    const { data: avancou, error: erroAvanco } = await admin
      .from("scheduled_messages")
      .update({
        proximo_envio_em: seguinte ? seguinte.toISOString() : null,
        ultimo_envio_em: rodada.toISOString(),
        rodadas: linha.rodadas + 1,
        status: seguinte ? "ativo" : "concluido",
        updated_at: agora.toISOString(),
      })
      .eq("id", linha.id)
      .eq("organization_id", linha.organization_id)
      .eq("status", "ativo")
      .eq("proximo_envio_em", linha.proximo_envio_em!)
      .select("id");
    if (erroAvanco || !avancou || avancou.length === 0) continue;

    const { data: destinos } = await admin
      .from("scheduled_message_destinos")
      .select("id, nome")
      .eq("scheduled_message_id", linha.id)
      .eq("organization_id", linha.organization_id)
      .order("created_at", { ascending: true });
    const lista = (destinos ?? []) as Array<{ id: string; nome: string }>;
    if (lista.length === 0) continue;

    const atrasada = agora.getTime() - rodada.getTime() > ATRASO_MAXIMO_MS;
    const horarios = escalonar(agora, lista.length);
    const linhas = lista.map((d, i) => ({
      organization_id: linha.organization_id,
      scheduled_message_id: linha.id,
      destino_id: d.id,
      destino_nome: d.nome,
      rodada_em: rodada.toISOString(),
      enviar_apos: horarios[i]!.toISOString(),
      status: atrasada ? "pulado" : "pendente",
      erro: atrasada ? "Horário perdido (o servidor estava fora do ar)." : null,
    }));
    const { error: erroInsert } = await admin
      .from("scheduled_message_envios")
      .upsert(linhas, { onConflict: "destino_id,rodada_em", ignoreDuplicates: true });
    if (erroInsert) {
      logger.error("[mensagens-agendadas] abrir rodada falhou", { agendamento: linha.id, error: erroInsert.message });
      continue;
    }
    if (atrasada) puladas += lista.length;
    else abertas += 1;
  }
  return { abertas, puladas };
}

// ─── Passo 2: enviar ────────────────────────────────────────────────────────

interface EnvioRow {
  id: string;
  organization_id: string;
  scheduled_message_id: string;
  destino_id: string | null;
  enviar_apos: string;
}

interface DestinoRow {
  id: string;
  tipo: "contato" | "grupo";
  contact_id: string | null;
  group_chat_id: string | null;
  nome: string;
}

interface ProdutoRow extends ProdutoDaLegenda {
  id: string;
  fotos: string[] | null;
}

/** Uma parte do envio: texto, ou foto com legenda. */
type Parte = { tipo: "texto"; texto: string } | { tipo: "foto"; caminho: string; mime: string; legenda: string };

export function partesDoEnvio(texto: string | null, produtos: readonly ProdutoRow[], orgId: string): Parte[] {
  const partes: Parte[] = [];
  if (texto && texto.trim()) partes.push({ tipo: "texto", texto: texto.trim() });
  for (const p of produtos) {
    const legenda = legendaDoProduto(p);
    const capa = (p.fotos ?? []).find((c) => fotoPertenceAoProduto(c, orgId, p.id));
    partes.push(capa ? { tipo: "foto", caminho: capa, mime: mimeDaFoto(capa), legenda } : { tipo: "texto", texto: legenda });
  }
  return partes;
}

async function finalizar(
  admin: SupabaseClient,
  envio: EnvioRow,
  status: "enviado" | "falhou" | "pulado",
  mensagens: number,
  erro: string | null,
): Promise<void> {
  await admin
    .from("scheduled_message_envios")
    .update({ status, mensagens, erro: erro ? erro.slice(0, 500) : null, concluido_em: new Date().toISOString() })
    .eq("id", envio.id)
    .eq("organization_id", envio.organization_id);
}

async function enviarParaContato(
  admin: SupabaseClient,
  ag: AgendamentoRow,
  destino: DestinoRow,
  partes: Parte[],
  envioId: string,
  sleep: Sleep,
): Promise<number> {
  const { data: contato } = await admin
    .from("contacts")
    .select("id, name, display_name, is_anonymized, is_merged_into")
    .eq("id", destino.contact_id!)
    .eq("organization_id", ag.organization_id)
    .maybeSingle();
  const c = contato as { id: string; name: string | null; display_name: string | null; is_anonymized: boolean; is_merged_into: string | null } | null;
  if (!c || c.is_anonymized || c.is_merged_into) throw new Error("Contato não existe mais.");

  const conversaId = await ensureConversation(admin, ag.organization_id, c.id, ag.channel_session_id);
  const nome = nomeDoContato(c);
  const copiar = copiarFotoNoStorage(logger);
  let enviadas = 0;

  for (const [i, parte] of partes.entries()) {
    if (i > 0) await sleep(entre(...PAUSA_ENTRE_PARTES_MS));
    const ctx = {
      organization_id: ag.organization_id,
      actor: { type: "webhook_source", id: `agendamento:${ag.id}` },
      requestId: `agendamento:${envioId}:${i}`,
      internalMessageId: randomUUID(),
    } as Parameters<typeof sendMessageHandler>[1];
    const metadata = { source: "scheduled_message", scheduled_message_id: ag.id, scheduled_envio_id: envioId };

    let input: Parameters<typeof sendMessageHandler>[2];
    if (parte.tipo === "texto") {
      input = { conversation_id: conversaId, type: "text", body: personalizar(parte.texto, nome), metadata } as typeof input;
    } else {
      const destinoFoto = `${ag.organization_id}/${conversaId}/catalogo-${parte.caminho.split("/").pop()}`;
      if (await copiar(parte.caminho, destinoFoto)) {
        input = {
          conversation_id: conversaId,
          type: "image",
          body: parte.legenda,
          media_storage_path: destinoFoto,
          media_mime: parte.mime,
          metadata,
        } as typeof input;
      } else {
        // Foto que não copiou: o produto sai só em texto.
        input = { conversation_id: conversaId, type: "text", body: parte.legenda, metadata } as typeof input;
      }
    }
    const msg = await sendMessageHandler(admin, ctx, input);
    if ((msg as { status?: string }).status === "failed") {
      throw new Error(enviadas > 0 ? `Parte ${i + 1} falhou no WhatsApp (as anteriores saíram).` : "O WhatsApp recusou a mensagem.");
    }
    enviadas += 1;
  }
  return enviadas;
}

async function enviarParaGrupo(
  admin: SupabaseClient,
  ag: AgendamentoRow,
  destino: DestinoRow,
  partes: Parte[],
  sleep: Sleep,
): Promise<number> {
  const { data: sessao } = await admin
    .from("channel_sessions")
    .select("provider, waha_session_name, status, archived_at")
    .eq("id", ag.channel_session_id)
    .eq("organization_id", ag.organization_id)
    .maybeSingle();
  const s = sessao as { provider: string; waha_session_name: string | null; status: string; archived_at: string | null } | null;
  if (!s || s.archived_at) throw new Error("O número escolhido não existe mais.");
  if (s.provider !== "waha" || !s.waha_session_name) throw new Error("Envio para grupo só funciona em número conectado por QR Code.");
  if (s.status !== "WORKING") throw new Error("O número está desconectado do WhatsApp.");
  const waha = getWahaClient();
  if (!waha) throw new Error("WhatsApp (WAHA) não configurado no servidor.");

  const chatId = destino.group_chat_id!;
  let enviadas = 0;
  for (const [i, parte] of partes.entries()) {
    if (i > 0) await sleep(entre(...PAUSA_ENTRE_PARTES_MS));
    if (parte.tipo === "texto") {
      await waha.sendMessage(s.waha_session_name, chatId, personalizar(parte.texto, null));
    } else {
      const { data: assinada } = await admin.storage.from(BUCKET_DAS_FOTOS).createSignedUrl(parte.caminho, 600);
      if (assinada?.signedUrl) {
        await waha.sendMedia(
          s.waha_session_name,
          chatId,
          wahaSendPlanFor("image", { url: assinada.signedUrl, mime: parte.mime, caption: parte.legenda }),
        );
      } else {
        await waha.sendMessage(s.waha_session_name, chatId, parte.legenda);
      }
    }
    enviadas += 1;
  }
  return enviadas;
}

async function enviarUm(admin: SupabaseClient, envio: EnvioRow, sleep: Sleep): Promise<"enviado" | "falhou" | "pulado"> {
  // Reserva: só quem tirou de `pendente` envia.
  const { data: reservado } = await admin
    .from("scheduled_message_envios")
    .update({ status: "enviando", tentado_em: new Date().toISOString() })
    .eq("id", envio.id)
    .eq("organization_id", envio.organization_id)
    .eq("status", "pendente")
    .select("id");
  if (!reservado || reservado.length === 0) return "pulado";

  const { data: agLinha } = await admin
    .from("scheduled_messages")
    .select(COLUNAS_DO_AGENDAMENTO)
    .eq("id", envio.scheduled_message_id)
    .eq("organization_id", envio.organization_id)
    .maybeSingle();
  const ag = agLinha as unknown as AgendamentoRow | null;
  if (!ag || ag.status === "cancelado" || ag.status === "pausado") {
    await finalizar(admin, envio, "pulado", 0, ag?.status === "pausado" ? "Agendamento pausado." : "Agendamento cancelado.");
    return "pulado";
  }
  if (!envio.destino_id) {
    await finalizar(admin, envio, "pulado", 0, "Destino removido do agendamento.");
    return "pulado";
  }
  const { data: destinoLinha } = await admin
    .from("scheduled_message_destinos")
    .select("id, tipo, contact_id, group_chat_id, nome")
    .eq("id", envio.destino_id)
    .eq("organization_id", envio.organization_id)
    .maybeSingle();
  const destino = destinoLinha as DestinoRow | null;
  if (!destino) {
    await finalizar(admin, envio, "pulado", 0, "Destino removido do agendamento.");
    return "pulado";
  }

  let produtos: ProdutoRow[] = [];
  if (ag.produto_ids.length > 0) {
    const { data } = await admin
      .from("catalog_products")
      .select("id, nome, descricao, preco_cents, moeda, variacoes, link_pagamento, fotos")
      .eq("organization_id", ag.organization_id)
      .eq("ativo", true)
      .in("id", ag.produto_ids);
    const porId = new Map(((data ?? []) as ProdutoRow[]).map((p) => [p.id, p]));
    // A ordem é a que o usuário escolheu.
    produtos = ag.produto_ids.map((id) => porId.get(id)).filter((p): p is ProdutoRow => !!p);
  }
  const partes = partesDoEnvio(ag.texto, produtos, ag.organization_id);
  if (partes.length === 0) {
    await finalizar(admin, envio, "pulado", 0, "Nada para enviar (produtos desativados ou apagados).");
    return "pulado";
  }

  try {
    const enviadas =
      destino.tipo === "grupo"
        ? await enviarParaGrupo(admin, ag, destino, partes, sleep)
        : await enviarParaContato(admin, ag, destino, partes, envio.id, sleep);
    await finalizar(admin, envio, "enviado", enviadas, null);
    return "enviado";
  } catch (err) {
    const msg =
      err instanceof OrgNaoOperanteError
        ? "Organização suspensa."
        : err instanceof Error
          ? err.message
          : String(err);
    logger.warn("[mensagens-agendadas] envio falhou", { envio: envio.id, erro: msg.slice(0, 200) });
    await finalizar(admin, envio, "falhou", 0, msg);
    return "falhou";
  }
}

/** `enviando` há tempo demais: o processo caiu no meio. Marca falha, nunca reenvia. */
async function soltarPresos(admin: SupabaseClient, agora: Date): Promise<void> {
  await admin
    .from("scheduled_message_envios")
    .update({ status: "falhou", erro: "O envio foi interrompido no meio e não foi repetido.", concluido_em: agora.toISOString() })
    .eq("status", "enviando")
    .lt("tentado_em", new Date(agora.getTime() - ENVIANDO_PRESO_MS).toISOString());
}

export async function rodarMensagensAgendadas(
  admin: SupabaseClient,
  opts: { orcamentoMs?: number; sleep?: Sleep; agora?: () => Date } = {},
): Promise<ResultadoDaRodada> {
  const relogio = opts.agora ?? (() => new Date());
  const sleep = opts.sleep ?? dormir;
  const orcamento = opts.orcamentoMs ?? 35_000;
  const inicio = relogio();
  const resultado: ResultadoDaRodada = { rodadas_abertas: 0, enviados: 0, falhas: 0, pulados: 0 };

  await soltarPresos(admin, inicio);
  const aberto = await abrirRodadas(admin, inicio);
  resultado.rodadas_abertas = aberto.abertas;
  resultado.pulados += aberto.puladas;

  // Um destino por vez. O próximo só é esperado se couber no orçamento com
  // folga para o envio dele (~15 s); senão fica para o próximo minuto.
  for (;;) {
    const agora = relogio();
    const restante = orcamento - (agora.getTime() - inicio.getTime());
    if (restante <= 15_000) break;

    const { data } = await admin
      .from("scheduled_message_envios")
      .select("id, organization_id, scheduled_message_id, destino_id, enviar_apos")
      .eq("status", "pendente")
      .lte("enviar_apos", new Date(agora.getTime() + restante - 15_000).toISOString())
      .order("enviar_apos", { ascending: true })
      .limit(1);
    const envio = ((data ?? []) as EnvioRow[])[0];
    if (!envio) break;

    const espera = new Date(envio.enviar_apos).getTime() - agora.getTime();
    if (espera > 0) await sleep(espera);

    const desfecho = await enviarUm(admin, envio, sleep);
    if (desfecho === "enviado") resultado.enviados += 1;
    else if (desfecho === "falhou") resultado.falhas += 1;
    else resultado.pulados += 1;
  }
  return resultado;
}
