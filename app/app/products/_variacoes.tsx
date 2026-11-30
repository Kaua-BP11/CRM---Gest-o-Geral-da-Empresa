"use client";

import * as React from "react";
import { ImageIcon, ImageOff, X } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/hooks/i18n/useT";
import {
  acrescentarOpcoes,
  chaveDaCombinacao,
  combinacoes,
  corPeloNome,
  juntarLinhasDoEditor,
  linhasParaVariacoes,
  nomeDeCor,
  quantidadeDigitada,
  separarLinhasDoEditor,
  type FotosDasCombinacoes,
  type LinhaDeVariacao,
  type OpcaoDoRascunho,
  type RascunhoDoEstoque,
  type Variacao,
} from "@/lib/catalogo/variacoes";

/**
 * O EDITOR DE VARIAÇÕES — o mesmo no "Novo produto" e no "Editar".
 *
 * Simples de propósito: a tela pergunta só QUAIS TAMANHOS e QUAIS CORES o
 * produto tem (etiquetas: digita e aperta Enter, ou cola "P, M, G"). As
 * combinações, com quantidade e foto de cada uma, ficam em
 * `EditorDeCombinacoes`, logo abaixo. Variação antiga com outro nome
 * ("Modelo") continua aparecendo e sendo gravada — nada some ao editar.
 *
 * Quem transforma em lista, valida e recusa com motivo é `linhasParaVariacoes`
 * (`lib/catalogo/variacoes.ts`), na hora de salvar — o mesmo schema da rota.
 */
export function EditorDeVariacoes({
  linhas,
  aoMudar,
  desabilitado,
  testid,
}: {
  linhas: LinhaDeVariacao[];
  aoMudar: (linhas: LinhaDeVariacao[]) => void;
  desabilitado?: boolean;
  testid: string;
}) {
  const t = useT();
  const partes = separarLinhasDoEditor(linhas);
  const mudar = (nova: Partial<typeof partes>) => aoMudar(juntarLinhasDoEditor({ ...partes, ...nova }));

  return (
    <div className="space-y-4" data-testid={testid}>
      <CampoDeOpcoes
        rotulo={t("Tamanhos")}
        dica={t("Ex.: P, M, G, GG ou 36, 38, 40. Deixe vazio se o produto não tem tamanho.")}
        opcoes={partes.tamanhos.opcoes}
        aoMudar={(opcoes) => mudar({ tamanhos: { ...partes.tamanhos, opcoes } })}
        desabilitado={desabilitado}
        testid={`${testid}-tamanhos`}
      />
      <CampoDeOpcoes
        rotulo={t("Cores")}
        dica={t("Ex.: Preta, Branca, Rosé. Clique na bolinha para ajustar a cor. Deixe vazio se não tem cor.")}
        opcoes={partes.cores.opcoes}
        aoMudar={(opcoes) => mudar({ cores: { ...partes.cores, opcoes } })}
        comCor
        desabilitado={desabilitado}
        testid={`${testid}-cores`}
      />
      {partes.outras.map((l, i) => (
        <CampoDeOpcoes
          key={i}
          rotulo={l.nome || t("Outra variação")}
          opcoes={l.opcoes}
          aoMudar={(opcoes) =>
            mudar({ outras: partes.outras.map((o, j) => (j === i ? { ...o, opcoes } : o)) })
          }
          aoRemover={() => mudar({ outras: partes.outras.filter((_, j) => j !== i) })}
          comCor={nomeDeCor(l.nome)}
          desabilitado={desabilitado}
          testid={`${testid}-outra-${i}`}
        />
      ))}
    </div>
  );
}

