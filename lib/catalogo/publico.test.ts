import { describe, expect, it } from "vitest";

import {
  casarCategoria,
  caminhoDoCatalogo,
  decidirPagamento,
  escolhasDoLink,
  normalizarCidade,
  textoDoPedido,
  linkDoCatalogo,
  opcoesDePagamento,
  parametroDaVariacao,
  precisaPerguntar,
  slugValido,
} from "./publico";

describe("catálogo público — link", () => {
  it("monta o caminho com e sem categoria", () => {
    expect(caminhoDoCatalogo("minhaloja")).toBe("/catalogo/minhaloja");
    expect(caminhoDoCatalogo("minhaloja", "  ")).toBe("/catalogo/minhaloja");
    expect(caminhoDoCatalogo("minhaloja", "Moda Fitness")).toBe("/catalogo/minhaloja?categoria=Moda%20Fitness");
    expect(caminhoDoCatalogo("minhaloja", "Macacão")).toBe("/catalogo/minhaloja?categoria=Macac%C3%A3o");
    expect(caminhoDoCatalogo("minhaloja", { categoria: "Macacão" })).toBe("/catalogo/minhaloja?categoria=Macac%C3%A3o");
    // produto vence categoria: o link abre só ele
    expect(caminhoDoCatalogo("minhaloja", { produtoId: "abc-1", categoria: "Macacão" })).toBe("/catalogo/minhaloja?produto=abc-1");
    expect(caminhoDoCatalogo("minhaloja", { produtoId: "  " })).toBe("/catalogo/minhaloja");
  });

  it("link de uma variante: produto + opções legíveis na URL", () => {
    expect(caminhoDoCatalogo("minhaloja", { produtoId: "abc-1", escolhas: { Cor: "Preta", Tamanho: "M" } })).toBe(
      "/catalogo/minhaloja?produto=abc-1&cor=Preta&tamanho=M",
    );
    // opção vazia não entra; nome com acento/espaço vira parâmetro simples
    expect(caminhoDoCatalogo("minhaloja", { produtoId: "abc-1", escolhas: { "Cor do Tecido": "Azul Bebê", Tamanho: "" } })).toBe(
      "/catalogo/minhaloja?produto=abc-1&cor-do-tecido=Azul%20Beb%C3%AA",
    );
    // sem produto, escolhas não fazem sentido
    expect(caminhoDoCatalogo("minhaloja", { categoria: "Top", escolhas: { Cor: "Preta" } })).toBe("/catalogo/minhaloja?categoria=Top");
    expect(parametroDaVariacao("Produto")).toBe("v-produto");
  });

  it("lê a variante do link casando com as opções do produto", () => {
    const variacoes = [
      { nome: "Cor", opcoes: [{ nome: "Preta" }, { nome: "Vermelha" }] },
      { nome: "Tamanho", opcoes: ["P", "M", "G"] },
    ];
    expect(escolhasDoLink({ cor: "preta", tamanho: "M" }, variacoes)).toEqual({ Cor: "Preta", Tamanho: "M" });
    // opção que não existe some; o resto vale
    expect(escolhasDoLink({ cor: "Roxa", tamanho: ["g"] }, variacoes)).toEqual({ Tamanho: "G" });
    expect(escolhasDoLink({}, variacoes)).toEqual({});
    // ida e volta
    const caminho = caminhoDoCatalogo("x", { produtoId: "p", escolhas: { Cor: "Vermelha" } });
    const sp = Object.fromEntries(new URLSearchParams(caminho.split("?")[1]));
    expect(escolhasDoLink(sp, variacoes)).toEqual({ Cor: "Vermelha" });
  });

  it("junta o domínio sem barra dupla", () => {
    expect(linkDoCatalogo("https://crm.exemplo.com/", "loja")).toBe("https://crm.exemplo.com/catalogo/loja");
  });

  it("aceita só slug no formato da organização", () => {
    expect(slugValido("minhaloja")).toBe(true);
    expect(slugValido("loja-exemplo")).toBe(true);
    expect(slugValido("../admin")).toBe(false);
    expect(slugValido("Loja")).toBe(false);
    expect(slugValido("-loja")).toBe(false);
    expect(slugValido("")).toBe(false);
  });

  it("casa a categoria sem acento, sem caixa e no plural", () => {
    const daLoja = ["Conjunto", "Macacão", "Moda Fitness"];
    expect(casarCategoria("macacao", daLoja)).toBe("Macacão");
    expect(casarCategoria("CONJUNTOS", daLoja)).toBe("Conjunto");
    expect(casarCategoria("moda fitness", daLoja)).toBe("Moda Fitness");
    expect(casarCategoria("vestido", daLoja)).toBeNull();
    expect(casarCategoria("", daLoja)).toBeNull();
  });
});

