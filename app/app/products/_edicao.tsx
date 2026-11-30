"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  corpoDaCriacao,
  corpoDaEdicao,
  LINK_CONDICIONAL_VAZIO,
  RASCUNHO_VAZIO,
  rascunhoDaEdicao,
  sincronizadoDeOrigem,
  type RascunhoDaEdicao,
} from "@/lib/catalogo/edicao-do-produto";
import type { LinkCondicional, Produto } from "@/lib/schemas/produtos";

import { FotosDoProduto } from "./_fotos";
import { EditorDeCombinacoes, EditorDeVariacoes } from "./_variacoes";

/**
 * O PAINEL DO PRODUTO — criar e editar no mesmo lugar, numa gaveta lateral.
 *
 * Seções na ordem em que o lojista pensa: o que é, quanto custa, fotos,
 * variações (cor, tamanho) e estoque — que, com variações, é por combinação.
 *
 * As réguas moram em `lib/catalogo/edicao-do-produto.ts` (teste sem DOM): a
 * edição grava só o que mudou, e `origem` externa abre tudo somente leitura
 * com o aviso de que o lugar de editar é a origem — a próxima sincronização
 * sobrescreveria. Fotos seguem livres: a integração não mexe nelas.
 *
 * Depois de criar, o painel continua aberto já no produto novo: as fotos só
 * entram com o produto salvo, e é o próximo passo natural.
 */
