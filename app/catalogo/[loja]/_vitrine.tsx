"use client";

import * as React from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MessageCircle,
  ShoppingBag,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { caminhoDoCatalogo, type OpcaoDePagamento } from "@/lib/catalogo/publico";
import type { ProdutoPublico } from "@/lib/catalogo/publico-servidor";

import { enviarPedidoDaVitrine, type RespostaDoPedido } from "./_pedido";

/**
 * A parte interativa da vitrine: filtro de categoria, bolinha de cor que troca
 * a foto e o "Comprar" que pergunta a localidade antes de mostrar o link.
 * Todo dado chega pronto do servidor — aqui não há chamada de API.
 */
export function Vitrine({
  slug,
  nomeDaLoja,
  logoUrl,
  accent,
  accentFg,
  categorias,
  categoriaInicial,
  titulo = null,
  produtos,
  escolhasIniciais = {},
  whatsappDaLoja,
}: {
  slug: string;
  nomeDaLoja: string;
  logoUrl: string | null;
  accent: string;
  accentFg: string;
  categorias: string[];
  categoriaInicial: string;
  /** Link recortado (um produto ou uma categoria): o nome do recorte, sob o nome da loja. */
  titulo?: string | null;
  produtos: ProdutoPublico[];
  /** Link de uma variante: as opções que já abrem marcadas (só no link de UM produto). */
  escolhasIniciais?: Record<string, string>;
  whatsappDaLoja: string | null;
}) {
  const [categoria, setCategoria] = React.useState(categoriaInicial);
  const [comprando, setComprando] = React.useState<{
    produto: ProdutoPublico;
    escolhidas: Record<string, string>;
  } | null>(null);

  const escolher = (c: string) => {
    setCategoria(c);
    // A URL acompanha o filtro: o link copiado do navegador abre na mesma categoria.
    window.history.replaceState(null, "", caminhoDoCatalogo(slug, c));
  };

  const visiveis = categoria === "" ? produtos : produtos.filter((p) => p.categoria === categoria);
  // Os com estoque primeiro; esgotados no fim de cada lista.
  const ordenados = [...visiveis].sort((a, b) => Number(a.esgotado) - Number(b.esgotado));

  const estiloDoBotao = { backgroundColor: accent, color: accentFg };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          ) : (
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
              style={estiloDoBotao}
              aria-hidden
            >
              {nomeDaLoja.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-base leading-tight font-semibold">{nomeDaLoja}</h1>
            <p className="truncate text-xs text-muted-foreground">{titulo || "Catálogo"}</p>
          </div>
        </div>
        {categorias.length > 0 ? (
          <nav
            className="mx-auto flex max-w-5xl gap-2 overflow-x-auto px-4 pb-3"
            aria-label="Categorias"
            data-testid="catalogo-categorias"
          >
            {["", ...categorias].map((c) => {
              const ativa = c === categoria;
              return (
                <button
                  key={c || "todas"}
                  type="button"
                  onClick={() => escolher(c)}
                  aria-pressed={ativa}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                    ativa
                      ? "border-transparent font-medium"
                      : "bg-background text-muted-foreground hover:text-foreground"
                  }`}
                  style={ativa ? estiloDoBotao : undefined}
                >
                  {c === "" ? "Todos" : c}
                </button>
              );
            })}
          </nav>
        ) : null}
      </header>

      <main className="mx-auto max-w-5xl px-4 py-5">
        {ordenados.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">
            Nenhum produto nesta categoria por enquanto.
          </p>
        ) : (
          <ul
            className={
              ordenados.length === 1
                ? "mx-auto grid max-w-sm grid-cols-1 gap-3"
                : "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
            }
            data-testid="catalogo-produtos"
          >
            {ordenados.map((p) => (
              <li key={p.id}>
                <CartaoPublico
                  produto={p}
                  escolhasIniciais={ordenados.length === 1 ? escolhasIniciais : undefined}
                  estiloDoBotao={estiloDoBotao}
                  onComprar={(escolhidas) => setComprando({ produto: p, escolhidas })}
                />
              </li>
            ))}
          </ul>
        )}
      </main>

      <footer className="pb-8 text-center text-xs text-muted-foreground">
        Preços e disponibilidade podem mudar. Dúvidas? Fale com a {nomeDaLoja} pelo WhatsApp.
      </footer>

      {comprando ? (
        <JanelaDeCompra
          // Um produto novo = um formulário novo (key), sem resto do anterior.
          key={comprando.produto.id}
          slug={slug}
          produto={comprando.produto}
          escolhidasNoCartao={comprando.escolhidas}
          whatsappDaLoja={whatsappDaLoja}
          estiloDoBotao={estiloDoBotao}
          onFechar={() => setComprando(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * Fotos do produto em carrossel: arrastar com o dedo (rolagem horizontal com
 * encaixe, nativa do navegador) ou as setas/bolinhas. Ocupa o quadro 4:5 do
 * cartão. Quando a lista muda (outra variante escolhida), volta para a 1ª foto.
 */
function GaleriaDeFotos({ fotos, nome }: { fotos: string[]; nome: string }) {
  const trilho = React.useRef<HTMLDivElement>(null);
  const [atual, setAtual] = React.useState(0);
  const chave = fotos.join("|");

  React.useEffect(() => {
    // Volta à 1ª foto; o onScroll acerta a bolinha marcada.
    trilho.current?.scrollTo({ left: 0 });
  }, [chave]);

  const irPara = (i: number) => {
    const el = trilho.current;
    if (!el) return;
    const alvo = Math.max(0, Math.min(fotos.length - 1, i));
    el.scrollTo({ left: alvo * el.clientWidth, behavior: "smooth" });
  };

  const aoRolar = () => {
    const el = trilho.current;
    if (!el || el.clientWidth === 0) return;
    setAtual(Math.round(el.scrollLeft / el.clientWidth));
  };

  const varias = fotos.length > 1;
  const seta =
    "absolute top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-foreground shadow transition-opacity hover:bg-white disabled:pointer-events-none disabled:opacity-0";

  return (
    <div
      className="absolute inset-0"
      role="region"
      aria-roledescription="carrossel"
      aria-label={`Fotos de ${nome}`}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") irPara(atual - 1);
        if (e.key === "ArrowRight") irPara(atual + 1);
      }}
    >
      <div
        ref={trilho}
        onScroll={aoRolar}
        className="flex h-full w-full snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain [&::-webkit-scrollbar]:hidden"
        data-testid="galeria-fotos"
      >
        {fotos.map((f, i) => (
          <div key={`${f}-${i}`} className="relative h-full w-full shrink-0 snap-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={f}
              alt={varias ? `${nome} — foto ${i + 1} de ${fotos.length}` : nome}
              loading={i === 0 ? "eager" : "lazy"}
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover select-none"
            />
          </div>
        ))}
      </div>

      {varias ? (
        <>
          <button
            type="button"
            aria-label="Foto anterior"
            onClick={() => irPara(atual - 1)}
            disabled={atual === 0}
            className={`${seta} left-2`}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Próxima foto"
            onClick={() => irPara(atual + 1)}
            disabled={atual >= fotos.length - 1}
            className={`${seta} right-2`}
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
          <div className="absolute inset-x-0 bottom-2 z-10 flex justify-center gap-1.5">
            {fotos.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Foto ${i + 1}`}
                aria-current={i === atual}
                onClick={() => irPara(i)}
                className={`h-2 w-2 rounded-full border border-white/80 shadow ${i === atual ? "bg-white" : "bg-white/30"}`}
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function CartaoPublico({
  produto,
  escolhasIniciais,
  estiloDoBotao,
  onComprar,
}: {
  produto: ProdutoPublico;
  escolhasIniciais?: Record<string, string>;
  estiloDoBotao: React.CSSProperties;
  onComprar: (escolhidas: Record<string, string>) => void;
}) {
  const [escolhidas, setEscolhidas] = React.useState<Record<string, string>>(
    escolhasIniciais ?? {},
  );

  // Foto da combinação escolhida (cor/tamanho) quando a loja marcou uma; a
  // combinação parcial ("só a cor") vale a primeira foto que começa com ela.
  const fotoDaEscolha = React.useMemo(() => {
    const partes = produto.variacoes.map((v) => escolhidas[v.nome]);
    if (partes.every((x) => !x)) return null;
    for (const [chave, url] of Object.entries(produto.fotosDasCombinacoes)) {
      const opcoes = chave.split(" / ");
      if (partes.every((x, i) => !x || opcoes[i] === x)) return url;
    }
    return null;
  }, [escolhidas, produto]);

  // A galeria: a foto da variante escolhida vem primeiro, depois as demais.
  const fotos = React.useMemo(
    () =>
      fotoDaEscolha
        ? [fotoDaEscolha, ...produto.fotos.filter((f) => f !== fotoDaEscolha)]
        : produto.fotos,
    [fotoDaEscolha, produto.fotos],
  );

  return (
    <article
      className="flex h-full flex-col overflow-hidden rounded-xl border bg-card"
      data-testid="catalogo-produto"
    >
      {/* Quadro de tamanho FIXO (4:5, o retrato de foto de roupa): a foto é
          posicionada por cima e recortada, então foto alta, larga ou pequena
          nunca muda o tamanho do cartão. Com a <img> no fluxo, a altura
          intrínseca dela vencia o aspect-ratio e cada cartão saía de um tamanho. */}
      <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden bg-muted">
        {fotos.length > 0 ? (
          <GaleriaDeFotos fotos={fotos} nome={produto.nome} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
            <ShoppingBag className="h-8 w-8" aria-hidden />
          </div>
        )}
        {produto.esgotado ? (
          <span className="absolute top-2 left-2 rounded-full bg-foreground/85 px-2 py-0.5 text-xs font-medium text-background">
            Esgotado
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <div>
          <h2 className="text-sm leading-snug font-medium">{produto.nome}</h2>
          {produto.marca ? <p className="text-xs text-muted-foreground">{produto.marca}</p> : null}
        </div>
        <p className="text-base font-semibold">{produto.preco}</p>

        {produto.variacoes.map((v) => (
          <div key={v.nome} className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {v.nome}
              {escolhidas[v.nome] ? `: ${escolhidas[v.nome]}` : ""}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {v.opcoes.map((o) => {
                const ativa = escolhidas[v.nome] === o.nome;
                const alternar = () =>
                  setEscolhidas((atual) => ({ ...atual, [v.nome]: ativa ? "" : o.nome }));
                return v.ehCor && o.cor ? (
                  <button
                    key={o.nome}
                    type="button"
                    title={o.nome}
                    aria-label={o.nome}
                    aria-pressed={ativa}
                    onClick={alternar}
                    className={`h-6 w-6 rounded-full border ${ativa ? "ring-2 ring-foreground ring-offset-2 ring-offset-card" : ""}`}
                    style={{ backgroundColor: o.cor }}
                  />
                ) : (
                  <button
                    key={o.nome}
                    type="button"
                    aria-pressed={ativa}
                    onClick={alternar}
                    className={`min-w-7 rounded-md border px-1.5 py-0.5 text-xs ${ativa ? "border-foreground font-medium" : "text-muted-foreground"}`}
                  >
                    {o.nome}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {produto.descricao ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">Detalhes</summary>
            <p className="mt-1 whitespace-pre-line">{produto.descricao}</p>
          </details>
        ) : null}

        <div className="mt-auto pt-1">
          {produto.esgotado ? (
            <p className="rounded-md border border-dashed py-2 text-center text-xs text-muted-foreground">
              Sem estoque no momento
            </p>
          ) : (
            <button
              type="button"
              onClick={() => onComprar(escolhidas)}
              className="w-full rounded-md py-2 text-sm font-medium"
              style={estiloDoBotao}
              data-testid="catalogo-comprar"
            >
              Comprar
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

const CAMPO =
  "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Endereco = {
  nome: string;
  telefone: string;
  cep: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
};

const ENDERECO_VAZIO: Endereco = {
  nome: "",
  telefone: "",
  cep: "",
  rua: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "",
  uf: "",
};

/** Os dados do comprador ficam no aparelho dele, para a 2ª compra não pedir tudo de novo. */
const CHAVE_LOCAL = "catalogo:comprador";

function lerComprador(): Endereco {
  try {
    const bruto = window.localStorage.getItem(CHAVE_LOCAL);
    return bruto
      ? { ...ENDERECO_VAZIO, ...(JSON.parse(bruto) as Partial<Endereco>) }
      : ENDERECO_VAZIO;
  } catch {
    return ENDERECO_VAZIO;
  }
}

/**
 * O "Comprar": a especificação (cor, tamanho, quantidade) e os dados de entrega
 * na mesma janela. Ao confirmar, o SERVIDOR registra o pedido e escolhe o link
 * de pagamento pela cidade (frete grátis numa cidade, outro link fora dela…).
 */
function JanelaDeCompra({
  slug,
  produto,
  escolhidasNoCartao,
  whatsappDaLoja,
  estiloDoBotao,
  onFechar,
}: {
  slug: string;
  produto: ProdutoPublico;
  escolhidasNoCartao: Record<string, string>;
  whatsappDaLoja: string | null;
  estiloDoBotao: React.CSSProperties;
  onFechar: () => void;
}) {
  const [escolhas, setEscolhas] = React.useState<Record<string, string>>(escolhidasNoCartao);
  const [quantidade, setQuantidade] = React.useState(1);
  // Só existe depois do clique em "Comprar" (cliente), então ler o aparelho aqui não quebra a hidratação.
  const [dados, setDados] = React.useState<Endereco>(lerComprador);
  const [enviando, setEnviando] = React.useState(false);
  const [erro, setErro] = React.useState<string | null>(null);
  const [resposta, setResposta] = React.useState<Extract<RespostaDoPedido, { ok: true }> | null>(
    null,
  );
  const [escolhaLegada, setEscolhaLegada] = React.useState<OpcaoDePagamento | null>(null);
  const ultimoCep = React.useRef("");

  const mudar = (parcial: Partial<Endereco>) => setDados((d) => ({ ...d, ...parcial }));

  // CEP completo → preenche rua, bairro, cidade e UF (ViaCEP). Falhou? O
  // comprador digita — o preenchimento é ajuda, nunca obrigação.
  const cepDigitos = dados.cep.replace(/\D/g, "");
  React.useEffect(() => {
    if (cepDigitos.length !== 8 || cepDigitos === ultimoCep.current) return;
    ultimoCep.current = cepDigitos;
    const controle = new AbortController();
    fetch(`https://viacep.com.br/ws/${cepDigitos}/json/`, { signal: controle.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          j: {
            erro?: boolean;
            logradouro?: string;
            bairro?: string;
            localidade?: string;
            uf?: string;
          } | null,
        ) => {
          if (!j || j.erro) return;
          setDados((d) => ({
            ...d,
            rua: j.logradouro || d.rua,
            bairro: j.bairro || d.bairro,
            cidade: j.localidade || d.cidade,
            uf: j.uf || d.uf,
          }));
        },
      )
      .catch(() => undefined);
    return () => controle.abort();
  }, [cepDigitos]);

  const faltaVariacao = produto.variacoes.find((v) => v.opcoes.length > 0 && !escolhas[v.nome]);

  const confirmar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (faltaVariacao) {
      setErro(`Escolha ${faltaVariacao.nome.toLowerCase()}.`);
      return;
    }
    setErro(null);
    setEnviando(true);
    try {
      const r = await enviarPedidoDaVitrine({
        loja: slug,
        produtoId: produto.id,
        quantidade,
        escolhas,
        ...dados,
      });
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      try {
        window.localStorage.setItem(CHAVE_LOCAL, JSON.stringify(dados));
      } catch {
        /* aba anônima: segue sem lembrar */
      }
      setResposta(r);
    } catch {
      setErro("Sem conexão agora. Tente de novo em instantes.");
    } finally {
      setEnviando(false);
    }
  };

  const linkFinal =
    resposta?.pagamento.tipo === "link" ? resposta.pagamento.opcao : (escolhaLegada ?? null);
  const linkDoWhatsapp =
    resposta && whatsappDaLoja
      ? `https://wa.me/${whatsappDaLoja}?text=${encodeURIComponent(
          resposta.mensagemParaALoja +
            (linkFinal && resposta.pagamento.tipo === "perguntar"
              ? `\nOpção: ${linkFinal.rotulo}`
              : ""),
        )}`
      : null;

  return (
    <Dialog open onOpenChange={(aberta) => (!aberta ? onFechar() : undefined)}>
      <DialogContent
        className="max-h-[92dvh] max-w-md overflow-y-auto"
        data-testid="catalogo-janela-compra"
      >
        <DialogHeader>
          <DialogTitle>{produto.nome}</DialogTitle>
          <DialogDescription>{produto.preco}</DialogDescription>
        </DialogHeader>

        {resposta === null ? (
          <form className="space-y-4" onSubmit={confirmar} data-testid="catalogo-form-pedido">
            {produto.variacoes.map((v) => (
              <fieldset key={v.nome} className="space-y-1.5">
                <legend className="text-sm font-medium">{v.nome}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {v.opcoes.map((o) => {
                    const ativa = escolhas[v.nome] === o.nome;
                    return (
                      <button
                        key={o.nome}
                        type="button"
                        aria-pressed={ativa}
                        onClick={() => setEscolhas((a) => ({ ...a, [v.nome]: o.nome }))}
                        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm ${
                          ativa ? "border-foreground font-medium" : "text-muted-foreground"
                        }`}
                      >
                        {v.ehCor && o.cor ? (
                          <span
                            className="h-3.5 w-3.5 rounded-full border"
                            style={{ backgroundColor: o.cor }}
                            aria-hidden
                          />
                        ) : null}
                        {o.nome}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Quantidade</span>
              <input
                type="number"
                min={1}
                max={50}
                value={quantidade}
                onChange={(e) =>
                  setQuantidade(Math.min(50, Math.max(1, Number(e.target.value) || 1)))
                }
                className={`${CAMPO} w-24`}
              />
            </label>

            <div className="space-y-2 border-t pt-4">
              <p className="text-sm font-medium">Seus dados para entrega</p>
              <input
                required
                value={dados.nome}
                onChange={(e) => mudar({ nome: e.target.value })}
                placeholder="Nome completo"
                autoComplete="name"
                className={CAMPO}
              />
              <input
                required
                value={dados.telefone}
                onChange={(e) => mudar({ telefone: e.target.value })}
                placeholder="WhatsApp com DDD"
                inputMode="tel"
                autoComplete="tel"
                className={CAMPO}
              />
              <input
                required
                value={dados.cep}
                onChange={(e) => mudar({ cep: e.target.value })}
                placeholder="CEP"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={9}
                className={CAMPO}
              />
              <input
                required
                value={dados.rua}
                onChange={(e) => mudar({ rua: e.target.value })}
                placeholder="Rua"
                autoComplete="address-line1"
                className={CAMPO}
              />
              <div className="grid grid-cols-[1fr_2fr] gap-2">
                <input
                  required
                  value={dados.numero}
                  onChange={(e) => mudar({ numero: e.target.value })}
                  placeholder="Número"
                  className={CAMPO}
                />
                <input
                  value={dados.complemento}
                  onChange={(e) => mudar({ complemento: e.target.value })}
                  placeholder="Complemento (opcional)"
                  autoComplete="address-line2"
                  className={CAMPO}
                />
              </div>
              <input
                required
                value={dados.bairro}
                onChange={(e) => mudar({ bairro: e.target.value })}
                placeholder="Bairro"
                className={CAMPO}
              />
              <div className="grid grid-cols-[3fr_1fr] gap-2">
                <input
                  required
                  value={dados.cidade}
                  onChange={(e) => mudar({ cidade: e.target.value })}
                  placeholder="Cidade"
                  autoComplete="address-level2"
                  className={CAMPO}
                />
                <input
                  required
                  value={dados.uf}
                  onChange={(e) => mudar({ uf: e.target.value.toUpperCase().slice(0, 2) })}
                  placeholder="UF"
                  autoComplete="address-level1"
                  maxLength={2}
                  className={CAMPO}
                />
              </div>
            </div>

            {erro ? (
              <p className="text-sm text-destructive" role="alert">
                {erro}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={enviando}
              className="flex w-full items-center justify-center gap-2 rounded-md py-2.5 text-sm font-medium disabled:opacity-70"
              style={estiloDoBotao}
              data-testid="catalogo-confirmar-pedido"
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Continuar para o pagamento
            </button>
          </form>
        ) : (
          <div className="space-y-4" data-testid="catalogo-pedido-registrado">
            <p className="flex items-start gap-2 text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
              Pedido nº {resposta.codigo} registrado para {dados.cidade}-{dados.uf}.
            </p>

            {resposta.pagamento.tipo === "perguntar" && escolhaLegada === null ? (
              <div className="space-y-2">
                <p className="text-sm">Qual destas situações vale para você?</p>
                {resposta.pagamento.opcoes.map((o) => (
                  <button
                    key={o.link + o.rotulo}
                    type="button"
                    onClick={() => setEscolhaLegada(o)}
                    className="w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted"
                  >
                    {o.rotulo}
                  </button>
                ))}
              </div>
            ) : null}

            {linkFinal ? (
              <div className="space-y-1.5">
                {!linkFinal.principal ? (
                  <p className="text-xs text-muted-foreground">
                    Condição aplicada:{" "}
                    <span className="font-medium text-foreground">{linkFinal.rotulo}</span>
                  </p>
                ) : null}
                <a
                  href={linkFinal.link}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="flex w-full items-center justify-center gap-2 rounded-md py-2.5 text-sm font-medium"
                  style={estiloDoBotao}
                  data-testid="catalogo-link-pagamento"
                >
                  Ir para o pagamento
                  <ExternalLink className="h-4 w-4" aria-hidden />
                </a>
              </div>
            ) : resposta.pagamento.tipo === "sem_link" ? (
              <p className="text-sm text-muted-foreground">
                O pagamento deste produto é combinado direto com a loja. Envie o pedido pelo
                WhatsApp abaixo.
              </p>
            ) : null}

            {linkDoWhatsapp ? (
              <a
                href={linkDoWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-2 rounded-md border py-2.5 text-sm font-medium"
                data-testid="catalogo-enviar-whatsapp"
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                Enviar pedido e comprovante no WhatsApp
              </a>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Depois de pagar, mande o comprovante na conversa com a loja.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
