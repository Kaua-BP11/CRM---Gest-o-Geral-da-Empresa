import { describe, expect, it } from "vitest";

import {
  acrescentarOpcoes,
  comQuantidadeDasVariantes,
  combinacoes,
  corDaOpcao,
  estoqueAlinhado,
  estoqueParaRascunho,
  estoqueParaResumo,
  lerVariacoes,
  linhasParaVariacoes,
  mesmasVariacoes,
  quantidadeDaOpcao,
  rascunhoParaEstoque,
  variacoesParaLinhas,
  variacoesParaResumo,
  variacoesSchema,
  comFotosDasCores,
  disponiveisParaResumo,
  fotosDaVariacao,
  fotosParaRascunho,
  fotosParaResumo,
  juntarLinhasDoEditor,
  separarLinhasDoEditor,
  type LinhaDeVariacao,
  type Variacao,
} from "./variacoes";

const t = (s: string) => s;

/** Uma linha do formulário a partir de nomes, sem cor nem foto. */
const linha = (nome: string, ...opcoes: string[]): LinhaDeVariacao => ({
  nome,
  opcoes: opcoes.map((o) => ({ nome: o, cor: "", foto: "" })),
});

describe("acrescentarOpcoes — a etiqueta digitada", () => {
  it("aceita várias de uma vez e não repete a que já existe", () => {
    const r = acrescentarOpcoes(linha("Tamanho", "P").opcoes, " M ,p, G;");
    expect(r.map((o) => o.nome)).toEqual(["P", "M", "G"]);
  });
});

describe("linhasParaVariacoes — o formulário vira a lista que a rota grava", () => {
  it("tira os espaços e ignora a opção vazia", () => {
    const r = linhasParaVariacoes([linha(" Modelo ", "2024 ", "", "2025")], t);
    expect(r).toEqual({ variacoes: [{ nome: "Modelo", opcoes: ["2024", "2025"] }] });
  });

  it("ignora a linha toda em branco", () => {
    expect(linhasParaVariacoes([linha("  ")], t)).toEqual({ variacoes: [] });
  });

  it("recusa opções sem nome, com motivo; nome sem opções é ignorado (Cores vazio no editor simples)", () => {
    expect(linhasParaVariacoes([linha("", "P", "M")], t)).toHaveProperty("erro");
    expect(linhasParaVariacoes([linha("Tamanho"), linha("Cor", "Preta")], t)).toEqual({
      variacoes: [{ nome: "Cor", opcoes: ["Preta"] }],
    });
  });

  it("recusa nome repetido, sem diferenciar maiúscula", () => {
    expect(linhasParaVariacoes([linha("Cor", "azul"), linha("cor", "preta")], t)).toHaveProperty("erro");
  });

  it("recusa opção repetida no mesmo nome", () => {
    expect(linhasParaVariacoes([linha("Cor", "Azul", "azul")], t)).toHaveProperty("erro");
  });

  it("guarda a cor e a foto de cada opção, só as preenchidas", () => {
    const r = linhasParaVariacoes(
      [
        {
          nome: "Cor",
          opcoes: [
            { nome: "Preta", cor: "#111111", foto: "org/p/a.jpg" },
            { nome: "Vermelha", cor: "", foto: "" },
          ],
        },
      ],
      t,
    );
    expect(r).toEqual({
      variacoes: [
        { nome: "Cor", opcoes: ["Preta", "Vermelha"], cores: { Preta: "#111111" }, fotos: { Preta: "org/p/a.jpg" } },
      ],
    });
  });

  it("lista vazia é válida — é como o produto nasce", () => {
    expect(linhasParaVariacoes([], t)).toEqual({ variacoes: [] });
  });
});

describe("ida e volta entre banco e formulário", () => {
  it("o que sai do banco volta igual depois de passar pelo formulário", () => {
    const banco = [
      { nome: "Modelo", opcoes: ["2024", "2025"] },
      { nome: "Cor", opcoes: ["azul", "preta"], cores: { azul: "#1e63d6" }, fotos: { preta: "x/y.png" } },
    ];
    const r = linhasParaVariacoes(variacoesParaLinhas(banco), t);
    expect("variacoes" in r && mesmasVariacoes(r.variacoes, banco)).toBe(true);
  });
});

