import { describe, expect, it } from "vitest";

import { instanteDaData, proximaRodada, type RegraDeRepeticao } from "./recorrencia";

const SP = "America/Sao_Paulo"; // UTC-3, sem horário de verão desde 2019

function regra(parcial: Partial<RegraDeRepeticao>): RegraDeRepeticao {
  return {
    repeticao: "nenhuma",
    dias_semana: [],
    hora: "09:00",
    fuso: SP,
    primeiro_envio_em: instanteDaData("2026-11-16", "09:00", SP),
    ...parcial,
  };
}

describe("instanteDaData", () => {
  it("converte a hora local de São Paulo para UTC", () => {
    expect(instanteDaData("2026-11-16", "09:00", SP).toISOString()).toBe("2026-11-16T12:00:00.000Z");
  });
  it("respeita horário de verão onde existe (Nova York)", () => {
    expect(instanteDaData("2026-07-01", "09:00", "America/New_York").toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(instanteDaData("2026-12-01", "09:00", "America/New_York").toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });
});

describe("proximaRodada", () => {
  it("envio único: a data escolhida enquanto não passou; depois, nada", () => {
    const r = regra({});
    expect(proximaRodada(r, new Date("2026-11-15T00:00:00Z"))?.toISOString()).toBe("2026-11-16T12:00:00.000Z");
    expect(proximaRodada(r, new Date("2026-11-16T12:00:00Z"))).toBeNull();
  });

  it("diária: o dia seguinte na mesma hora", () => {
    const r = regra({ repeticao: "diaria" });
    expect(proximaRodada(r, new Date("2026-11-16T12:00:00Z"))?.toISOString()).toBe("2026-11-17T12:00:00.000Z");
    // antes do primeiro envio, é o primeiro
    expect(proximaRodada(r, new Date("2026-11-10T00:00:00Z"))?.toISOString()).toBe("2026-11-16T12:00:00.000Z");
  });

  it("semanal: só nos dias marcados (seg=1, qua=3)", () => {
    // 2026-11-16 é segunda-feira
    const r = regra({ repeticao: "semanal", dias_semana: [1, 3] });
    expect(proximaRodada(r, new Date("2026-11-16T12:00:00Z"))?.toISOString()).toBe("2026-11-18T12:00:00.000Z");
    expect(proximaRodada(r, new Date("2026-11-18T12:00:00Z"))?.toISOString()).toBe("2026-11-23T12:00:00.000Z");
  });

  it("semanal: primeiro envio num dia não marcado pula para o próximo marcado", () => {
    const r = regra({ repeticao: "semanal", dias_semana: [5] }); // sexta
    expect(proximaRodada(r, new Date("2026-11-10T00:00:00Z"))?.toISOString()).toBe("2026-11-20T12:00:00.000Z");
  });

  it("mensal: dia 31 cai no último dia dos meses curtos", () => {
    const r = regra({ repeticao: "mensal", primeiro_envio_em: instanteDaData("2027-01-31", "09:00", SP) });
    expect(proximaRodada(r, new Date("2027-01-31T12:00:00Z"))?.toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(proximaRodada(r, new Date("2027-02-28T12:00:00Z"))?.toISOString()).toBe("2027-03-31T12:00:00.000Z");
  });

  it("diária com o servidor parado: a próxima é a de depois de agora, não as perdidas", () => {
    const r = regra({ repeticao: "diaria" });
    expect(proximaRodada(r, new Date("2026-11-20T15:00:00Z"))?.toISOString()).toBe("2026-11-21T12:00:00.000Z");
  });
});
