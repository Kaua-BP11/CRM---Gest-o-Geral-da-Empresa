/**
 * MENSAGENS AGENDADAS — o disparador (a cada minuto, pelo `scheduler`).
 *
 * Abre as rodadas vencidas e envia, um destino por vez, o que já pode sair.
 * A regra inteira mora em `lib/mensagens-agendadas/rodada.ts`.
 *
 * Rodada que não enviou nada não é mutação e não audita
 * (`tests/unit/cron-audita-so-quando-ha-efeito.test.ts`).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { rodarMensagensAgendadas } from "@/lib/mensagens-agendadas/rodada";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("unauthenticated", "Cron secret inválido.", 401, { requestId });
  }

  const resultado = await rodarMensagensAgendadas(createAdminClient());

  if (resultado.enviados > 0 || resultado.falhas > 0 || resultado.rodadas_abertas > 0) {
    await audit({
      action: "scheduled_message.round_run",
      resourceType: "scheduled_messages",
      requestId,
      metadata: { ...resultado },
    });
  }

  return ok(resultado, { requestId });
}

export const GET = handle;
export const POST = handle;
