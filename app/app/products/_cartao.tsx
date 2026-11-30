"use client";

import * as React from "react";
import { Eye, EyeOff, ImageIcon, Link2, Package, Pencil, Trash2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import {
  corDaOpcao,
  ehVariacaoDeCor,
  lerEstoqueVariantes,
  lerVariacoes,
  quantidadeDaOpcao,
  type Variacao,
} from "@/lib/catalogo/variacoes";
import { formatCents } from "@/lib/money";
import type { Produto } from "@/lib/schemas/produtos";

/** Abaixo disto o selo de estoque vira aviso ("Últimas 2"). */
const POUCO_ESTOQUE = 3;

/**
 * O CARTÃO DO PRODUTO — foto grande, preço e as bolinhas de cor.
 *
 * A variação "das bolinhas" é a primeira de cor (`ehVariacaoDeCor`); se não
 * houver, a primeira que tem foto por opção. Clicar numa bolinha troca a foto
 * (quando a opção tem uma) e o selo passa a mostrar o estoque DAQUELA opção.
 * As outras variações aparecem como texto embaixo.
 */
export function CartaoDoProduto({
  produto: p,
  urlsDasFotos,
  podeEditar,
  aoEditar,
  aoAbrirFotos,
  aoAlternarAtivo,
  aoExcluir,
  aoGerarLink,
}: {
  produto: Produto;
  urlsDasFotos: Record<string, string>;
  podeEditar: boolean;
  /** Abre a janela "Link do catálogo" já neste produto. `undefined` = loja sem link público. */
  aoGerarLink?: () => void;
  aoEditar: () => void;
  aoAbrirFotos: () => void;
  aoAlternarAtivo: () => void;
  aoExcluir: () => void;
}) {
  const t = useT();
  const [confirmandoExclusao, setConfirmandoExclusao] = React.useState(false);
  const variacoes = lerVariacoes(p.variacoes);
  const estoque = lerEstoqueVariantes(p.estoque_variantes);
  const indiceVisual = indiceDasBolinhas(variacoes);
  const visual = indiceVisual >= 0 ? variacoes[indiceVisual]! : null;
  const [escolhida, setEscolhida] = React.useState<string | null>(null);

  const fotoDaEscolha = visual && escolhida ? visual.fotos?.[escolhida] : undefined;
  const caminho = fotoDaEscolha ?? p.fotos?.[0];
  const imagem = caminho ? urlsDasFotos[caminho] : undefined;

  // Estoque do selo: o da opção escolhida (somando as outras variações), ou o total.
  const porOpcao = estoque.length > 0;
  const qtd =
    visual && escolhida && porOpcao
      ? quantidadeDaOpcao(variacoes, estoque, indiceVisual, escolhida)
      : p.quantidade;

  const outras = variacoes.filter((_, i) => i !== indiceVisual);

  return (
    <li
      className={`group flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-shadow hover:shadow-md ${
        p.ativo ? "" : "opacity-70"
      }`}
      data-testid={`produto-${p.codigo}`}
    >
      {/* Quadro FIXO: a foto é posicionada por cima e recortada (object-cover),
          então nenhuma foto alta ou larga muda o tamanho do cartão. */}
      <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-muted">
        {imagem ? (
          // URL assinada e curta, de outro host: `next/image` exigiria allowlist no build.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imagem}
            alt={escolhida ? `${p.nome} — ${escolhida}` : p.nome}
            className="absolute inset-0 h-full w-full object-cover"
            data-testid={`capa-${p.codigo}`}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-muted-foreground opacity-40">
            <Package className="h-12 w-12" strokeWidth={1.25} />
          </div>
        )}
        <div className="absolute top-2 left-2 flex flex-wrap gap-1">
          {!p.ativo ? (
            <span className="rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium text-muted-foreground shadow-xs">
              {t("Inativo")}
            </span>
          ) : null}
        </div>
        <span
          className={`absolute top-2 right-2 rounded-full px-2 py-0.5 text-xs font-medium shadow-xs ${seloDoEstoque(p, qtd)}`}
          data-testid={`estoque-${p.codigo}`}
        >
          {!p.controla_estoque
            ? t("Sob encomenda")
            : qtd === 0
              ? t("Esgotado")
              : qtd <= POUCO_ESTOQUE
                ? `${t("Últimas")} ${qtd}`
                : `${qtd} ${t("em estoque")}`}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="min-w-0">
          <p className={`line-clamp-2 leading-snug font-medium ${p.ativo ? "" : "line-through"}`}>
            {p.nome}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {p.codigo}
            {p.marca ? ` · ${p.marca}` : ""}
          </p>
        </div>

        <p className="text-lg font-semibold tabular-nums">{formatCents(p.preco_cents, p.moeda)}</p>

        {visual ? (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={visual.nome}
          >
            {visual.opcoes.map((o) => {
              const cor = ehVariacaoDeCor(visual) ? corDaOpcao(visual, o) : null;
              const ativa = escolhida === o;
              const acabou =
                p.controla_estoque &&
                porOpcao &&
                quantidadeDaOpcao(variacoes, estoque, indiceVisual, o) === 0;
              const comum = `relative rounded-full transition ${
                ativa
                  ? "ring-2 ring-foreground ring-offset-2 ring-offset-card"
                  : "hover:ring-2 hover:ring-border"
              } ${acabou ? "opacity-40" : ""}`;
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => setEscolhida(ativa ? null : o)}
                  aria-pressed={ativa}
                  aria-label={acabou ? `${o} (${t("esgotado")})` : o}
                  title={acabou ? `${o} — ${t("esgotado")}` : o}
                  className={
                    cor
                      ? `${comum} h-6 w-6 border border-black/15`
                      : `${comum} border px-2 py-0.5 text-xs`
                  }
                  style={cor ? { backgroundColor: cor } : undefined}
                  data-testid={`bolinha-${p.codigo}-${o}`}
                >
                  {cor ? null : o}
                  {acabou && cor ? (
                    <span
                      className="absolute inset-0 m-auto h-px w-full rotate-45 bg-foreground"
                      aria-hidden
                    />
                  ) : null}
                </button>
              );
            })}
            {escolhida ? (
              <span className="ml-1 text-xs text-muted-foreground">{escolhida}</span>
            ) : null}
          </div>
        ) : null}

        {outras.length > 0 ? (
          <div className="space-y-0.5" data-testid={`variacoes-${p.codigo}`}>
            {outras.map((v) => (
              <p key={v.nome} className="truncate text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{v.nome}:</span> {v.opcoes.join(", ")}
              </p>
            ))}
          </div>
        ) : null}

        {aoGerarLink && p.ativo ? (
          // Abre a janela SÓ deste produto: escolher cores/tamanhos e gerar o link.
          <Button
            variant="outline"
            size="sm"
            className="mt-auto w-full"
            onClick={aoGerarLink}
            data-testid={`link-${p.codigo}`}
          >
            <Link2 className="mr-1 h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t("Link do produto")}</span>
          </Button>
        ) : null}

        {podeEditar ? (
          <div
            className={`${aoGerarLink && p.ativo ? "" : "mt-auto"}flex items-center gap-1 border-t pt-2`}
          >
            <Button
              variant="ghost"
              size="sm"
              className="flex-1"
              onClick={aoEditar}
              data-testid={`editar-${p.codigo}`}
            >
              <Pencil className="mr-1 h-3.5 w-3.5" />
              {t("Editar")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={aoAbrirFotos}
              aria-label={t("Fotos")}
              title={t("Fotos")}
              data-testid={`abrir-fotos-${p.codigo}`}
            >
              <ImageIcon className="mr-1 h-3.5 w-3.5" />
              {p.fotos?.length ?? 0}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={aoAlternarAtivo}
              aria-label={t(p.ativo ? "Desativar" : "Reativar")}
              title={t(p.ativo ? "Desativar" : "Reativar")}
              data-testid={`alternar-${p.codigo}`}
            >
              {p.ativo ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-error-fg hover:text-error-fg"
              onClick={() => setConfirmandoExclusao(true)}
              aria-label={t("Excluir")}
              title={t("Excluir")}
              data-testid={`excluir-${p.codigo}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : null}

        {/* Excluir apaga a linha e as fotos, sem volta — por isso pergunta antes. */}
        <AlertDialog open={confirmandoExclusao} onOpenChange={setConfirmandoExclusao}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("Excluir")} &ldquo;{p.nome}&rdquo;?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  "O produto e as fotos dele são apagados de vez, e não dá para desfazer. Se só quer tirar das ofertas da IA, use Desativar.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
              <AlertDialogAction onClick={aoExcluir} data-testid={`confirmar-excluir-${p.codigo}`}>
                {t("Excluir")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </li>
  );
}

/** Qual variação vira bolinha: a primeira de cor, senão a primeira com foto por opção. */
function indiceDasBolinhas(variacoes: Variacao[]): number {
  const deCor = variacoes.findIndex(ehVariacaoDeCor);
  if (deCor >= 0) return deCor;
  return variacoes.findIndex((v) => v.fotos && Object.keys(v.fotos).length > 0);
}

function seloDoEstoque(p: Produto, qtd: number): string {
  if (!p.controla_estoque) return "bg-background/90 text-muted-foreground";
  if (qtd === 0) return "bg-error-bg text-error-fg";
  if (qtd <= POUCO_ESTOQUE) return "bg-warning-bg text-warning-fg";
  return "bg-success-bg text-success-fg";
}
