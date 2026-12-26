// Lembrete por push: "Você treina às 14:00", 15 minutos antes de cada
// reserva. O pg_cron chama esta função a cada 5 minutos (ver
// docs/sql/2026-12-25-lembretes-push.sql), então cada reserva passa por duas
// rodadas dentro da janela: a dos 15 minutos e, se ela falhar ou a reserva
// for feita depois, a dos 10. A marcação em lembretes_enviados, feita antes
// do envio, garante que o aviso sai uma vez só.
//
// A mesma rodada cuida do incentivo "bora treinar": de segunda a sexta às
// 18h, para quem não treinou no dia, não tem treino marcado e deixou o
// incentivo ligado (docs/sql/2026-12-26-incentivo-treino.sql).
//
// Segredos (Edge Functions > Secrets): VAPID_PRIVATE_KEY (JWK em JSON),
// VAPID_SUBJECT e CRON_SECRET. SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY o
// Supabase já fornece.
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildPushHTTPRequest } from "npm:@pushforge/builder@2.0.4";

// <logica>
// A rodada roda alguns segundos depois do minuto cheio: aos 15 min faltam
// 14,9, aos 10 faltam 9,9. Por isso o piso é 9, e não 10.
const JANELA_MIN = 9; // minutos antes do início
const JANELA_MAX = 15;

// O Brasil não tem horário de verão desde 2019: Brasília é sempre UTC-3.
const FUSO = "-03:00";
const TRES_HORAS_MS = 3 * 60 * 60 * 1000;

type Reserva = {
  usuario_id: string;
  data: string; // "2026-12-25"
  hora_inicio: string; // "14:00:00"
  hora_fim: string;
};

function dataEmBrasilia(instante: Date): string {
  return new Date(instante.getTime() - TRES_HORAS_MS).toISOString().slice(0, 10);
}

function reservasNaJanela(reservas: Reserva[], agora: Date): Reserva[] {
  return reservas.filter((r) => {
    const inicio = new Date(`${r.data}T${r.hora_inicio}${FUSO}`);
    const faltamMin = (inicio.getTime() - agora.getTime()) / 60000;
    return faltamMin >= JANELA_MIN && faltamMin <= JANELA_MAX;
  });
}

// Incentivo: de segunda a sexta, às 18h de Brasília
const HORA_DO_INCENTIVO = 18;
// Três rodadas do agendamento, para uma falha não perder o dia
const INCENTIVO_JANELA_MIN = 15;

// Dia da semana (1 = segunda), ou null se agora não é hora de mandar
function diaDoIncentivo(agora: Date): number | null {
  const local = new Date(agora.getTime() - TRES_HORAS_MS);
  const dia = local.getUTCDay();
  return dia >= 1 && dia <= 5 &&
      local.getUTCHours() === HORA_DO_INCENTIVO &&
      local.getUTCMinutes() < INCENTIVO_JANELA_MIN
    ? dia
    : null;
}

function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function segundaDaSemana(data: string): string {
  const dia = new Date(`${data}T00:00:00Z`).getUTCDay();
  return somarDias(data, -((dia + 6) % 7));
}

// Semanas seguidas com treino até a semana passada; só é usada para quem
// ainda não treinou nesta. Mesma regra de src/utils/streak.js.
function contarSequencia(datas: string[], hoje: string): number {
  const semanas = new Set(datas.map(segundaDaSemana));
  let cursor = somarDias(segundaDaSemana(hoje), -7);
  let total = 0;
  while (semanas.has(cursor)) {
    total++;
    cursor = somarDias(cursor, -7);
  }
  return total;
}

// Tempo desde o último treino, por extenso
function tempoParado(ultimo: string, hoje: string): string {
  const dias = Math.round((Date.parse(hoje) - Date.parse(ultimo)) / 86400000);
  if (dias === 1) return "1 dia";
  if (dias < 7) return `${dias} dias`;
  if (dias < 14) return "1 semana";
  if (dias <= 30) return `${Math.floor(dias / 7)} semanas`;
  return "mais de um mês";
}