describe("catálogo público — link de pagamento", () => {
  const cond = { nome: "Fora", link: "https://pag.exemplo/fora", condicao: "Fora de Cuité (sem frete grátis)" };

  it("sem link nenhum, não oferece nada", () => {
    expect(opcoesDePagamento(null, null)).toEqual([]);
  });

  it("só o principal: uma opção, sem pergunta", () => {
    const o = opcoesDePagamento("https://pag.exemplo/a", []);
    expect(o).toEqual([{ rotulo: "Pagar agora", link: "https://pag.exemplo/a", principal: true }]);
    expect(precisaPerguntar(o)).toBe(false);
  });

  it("com condicional: pergunta, e o principal vira 'nenhuma destas'", () => {
    const o = opcoesDePagamento("https://pag.exemplo/a", [cond]);
    expect(precisaPerguntar(o)).toBe(true);
    expect(o.map((x) => x.rotulo)).toEqual(["Fora de Cuité (sem frete grátis)", "Nenhuma destas situações"]);
    expect(o[0]!.link).toBe("https://pag.exemplo/fora");
  });

  it("descarta condicional malformado e principal que não é https", () => {
    const o = opcoesDePagamento("http://inseguro", [{ nome: "x", link: "javascript:alert(1)", condicao: "y" }, cond]);
    expect(o).toEqual([{ rotulo: cond.condicao, link: cond.link, principal: false }]);
  });
});

describe("catálogo público — o link sai da cidade do endereço", () => {
  const principal = "https://pag.exemplo/normal";
  const gratis = { nome: "Frete grátis", link: "https://pag.exemplo/gratis", condicao: "x", cidades: ["Cuité"] };
  const fora = { nome: "Com frete", link: "https://pag.exemplo/frete", condicao: "x", cidades: ["Cuité-PB"], fora: true };

  it("normaliza acento, caixa e UF", () => {
    expect(normalizarCidade("  CUITÉ - PB ")).toBe("cuite");
    expect(normalizarCidade("Cuité/PB")).toBe("cuite");
    expect(normalizarCidade("São João do Rio do Peixe")).toBe("sao joao do rio do peixe");
  });

  it("cidade da lista ganha o link condicional; outra cidade, o principal", () => {
    expect(decidirPagamento(principal, [gratis], "cuite")).toEqual({
      tipo: "link",
      opcao: { rotulo: "Frete grátis", link: gratis.link, principal: false },
    });
    expect(decidirPagamento(principal, [gratis], "Campina Grande")).toEqual({
      tipo: "link",
      opcao: { rotulo: "Pagar agora", link: principal, principal: true },
    });
  });

  it("regra 'NÃO é nenhuma destas' inverte", () => {
    expect(decidirPagamento(principal, [fora], "Picuí")).toMatchObject({ tipo: "link", opcao: { link: fora.link } });
    expect(decidirPagamento(principal, [fora], "Cuité")).toMatchObject({ tipo: "link", opcao: { link: principal } });
  });

  it("primeira regra que casa vence, na ordem da tela", () => {
    const outro = { ...gratis, nome: "Outro", link: "https://pag.exemplo/outro" };
    expect(decidirPagamento(principal, [gratis, outro], "Cuité")).toMatchObject({ opcao: { link: gratis.link } });
  });

  it("condicional só com texto (sem cidades) continua perguntando", () => {
    const texto = { nome: "Atacado", link: "https://pag.exemplo/atacado", condicao: "Compra de atacado" };
    const d = decidirPagamento(principal, [gratis, texto], "Natal");
    expect(d.tipo).toBe("perguntar");
    expect(d.tipo === "perguntar" && d.opcoes.map((o) => o.rotulo)).toEqual(["Compra de atacado", "Nenhuma destas situações"]);
  });

  it("sem link nenhum: combinar com a loja", () => {
    expect(decidirPagamento(null, [], "Cuité")).toEqual({ tipo: "sem_link" });
  });

  it("sem principal, cidade fora da regra também é sem link", () => {
    expect(decidirPagamento(null, [gratis], "Natal")).toEqual({ tipo: "sem_link" });
  });

  it("o texto para a loja leva produto, escolhas, entrega e pagamento", () => {
    const t = textoDoPedido({
      codigo: "AB12CD34",
      produto: "Corta vento",
      preco: "R$ 74,90",
      quantidade: 2,
      escolhas: { Cor: "Rosé", Tamanho: "M" },
      nome: "Maria Silva",
      telefone: "+5583999999999",
      endereco: "Rua A, 10, Centro, Cuité-PB, CEP 58175-000",
      pagamento: "Frete grátis",
    });
    expect(t).toContain("nº AB12CD34");
    expect(t).toContain("Corta vento (Cor: Rosé · Tamanho: M)");
    expect(t).toContain("Quantidade: 2");
    expect(t).toContain("Cuité-PB");
    expect(t).toContain("Pagamento: Frete grátis");
  });
});
