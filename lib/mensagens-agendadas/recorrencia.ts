/**
 * QUANDO A MENSAGEM AGENDADA SAI — regra pura, sem banco.
 *
 * O usuário escolhe data e hora NO FUSO DELE ("toda segunda às 9h"). O banco
 * guarda instantes UTC; a conversão mora aqui, com `Intl`, para que o horário
 * de verão (onde houver) e a troca de fuso não desloquem a hora escolhida.
 *
 * Repetições:
 *   - `nenhuma`: uma rodada só, na data/hora escolhida.
 *   - `diaria`:  todo dia, na hora escolhida.
 *   - `semanal`: nos dias da semana marcados (0 = domingo … 6 = sábado).
 *   - `mensal`:  todo mês, no mesmo dia do primeiro envio; mês sem esse dia
 *                (31 em abril) usa o último dia do mês.
 */

export const REPETICOES = ["nenhuma", "diaria", "semanal", "mensal"] as const;
export type Repeticao = (typeof REPETICOES)[number];

export interface RegraDeRepeticao {
  repeticao: Repeticao;
  /** 0 = domingo … 6 = sábado. Só vale em `semanal`. */
  dias_semana: readonly number[];
  /** "HH:MM", no fuso abaixo. */
  hora: string;
  /** Fuso IANA ("America/Sao_Paulo"). */
  fuso: string;
  /** O primeiro envio (UTC) — dá o dia do mês da repetição mensal. */
  primeiro_envio_em: Date;
}

interface PartesLocais {
  ano: number;
  mes: number; // 1–12
  dia: number;
  diaSemana: number; // 0 = domingo
}

const formatadores = new Map<string, Intl.DateTimeFormat>();

function formatador(fuso: string): Intl.DateTimeFormat {
  let f = formatadores.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: fuso,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatadores.set(fuso, f);
  }
  return f;
}

/** `true` quando o `Intl` deste runtime conhece o fuso. */
export function fusoValido(fuso: string): boolean {
  try {
    formatador(fuso);
    return true;
  } catch {
    return false;
  }
}

interface Campos {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function camposNoFuso(instante: Date, fuso: string): Campos {
  const c: Campos = { year: 0, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
  for (const p of formatador(fuso).formatToParts(instante)) {
    if (p.type in c) c[p.type as keyof Campos] = Number(p.value);
  }
  return c;
}

/** Quanto o fuso está à frente do UTC, em ms, naquele instante. */
function deslocamento(instante: Date, fuso: string): number {
  const c = camposNoFuso(instante, fuso);
  const comoUtc = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second);
  return comoUtc - Math.floor(instante.getTime() / 1000) * 1000;
}

export function partesNoFuso(instante: Date, fuso: string): PartesLocais {
  const c = camposNoFuso(instante, fuso);
  return {
    ano: c.year,
    mes: c.month,
    dia: c.day,
    diaSemana: new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay(),
  };
}

/** O instante UTC de "dia/mês/ano às HH:MM" no fuso dado. */
export function instanteLocal(ano: number, mes: number, dia: number, hora: string, fuso: string): Date {
  const [hh = 0, mm = 0] = hora.split(":").map(Number);
  const ingenuo = Date.UTC(ano, mes - 1, dia, hh, mm);
  const d1 = deslocamento(new Date(ingenuo), fuso);
  let t = ingenuo - d1;
  // Perto da troca de horário o deslocamento do palpite difere do real.
  const d2 = deslocamento(new Date(t), fuso);
  if (d2 !== d1) t = ingenuo - d2;
  return new Date(t);
}

/** "YYYY-MM-DD" + "HH:MM" no fuso → instante UTC. */
export function instanteDaData(data: string, hora: string, fuso: string): Date {
  const [ano = 1970, mes = 1, dia = 1] = data.split("-").map(Number);
  return instanteLocal(ano, mes, dia, hora, fuso);
}

function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

/**
 * A próxima rodada ESTRITAMENTE depois de `depoisDe`, ou `null` quando não há
 * mais (envio único já passado).
 */
export function proximaRodada(regra: RegraDeRepeticao, depoisDe: Date): Date | null {
  if (regra.repeticao === "nenhuma") {
    return regra.primeiro_envio_em > depoisDe ? regra.primeiro_envio_em : null;
  }
  // Nunca antes do primeiro envio escolhido.
  if (regra.primeiro_envio_em > depoisDe) {
    const p = partesNoFuso(regra.primeiro_envio_em, regra.fuso);
    if (regra.repeticao !== "semanal" || regra.dias_semana.includes(p.diaSemana)) {
      return regra.primeiro_envio_em;
    }
  }
  const base = regra.primeiro_envio_em > depoisDe ? regra.primeiro_envio_em : depoisDe;
  const inicio = partesNoFuso(base, regra.fuso);
  const diaDoMes = partesNoFuso(regra.primeiro_envio_em, regra.fuso).dia;

  for (let i = 0; i <= 400; i += 1) {
    const d = new Date(Date.UTC(inicio.ano, inicio.mes - 1, inicio.dia + i));
    const ano = d.getUTCFullYear();
    const mes = d.getUTCMonth() + 1;
    const dia = d.getUTCDate();
    const diaSemana = d.getUTCDay();

    if (regra.repeticao === "semanal" && !regra.dias_semana.includes(diaSemana)) continue;
    if (regra.repeticao === "mensal" && dia !== Math.min(diaDoMes, diasNoMes(ano, mes))) continue;

    const candidato = instanteLocal(ano, mes, dia, regra.hora, regra.fuso);
    if (candidato > depoisDe && candidato >= regra.primeiro_envio_em) return candidato;
  }
  return null;
}
