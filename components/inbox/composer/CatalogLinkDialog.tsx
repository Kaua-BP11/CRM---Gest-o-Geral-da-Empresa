"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { opcoesDoLinkDoCatalogo, type OpcoesDoLinkDoCatalogo } from "@/lib/catalogo/opcoes-do-link";
import { linkDoCatalogo } from "@/lib/catalogo/publico";
import { cn } from "@/lib/utils";

export type RecorteDoLink = "loja" | "categoria" | "produto";

/** Por onde a janela abre — a tela Produtos já chega com a categoria ou o produto escolhido. */
export interface InicioDoLink {
  recorte: RecorteDoLink;
  categoria?: string;
  produtoId?: string;
  /**
   * Janela FIXA no recorte pedido (botões da tela Produtos): some a troca
   * loja/categoria/produto; com `produtoId`, some também a lista — a janela é
   * só daquele produto (escolher as variantes e gerar o link).
   */
  fixo?: boolean;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Na conversa: recebe o texto pronto (frase + link) para entrar na caixa de
   * mensagem. Sem ele (tela Produtos), a janela só copia e abre o link.
   */
  onPick?: (texto: string) => void;
  inicio?: InicioDoLink;
}

const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * "Link do catálogo": o funcionário escolhe o que o cliente vai ver — a loja
 * inteira, só uma categoria, só um produto, ou uma VARIANTE dele (a cor e/ou o
 * tamanho já marcados quando o link abre). Mora no menu "+" da conversa (o link
 * entra na caixa para revisar e enviar — nada sai sozinho daqui) e nos botões
 * "Link" da tela Produtos (copiar / abrir).
 */
