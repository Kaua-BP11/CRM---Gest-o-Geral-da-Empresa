import { describe, expect, it } from "vitest";

import { LIMITE_DA_LEGENDA, legendaDoProduto, personalizar } from "./legenda";
import { escalonar, partesDoEnvio } from "./rodada";

const ORG = "11111111-1111-4111-8111-111111111111";
const PROD = "22222222-2222-4222-8222-222222222222";
const FOTO_A = "44444444-4444-4444-8444-444444444444.jpg";
const FOTO_B = "55555555-5555-4555-8555-555555555555.jpg";

const base = {
  nome: "Jaqueta corta-vento",
  descricao: "Leve e impermeável.",
  preco_cents: 18990,
  moeda: "BRL",
  variacoes: [
    { nome: "Cor", opcoes: ["preta", "azul"] },
    { nome: "Tamanho", opcoes: ["P", "M", "G"] },
  ],
  link_pagamento: "https://pag.example/abc",
};

describe("legendaDoProduto", () => {
  it("monta nome, descrição, preço, variações e link", () => {
    const l = legendaDoProduto(base);
    expect(l.split("\n")[0]).toBe("*Jaqueta corta-vento*");
    expect(l).toContain("Leve e impermeável.");
    expect(l).toMatch(/💰 R\$\s?189,90/);
    expect(l).toContain("Cor: preta, azul");
    expect(l).toContain("Tamanho: P, M, G");
    expect(l).toContain("🛒 Comprar: https://pag.example/abc");
  });

  it("sem link e sem variações, só o essencial", () => {
    const l = legendaDoProduto({ ...base, variacoes: null, link_pagamento: null, descricao: null });
    expect(l.split("\n")).toHaveLength(2);
  });

  it("descrição enorme encolhe e a legenda cabe no teto do WhatsApp", () => {
    const l = legendaDoProduto({ ...base, descricao: "x".repeat(5000) });
    expect(l.length).toBeLessThanOrEqual(LIMITE_DA_LEGENDA);
    expect(l).toContain("🛒 Comprar:");
  });
});

describe("personalizar", () => {
  it("troca {nome} pelo primeiro nome", () => {
    expect(personalizar("Oi {nome}, tudo bem?", "Beatriz Machado")).toBe("Oi Beatriz, tudo bem?");
  });
  it("sem nome (grupo), o marcador some sem deixar vírgula solta", () => {
    expect(personalizar("Oi {nome}, tudo bem?", null)).toBe("Oi, tudo bem?");
    expect(personalizar("Bom dia, {nome}!", null)).toBe("Bom dia!");
  });
});

describe("partesDoEnvio", () => {
  it("texto primeiro, depois um produto por mensagem com a 1ª foto", () => {
    const partes = partesDoEnvio("Promoção!", [{ ...base, id: PROD, fotos: [`${ORG}/${PROD}/${FOTO_A}`, `${ORG}/${PROD}/${FOTO_B}`] }], ORG);
    expect(partes).toHaveLength(2);
    expect(partes[0]).toEqual({ tipo: "texto", texto: "Promoção!" });
    expect(partes[1]).toMatchObject({ tipo: "foto", caminho: `${ORG}/${PROD}/${FOTO_A}` });
  });
  it("foto de outra organização nunca sai; o produto vira texto", () => {
    const outra = "33333333-3333-4333-8333-333333333333";
    const partes = partesDoEnvio(null, [{ ...base, id: PROD, fotos: [`${outra}/${PROD}/${FOTO_A}`] }], ORG);
    expect(partes).toEqual([{ tipo: "texto", texto: legendaDoProduto(base) }]);
  });
});

describe("escalonar", () => {
  it("o primeiro sai na hora e cada seguinte espera 20–60 s", () => {
    const inicio = new Date("2026-11-16T12:00:00Z");
    const h = escalonar(inicio, 4);
    expect(h[0].getTime()).toBe(inicio.getTime());
    for (let i = 1; i < h.length; i += 1) {
      const gap = (h[i].getTime() - h[i - 1].getTime()) / 1000;
      expect(gap).toBeGreaterThanOrEqual(20);
      expect(gap).toBeLessThanOrEqual(60);
    }
  });
});