export function PainelDoProduto({
  produto,
  aberto,
  categorias,
  urlsDasFotos,
  aoFechar,
  aoCriar,
}: {
  /** `null` = "Novo produto". */
  produto: Produto | null;
  aberto: boolean;
  /** As categorias que a loja já usa — sugestão para não nascer "Camisa" e "Camisas". */
  categorias: string[];
  urlsDasFotos: Record<string, string>;
  aoFechar: () => void;
  aoCriar: (criado: Produto) => void;
}) {
  const t = useT();

  return (
    <Sheet open={aberto} onOpenChange={(v) => (v ? null : aoFechar())}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle>{produto ? produto.nome : t("Novo produto")}</SheetTitle>
          <SheetDescription>
            {produto ? `${t("Código")} ${produto.codigo}` : t("Cadastre o produto; as fotos entram logo depois.")}
          </SheetDescription>
        </SheetHeader>
        {aberto ? (
          // `key` porque o painel é o MESMO ao trocar de produto: sem ela o
          // React reaproveitaria o rascunho do produto anterior.
          <Formulario
            key={produto?.id ?? "novo"}
            produto={produto}
            categorias={categorias}
            urlsDasFotos={urlsDasFotos}
            aoFechar={aoFechar}
            aoCriar={aoCriar}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Secao({ titulo, dica, children }: { titulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <section className="border-b px-6 py-5">
      <h3 className="text-sm font-semibold">{titulo}</h3>
      {dica ? <p className="mt-0.5 text-xs text-muted-foreground">{dica}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const CAMPO = "mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-60";

function Formulario({
  produto,
  categorias,
  urlsDasFotos,
  aoFechar,
  aoCriar,
}: {
  produto: Produto | null;
  categorias: string[];
  urlsDasFotos: Record<string, string>;
  aoFechar: () => void;
  aoCriar: (criado: Produto) => void;
}) {
  const t = useT();
  const router = useRouter();
  const novo = produto === null;
  const [rascunho, setRascunho] = React.useState<RascunhoDaEdicao>(() =>
    produto ? rascunhoDaEdicao(produto) : RASCUNHO_VAZIO,
  );
  const [salvando, setSalvando] = React.useState(false);

  const somenteLeitura = produto ? sincronizadoDeOrigem(produto.origem) : false;
  const desabilitado = somenteLeitura || salvando;
  // O prefixo dos testids: o "Novo produto" e o "Editar" sempre tiveram os seus.
  const p = novo ? "produto" : "edicao";
  const mudar = (parcial: Partial<RascunhoDaEdicao>) => setRascunho((r) => ({ ...r, ...parcial }));
  const temVariacoes = rascunho.variacoes.some((l) => l.nome.trim() !== "" && l.opcoes.length > 0);

  async function salvar() {
    const { corpo, erro } = produto ? corpoDaEdicao(rascunho, produto, t) : corpoDaCriacao(rascunho, t);
    if (erro) {
      toast.error(erro);
      return;
    }
    if (Object.keys(corpo).length === 0) {
      toast.error(t("Nada para alterar."));
      return;
    }
    setSalvando(true);
    try {
      if (produto) {
        await apiClient.patch(`/api/v1/products/${produto.id}`, corpo);
        toast.success(t("Produto atualizado"));
        aoFechar();
      } else {
        const resposta = await apiClient.post<{ data?: Produto } | null>("/api/v1/products", corpo);
        toast.success(t("Produto cadastrado"));
        if (resposta?.data?.id) aoCriar(resposta.data);
        else aoFechar();
      }
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={novo ? "form-produto" : `edicao-${produto.codigo}`}>
      <div className="flex-1">
        {somenteLeitura && produto ? (
          <p
            className="mx-6 mt-4 rounded-md border border-warning bg-warning-bg p-3 text-sm text-warning-fg"
            data-testid="aviso-sincronizado"
          >
            {t("Sincronizado de")} {produto.origem}.{" "}
            {t("Edite na origem: o que você mudar aqui é sobrescrito na próxima sincronização.")}
          </p>
        ) : null}

        <Secao titulo={t("Informações")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t("Nome")}
              <input
                value={rascunho.nome}
                onChange={(e) => mudar({ nome: e.target.value })}
                className={CAMPO}
                disabled={desabilitado}
                data-testid={`${p}-nome`}
              />
            </label>
            <label className="text-sm">
              {t("Código")}
              <input
                value={rascunho.codigo}
                onChange={(e) => mudar({ codigo: e.target.value })}
                className={CAMPO}
                disabled={desabilitado}
                data-testid={`${p}-codigo`}
              />
            </label>
            <label className="text-sm">
              {t("Marca")}
              <input
                value={rascunho.marca}
                onChange={(e) => mudar({ marca: e.target.value })}
                className={CAMPO}
                disabled={desabilitado}
                data-testid={`${p}-marca`}
              />
            </label>
            <label className="text-sm">
              {t("Categoria")}
              <input
                value={rascunho.categoria}
                onChange={(e) => mudar({ categoria: e.target.value })}
                className={CAMPO}
                disabled={desabilitado}
                list={`categorias-${produto?.id ?? "novo"}`}
                data-testid={`${p}-categoria`}
              />
              <datalist id={`categorias-${produto?.id ?? "novo"}`}>
                {categorias.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="text-sm sm:col-span-2">
              {t("Descrição")}
              <textarea
                value={rascunho.descricao}
                onChange={(e) => mudar({ descricao: e.target.value })}
                rows={3}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60"
                disabled={desabilitado}
                data-testid={`${p}-descricao`}
              />
            </label>
          </div>
        </Secao>

        <Secao titulo={t("Preço")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t("Preço de venda")}
              <input
                value={rascunho.preco}
                onChange={(e) => mudar({ preco: e.target.value })}
                placeholder="5.499,00"
                className={CAMPO}
                disabled={desabilitado}
                data-testid={`${p}-preco`}
              />
            </label>
            <label className="text-sm">
              {t("Custo")} <span className="text-muted-foreground">{t("(opcional)")}</span>
              <input
                value={rascunho.custo}
                onChange={(e) => mudar({ custo: e.target.value })}
                placeholder="4.100,00"
                className={CAMPO}
                disabled={desabilitado}
                data-testid={`${p}-custo`}
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                {t("Serve para o atendente saber até onde pode negociar. Não aparece para o cliente.")}
              </span>
            </label>
          </div>
        </Secao>

        <Secao
          titulo={t("Link de pagamento")}
          dica={t(
            "Gere o link no seu meio de pagamento (Mercado Pago, Asaas…) e cole aqui. O atendente de IA envia este link a quem quer comprar este produto.",
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={rascunho.link_pagamento}
              onChange={(e) => mudar({ link_pagamento: e.target.value })}
              placeholder="https://"
              inputMode="url"
              className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm disabled:opacity-60"
              disabled={desabilitado}
              data-testid={`${p}-link-pagamento`}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rascunho.link_pagamento.trim() === ""}
              onClick={() => {
                void navigator.clipboard
                  .writeText(rascunho.link_pagamento.trim())
                  .then(() => toast.success(t("Link copiado")))
                  .catch(() => toast.error(t("Não foi possível copiar.")));
              }}
              data-testid={`${p}-copiar-link`}
            >
              {t("Copiar")}
            </Button>
            {/^https:\/\/\S+$/i.test(rascunho.link_pagamento.trim()) ? (
              <Button type="button" variant="outline" size="sm" asChild>
                <a href={rascunho.link_pagamento.trim()} target="_blank" rel="noopener noreferrer">
                  {t("Abrir")}
                </a>
              </Button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Confirme o pagamento sempre no seu meio de pagamento — nunca por comprovante enviado pelo cliente.")}
          </p>
        </Secao>

        <Secao
          titulo={t("Links condicionais")}
          dica={t(
            "Links extras que o atendente de IA envia NO LUGAR do link principal quando a condição acontece (ex.: cidade sem frete grátis). Com links condicionais, a IA confirma antes o que a condição precisa (ex.: a cidade) e manda um link só.",
          )}
        >
          <LinksCondicionais
            links={rascunho.links_condicionais}
            onChange={(links_condicionais) => mudar({ links_condicionais })}
            desabilitado={desabilitado}
            prefixo={p}
          />
        </Secao>

        {produto ? (
          <Secao titulo={t("Fotos")}>
            <FotosDoProduto produto={produto} urls={urlsDasFotos} />
          </Secao>
        ) : null}

        <Secao
          titulo={t("Variações")}
          dica={t("Quais tamanhos e cores o produto tem. Logo abaixo, a quantidade e a foto de cada combinação.")}
        >
          <EditorDeVariacoes
            linhas={rascunho.variacoes}
            aoMudar={(variacoes) => mudar({ variacoes })}
            desabilitado={desabilitado}
            testid={`${p}-variacoes`}
          />
        </Secao>

        <Secao titulo={temVariacoes ? t("Quantidade e foto de cada variação") : t("Estoque")}>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={rascunho.controla_estoque}
              onChange={(e) => mudar({ controla_estoque: e.target.checked })}
              disabled={desabilitado}
              data-testid={`${p}-controla-estoque`}
            />
            {t("Controlar estoque deste produto")}
          </label>
          {!rascunho.controla_estoque ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {t(
                "Sem controle de estoque, este produto sempre aparece como disponível para o atendente — é o certo para item sob encomenda ou fracionado.",
              )}
            </p>
          ) : temVariacoes ? null : (
            <label className="mt-3 block text-sm">
              {t("Quantidade")}
              <input
                value={rascunho.quantidade}
                onChange={(e) => mudar({ quantidade: e.target.value })}
                inputMode="numeric"
                className="mt-1 h-9 w-32 rounded-md border bg-background px-3 text-sm"
                disabled={desabilitado}
                data-testid={`${p}-quantidade`}
              />
            </label>
          )}
          {temVariacoes ? (
            <div className="mt-3">
              <EditorDeCombinacoes
                linhas={rascunho.variacoes}
                estoque={rascunho.estoque}
                fotosEscolhidas={rascunho.fotos_variacoes}
                aoMudarEstoque={(estoque) => mudar({ estoque })}
                aoMudarFotos={(fotos_variacoes) => mudar({ fotos_variacoes })}
                controlaEstoque={rascunho.controla_estoque}
                fotos={produto?.fotos ?? []}
                urlsDasFotos={urlsDasFotos}
                desabilitado={desabilitado}
                testid={`${p}-estoque`}
              />
            </div>
          ) : null}
        </Secao>
      </div>

      <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t bg-background px-6 py-3">
        <Button variant="ghost" onClick={aoFechar} data-testid="fechar-edicao">
          {t("Cancelar")}
        </Button>
        {somenteLeitura ? null : (
          <Button
            onClick={() => void salvar()}
            disabled={salvando}
            data-testid={novo ? "salvar-produto" : "salvar-edicao"}
          >
            {t(salvando ? "Salvando…" : novo ? "Salvar produto" : "Salvar alterações")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A lista editável de links condicionais (0582): nome, link e quando enviar. */
function LinksCondicionais({
  links,
  onChange,
  desabilitado,
  prefixo,
}: {
  links: LinkCondicional[];
  onChange: (links: LinkCondicional[]) => void;
  desabilitado: boolean;
  prefixo: string;
}) {
  const t = useT();
  const mudarLinha = (i: number, parcial: Partial<LinkCondicional>) =>
    onChange(links.map((l, j) => (j === i ? { ...l, ...parcial } : l)));
  const campo = "h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm disabled:opacity-60";

  return (
    <div className="space-y-3">
      {links.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("Nenhum link condicional. A IA envia sempre o link principal.")}
        </p>
      ) : null}
      {links.map((l, i) => (
        <div key={i} className="space-y-2 rounded-md border p-3" data-testid={`${prefixo}-link-condicional-${i}`}>
          <div className="flex items-center gap-2">
            <input
              value={l.nome}
              onChange={(e) => mudarLinha(i, { nome: e.target.value })}
              placeholder={t("Nome (ex.: Com frete)")}
              maxLength={60}
              className={campo}
              disabled={desabilitado}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive"
              disabled={desabilitado}
              onClick={() => onChange(links.filter((_, j) => j !== i))}
            >
              {t("Remover")}
            </Button>
          </div>
          <input
            value={l.link}
            onChange={(e) => mudarLinha(i, { link: e.target.value })}
            placeholder="https://"
            inputMode="url"
            className={campo}
            disabled={desabilitado}
          />
          <div className="space-y-1.5 rounded-md bg-muted/50 p-2">
            <p className="text-xs text-muted-foreground">
              {t("Regra de cidade (o site do catálogo escolhe este link sozinho pelo endereço do comprador)")}
            </p>
            <select
              value={l.fora ? "fora" : "dentro"}
              onChange={(e) =>
                mudarLinha(i, {
                  fora: e.target.value === "fora",
                  ...(l.condicao.startsWith("Cidade de entrega") ? { condicao: "" } : {}),
                })
              }
              className={campo}
              disabled={desabilitado}
              aria-label={t("Quando usar este link")}
            >
              <option value="dentro">{t("Usar quando a cidade FOR uma destas")}</option>
              <option value="fora">{t("Usar quando a cidade NÃO FOR nenhuma destas")}</option>
            </select>
            <input
              value={(l.cidades ?? []).join(",")}
              onChange={(e) =>
                mudarLinha(i, {
                  cidades: e.target.value === "" ? [] : e.target.value.split(","),
                  ...(l.condicao.startsWith("Cidade de entrega") ? { condicao: "" } : {}),
                })
              }
              placeholder={t("Cidades separadas por vírgula (ex.: Cuité, Nova Floresta)")}
              className={campo}
              disabled={desabilitado}
              data-testid={`${prefixo}-link-condicional-${i}-cidades`}
            />
          </div>
          <label className="block text-xs text-muted-foreground">
            {(l.cidades ?? []).some((c) => c.trim() !== "")
              ? t("Quando enviar este link (opcional com cidades; a IA lê este texto)")
              : t("Quando enviar este link (a IA lê este texto)")}
            <textarea
              value={l.condicao}
              onChange={(e) => mudarLinha(i, { condicao: e.target.value })}
              placeholder={t("Ex.: cliente de fora de Cuité-PB (sem frete grátis)")}
              maxLength={300}
              rows={2}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60"
              disabled={desabilitado}
            />
          </label>
        </div>
      ))}
      {links.length < 10 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={desabilitado}
          onClick={() => onChange([...links, { ...LINK_CONDICIONAL_VAZIO }])}
          data-testid={`${prefixo}-adicionar-link-condicional`}
        >
          {t("+ Adicionar link condicional")}
        </Button>
      ) : null}
    </div>
  );
}