// `datas`: dias de treino da pessoa antes de hoje, do mais novo para o mais
// antigo. O título alterna entre os dias, para não ser sempre o mesmo aviso.
function textoDoIncentivo(dia: number, datas: string[], hoje: string) {
  const aindaNao = "Você ainda não treinou hoje";
  if (datas.length === 0) {
    return {
      title: "Bora treinar? 💪",
      body: "Reserve um horário e faça seu primeiro treino.",
    };
  }

  // Já treinou nesta semana: a sequência está garantida, é só um convite
  if (datas[0] >= segundaDaSemana(hoje)) {
    const quando = datas[0] === somarDias(hoje, -1)
      ? "ontem"
      : `há ${tempoParado(datas[0], hoje)}`;
    return {
      title: aindaNao,
      body: `Seu último treino foi ${quando}. Bora mais um? 💪`,
    };
  }

  const parado = `Faz ${tempoParado(datas[0], hoje)} que você não treina`;
  const sequencia = contarSequencia(datas, hoje);
  const semanas = sequencia === 1 ? "1 semana" : `${sequencia} semanas`;
  if (sequencia > 0 && dia === 5) {
    return {
      title: "Sua sequência está em risco 🔥",
      body: `${parado}. Treine até domingo para chegar a ${sequencia + 1} semanas seguidas.`,
    };
  }

  const convite = sequencia > 0
    ? `Bora treinar? Sua sequência está em ${semanas}. 🔥`
    : "Bora treinar? Reserve seu horário. 💪";
  return dia % 2 === 0
    ? { title: parado, body: convite }
    : { title: aindaNao, body: `${parado}. ${convite}` };
}
// </logica>

const hhmm = (hora: string) => hora.slice(0, 5);
const chave = (r: { usuario_id: string; data: string; hora_inicio: string }) =>
  `${r.usuario_id}|${r.data}|${hhmm(r.hora_inicio)}`;

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Inscricao = {
  id: number;
  usuario_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};
type Mensagem = { title: string; body: string; tag: string; url: string };
type Opcoes = { ttl: number; urgency: "normal" | "high" };

class Envio {
  enviados = 0;
  falhas: string[] = [];
  vencidas: number[] = [];

  async mandar(inscricao: Inscricao, payload: Mensagem, options: Opcoes) {
    try {
      const { endpoint, headers, body } = await buildPushHTTPRequest({
        privateJWK: Deno.env.get("VAPID_PRIVATE_KEY")!,
        subscription: {
          endpoint: inscricao.endpoint,
          keys: { p256dh: inscricao.p256dh, auth: inscricao.auth },
        },
        message: {
          payload,
          adminContact: Deno.env.get("VAPID_SUBJECT")!,
          options,
        },
      });
      const envio = await fetch(endpoint, { method: "POST", headers, body });
      if (envio.ok) {
        this.enviados++;
      } else if (envio.status === 404 || envio.status === 410) {
        // O celular desinstalou o app ou revogou a permissão
        this.vencidas.push(inscricao.id);
      } else {
        this.falhas.push(`${envio.status} ${await envio.text()}`.slice(0, 200));
      }
    } catch (e) {
      this.falhas.push(String(e).slice(0, 200));
    }
  }
}

// deno-lint-ignore no-explicit-any
type Banco = any;

// O supabase-js devolve o erro em vez de lançar; aqui ele interrompe a parte
function conferir<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

