/**
 * Contrato da API de mensagens agendadas (`/api/v1/scheduled-messages`).
 * Fonte única do formato: rota, cron e tela leem daqui.
 */
import { z } from "zod";

import { REPETICOES, fusoValido } from "./recorrencia";

export const MAXIMO_DE_DESTINOS = 300;
export const MAXIMO_DE_PRODUTOS = 10;

export const STATUS_DO_AGENDAMENTO = ["ativo", "pausado", "concluido", "cancelado"] as const;
export type StatusDoAgendamento = (typeof STATUS_DO_AGENDAMENTO)[number];

export const STATUS_DO_ENVIO = ["pendente", "enviando", "enviado", "falhou", "pulado"] as const;
export type StatusDoEnvio = (typeof STATUS_DO_ENVIO)[number];

export const destinoSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("contato"),
    contact_id: z.string().uuid(),
    nome: z.string().trim().max(200).optional(),
  }),
  z.object({
    tipo: z.literal("grupo"),
    group_chat_id: z.string().regex(/^[0-9-]+@g\.us$/, "grupo inválido"),
    nome: z.string().trim().max(200).optional(),
  }),
]);
export type Destino = z.infer<typeof destinoSchema>;

export const agendamentoSchema = z
  .object({
    titulo: z.string().trim().min(1).max(120),
    texto: z.string().max(4000).nullish(),
    produto_ids: z.array(z.string().uuid()).max(MAXIMO_DE_PRODUTOS).default([]),
    channel_session_id: z.string().uuid(),
    destinos: z.array(destinoSchema).min(1).max(MAXIMO_DE_DESTINOS),
    repeticao: z.enum(REPETICOES).default("nenhuma"),
    dias_semana: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    /** Data do primeiro envio, "YYYY-MM-DD", no fuso abaixo. */
    data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    fuso: z.string().min(1).max(64).refine(fusoValido, "fuso inválido").default("America/Sao_Paulo"),
  })
  .superRefine((v, ctx) => {
    const temTexto = typeof v.texto === "string" && v.texto.trim().length > 0;
    if (!temTexto && v.produto_ids.length === 0) {
      ctx.addIssue({ code: "custom", path: ["texto"], message: "Escreva um texto ou escolha um produto." });
    }
    if (v.repeticao === "semanal" && v.dias_semana.length === 0) {
      ctx.addIssue({ code: "custom", path: ["dias_semana"], message: "Escolha ao menos um dia da semana." });
    }
  });
export type AgendamentoInput = z.infer<typeof agendamentoSchema>;

export const acaoSchema = z.object({
  acao: z.enum(["pausar", "retomar", "cancelar", "enviar_agora"]),
});
export type AcaoDoAgendamento = z.infer<typeof acaoSchema>["acao"];

export const COLUNAS_DO_AGENDAMENTO =
  "id, organization_id, channel_session_id, created_by, titulo, texto, produto_ids, repeticao, dias_semana, " +
  "hora, fuso, primeiro_envio_em, proximo_envio_em, ultimo_envio_em, rodadas, status, created_at, updated_at";

export interface AgendamentoRow {
  id: string;
  organization_id: string;
  channel_session_id: string;
  created_by: string | null;
  titulo: string;
  texto: string | null;
  produto_ids: string[];
  repeticao: (typeof REPETICOES)[number];
  dias_semana: number[];
  hora: string;
  fuso: string;
  primeiro_envio_em: string;
  proximo_envio_em: string | null;
  ultimo_envio_em: string | null;
  rodadas: number;
  status: StatusDoAgendamento;
  created_at: string;
  updated_at: string;
}