/** Uma lista de opções em etiquetas, com a bolinha de cor quando `comCor`. */
function CampoDeOpcoes({
  rotulo,
  dica,
  opcoes,
  aoMudar,
  aoRemover,
  comCor,
  desabilitado,
  testid,
}: {
  rotulo: string;
  dica?: string;
  opcoes: OpcaoDoRascunho[];
  aoMudar: (opcoes: OpcaoDoRascunho[]) => void;
  aoRemover?: () => void;
  comCor?: boolean;
  desabilitado?: boolean;
  testid: string;
}) {
  const t = useT();
  const [digitando, setDigitando] = React.useState("");

  function confirmar() {
    if (digitando.trim() === "") return;
    aoMudar(acrescentarOpcoes(opcoes, digitando));
    setDigitando("");
  }

  function mudarOpcao(j: number, nova: Partial<OpcaoDoRascunho>) {
    aoMudar(opcoes.map((o, k) => (k === j ? { ...o, ...nova } : o)));
  }

  return (
    <div data-testid={testid}>
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{rotulo}</span>
        {aoRemover ? (
          <button
            type="button"
            onClick={aoRemover}
            disabled={desabilitado}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={`${t("Remover")} ${rotulo}`}
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {dica ? <p className="text-xs text-muted-foreground">{dica}</p> : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {opcoes.map((o, j) => {
          const cor = o.cor || corPeloNome(o.nome) || "#cccccc";
          return (
            <span
              key={`${o.nome}-${j}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-muted/40 pr-1 pl-1.5 text-sm"
              data-testid={`${testid}-opcao-${j}`}
            >
              {comCor ? (
                <label
                  className="relative h-5 w-5 cursor-pointer rounded-full border shadow-inner"
                  style={{ backgroundColor: cor }}
                  title={t("Escolher a cor")}
                >
                  <input
                    type="color"
                    value={cor}
                    onChange={(e) => mudarOpcao(j, { cor: e.target.value })}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    disabled={desabilitado}
                    aria-label={`${t("Cor de")} ${o.nome}`}
                  />
                </label>
              ) : (
                <span className="w-1" />
              )}
              {o.nome}
              <button
                type="button"
                onClick={() => aoMudar(opcoes.filter((_, k) => k !== j))}
                disabled={desabilitado}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={`${t("Remover")} ${o.nome}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          );
        })}
        <input
          value={digitando}
          onChange={(e) => {
            const v = e.target.value;
            // Vírgula confirma na hora: "P, M, G" colado vira três etiquetas.
            if (/[,;]/.test(v)) {
              aoMudar(acrescentarOpcoes(opcoes, v));
              setDigitando("");
            } else {
              setDigitando(v);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              confirmar();
            } else if (e.key === "Backspace" && digitando === "" && opcoes.length > 0) {
              aoMudar(opcoes.slice(0, -1));
            }
          }}
          onBlur={confirmar}
          placeholder={opcoes.length === 0 ? t("Digite e aperte Enter") : t("+ adicionar")}
          className="h-8 min-w-[9rem] flex-1 rounded-md border border-dashed bg-transparent px-2 text-sm"
          disabled={desabilitado}
          aria-label={rotulo}
          data-testid={`${testid}-campo`}
        />
      </div>
    </div>
  );
}

/**
 * AS COMBINAÇÕES — "Preta / M: 2 unidades, com esta foto".
 *
 * Uma linha por combinação, agrupada pela primeira variação (a cor, quando
 * há). A quantidade só aparece com o estoque controlado; a foto é opcional e
 * vem das fotos já enviadas do produto. No grupo, "foto para todos" aplica a
 * mesma foto em todos os tamanhos daquela cor — o caso mais comum.
 */
export function EditorDeCombinacoes({
  linhas,
  estoque,
  fotosEscolhidas,
  aoMudarEstoque,
  aoMudarFotos,
  controlaEstoque,
  fotos,
  urlsDasFotos,
  desabilitado,
  testid,
}: {
  linhas: LinhaDeVariacao[];
  estoque: RascunhoDoEstoque;
  fotosEscolhidas: FotosDasCombinacoes;
  aoMudarEstoque: (estoque: RascunhoDoEstoque) => void;
  aoMudarFotos: (fotos: FotosDasCombinacoes) => void;
  controlaEstoque: boolean;
  /** Caminhos das fotos do produto (vazio no "Novo produto"). */
  fotos: string[];
  urlsDasFotos: Record<string, string>;
  desabilitado?: boolean;
  testid: string;
}) {
  const t = useT();
  const lidas = linhasParaVariacoes(linhas, t);
  if ("erro" in lidas || lidas.variacoes.length === 0) return null;
  const variacoes: Variacao[] = lidas.variacoes;
  const todas = combinacoes(variacoes);
  const total = todas.reduce((s, c) => s + quantidadeDigitada(estoque[chaveDaCombinacao(c)]), 0);
  // Foto apagada do produto não conta mais como escolhida.
  const fotoDe = (chave: string) => {
    const f = fotosEscolhidas[chave];
    return f && fotos.includes(f) ? f : "";
  };
  const escolherFoto = (chaves: string[], caminho: string) => {
    const novas = { ...fotosEscolhidas };
    for (const k of chaves) {
      if (caminho) novas[k] = caminho;
      else delete novas[k];
    }
    aoMudarFotos(novas);
  };

  const primeira = variacoes[0]!;
  const agrupar = variacoes.length > 1;
  const grupos = agrupar
    ? primeira.opcoes.map((o) => ({
        titulo: o,
        itens: todas.filter((c) => c[0] === o),
      }))
    : [{ titulo: null as string | null, itens: todas }];
  const corDa = (v: Variacao, o: string) =>
    nomeDeCor(v.nome) ? (v.cores?.[o] ?? corPeloNome(o)) : null;
  const bolinha = (v: Variacao, o: string) => {
    const cor = corDa(v, o);
    return cor ? <span className="h-3.5 w-3.5 shrink-0 rounded-full border" style={{ backgroundColor: cor }} /> : null;
  };

  return (
    <div className="space-y-3" data-testid={testid}>
      <p className="text-xs text-muted-foreground">
        {controlaEstoque
          ? t("Quantas unidades há de cada combinação e, se quiser, a foto dela. A IA só oferece o que tem quantidade e manda a foto certa.")
          : t("Se quiser, escolha a foto de cada combinação: a IA manda a foto certa quando o cliente pedir.")}
        {fotos.length === 0 ? ` ${t("Envie as fotos do produto (seção Fotos) para poder vinculá-las.")}` : ""}
      </p>
      {grupos.map((g) => (
        <div key={g.titulo ?? "todas"} className="rounded-lg border">
          {g.titulo !== null ? (
            <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-sm font-medium">
              {bolinha(primeira, g.titulo)}
              {g.titulo}
              {fotos.length > 0 ? (
                <span className="ml-auto">
                  <SeletorDeFoto
                    rotulo={`${t("Foto para todos de")} ${g.titulo}`}
                    texto={t("Foto para todos")}
                    atual=""
                    fotos={fotos}
                    urlsDasFotos={urlsDasFotos}
                    aoEscolher={(c) => escolherFoto(g.itens.map(chaveDaCombinacao), c)}
                    desabilitado={desabilitado}
                    testid={`${testid}-foto-grupo-${chaveDaCombinacao([g.titulo])}`}
                  />
                </span>
              ) : null}
            </div>
          ) : null}
          <ul className="divide-y">
            {g.itens.map((c) => {
              const chave = chaveDaCombinacao(c);
              const resto = agrupar ? c.slice(1) : c;
              const deslocamento = agrupar ? 1 : 0;
              return (
                <li key={chave} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm">
                    {resto.map((o, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5">
                        {i > 0 ? <span className="text-muted-foreground">/</span> : null}
                        {bolinha(variacoes[i + deslocamento]!, o)}
                        {o}
                      </span>
                    ))}
                  </span>
                  {controlaEstoque ? (
                    <input
                      inputMode="numeric"
                      value={estoque[chave] ?? "0"}
                      onChange={(e) => aoMudarEstoque({ ...estoque, [chave]: e.target.value.replace(/[^\d]/g, "") })}
                      onFocus={(e) => e.target.select()}
                      className="h-9 w-16 rounded-md border bg-background px-2 text-center text-sm tabular-nums"
                      disabled={desabilitado}
                      aria-label={`${t("Quantidade de")} ${c.join(" / ")}`}
                      data-testid={`${testid}-${chave}`}
                    />
                  ) : null}
                  {fotos.length > 0 ? (
                    <SeletorDeFoto
                      rotulo={`${t("Foto de")} ${c.join(" / ")}`}
                      atual={fotoDe(chave)}
                      fotos={fotos}
                      urlsDasFotos={urlsDasFotos}
                      aoEscolher={(caminho) => escolherFoto([chave], caminho)}
                      desabilitado={desabilitado}
                      testid={`${testid}-foto-${chave}`}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {controlaEstoque ? (
        <p className="text-sm">
          {t("Total em estoque:")}{" "}
          <strong className="tabular-nums" data-testid={`${testid}-total`}>
            {total}
          </strong>
        </p>
      ) : null}
    </div>
  );
}

/** O botão que mostra a foto escolhida e abre as fotos do produto para trocar. */
function SeletorDeFoto({
  rotulo,
  texto,
  atual,
  fotos,
  urlsDasFotos,
  aoEscolher,
  desabilitado,
  testid,
}: {
  rotulo: string;
  /** Com texto, o botão é um botão de texto; sem, a miniatura da foto atual. */
  texto?: string;
  atual: string;
  fotos: string[];
  urlsDasFotos: Record<string, string>;
  aoEscolher: (caminho: string) => void;
  desabilitado?: boolean;
  testid: string;
}) {
  const t = useT();
  const [aberto, setAberto] = React.useState(false);
  const escolher = (caminho: string) => {
    aoEscolher(caminho);
    setAberto(false);
  };
  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        {texto ? (
          <button
            type="button"
            disabled={desabilitado}
            className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2 text-xs font-normal hover:bg-muted"
            aria-label={rotulo}
            data-testid={testid}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {texto}
          </button>
        ) : (
          <button
            type="button"
            disabled={desabilitado}
            className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background text-muted-foreground hover:bg-muted"
            aria-label={rotulo}
            title={atual ? t("Trocar a foto") : t("Vincular uma foto (opcional)")}
            data-testid={testid}
          >
            {atual && urlsDasFotos[atual] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={urlsDasFotos[atual]} alt="" className="h-full w-full object-cover" />
            ) : atual ? (
              <ImageIcon className="h-4 w-4 text-foreground" />
            ) : (
              <ImageIcon className="h-4 w-4 opacity-50" />
            )}
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-auto max-w-[18rem] p-2" align="end">
        <p className="mb-2 text-xs text-muted-foreground">{rotulo}</p>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => escolher("")}
            className={`flex h-12 w-12 items-center justify-center rounded-md border text-muted-foreground ${
              atual === "" && !texto ? "ring-2 ring-accent-500 ring-offset-1" : ""
            }`}
            aria-label={t("Sem foto")}
            data-testid={`${testid}-nenhuma`}
          >
            <ImageOff className="h-4 w-4" />
          </button>
          {fotos.map((caminho, k) => (
            <button
              key={caminho}
              type="button"
              onClick={() => escolher(caminho)}
              className={`h-12 w-12 overflow-hidden rounded-md border ${
                atual === caminho ? "ring-2 ring-accent-500 ring-offset-1" : ""
              }`}
              aria-label={`${t("Usar a foto")} ${k + 1}`}
              aria-pressed={atual === caminho}
              data-testid={`${testid}-${k}`}
            >
              {urlsDasFotos[caminho] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urlsDasFotos[caminho]} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-xs">{k + 1}</span>
              )}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
