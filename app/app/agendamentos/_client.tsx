"use client";
/**
 * MENSAGENS AGENDADAS — texto e/ou produtos do catálogo para grupos do
 * WhatsApp ou contatos, numa data e hora, uma vez ou repetindo.
 *
 * A lista mostra o que decide o próximo clique (próximo envio, para quantos,
 * como foi a última rodada); o painel lateral cria e edita; "Envios" abre o
 * histórico por destino. Quem envia é o cron `scheduled-messages`.
 */
import * as React from "react";
import { toast } from "sonner";
import {
  CalendarClock,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

// ─── Tipos da API ───────────────────────────────────────────────────────────

type Repeticao = "nenhuma" | "diaria" | "semanal" | "mensal";
type Status = "ativo" | "pausado" | "concluido" | "cancelado";

interface Agendamento {
  id: string;
  channel_session_id: string;
  titulo: string;
  texto: string | null;
  produto_ids: string[];
  repeticao: Repeticao;
  dias_semana: number[];
  hora: string;
  fuso: string;
  primeiro_envio_em: string;
  proximo_envio_em: string | null;
  ultimo_envio_em: string | null;
  status: Status;
  total_destinos: number;
  envios_30d: Record<string, number>;
}

interface DestinoSel {
  tipo: "contato" | "grupo";
  contact_id?: string;
  group_chat_id?: string;
  nome: string;
}

interface Envio {
  id: string;
  destino_nome: string;
  rodada_em: string;
  enviar_apos: string;
  status: "pendente" | "enviando" | "enviado" | "falhou" | "pulado";
  mensagens: number;
  erro: string | null;
}

interface Detalhe extends Omit<Agendamento, "total_destinos" | "envios_30d"> {
  destinos: Array<{ id: string; tipo: "contato" | "grupo"; contact_id: string | null; group_chat_id: string | null; nome: string }>;
  envios: Envio[];
}

interface Numero {
  id: string;
  provider: string;
  status: string;
  display_name: string | null;
  phone_number: string | null;
}

interface ProdutoMin {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  ativo: boolean;
}

type T = (s: string) => string;

const nomesDosDias = (t: T) => [t("Dom"), t("Seg"), t("Ter"), t("Qua"), t("Qui"), t("Sex"), t("Sáb")];

function rotuloDoStatus(s: Status, t: T): { texto: string; variante: "success" | "warning" | "neutral" | "error" } {
  switch (s) {
    case "ativo":
      return { texto: t("Ativo"), variante: "success" };
    case "pausado":
      return { texto: t("Pausado"), variante: "warning" };
    case "concluido":
      return { texto: t("Concluído"), variante: "neutral" };
    default:
      return { texto: t("Cancelado"), variante: "error" };
  }
}

function rotuloDoEnvio(s: Envio["status"], t: T): { texto: string; variante: "success" | "neutral" | "error" | "info" } {
  switch (s) {
    case "pendente":
      return { texto: t("Na fila"), variante: "info" };
    case "enviando":
      return { texto: t("Enviando"), variante: "info" };
    case "enviado":
      return { texto: t("Enviado"), variante: "success" };
    case "falhou":
      return { texto: t("Falhou"), variante: "error" };
    default:
      return { texto: t("Não enviado"), variante: "neutral" };
  }
}

function fusoDoNavegador(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
  } catch {
    return "America/Sao_Paulo";
  }
}

function dataHora(iso: string | null, fuso?: string): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString("pt-BR");
  }
}