describe("lerVariacoes — linha estranha no banco não derruba a tela", () => {
  it("formato inválido vira lista vazia", () => {
    expect(lerVariacoes(null)).toEqual([]);
    expect(lerVariacoes({ nome: "Cor" })).toEqual([]);
    expect(lerVariacoes([{ nome: "Cor", opcoes: "azul" }])).toEqual([]);
  });

  it("formato antigo (sem cor nem foto) passa igual", () => {
    expect(lerVariacoes([{ nome: "Cor", opcoes: ["azul"] }])).toEqual([{ nome: "Cor", opcoes: ["azul"] }]);
  });

  it("cor de opção que não existe mais some", () => {
    expect(lerVariacoes([{ nome: "Cor", opcoes: ["azul"], cores: { verde: "#00ff00" } }])).toEqual([
      { nome: "Cor", opcoes: ["azul"] },
    ]);
  });
});

describe("tetos", () => {
  it("recusa mais de 10 variações", () => {
    const muitas = Array.from({ length: 11 }, (_, i) => ({ nome: `V${i}`, opcoes: ["a"] }));
    expect(variacoesSchema.safeParse(muitas).success).toBe(false);
  });

  it("recusa combinações demais", () => {
    const trinta = Array.from({ length: 30 }, (_, i) => `o${i}`);
    expect(linhasParaVariacoes([linha("A", ...trinta), linha("B", ...trinta)], t)).toHaveProperty("erro");
  });
});

describe("estoque por combinação — 5 garrafas: 2 pretas e 3 vermelhas", () => {
  const cor = [{ nome: "Cor", opcoes: ["preta", "vermelha"] }];

  it("a quantidade do produto é a soma das combinações", () => {
    const estoque = rascunhoParaEstoque(cor, { preta: "2", vermelha: "3" });
    expect(estoque).toEqual([
      { opcoes: ["preta"], quantidade: 2 },
      { opcoes: ["vermelha"], quantidade: 3 },
    ]);
    expect(comQuantidadeDasVariantes({ quantidade: 0, estoque_variantes: estoque }).quantidade).toBe(5);
  });

  it("sem estoque por combinação, a quantidade digitada fica", () => {
    expect(comQuantidadeDasVariantes({ quantidade: 7, estoque_variantes: [] }).quantidade).toBe(7);
  });

  it("Cor × Tamanho: a opção soma os tamanhos", () => {
    const tenis = [
      { nome: "Cor", opcoes: ["preto", "branco"] },
      { nome: "Tamanho", opcoes: ["39", "40"] },
    ];
    expect(combinacoes(tenis)).toHaveLength(4);
    const estoque = rascunhoParaEstoque(tenis, { "preto / 39": "1", "preto / 40": "2", "branco / 40": "4" });
    expect(quantidadeDaOpcao(tenis, estoque, 0, "preto")).toBe(3);
    expect(quantidadeDaOpcao(tenis, estoque, 0, "branco")).toBe(4);
    expect(quantidadeDaOpcao(tenis, estoque, 1, "40")).toBe(6);
  });

  it("opção apagada sai do estoque; opção nova nasce com 0", () => {
    const antes = rascunhoParaEstoque(cor, { preta: "2", vermelha: "3" });
    const depois = [{ nome: "Cor", opcoes: ["preta", "azul"] }];
    expect(estoqueAlinhado(depois, antes)).toEqual([
      { opcoes: ["preta"], quantidade: 2 },
      { opcoes: ["azul"], quantidade: 0 },
    ]);
    expect(estoqueParaRascunho(depois, antes)).toEqual({ preta: "2", azul: "0" });
  });

  it("o agente lê o estoque de cada opção", () => {
    const estoque = rascunhoParaEstoque(cor, { preta: "2", vermelha: "0" });
    expect(estoqueParaResumo(cor, estoque)).toBe("preta: 2 · vermelha: 0");
    expect(estoqueParaResumo(cor, [])).toBe("");
  });
});

describe("cor da bolinha", () => {
  it("a escolhida vence; sem escolha, o nome sugere", () => {
    const v = { nome: "Cor", opcoes: ["Preta", "Azul", "Furta-cor"], cores: { Azul: "#0000ff" } };
    expect(corDaOpcao(v, "Azul")).toBe("#0000ff");
    expect(corDaOpcao(v, "Preta")).toBe("#111111");
    expect(corDaOpcao(v, "Furta-cor")).toBeNull();
  });
});

describe("variacoesParaResumo — a linha que o agente e a lista leem", () => {
  it("junta nome e opções", () => {
    expect(
      variacoesParaResumo([
        { nome: "Modelo", opcoes: ["2024", "2025"] },
        { nome: "Cor", opcoes: ["azul"] },
      ]),
    ).toBe("Modelo: 2024, 2025 · Cor: azul");
  });
});