export function CatalogLinkDialog({ open, onOpenChange, onPick, inicio }: Props) {
  const t = useT();
  const [opcoes, setOpcoes] = useState<OpcoesDoLinkDoCatalogo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [recorte, setRecorte] = useState<RecorteDoLink>("loja");
  const [categoria, setCategoria] = useState("");
  const [produtoId, setProdutoId] = useState("");
  const [busca, setBusca] = useState("");
  const [escolhas, setEscolhas] = useState<Record<string, string>>({});
  const [copiado, setCopiado] = useState(false);

  // Cada abertura começa de onde a tela pediu (ou da loja inteira). Ajuste
  // durante a renderização, não em efeito: é o padrão do React para "estado
  // que recomeça quando uma prop muda".
  const [abertaAntes, setAbertaAntes] = useState(false);
  if (open !== abertaAntes) {
    setAbertaAntes(open);
    if (open) {
      setRecorte(inicio?.recorte ?? "loja");
      setCategoria(inicio?.categoria ?? "");
      setProdutoId(inicio?.produtoId ?? "");
      setEscolhas({});
      setBusca("");
      setCopiado(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    let vivo = true;
    void opcoesDoLinkDoCatalogo().then((r) => {
      if (!vivo) return;
      if (r.ok) {
        setErro(null);
        setOpcoes(r.data);
        setCategoria((c) => c || r.data.categorias[0]?.nome || "");
        setProdutoId((p) => p || r.data.produtos[0]?.id || "");
      } else {
        setErro(t("Não deu para carregar o catálogo agora."));
      }
    });
    return () => {
      vivo = false;
    };
  }, [open, t]);

  const produto = opcoes?.produtos.find((x) => x.id === produtoId) ?? null;
  const fixo = inicio?.fixo === true;
  const soUmProduto = fixo && recorte === "produto" && Boolean(inicio?.produtoId);
  const titulo = !fixo
    ? t("Link do catálogo")
    : recorte === "produto"
      ? t("Link do produto")
      : recorte === "categoria"
        ? t("Link de uma categoria")
        : t("Link do catálogo");

  const filtrados = useMemo(() => {
    if (!opcoes) return [];
    const alvo = sem(busca.trim());
    return alvo === ""
      ? opcoes.produtos
      : opcoes.produtos.filter((p) => sem(`${p.nome} ${p.categoria ?? ""}`).includes(alvo));
  }, [opcoes, busca]);

  const escolhido = useMemo(() => {
    if (!opcoes) return null;
    if (recorte === "categoria") {
      const c = opcoes.categorias.find((x) => x.nome === categoria);
      return c ? { link: c.link, frase: `${t("Veja os modelos de")} ${c.nome}:` } : null;
    }
    if (recorte === "produto") {
      if (!produto) return null;
      const marcadas = Object.fromEntries(Object.entries(escolhas).filter(([, v]) => v));
      const variante = Object.values(marcadas).join(" / ");
      return {
        link: linkDoCatalogo(opcoes.urlDoApp, opcoes.slug, {
          produtoId: produto.id,
          escolhas: marcadas,
        }),
        frase: variante
          ? `${t("Veja o")} ${produto.nome} (${variante}):`
          : produto.variacoes.length > 0
            ? `${t("Veja o")} ${produto.nome} ${t("com todas as opções")}:`
            : `${t("Veja o")} ${produto.nome}:`,
      };
    }
    return { link: opcoes.linkDaLoja, frase: t("Veja nosso catálogo completo:") };
  }, [opcoes, recorte, categoria, produto, escolhas, t]);

  const copiar = (texto: string, aviso: string) => {
    void navigator.clipboard
      ?.writeText(texto)
      .then(() => {
        setCopiado(true);
        toast.success(aviso);
        window.setTimeout(() => setCopiado(false), 2000);
      })
      .catch(() => toast.error(texto));
  };

  const semProdutos = opcoes !== null && opcoes.produtos.length === 0;
  const botoes: { valor: RecorteDoLink; rotulo: string; desligado?: boolean }[] = [
    { valor: "loja", rotulo: t("Loja inteira") },
    {
      valor: "categoria",
      rotulo: t("Uma categoria"),
      desligado: (opcoes?.categorias.length ?? 0) === 0,
    },
    { valor: "produto", rotulo: t("Um produto") },
  ];
  const chip = (ativo: boolean) =>
    cn(
      "rounded-full border px-2.5 py-1 text-xs transition-colors",
      ativo ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted",
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[calc(100%-1.5rem)] gap-3 rounded-lg p-4 sm:max-w-md sm:gap-4 sm:p-6"
        data-testid="janela-link-catalogo"
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>
            {onPick
              ? t(
                  "Escolha o que o cliente vai ver. O link entra na mensagem para você revisar e enviar.",
                )
              : soUmProduto
                ? t(
                    "Escolha as cores, tamanhos e demais opções que o link vai mostrar e copie para mandar.",
                  )
                : t("Escolha o que o cliente vai ver e copie o link para mandar.")}
          </DialogDescription>
        </DialogHeader>

        {erro ? (
          <p className="text-sm text-destructive">{erro}</p>
        ) : !opcoes ? (
          <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
        ) : semProdutos ? (
          <p className="text-sm text-muted-foreground">
            {t("A loja ainda não tem produtos ativos em Produtos.")}
          </p>
        ) : (
          <div className="space-y-4">
            {fixo ? null : (
              <div
                className="grid grid-cols-3 gap-2"
                role="radiogroup"
                aria-label={t("O que mostrar")}
              >
                {botoes.map((b) => (
                  <button
                    key={b.valor}
                    type="button"
                    role="radio"
                    aria-checked={recorte === b.valor}
                    disabled={b.desligado}
                    onClick={() => setRecorte(b.valor)}
                    className={cn(
                      "rounded-md border px-2 py-2 text-xs font-medium transition-colors disabled:opacity-40",
                      recorte === b.valor
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted",
                    )}
                    data-testid={`recorte-${b.valor}`}
                  >
                    {b.rotulo}
                  </button>
                ))}
              </div>
            )}

            {recorte === "categoria" ? (
              <div className="space-y-1.5">
                <Label>{t("Categoria")}</Label>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="radiogroup"
                  aria-label={t("Categoria")}
                >
                  {opcoes.categorias.map((c) => (
                    <button
                      key={c.nome}
                      type="button"
                      role="radio"
                      aria-checked={categoria === c.nome}
                      onClick={() => setCategoria(c.nome)}
                      className={chip(categoria === c.nome)}
                    >
                      {c.nome}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {recorte === "produto" ? (
              <div className="space-y-3">
                {soUmProduto ? (
                  produto ? (
                    <div className="rounded-md border px-3 py-2" data-testid="produto-do-link">
                      <p className="text-sm font-medium break-words">{produto.nome}</p>
                      {produto.categoria ? (
                        <p className="text-xs text-muted-foreground">{produto.categoria}</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {t("Este produto não está ativo no catálogo público.")}
                    </p>
                  )
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="catalogo-busca">{t("Produto")}</Label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <input
                        id="catalogo-busca"
                        value={busca}
                        onChange={(e) => setBusca(e.target.value)}
                        placeholder={t("Buscar produto")}
                        className="h-9 w-full rounded-md border border-input bg-background pr-2 pl-8 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
                      />
                    </div>
                    <ul
                      className="max-h-44 overflow-y-auto rounded-md border"
                      role="listbox"
                      aria-label={t("Produto")}
                    >
                      {filtrados.length === 0 ? (
                        <li className="px-3 py-2 text-xs text-muted-foreground">
                          {t("Nenhum produto encontrado")}
                        </li>
                      ) : (
                        filtrados.map((p) => (
                          <li key={p.id}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={p.id === produtoId}
                              onClick={() => {
                                setProdutoId(p.id);
                                setEscolhas({});
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm",
                                p.id === produtoId
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "hover:bg-muted",
                              )}
                            >
                              <span className="truncate">{p.nome}</span>
                              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                                {p.categoria}
                                {p.id === produtoId ? (
                                  <Check className="h-3.5 w-3.5 text-primary" />
                                ) : null}
                              </span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                )}

                {produto && produto.variacoes.length > 0 ? (
                  <div
                    className="space-y-2 rounded-md bg-muted/50 p-3"
                    data-testid="escolha-de-variante"
                  >
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Deixe em “Todas” para o cliente escolher, ou marque uma opção para o link já abrir com ela.",
                      )}
                    </p>
                    {produto.variacoes.map((v) => (
                      <div key={v.nome} className="space-y-1">
                        <p className="text-xs font-medium">{v.nome}</p>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            aria-pressed={!escolhas[v.nome]}
                            onClick={() => setEscolhas((e) => ({ ...e, [v.nome]: "" }))}
                            className={chip(!escolhas[v.nome])}
                          >
                            {t("Todas")}
                          </button>
                          {v.opcoes.map((o) => (
                            <button
                              key={o}
                              type="button"
                              aria-pressed={escolhas[v.nome] === o}
                              onClick={() => setEscolhas((e) => ({ ...e, [v.nome]: o }))}
                              className={chip(escolhas[v.nome] === o)}
                            >
                              {o}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {escolhido ? (
              <div className="rounded-md border px-3 py-2" data-testid="previa-do-link">
                <p className="text-sm">{escolhido.frase}</p>
                <p className="mt-0.5 text-xs break-all text-muted-foreground">{escolhido.link}</p>
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2 sm:space-x-0">
          {escolhido ? (
            <Button type="button" variant="ghost" className="w-full sm:w-auto" asChild>
              <a href={escolhido.link} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1.5 h-4 w-4" />
                {t("Abrir")}
              </a>
            </Button>
          ) : null}
          {escolhido ? (
            <Button
              type="button"
              variant={onPick ? "outline" : "default"}
              className="w-full sm:w-auto"
              onClick={() =>
                onPick
                  ? copiar(escolhido.link, t("Link copiado"))
                  : copiar(
                      `${escolhido.frase}\n${escolhido.link}`,
                      t("Mensagem com o link copiada"),
                    )
              }
              data-testid="copiar-link-catalogo"
            >
              {copiado ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {onPick ? t("Copiar link") : t("Copiar mensagem com link")}
            </Button>
          ) : null}
          {onPick ? (
            <Button
              type="button"
              className="w-full sm:w-auto"
              disabled={!escolhido}
              onClick={() => {
                if (!escolhido) return;
                onPick(`${escolhido.frase}\n${escolhido.link}`);
                onOpenChange(false);
              }}
            >
              {t("Colocar na mensagem")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