/** "YYYY-MM-DD" e "HH:MM" de um instante, no fuso dado. */
function partesLocais(iso: string, fuso: string): { data: string; hora: string } {
  const d = new Date(iso);
  const data = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const hora = new Intl.DateTimeFormat("en-GB", { timeZone: fuso, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return { data, hora };
}

function descreverRepeticao(a: Pick<Agendamento, "repeticao" | "dias_semana" | "hora" | "primeiro_envio_em" | "fuso">, t: (s: string) => string): string {
  switch (a.repeticao) {
    case "diaria":
      return `${t("Todo dia às")} ${a.hora}`;
    case "semanal":
      return `${[...a.dias_semana].sort().map((d) => nomesDosDias(t)[d]).join(", ")} ${t("às")} ${a.hora}`;
    case "mensal":
      return `${t("Todo mês, dia")} ${partesLocais(a.primeiro_envio_em, a.fuso).data.slice(8)} ${t("às")} ${a.hora}`;
    default:
      return t("Uma vez");
  }
}

function nomeDoNumero(n: Numero): string {
  const rotulo = n.display_name || n.phone_number || "WhatsApp";
  return n.status === "WORKING" ? rotulo : `${rotulo} (desconectado)`;
}

// ─── Tela ───────────────────────────────────────────────────────────────────

export function MensagensAgendadas() {
  const t = useT();
  const [lista, setLista] = React.useState<Agendamento[] | null>(null);
  const [editando, setEditando] = React.useState<string | "novo" | null>(null);
  const [vendoEnvios, setVendoEnvios] = React.useState<string | null>(null);

  const carregar = React.useCallback(async () => {
    try {
      const res = await apiClient.get<{ data: Agendamento[] }>("/api/v1/scheduled-messages");
      setLista(res.data);
    } catch (err) {
      showApiError(err);
      setLista([]);
    }
  }, []);

  React.useEffect(() => {
    void carregar();
    // Atualiza sozinho enquanto a tela está aberta — os envios andam a cada minuto.
    const id = setInterval(() => void carregar(), 30_000);
    return () => clearInterval(id);
  }, [carregar]);

  async function agir(a: Agendamento, acao: "pausar" | "retomar" | "cancelar" | "enviar_agora") {
    if (acao === "cancelar" && !window.confirm(t("Cancelar este agendamento? Ele não envia mais nada."))) return;
    if (acao === "enviar_agora" && !window.confirm(`${t("Enviar agora para")} ${a.total_destinos} ${t("destino(s)?")}`)) return;
    try {
      await apiClient.patch(`/api/v1/scheduled-messages/${a.id}`, { acao });
      toast.success(
        acao === "enviar_agora"
          ? t("Envio colocado na fila. Começa em até 1 minuto.")
          : acao === "pausar"
            ? t("Agendamento pausado.")
            : acao === "retomar"
              ? t("Agendamento retomado.")
              : t("Agendamento cancelado."),
      );
      void carregar();
    } catch (err) {
      showApiError(err);
    }
  }

  async function apagar(a: Agendamento) {
    if (!window.confirm(t("Apagar este agendamento e todo o histórico de envios dele?"))) return;
    try {
      await apiClient.delete(`/api/v1/scheduled-messages/${a.id}`);
      toast.success(t("Agendamento apagado."));
      void carregar();
    } catch (err) {
      showApiError(err);
    }
  }

  return (
    <div className="space-y-4 p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Mensagens agendadas")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Deixe mensagens e produtos programados para grupos do WhatsApp ou contatos — uma vez ou repetindo.")}
          </p>
        </div>
        <Button onClick={() => setEditando("novo")}>
          <Plus size={16} aria-hidden />
          <span>{t("Novo agendamento")}</span>
        </Button>
      </header>

      {lista === null ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : lista.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <CalendarClock size={36} className="text-muted-foreground" aria-hidden />
          <div>
            <p className="font-medium">{t("Nenhuma mensagem agendada")}</p>
            <p className="text-sm text-muted-foreground">
              {t("Programe uma promoção para seus grupos ou um lembrete para seus clientes.")}
            </p>
          </div>
          <Button onClick={() => setEditando("novo")}>
            <Plus size={16} aria-hidden />
            <span>{t("Criar o primeiro")}</span>
          </Button>
        </Card>
      ) : (
        <div className="space-y-3">
          {lista.map((a) => {
            const st = rotuloDoStatus(a.status, t);
            const e = a.envios_30d;
            const aberto = a.status === "ativo" || a.status === "pausado";
            return (
              <Card key={a.id} className="p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate font-semibold">{a.titulo}</h2>
                      <Badge variant={st.variante}>{st.texto}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {descreverRepeticao(a, t)}
                      {" · "}
                      {a.status === "ativo" && a.proximo_envio_em
                        ? `${t("próximo envio")} ${dataHora(a.proximo_envio_em, a.fuso)}`
                        : a.ultimo_envio_em
                          ? `${t("último envio")} ${dataHora(a.ultimo_envio_em, a.fuso)}`
                          : `${t("começa")} ${dataHora(a.primeiro_envio_em, a.fuso)}`}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="inline-flex items-center gap-1">
                        <Users size={14} aria-hidden /> {a.total_destinos} {t("destino(s)")}
                      </span>
                      {a.produto_ids.length > 0 && (
                        <span>
                          {a.produto_ids.length} {t("produto(s)")}
                        </span>
                      )}
                      {a.texto && <span className="max-w-xs truncate text-muted-foreground">“{a.texto}”</span>}
                    </p>
                    {(e.enviado || e.falhou || e.pendente || e.enviando) && (
                      <p className="text-xs text-muted-foreground">
                        {t("Últimos 30 dias:")} {e.enviado ?? 0} {t("enviados")}
                        {e.falhou ? ` · ${e.falhou} ${t("com falha")}` : ""}
                        {(e.pendente ?? 0) + (e.enviando ?? 0) > 0 ? ` · ${(e.pendente ?? 0) + (e.enviando ?? 0)} ${t("na fila")}` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setVendoEnvios(a.id)}>
                      {t("Envios")}
                    </Button>
                    {aberto && (
                      <Button variant="outline" size="sm" onClick={() => setEditando(a.id)}>
                        <Pencil size={14} aria-hidden />
                        <span>{t("Editar")}</span>
                      </Button>
                    )}
                    {a.status !== "cancelado" && (
                      <Button variant="outline" size="sm" onClick={() => void agir(a, "enviar_agora")}>
                        <Send size={14} aria-hidden />
                        <span>{t("Enviar agora")}</span>
                      </Button>
                    )}
                    {a.status === "ativo" && (
                      <Button variant="outline" size="sm" onClick={() => void agir(a, "pausar")}>
                        <Pause size={14} aria-hidden />
                        <span>{t("Pausar")}</span>
                      </Button>
                    )}
                    {a.status === "pausado" && (
                      <Button variant="outline" size="sm" onClick={() => void agir(a, "retomar")}>
                        <Play size={14} aria-hidden />
                        <span>{t("Retomar")}</span>
                      </Button>
                    )}
                    {aberto && (
                      <Button variant="outline" size="sm" onClick={() => void agir(a, "cancelar")}>
                        <XCircle size={14} aria-hidden />
                        <span>{t("Cancelar")}</span>
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => void apagar(a)} aria-label={t("Apagar")}>
                      <Trash2 size={14} className="text-destructive" aria-hidden />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editando !== null && (
        <Formulario
          id={editando === "novo" ? null : editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={() => {
            setEditando(null);
            void carregar();
          }}
        />
      )}
      {vendoEnvios && <HistoricoDeEnvios id={vendoEnvios} aoFechar={() => setVendoEnvios(null)} />}
    </div>
  );
}

// ─── Histórico ──────────────────────────────────────────────────────────────

function HistoricoDeEnvios({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const t = useT();
  const [detalhe, setDetalhe] = React.useState<Detalhe | null>(null);

  React.useEffect(() => {
    let vivo = true;
    const ler = async () => {
      try {
        const res = await apiClient.get<{ data: Detalhe }>(`/api/v1/scheduled-messages/${id}`);
        if (vivo) setDetalhe(res.data);
      } catch (err) {
        showApiError(err);
      }
    };
    void ler();
    const timer = setInterval(() => void ler(), 15_000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, [id]);

  return (
    <Sheet open onOpenChange={(v) => (v ? null : aoFechar())}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b p-4">
          <SheetTitle>{detalhe?.titulo ?? t("Envios")}</SheetTitle>
          <SheetDescription>{t("Situação de cada destino em cada rodada.")}</SheetDescription>
        </SheetHeader>
        <div className="space-y-2 p-4">
          {!detalhe ? (
            <Skeleton className="h-32 w-full" />
          ) : detalhe.envios.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Ainda não houve envio.")}{" "}
              {detalhe.proximo_envio_em && `${t("O primeiro sai em")} ${dataHora(detalhe.proximo_envio_em, detalhe.fuso)}.`}
            </p>
          ) : (
            detalhe.envios.map((e) => {
              const r = rotuloDoEnvio(e.status, t);
              return (
                <div key={e.id} className="flex items-start justify-between gap-3 rounded-md border border-border p-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{e.destino_nome || t("Destino removido")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("Rodada de")} {dataHora(e.rodada_em, detalhe.fuso)}
                      {e.status === "pendente" ? ` · ${t("sai por volta de")} ${dataHora(e.enviar_apos, detalhe.fuso)}` : ""}
                    </p>
                    {e.erro && <p className="mt-1 text-xs text-destructive">{e.erro}</p>}
                  </div>
                  <Badge variant={r.variante}>{r.texto}</Badge>
                </div>
              );
            })
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Formulário ─────────────────────────────────────────────────────────────

function Formulario({ id, aoFechar, aoSalvar }: { id: string | null; aoFechar: () => void; aoSalvar: () => void }) {
  const t = useT();
  const fuso = React.useMemo(() => fusoDoNavegador(), []);
  // Sugestão inicial: daqui a uma hora (no inicializador, que roda uma vez).
  const [sugestao] = React.useState(() => partesLocais(new Date(Date.now() + 60 * 60 * 1000).toISOString(), fusoDoNavegador()));

  const [carregando, setCarregando] = React.useState(id !== null);
  const [salvando, setSalvando] = React.useState(false);
  const [numeros, setNumeros] = React.useState<Numero[]>([]);

  const [titulo, setTitulo] = React.useState("");
  const [numero, setNumero] = React.useState("");
  const [texto, setTexto] = React.useState("");
  const [destinos, setDestinos] = React.useState<DestinoSel[]>([]);
  const [produtos, setProdutos] = React.useState<ProdutoMin[]>([]);
  const [data, setData] = React.useState(sugestao.data);
  const [hora, setHora] = React.useState(sugestao.hora);
  const [fusoDoAgendamento, setFusoDoAgendamento] = React.useState(fuso);
  const [repeticao, setRepeticao] = React.useState<Repeticao>("nenhuma");
  const [dias, setDias] = React.useState<number[]>([]);

  // Números
  React.useEffect(() => {
    apiClient
      .get<{ data: Numero[] }>("/api/v1/scheduled-messages/opcoes?numeros=1")
      .then((r) => {
        setNumeros(r.data);
        setNumero((atual) => atual || (r.data.find((n) => n.status === "WORKING") ?? r.data[0])?.id || "");
      })
      .catch(showApiError);
  }, []);

  // Edição: carrega o que existe
  React.useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const res = await apiClient.get<{ data: Detalhe }>(`/api/v1/scheduled-messages/${id}`);
        const d = res.data;
        setTitulo(d.titulo);
        setNumero(d.channel_session_id);
        setTexto(d.texto ?? "");
        setRepeticao(d.repeticao);
        setDias(d.dias_semana ?? []);
        setFusoDoAgendamento(d.fuso);
        const base = d.proximo_envio_em ?? d.primeiro_envio_em;
        const p = partesLocais(base, d.fuso);
        setData(p.data);
        setHora(p.hora);
        setDestinos(
          d.destinos.map((x) =>
            x.tipo === "grupo"
              ? { tipo: "grupo", group_chat_id: x.group_chat_id!, nome: x.nome }
              : { tipo: "contato", contact_id: x.contact_id!, nome: x.nome },
          ),
        );
        if (d.produto_ids.length > 0) {
          const todos = await apiClient.get<{ data: ProdutoMin[] }>("/api/v1/products");
          const porId = new Map(todos.data.map((p) => [p.id, p]));
          setProdutos(d.produto_ids.map((pid) => porId.get(pid)).filter((p): p is ProdutoMin => !!p));
        }
      } catch (err) {
        showApiError(err);
        aoFechar();
      } finally {
        setCarregando(false);
      }
    })();
  }, [id, aoFechar]);

  function alternarDestino(d: DestinoSel) {
    const chave = (x: DestinoSel) => (x.tipo === "grupo" ? `g:${x.group_chat_id}` : `c:${x.contact_id}`);
    setDestinos((atual) => (atual.some((x) => chave(x) === chave(d)) ? atual.filter((x) => chave(x) !== chave(d)) : [...atual, d]));
  }

  async function salvar() {
    if (!titulo.trim()) return toast.error(t("Dê um nome ao agendamento."));
    if (!numero) return toast.error(t("Escolha o número que vai enviar."));
    if (destinos.length === 0) return toast.error(t("Escolha ao menos um grupo ou contato."));
    if (!texto.trim() && produtos.length === 0) return toast.error(t("Escreva uma mensagem ou escolha um produto."));
    if (repeticao === "semanal" && dias.length === 0) return toast.error(t("Escolha ao menos um dia da semana."));

    const corpo = {
      titulo: titulo.trim(),
      texto: texto.trim() || null,
      produto_ids: produtos.map((p) => p.id),
      channel_session_id: numero,
      destinos: destinos.map((d) =>
        d.tipo === "grupo"
          ? { tipo: "grupo", group_chat_id: d.group_chat_id, nome: d.nome }
          : { tipo: "contato", contact_id: d.contact_id, nome: d.nome },
      ),
      repeticao,
      dias_semana: repeticao === "semanal" ? dias : [],
      data,
      hora,
      fuso: fusoDoAgendamento,
    };
    setSalvando(true);
    try {
      if (id) await apiClient.put(`/api/v1/scheduled-messages/${id}`, corpo);
      else await apiClient.post("/api/v1/scheduled-messages", corpo);
      toast.success(id ? t("Agendamento atualizado.") : t("Mensagem agendada."));
      aoSalvar();
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  const numeroAtual = numeros.find((n) => n.id === numero);

  return (
    <Sheet open onOpenChange={(v) => (v ? null : aoFechar())}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        <SheetHeader className="border-b p-4">
          <SheetTitle>{id ? t("Editar agendamento") : t("Novo agendamento")}</SheetTitle>
          <SheetDescription>
            {t("Entre um destino e outro o envio espera de 20 a 60 segundos, para proteger o seu número.")}
          </SheetDescription>
        </SheetHeader>

        {carregando ? (
          <div className="p-4">
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          <div className="space-y-6 p-4">
            <Secao titulo={t("Nome")}>
              <Input
                value={titulo}
                maxLength={120}
                onChange={(e) => setTitulo(e.target.value)}
                placeholder={t("Ex.: Promoção de sexta nos grupos")}
              />
            </Secao>

            <Secao titulo={t("Número que envia")}>
              {numeros.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nenhum número conectado. Conecte um em Canais.")}</p>
              ) : (
                <select
                  className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
                  value={numero}
                  onChange={(e) => {
                    setNumero(e.target.value);
                    // Grupo é do número: trocar o número desfaz os grupos escolhidos.
                    setDestinos((atual) => atual.filter((d) => d.tipo === "contato"));
                  }}
                >
                  {numeros.map((n) => (
                    <option key={n.id} value={n.id}>
                      {nomeDoNumero(n)}
                    </option>
                  ))}
                </select>
              )}
              {numeroAtual && numeroAtual.status !== "WORKING" && (
                <p className="text-xs text-warning">{t("Este número está desconectado: nada sai até ele ser reconectado.")}</p>
              )}
            </Secao>

            <Secao titulo={`${t("Para quem")} (${destinos.length})`}>
              {destinos.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {destinos.map((d) => (
                    <span
                      key={d.tipo === "grupo" ? d.group_chat_id : d.contact_id}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs"
                    >
                      {d.tipo === "grupo" ? <Users size={12} aria-hidden /> : null}
                      <span className="max-w-[12rem] truncate">{d.nome}</span>
                      <button type="button" aria-label={t("Remover")} onClick={() => alternarDestino(d)}>
                        <X size={12} aria-hidden />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <EscolherDestinos key={numero} numero={numero} selecionados={destinos} alternar={alternarDestino} />
            </Secao>

            <Secao titulo={t("Mensagem")}>
              <Textarea
                rows={5}
                maxLength={4000}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder={t("Escreva a mensagem. Use {nome} para o primeiro nome do contato (em grupo, ele some).")}
              />
              <p className="text-xs text-muted-foreground">
                {t("Opcional se você escolher produtos. *negrito* e _itálico_ funcionam como no WhatsApp.")}
              </p>
            </Secao>

            <Secao titulo={`${t("Produtos")} (${produtos.length}/10)`}>
              <EscolherProdutos selecionados={produtos} setSelecionados={setProdutos} />
              <p className="text-xs text-muted-foreground">
                {t("Cada produto sai como uma mensagem: a 1ª foto com nome, preço, variações e link de pagamento.")}
              </p>
            </Secao>

            <Secao titulo={t("Quando")}>
              <div className="flex flex-wrap gap-2">
                <Input type="date" className="w-auto" value={data} onChange={(e) => setData(e.target.value)} />
                <Input type="time" className="w-auto" value={hora} onChange={(e) => setHora(e.target.value)} />
                <select
                  className="h-9 rounded-md border border-border bg-surface px-2 text-sm"
                  value={repeticao}
                  onChange={(e) => setRepeticao(e.target.value as Repeticao)}
                >
                  <option value="nenhuma">{t("Não repetir")}</option>
                  <option value="diaria">{t("Todo dia")}</option>
                  <option value="semanal">{t("Dias da semana")}</option>
                  <option value="mensal">{t("Todo mês")}</option>
                </select>
              </div>
              {repeticao === "semanal" && (
                <div className="flex flex-wrap gap-1.5">
                  {nomesDosDias(t).map((rotulo, i) => {
                    const on = dias.includes(i);
                    return (
                      <button
                        key={rotulo}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setDias((atual) => (on ? atual.filter((x) => x !== i) : [...atual, i]))}
                        className={`h-8 rounded-md border px-3 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface"}`}
                      >
                        {rotulo}
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {repeticao === "nenhuma"
                  ? t("Envia uma vez na data e hora escolhidas.")
                  : repeticao === "mensal"
                    ? t("Começa na data escolhida e repete todo mês no mesmo dia.")
                    : t("Começa na data escolhida e repete no horário escolhido.")}{" "}
                {t("Fuso:")} {fusoDoAgendamento}
              </p>
            </Secao>

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button variant="outline" onClick={aoFechar} disabled={salvando}>
                {t("Cancelar")}
              </Button>
              <Button onClick={() => void salvar()} disabled={salvando}>
                <CalendarClock size={16} aria-hidden />
                <span>{salvando ? t("Salvando…") : id ? t("Salvar") : t("Agendar")}</span>
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{titulo}</h3>
      {children}
    </section>
  );
}

function EscolherDestinos({
  numero,
  selecionados,
  alternar,
}: {
  numero: string;
  selecionados: DestinoSel[];
  alternar: (d: DestinoSel) => void;
}) {
  const t = useT();
  const [aba, setAba] = React.useState<"grupos" | "contatos">("grupos");
  const [grupos, setGrupos] = React.useState<Array<{ group_chat_id: string; nome: string }> | null>(null);
  const [aviso, setAviso] = React.useState<string | null>(null);
  const [filtro, setFiltro] = React.useState("");
  const [busca, setBusca] = React.useState("");
  const [contatos, setContatos] = React.useState<Array<{ contact_id: string; nome: string; telefone: string | null }>>([]);

  React.useEffect(() => {
    if (!numero || aba !== "grupos") return;
    apiClient
      .get<{ data: { grupos: Array<{ group_chat_id: string; nome: string }>; aviso?: string } }>(
        `/api/v1/scheduled-messages/opcoes?grupos=${encodeURIComponent(numero)}`,
      )
      .then((r) => {
        setGrupos(r.data.grupos);
        setAviso(r.data.aviso ?? null);
      })
      .catch((err) => {
        showApiError(err);
        setGrupos([]);
      });
  }, [numero, aba]);

  React.useEffect(() => {
    if (aba !== "contatos") return;
    const timer = setTimeout(() => {
      apiClient
        .get<{ data: Array<{ contact_id: string; nome: string; telefone: string | null }> }>(
          `/api/v1/scheduled-messages/opcoes?contatos=${encodeURIComponent(busca)}`,
        )
        .then((r) => setContatos(r.data))
        .catch(showApiError);
    }, 300);
    return () => clearTimeout(timer);
  }, [busca, aba]);

  const marcadoG = (id: string) => selecionados.some((s) => s.tipo === "grupo" && s.group_chat_id === id);
  const marcadoC = (id: string) => selecionados.some((s) => s.tipo === "contato" && s.contact_id === id);
  const gruposFiltrados = (grupos ?? []).filter((g) => g.nome.toLowerCase().includes(filtro.trim().toLowerCase()));

  return (
    <div className="rounded-md border border-border">
      <div className="flex border-b border-border text-sm">
        {(["grupos", "contatos"] as const).map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => setAba(a)}
            className={`flex-1 px-3 py-2 ${aba === a ? "border-b-2 border-primary font-medium" : "text-muted-foreground"}`}
          >
            {a === "grupos" ? t("Grupos do WhatsApp") : t("Contatos")}
          </button>
        ))}
      </div>
      <div className="space-y-2 p-2">
        {aba === "grupos" ? (
          <>
            <div className="relative">
              <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="pl-7" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={t("Filtrar grupos")} />
            </div>
            {aviso && <p className="text-xs text-warning">{aviso}</p>}
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {grupos === null ? (
                <Skeleton className="h-20 w-full" />
              ) : gruposFiltrados.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground">{t("Nenhum grupo encontrado neste número.")}</p>
              ) : (
                gruposFiltrados.map((g) => (
                  <label key={g.group_chat_id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                    <input
                      type="checkbox"
                      checked={marcadoG(g.group_chat_id)}
                      onChange={() => alternar({ tipo: "grupo", group_chat_id: g.group_chat_id, nome: g.nome })}
                    />
                    <span className="truncate">{g.nome}</span>
                  </label>
                ))
              )}
            </div>
            {gruposFiltrados.length > 1 && (
              <button
                type="button"
                className="text-xs text-primary underline-offset-2 hover:underline"
                onClick={() =>
                  gruposFiltrados.forEach((g) => {
                    if (!marcadoG(g.group_chat_id)) alternar({ tipo: "grupo", group_chat_id: g.group_chat_id, nome: g.nome });
                  })
                }
              >
                {t("Marcar todos os da lista")}
              </button>
            )}
          </>
        ) : (
          <>
            <div className="relative">
              <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="pl-7" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Buscar por nome ou telefone")} />
            </div>
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {contatos.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground">{t("Nenhum contato encontrado.")}</p>
              ) : (
                contatos.map((c) => (
                  <label key={c.contact_id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                    <input
                      type="checkbox"
                      checked={marcadoC(c.contact_id)}
                      onChange={() => alternar({ tipo: "contato", contact_id: c.contact_id, nome: c.nome })}
                    />
                    <span className="truncate">{c.nome}</span>
                    {c.telefone && <span className="ml-auto text-xs text-muted-foreground">{c.telefone}</span>}
                  </label>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function EscolherProdutos({
  selecionados,
  setSelecionados,
}: {
  selecionados: ProdutoMin[];
  setSelecionados: React.Dispatch<React.SetStateAction<ProdutoMin[]>>;
}) {
  const t = useT();
  const [busca, setBusca] = React.useState("");
  const [resultado, setResultado] = React.useState<ProdutoMin[]>([]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      apiClient
        .get<{ data: ProdutoMin[] }>(`/api/v1/products?pagina=1${busca.trim() ? `&busca=${encodeURIComponent(busca.trim())}` : ""}`)
        .then((r) => setResultado(r.data.filter((p) => p.ativo)))
        .catch(showApiError);
    }, 300);
    return () => clearTimeout(timer);
  }, [busca]);

  const escolhido = (id: string) => selecionados.some((p) => p.id === id);

  return (
    <div className="space-y-2">
      {selecionados.length > 0 && (
        <ol className="space-y-1">
          {selecionados.map((p, i) => (
            <li key={p.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
              <span className="text-xs text-muted-foreground">{i + 1}.</span>
              <span className="truncate">{p.nome}</span>
              <span className="ml-auto text-xs text-muted-foreground">{formatCents(p.preco_cents, p.moeda)}</span>
              <button
                type="button"
                aria-label={t("Remover")}
                onClick={() => setSelecionados((atual) => atual.filter((x) => x.id !== p.id))}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="relative">
        <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input className="pl-7" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Buscar produto")} />
      </div>
      <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border border-border p-1">
        {resultado.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">{t("Nenhum produto encontrado.")}</p>
        ) : (
          resultado.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={escolhido(p.id) || selecionados.length >= 10}
              onClick={() => setSelecionados((atual) => [...atual, p])}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
            >
              <Plus size={14} aria-hidden />
              <span className="truncate">{p.nome}</span>
              <span className="ml-auto text-xs text-muted-foreground">{formatCents(p.preco_cents, p.moeda)}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
