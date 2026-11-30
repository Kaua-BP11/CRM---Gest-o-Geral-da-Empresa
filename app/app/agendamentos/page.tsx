import type { Metadata } from "next";

import { MensagensAgendadas } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mensagens agendadas" };

export default function MensagensAgendadasPage() {
  // Auth e organização vêm do layout de /app; a API confere o papel.
  return <MensagensAgendadas />;
}
