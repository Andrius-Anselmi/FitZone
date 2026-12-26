// Ofensiva: dias seguidos com treino. Aparece em Horários e em Você.
// A Edge Function lembrete-reservas repete a mesma conta no servidor
// (contarSequencia): se a regra mudar aqui, mude lá também.
import { addDays, formatDate } from "./dates";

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

// Dias seguidos de treino. Recebe todas as reservas; só as que já terminaram
// contam. Hoje ainda sem treino não quebra a ofensiva; ontem sem treino, sim.
export function dayStreak(reservations, now = new Date()) {
  const days = new Set(
    reservations.filter((r) => slotEnd(r) <= now).map((r) => r.date),
  );
  let cursor = now;
  if (!days.has(formatDate(cursor))) cursor = addDays(cursor, -1);
  let count = 0;
  while (days.has(formatDate(cursor))) {
    count++;
    cursor = addDays(cursor, -1);
  }
  return count;
}

export function streakLabel(streak) {
  return streak === 1 ? "1 dia, não pare agora" : `${streak} dias sem parar`;
}
