"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Link2,
  Package,
  Plus,
  Search,
  Upload,
} from "lucide-react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { queryDaTela, SEM_CATEGORIA } from "@/lib/catalogo/busca-da-tela";
import type { Produto } from "@/lib/schemas/produtos";

import {
  CatalogLinkDialog,
  type InicioDoLink,
} from "@/components/inbox/composer/CatalogLinkDialog";

import { CartaoDoProduto } from "./_cartao";
import { PainelDoProduto } from "./_edicao";

interface Textos {
  titulo: string;
  subtitulo: string;
  vazio: string;
  vazioDica: string;
}

interface ResumoDaImportacao {
  total_linhas: number;
  criados: number;
  atualizados: number;
  erros: Array<{ linha: number; motivo: string }>;
  colunas_ignoradas: string[];
}

/** O título do grupo na lista: nulo e texto vazio são o mesmo "sem categoria". */
function categoriaDoProduto(p: Produto): string {
  return (p.categoria ?? "").trim();
}

/** O painel lateral: fechado, "Novo produto" ou um produto (pelo id). */
type Painel =
  { modo: "fechado" } | { modo: "novo" } | { modo: "editar"; id: string; reserva: Produto };

export function ProdutosClient({
  inicial,
  total,
  pagina,
  porPagina,
  buscaInicial,
  categoriaInicial,
  categorias,
  urlsDasFotos,
  linkDaVitrine,
  podeEditar,
  textos,
}: {
  /** O link público do catálogo (`/catalogo/<slug>`), ou `null` sem slug. */
  linkDaVitrine: string | null;
  /** A página atual, já filtrada no servidor (ver `lib/catalogo/busca-da-tela.ts`). */
  inicial: Produto[];
  /** Quantos produtos casam com a busca no catálogo INTEIRO, não só nesta página. */
  total: number;
  pagina: number;
  porPagina: number;
  buscaInicial: string;
  /** `?categoria=` da URL: "" = todas, `SEM_CATEGORIA` = só as sem categoria. */
  categoriaInicial: string;
  /** As categorias que a loja já usa (`fn_categorias_do_catalogo`). */
  categorias: string[];
  urlsDasFotos: Record<string, string>;
  podeEditar: boolean;
  textos: Textos;
}) {
  const t = useT();
  const router = useRouter();
  const [busca, setBusca] = React.useState(buscaInicial);
  const [carregando, iniciarNavegacao] = React.useTransition();

  // A URL pode mudar sem passar pela caixa: Voltar/Avançar do navegador, ou um
  // link. A página não remonta quando só as searchParams mudam, então a caixa
  // precisa acompanhar — senão o debounce abaixo via a caixa diferente da URL e
  // mandava de volta para a busca antiga. Quando a URL muda POR CAUSA da caixa
  // (o termo já é o mesmo, sem os espaços das pontas), nada a fazer: reescrever
  // a caixa tiraria o espaço que a pessoa acabou de digitar.
  const [buscaDaUrl, setBuscaDaUrl] = React.useState(buscaInicial);
  if (buscaInicial !== buscaDaUrl) {
    setBuscaDaUrl(buscaInicial);
    if (busca.trim() !== buscaInicial) setBusca(buscaInicial);
  }
  const [painel, setPainel] = React.useState<Painel>({ modo: "fechado" });
  // A janela "Link do catálogo": fechada, ou aberta já no recorte do botão tocado.
  const [janelaDoLink, setJanelaDoLink] = React.useState<InicioDoLink | null>(null);
  const abrirLink = linkDaVitrine ? (inicio: InicioDoLink) => setJanelaDoLink(inicio) : null;
  const [importando, setImportando] = React.useState(false);
  const [resumo, setResumo] = React.useState<ResumoDaImportacao | null>(null);
  const arquivoRef = React.useRef<HTMLInputElement>(null);
  // O produto do painel vem da página quando está nela (fotos e URLs frescas
  // depois do refresh); a reserva cobre o recém-criado que caiu em outra página.
  const produtoDoPainel =
    painel.modo === "editar" ? (inicial.find((p) => p.id === painel.id) ?? painel.reserva) : null;

  // A busca vai à URL — e a URL, ao servidor, que procura no catálogo INTEIRO.
  // Antes ela filtrava no navegador só os 500 que a página tinha trazido.
  const irPara = React.useCallback(
    (termo: string, novaPagina: number, categoria = categoriaInicial) => {
      const destino = queryDaTela(termo, novaPagina, categoria) || "?";
      iniciarNavegacao(() => router.replace(destino, { scroll: false }));
    },
    [router, categoriaInicial],
  );

  React.useEffect(() => {
    if (busca.trim() === buscaInicial) return;
    // Espera a pessoa parar de digitar: cada consulta conta o catálogo inteiro.
    const timer = window.setTimeout(() => irPara(busca, 1), 350);
    return () => window.clearTimeout(timer);
  }, [busca, buscaInicial, irPara]);

  const primeiro = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const ultimo = Math.min(pagina * porPagina, total);

  async function importar(arquivo: File) {
    setImportando(true);
    setResumo(null);
    try {
      const form = new FormData();
      form.append("file", arquivo);
      const res = await fetch("/api/v1/products/import", { method: "POST", body: form });
      const json = (await res.json()) as
        { data: ResumoDaImportacao } | { error?: { message?: string } };
      if (!res.ok || !("data" in json)) {
        const msg = "error" in json ? json.error?.message : undefined;
        toast.error(msg ?? t("Não consegui ler essa planilha."));
        return;
      }
      // O resumo fica NA TELA, não num toast que some em 4 segundos: quem
      // importou 300 produtos precisa ler quais linhas foram recusadas e por quê.
      setResumo(json.data);
      router.refresh();
    } catch {
      toast.error(t("Não consegui enviar o arquivo."));
    } finally {
      setImportando(false);
      if (arquivoRef.current) arquivoRef.current.value = "";
    }
  }

  async function alternarAtivo(p: Produto) {
    try {
      await apiClient.patch(`/api/v1/products/${p.id}`, { ativo: !p.ativo });
      toast.success(t(p.ativo ? "Produto desativado" : "Produto reativado"));
      router.refresh();
    } catch (e) {
      showApiError(e);
    }
  }

  async function excluir(p: Produto) {
    try {
      await apiClient.delete(`/api/v1/products/${p.id}`);
      toast.success(t("Produto excluído"));
      router.refresh();
    } catch (e) {
      showApiError(e);
    }
  }

  // Um grupo a cada categoria nova — a página vem ordenada por categoria.
  const grupos: Array<{ nome: string; produtos: Produto[] }> = [];
  for (const p of inicial) {
    const nome = categoriaDoProduto(p);
    const ultimoGrupo = grupos[grupos.length - 1];
    if (ultimoGrupo && ultimoGrupo.nome === nome) ultimoGrupo.produtos.push(p);
    else grupos.push({ nome, produtos: [p] });
  }

  const chip = (valor: string, rotulo: string) => {
    const ativo = categoriaInicial === valor;
    return (
      <button
        key={valor || "todas"}
        type="button"
        onClick={() => irPara(busca, 1, valor)}
        aria-pressed={ativo}
        className={`h-8 shrink-0 rounded-full border px-3 text-sm transition-colors ${
          ativo ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted"
        }`}
      >
        {rotulo}
      </button>
    );
  };

  return (
    <div className="mx-auto w-full max-w-6xl p-4 sm:p-6" data-testid="tela-produtos">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{textos.titulo}</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">{textos.subtitulo}</p>
        </div>
        {podeEditar ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={arquivoRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              data-testid="arquivo-planilha"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importar(f);
              }}
            />
            {/* Rota de API que devolve o arquivo com `content-disposition:
                attachment` — é download, não navegação de página. */}
            <a
              href="/api/v1/products/import"
              download="modelo-catalogo.csv"
              className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              data-testid="modelo-planilha"
            >
              <Download className="h-4 w-4" />
              {t("Baixar planilha modelo")}
            </a>
            <Button
              variant="outline"
              disabled={importando}
              onClick={() => arquivoRef.current?.click()}
              data-testid="importar-planilha"
            >
              <Upload className="mr-1.5 h-4 w-4" />
              {t(importando ? "Importando…" : "Importar planilha")}
            </Button>
            <Button onClick={() => setPainel({ modo: "novo" })} data-testid="novo-produto">
              <Plus className="mr-1.5 h-4 w-4" />
              {t("Novo produto")}
            </Button>
          </div>
        ) : null}
      </header>

      {linkDaVitrine ? (
        // Links para mandar ao cliente: o catálogo todo, uma categoria ou um produto.
        <section
          className="mb-6 rounded-lg border bg-muted/30 p-3 sm:p-4"
          aria-label={t("Links do catálogo")}
          data-testid="link-da-vitrine"
        >
          <div className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Link2 className="h-4 w-4 text-muted-foreground" aria-hidden />
            {t("Links do catálogo")}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="flex min-w-0 items-stretch gap-1">
              <Button
                variant="default"
                className="min-w-0 flex-1 justify-start"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(linkDaVitrine)
                    .then(() => toast.success(t("Link do catálogo copiado")))
                    .catch(() => toast.error(linkDaVitrine));
                }}
                data-testid="copiar-link-catalogo-todo"
              >
                <Copy className="mr-1.5 h-4 w-4 shrink-0" />
                <span className="truncate">{t("Copiar link do catálogo todo")}</span>
              </Button>
              <Button variant="outline" size="icon" asChild>
                <a
                  href={linkDaVitrine}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("Abrir catálogo público")}
                  title={t("Abrir catálogo público")}
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </Button>
            </div>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => abrirLink?.({ recorte: "categoria", fixo: true })}
              data-testid="criar-link-categoria"
            >
              <FolderOpen className="mr-1.5 h-4 w-4 shrink-0" />
              <span className="truncate">{t("Link de uma categoria")}</span>
            </Button>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => abrirLink?.({ recorte: "produto", fixo: true })}
              data-testid="criar-link-produto"
            >
              <Package className="mr-1.5 h-4 w-4 shrink-0" />
              <span className="truncate">{t("Link de um produto")}</span>
            </Button>
          </div>
        </section>
      ) : null}

      <div className="mb-5 space-y-3">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder={t("Buscar por nome, código ou marca")}
            className="h-10 w-full rounded-lg border bg-background pr-3 pl-9 text-sm"
            data-testid="busca-produto"
          />
        </div>
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          aria-label={t("Categoria")}
          data-testid="filtro-categoria"
        >
          {chip("", t("Todas"))}
          {categorias.map((c) => chip(c, c))}
          {chip(SEM_CATEGORIA, t("Sem categoria"))}
        </div>
      </div>

      {resumo ? (
        <div className="mb-6 rounded-lg border bg-card p-4 text-sm" data-testid="resumo-importacao">
          <p className="font-medium">
            {resumo.criados} {t("novos")} · {resumo.atualizados} {t("atualizados")} ·{" "}
            {resumo.total_linhas} {t("linhas na planilha")}
          </p>
          {resumo.colunas_ignoradas.length > 0 ? (
            <p className="mt-2 text-muted-foreground">
              {t("Não usei estas colunas:")} {resumo.colunas_ignoradas.join(", ")}.
            </p>
          ) : null}
          {resumo.erros.length > 0 ? (
            <div className="mt-3">
              <p className="font-medium">{t("Linhas que não entraram:")}</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {resumo.erros.slice(0, 20).map((e) => (
                  <li key={`${e.linha}-${e.motivo}`}>
                    {t("Linha")} {e.linha}: {e.motivo}
                  </li>
                ))}
              </ul>
              {resumo.erros.length > 20 ? (
                <p className="mt-1 text-muted-foreground">
                  {t("…e mais")} {resumo.erros.length - 20}.
                </p>
              ) : null}
            </div>
          ) : null}
          <button className="mt-3 text-xs underline" onClick={() => setResumo(null)}>
            {t("Fechar")}
          </button>
        </div>
      ) : null}

      {inicial.length === 0 && buscaInicial !== "" ? (
        <div
          className="rounded-xl border border-dashed p-10 text-center"
          data-testid="produtos-busca-vazia"
        >
          <p className="font-medium">{t("Nenhum produto encontrado para essa busca")}</p>
        </div>
      ) : inicial.length === 0 ? (
        <div
          className="rounded-xl border border-dashed p-10 text-center"
          data-testid="produtos-vazio"
        >
          <p className="font-medium">{textos.vazio}</p>
          <p className="mt-1 text-sm text-muted-foreground">{textos.vazioDica}</p>
          {podeEditar ? (
            <Button className="mt-4" onClick={() => setPainel({ modo: "novo" })}>
              <Plus className="mr-1.5 h-4 w-4" />
              {t("Cadastrar o primeiro produto")}
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          className={`space-y-8 ${carregando ? "opacity-60" : ""}`}
          aria-busy={carregando}
          data-testid="lista-produtos"
        >
          {grupos.map((g, i) => (
            <section key={`${g.nome}-${i}`}>
              <h2
                className="mb-3 flex items-baseline gap-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
                data-testid={`grupo-${g.nome || "sem-categoria"}`}
              >
                {g.nome || t("Sem categoria")}
                <span className="text-xs font-normal normal-case">({g.produtos.length})</span>
              </h2>
              <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                {g.produtos.map((p) => (
                  <CartaoDoProduto
                    key={p.id}
                    produto={p}
                    urlsDasFotos={urlsDasFotos}
                    podeEditar={podeEditar}
                    aoEditar={() => setPainel({ modo: "editar", id: p.id, reserva: p })}
                    aoAbrirFotos={() => setPainel({ modo: "editar", id: p.id, reserva: p })}
                    aoAlternarAtivo={() => void alternarAtivo(p)}
                    aoExcluir={() => void excluir(p)}
                    aoGerarLink={
                      abrirLink
                        ? () => abrirLink({ recorte: "produto", produtoId: p.id, fixo: true })
                        : undefined
                    }
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {total > 0 ? (
        <div
          className="mt-6 flex items-center justify-between text-sm text-muted-foreground"
          data-testid="paginacao-produtos"
        >
          <span className="tabular-nums" data-testid="contagem-produtos">
            {primeiro}–{ultimo} {t("de")} {total}
          </span>
          {total > porPagina ? (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={pagina <= 1 || carregando}
                onClick={() => irPara(busca, pagina - 1)}
                data-testid="pagina-anterior"
              >
                {t("Página anterior")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={ultimo >= total || carregando}
                onClick={() => irPara(busca, pagina + 1)}
                data-testid="proxima-pagina"
              >
                {t("Próxima página")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <CatalogLinkDialog
        open={janelaDoLink !== null}
        onOpenChange={(aberta) => {
          if (!aberta) setJanelaDoLink(null);
        }}
        inicio={janelaDoLink ?? undefined}
      />

      {podeEditar ? (
        <PainelDoProduto
          produto={produtoDoPainel}
          aberto={painel.modo !== "fechado"}
          categorias={categorias}
          urlsDasFotos={urlsDasFotos}
          aoFechar={() => setPainel({ modo: "fechado" })}
          aoCriar={(criado) => setPainel({ modo: "editar", id: criado.id, reserva: criado })}
        />
      ) : null}
    </div>
  );
}