describe("editor simples — Tamanhos e Cores", () => {
  it("acha Cor e Tamanho pelo nome, cria os que faltam e guarda Cor antes de Tamanho", () => {
    const partes = separarLinhasDoEditor([linha("tamanhos", "P"), linha("Modelo", "2024")]);
    expect(partes.cores).toEqual({ nome: "Cor", opcoes: [] });
    expect(partes.tamanhos.opcoes.map((o) => o.nome)).toEqual(["P"]);
    expect(partes.outras.map((l) => l.nome)).toEqual(["Modelo"]);
    const juntas = juntarLinhasDoEditor({ ...partes, cores: linha("Cor", "Preta") });
    expect(linhasParaVariacoes(juntas, t)).toEqual({
      variacoes: [
        { nome: "Cor", opcoes: ["Preta"] },
        { nome: "Tamanho", opcoes: ["P"] },
        { nome: "Modelo", opcoes: ["2024"] },
      ],
    });
  });
});

describe("foto por combinação de cor e tamanho", () => {
  const roupa: Variacao[] = [
    { nome: "Cor", opcoes: ["Preta", "Rosé"] },
    { nome: "Tamanho", opcoes: ["P", "M"] },
  ];

  it("a foto escolhida vai na combinação e volta para a tela", () => {
    const estoque = rascunhoParaEstoque(roupa, { "preta / m": "2" }, { "preta / m": "f1.jpg", "rosé / p": "f2.jpg" });
    expect(estoque).toEqual([
      { opcoes: ["Preta", "P"], quantidade: 0 },
      { opcoes: ["Preta", "M"], quantidade: 2, foto: "f1.jpg" },
      { opcoes: ["Rosé", "P"], quantidade: 0, foto: "f2.jpg" },
      { opcoes: ["Rosé", "M"], quantidade: 0 },
    ]);
    expect(fotosParaRascunho(roupa, estoque)).toEqual({ "preta / m": "f1.jpg", "rosé / p": "f2.jpg" });
  });

  it("a foto sobrevive quando outra opção é acrescentada", () => {
    const estoque = rascunhoParaEstoque(roupa, {}, { "preta / m": "f1.jpg" });
    const mais: Variacao[] = [roupa[0]!, { nome: "Tamanho", opcoes: ["P", "M", "G"] }];
    expect(estoqueAlinhado(mais, estoque).find((e) => e.opcoes.join() === "Preta,M")?.foto).toBe("f1.jpg");
  });

  it("produto antigo com foto por cor: a combinação herda a foto da cor", () => {
    const antigo: Variacao[] = [{ nome: "Cor", opcoes: ["Branco", "Rosé"], fotos: { Branco: "b.jpg" } }];
    const estoque = [
      { opcoes: ["Branco"], quantidade: 1 },
      { opcoes: ["Rosé"], quantidade: 1 },
    ];
    expect(fotosParaRascunho(antigo, estoque)).toEqual({ branco: "b.jpg" });
    expect(fotosDaVariacao(antigo, estoque, "branco")).toEqual(["b.jpg"]);
  });

  it("a cor do cartão passa a ter a foto da primeira combinação dela", () => {
    const estoque = rascunhoParaEstoque(roupa, {}, { "rosé / m": "r.jpg" });
    expect(comFotosDasCores(roupa, estoque)).toEqual([
      { nome: "Cor", opcoes: ["Preta", "Rosé"], fotos: { Rosé: "r.jpg" } },
      roupa[1],
    ]);
  });

  it("o agente pede a variação do jeito que o cliente falou", () => {
    const estoque = rascunhoParaEstoque(roupa, {}, { "preta / p": "p.jpg", "preta / m": "m.jpg", "rosé / m": "r.jpg" });
    expect(fotosDaVariacao(roupa, estoque, "Preta / M")).toEqual(["m.jpg"]);
    expect(fotosDaVariacao(roupa, estoque, "M / preta")).toEqual(["m.jpg"]);
    expect(fotosDaVariacao(roupa, estoque, "preta M")).toEqual(["m.jpg"]);
    expect(fotosDaVariacao(roupa, estoque, "Preta")).toEqual(["p.jpg", "m.jpg"]);
    expect(fotosDaVariacao(roupa, estoque, "Azul")).toEqual([]);
    expect(fotosParaResumo(roupa, estoque)).toBe("Preta / P · Preta / M · Rosé / M");
  });

  it("variações disponíveis: só as que têm quantidade", () => {
    const estoque = rascunhoParaEstoque(roupa, { "preta / m": "2", "rosé / p": "1" });
    expect(disponiveisParaResumo(roupa, estoque)).toBe("Preta / M (2) · Rosé / P (1)");
  });
});
