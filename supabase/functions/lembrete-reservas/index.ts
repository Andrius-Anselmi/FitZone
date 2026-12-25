// Lembrete por push: "Você treina às 14:00", 15 minutos antes de cada
// reserva. O pg_cron chama esta função a cada 5 minutos (ver
// docs/sql/2026-12-25-lembretes-push.sql), então cada reserva passa por duas
// rodadas dentro da janela: a dos 15 minutos e, se ela falhar ou a reserva
// for feita depois, a dos 10. A marcação em lembretes_enviados, feita antes
// do envio, garante que o aviso sai uma vez só.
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
  const hoje = dataEmBrasilia(agora);
  const amanha = dataEmBrasilia(new Date(agora.getTime() + 24 * 60 * 60 * 1000));

  // Marcações de dias anteriores já não servem para nada
  await supabase.from("lembretes_enviados").delete().lt("data", hoje);

  const { data: reservas, error: erroReservas } = await supabase
    .from("reservas")
    .select("usuario_id, data, hora_inicio, hora_fim")
    .in("data", [hoje, amanha]);
  if (erroReservas) return resposta({ erro: erroReservas.message }, 500);

  const devidas = reservasNaJanela(reservas ?? [], agora);
  if (devidas.length === 0) return resposta({ enviados: 0 });

  // Marca antes de enviar. Volta só o que ainda não tinha sido marcado.
  const { data: marcadas, error: erroMarca } = await supabase
    .from("lembretes_enviados")
    .upsert(
      devidas.map((r) => ({
        usuario_id: r.usuario_id,
        data: r.data,
        hora_inicio: r.hora_inicio,
      })),
      { onConflict: "usuario_id,data,hora_inicio", ignoreDuplicates: true },
    )
    .select();
  if (erroMarca) return resposta({ erro: erroMarca.message }, 500);
  if (!marcadas || marcadas.length === 0) return resposta({ enviados: 0 });

  const novas = new Set(marcadas.map(chave));
  const aEnviar = devidas.filter((r) => novas.has(chave(r)));

  const { data: inscricoes, error: erroInscricoes } = await supabase
    .from("push_inscricoes")
    .select("id, usuario_id, endpoint, p256dh, auth")
    .in("usuario_id", [...new Set(aEnviar.map((r) => r.usuario_id))]);
  if (erroInscricoes) return resposta({ erro: erroInscricoes.message }, 500);

  const privateJWK = Deno.env.get("VAPID_PRIVATE_KEY")!;
  const adminContact = Deno.env.get("VAPID_SUBJECT")!;
  let enviados = 0;
  const falhas: string[] = [];
  const vencidas: number[] = [];

  for (const r of aEnviar) {
    const inicio = hhmm(r.hora_inicio);
    const fim = hhmm(r.hora_fim);
    const payload = {
      title: `Você treina às ${inicio}`,
      body: `Lembrete da sua reserva na academia, das ${inicio} às ${fim}.`,
      tag: `reserva-${r.data}-${inicio}`,
      url: "/",
    };

    for (const inscricao of (inscricoes ?? []).filter(
      (i) => i.usuario_id === r.usuario_id,
    )) {
      try {
        const { endpoint, headers, body } = await buildPushHTTPRequest({
          privateJWK,
          subscription: {
            endpoint: inscricao.endpoint,
            keys: { p256dh: inscricao.p256dh, auth: inscricao.auth },
          },
          message: {
            payload,
            adminContact,
            // Depois do início do treino o lembrete já não faz sentido
            options: { ttl: 900, urgency: "high" },
          },
        });
        const envio = await fetch(endpoint, { method: "POST", headers, body });
        if (envio.ok) {
          enviados++;
        } else if (envio.status === 404 || envio.status === 410) {
          // O celular desinstalou o app ou revogou a permissão
          vencidas.push(inscricao.id);
        } else {
          falhas.push(`${envio.status} ${await envio.text()}`.slice(0, 200));
        }
      } catch (e) {
        falhas.push(String(e).slice(0, 200));
      }
    }
  }

  if (vencidas.length > 0) {
    await supabase.from("push_inscricoes").delete().in("id", vencidas);
  }

  return resposta({ enviados, vencidas: vencidas.length, falhas });
});