async function enviarLembretes(supabase: Banco, agora: Date, envio: Envio) {
  const hoje = dataEmBrasilia(agora);
  const amanha = somarDias(hoje, 1);

  // Marcações de dias anteriores já não servem para nada
  await supabase.from("lembretes_enviados").delete().lt("data", hoje);

  const reservas: Reserva[] = conferir(
    await supabase
      .from("reservas")
      .select("usuario_id, data, hora_inicio, hora_fim")
      .in("data", [hoje, amanha]),
  );
  const devidas = reservasNaJanela(reservas ?? [], agora);
  if (devidas.length === 0) return;

  // Marca antes de enviar. Volta só o que ainda não tinha sido marcado.
  const marcadas: Reserva[] = conferir(
    await supabase
      .from("lembretes_enviados")
      .upsert(
        devidas.map((r) => ({
          usuario_id: r.usuario_id,
          data: r.data,
          hora_inicio: r.hora_inicio,
        })),
        { onConflict: "usuario_id,data,hora_inicio", ignoreDuplicates: true },
      )
      .select(),
  );
  if (!marcadas || marcadas.length === 0) return;

  const novas = new Set(marcadas.map(chave));
  const aEnviar = devidas.filter((r) => novas.has(chave(r)));

  const inscricoes: Inscricao[] = conferir(
    await supabase
      .from("push_inscricoes")
      .select("id, usuario_id, endpoint, p256dh, auth")
      .in("usuario_id", [...new Set(aEnviar.map((r) => r.usuario_id))]),
  );

  for (const r of aEnviar) {
    const inicio = hhmm(r.hora_inicio);
    const fim = hhmm(r.hora_fim);
    for (const i of (inscricoes ?? []).filter((i) => i.usuario_id === r.usuario_id)) {
      await envio.mandar(
        i,
        {
          title: `Você treina às ${inicio}`,
          body: `Lembrete da sua reserva na academia, das ${inicio} às ${fim}.`,
          tag: `reserva-${r.data}-${inicio}`,
          url: "/",
        },
        // Depois do início do treino o lembrete já não faz sentido
        { ttl: 900, urgency: "high" },
      );
    }
  }
}

async function enviarIncentivos(supabase: Banco, agora: Date, envio: Envio) {
  const dia = diaDoIncentivo(agora);
  if (dia === null) return;
  const hoje = dataEmBrasilia(agora);

  const ligadas: Inscricao[] = conferir(
    await supabase.from("push_inscricoes").select("id, usuario_id").eq("incentivo", true),
  );
  // Quem treina hoje ou já tem treino marcado não precisa de incentivo
  const marcados: { usuario_id: string }[] = conferir(
    await supabase
      .from("reservas")
      .select("usuario_id")
      .gte("data", hoje),
  );
  const comTreino = new Set((marcados ?? []).map((r) => r.usuario_id));
  const alvos = (ligadas ?? []).filter((i) => !comTreino.has(i.usuario_id));
  if (alvos.length === 0) return;

  // Marca antes de enviar, como no lembrete: volta só quem não recebeu hoje
  const aEnviar: Inscricao[] = conferir(
    await supabase
      .from("push_inscricoes")
      .update({ ultimo_incentivo: hoje })
      .in("id", alvos.map((i) => i.id))
      .or(`ultimo_incentivo.is.null,ultimo_incentivo.lt.${hoje}`)
      .select("id, usuario_id, endpoint, p256dh, auth"),
  );

  const historicos = new Map<string, string[]>();
  for (const i of aEnviar ?? []) {
    if (!historicos.has(i.usuario_id)) {
      const passadas: { data: string }[] = conferir(
        await supabase
          .from("reservas")
          .select("data")
          .eq("usuario_id", i.usuario_id)
          .lt("data", hoje)
          .order("data", { ascending: false })
          .limit(1000),
      );
      historicos.set(i.usuario_id, (passadas ?? []).map((r) => r.data));
    }
    await envio.mandar(
      i,
      {
        ...textoDoIncentivo(dia, historicos.get(i.usuario_id)!, hoje),
        tag: "incentivo",
        url: "/",
      },
      { ttl: 4 * 60 * 60, urgency: "normal" },
    );
  }
}

Deno.serve(async (req) => {
  // Só o agendamento do banco conhece este segredo
  const segredo = Deno.env.get("CRON_SECRET");
  if (!segredo || req.headers.get("x-cron-secret") !== segredo) {
    return resposta({ erro: "Não autorizado." }, 401);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const agora = new Date();
  const envio = new Envio();
  const erros: string[] = [];

  // Separados: um problema no incentivo não pode derrubar o lembrete
  for (const parte of [enviarLembretes, enviarIncentivos]) {
    try {
      await parte(supabase, agora, envio);
    } catch (e) {
      erros.push(`${parte.name}: ${e instanceof Error ? e.message : e}`);
    }
  }

  const { enviados, vencidas, falhas } = envio;
  if (vencidas.length > 0) {
    await supabase.from("push_inscricoes").delete().in("id", vencidas);
  }

  return resposta(
    { enviados, vencidas: vencidas.length, falhas, erros },
    erros.length > 0 ? 500 : 200,
  );
});
