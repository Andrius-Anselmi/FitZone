// Sequência de semanas com treino ("ofensiva"), usada em Horários e em Você.
// A Edge Function lembrete-reservas repete a mesma conta no servidor
// (contarSequencia): se a regra mudar aqui, mude lá também.
import { addDays } from "./dates";

export function parseDay(str) {
  return new Date(`${str}T00:00:00`);
}

export function slotEnd(r) {
  const d = new Date(`${r.date}T${r.endTime}:00`);
  if (r.endTime <= r.startTime) d.setDate(d.getDate() + 1);
  return d;
}

// Segunda-feira da semana da data
export function weekStart(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

// Recebe todas as reservas; só as que já terminaram contam. A semana atual
// ainda sem treino não quebra a sequência.
export function weekStreak(reservations, now = new Date()) {
  const weeks = new Set(
    reservations
      .filter((r) => slotEnd(r) <= now)
      .map((r) => weekStart(parseDay(r.date)).getTime()),
  );
  let cursor = weekStart(now);
  if (!weeks.has(cursor.getTime())) cursor = addDays(cursor, -7);
  let count = 0;
  while (weeks.has(cursor.getTime())) {
    count++;
    cursor = addDays(cursor, -7);
  }
  return count;
}
