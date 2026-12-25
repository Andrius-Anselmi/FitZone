// Histórico de uso da academia, só para a administração: quem reservou cada
// horário (e quem usou a esteira) nos últimos 7 dias, voltando de semana em
// semana. O app não tem check-in, então o que aparece é a reserva; quem
// cancelou some, porque o cancelamento apaga a linha no banco.
import { useEffect, useState } from "react";
import { getReservationsBetween } from "../services/reservationsService";
import { getTreadmillBetween } from "../services/treadmillService";
import { timeSlots } from "../models/timeSlots";
import { addDays, formatDate, formatLongDate, MONTHS } from "../utils/dates";
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "./icons";
import "./AdminHistoryScreen.css";

const WINDOW_DAYS = 7;

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function formatRange(from, to, currentYear) {
  const year = to.getFullYear() !== currentYear ? ` de ${to.getFullYear()}` : "";
  if (from.getMonth() === to.getMonth()) {
    return `${from.getDate()} a ${to.getDate()} de ${MONTHS[to.getMonth()]}${year}`;
  }
  return `${from.getDate()} de ${MONTHS[from.getMonth()]} a ${to.getDate()} de ${MONTHS[to.getMonth()]}${year}`;
}

function weekCaption(offset) {
  if (offset === 0) return "Últimos 7 dias";
  if (offset === -1) return "Semana anterior";
  return `Há ${-offset} semanas`;
}

// Sem acento e em minúsculas, para "joao" achar "João"
function normalize(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function slotEndsAt(day, start, end) {
  const d = new Date(`${day}T${end}:00`);
  if (end <= start) d.setDate(d.getDate() + 1);
  return d;
}

// Junta reservas e esteira por dia e por horário. Uma pessoa aparece uma vez
// por horário, com as marcas de esteira ao lado do nome.
function groupByDay(days, reservations, treadmill) {
  const byDay = new Map(days.map((day) => [day, new Map()]));

  function slotOf(day, start, end) {
    const slots = byDay.get(day);
    if (!slots) return null;
    if (!slots.has(start)) slots.set(start, { start, end, people: new Map() });
    return slots.get(start);
  }

  reservations.forEach((r) => {
    slotOf(r.date, r.startTime, r.endTime)?.people.set(r.userId, {
      userId: r.userId,
      name: r.residentName,
      apartment: r.apartment,
      reserved: true,
      treadmill: [],
    });
  });

  treadmill.forEach((t) => {
    const end = timeSlots.find((s) => s.start === t.slotStart)?.end || "";
    const slot = slotOf(t.date, t.slotStart, end);
    if (!slot) return;
    const person = slot.people.get(t.userId) || {
      userId: t.userId,
      name: t.residentName,
      apartment: t.apartment,
      reserved: false,
      treadmill: [],
    };
    person.treadmill.push(t.type);
    slot.people.set(t.userId, person);
  });

  return days.map((day) => ({
    day,
    slots: [...byDay.get(day).values()]
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((s) => ({ ...s, people: [...s.people.values()] })),
  }));
}

function treadmillLabel(type, reserved) {
  if (type === "after") return "esteira depois";
  return reserved ? "esteira" : "só esteira";
}

function SkeletonDay() {
  return (
    <div className="hs-skeleton" aria-hidden="true">
      <span className="hs-skel hs-skel-title" />
      <div className="slot-group">
        {[0, 1, 2].map((i) => (
          <div key={i} className="hs-slot">
            <span className="hs-skel hs-skel-time" />
            <span className="hs-skel hs-skel-line" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AdminHistoryScreen({ active }) {
  const [today] = useState(startOfToday);
  const [weekOffset, setWeekOffset] = useState(0);
  const [query, setQuery] = useState("");
  // { key, reservations, treadmill, error, loadedAt } da última busca
  const [result, setResult] = useState(null);

  const to = addDays(today, weekOffset * WINDOW_DAYS);
  const from = addDays(to, -(WINDOW_DAYS - 1));
  const fromStr = formatDate(from);
  const toStr = formatDate(to);
  const key = `${fromStr}_${toStr}`;

  // Busca de novo a cada vez que a aba abre, para pegar reservas novas
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    Promise.all([
      getReservationsBetween(fromStr, toStr),
      getTreadmillBetween(fromStr, toStr),
    ])
      .then(([reservations, treadmill]) => {
        if (cancelled) return;
        setResult({
          key,
          reservations,
          treadmill,
          error: "",
          loadedAt: new Date(),
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setResult({
          key,
          reservations: [],
          treadmill: [],
          error: e.message || "Erro desconhecido.",
          loadedAt: new Date(),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [active, key, fromStr, toStr]);

  // O tema é escolhido na tela de Horários; relido sempre que a aba muda
  const theme = localStorage.getItem("homeTheme") || "light";
  const loading = !result || result.key !== key;

  const days = Array.from({ length: WINDOW_DAYS }, (_, i) =>
    formatDate(addDays(to, -i)),
  );

  const term = normalize(query.trim());
  const matches = (p) =>
    !term ||
    normalize(p.name).includes(term) ||
    normalize(p.apartment).includes(term);

  const groups = loading
    ? []
    : groupByDay(days, result.reservations, result.treadmill)
        .map((g) => ({
          ...g,
          slots: g.slots
            .map((s) => ({ ...s, people: s.people.filter(matches) }))
            .filter((s) => s.people.length > 0),
        }))
        .filter((g) => !term || g.slots.length > 0);

  const allPeople = groups.flatMap((g) => g.slots.flatMap((s) => s.people));
  const reservedCount = allPeople.filter((p) => p.reserved).length;
  const apartmentCount = new Set(allPeople.map((p) => p.apartment)).size;

  return (
    <div className="home-container history-screen" data-theme={theme}>
      <header className="app-header">
        <h1 className="app-title">Histórico</h1>
        <p className="app-subtitle">Visível apenas para a administração</p>
      </header>

      <div className="hs-toolbar">
        <div className="hs-week">
          <button
            type="button"
            className="icon-button"
            onClick={() => setWeekOffset((o) => o - 1)}
            aria-label="Semana anterior"
          >
            <ChevronLeftIcon />
          </button>
          <div className="hs-week-text" aria-live="polite">
            <strong>{formatRange(from, to, today.getFullYear())}</strong>
            <span>{weekCaption(weekOffset)}</span>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={() => setWeekOffset((o) => Math.min(0, o + 1))}
            disabled={weekOffset === 0}
            aria-label="Semana seguinte"
          >
            <ChevronRightIcon />
          </button>
        </div>

        <label className="hs-search">
          <SearchIcon size={18} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome ou apartamento"
            aria-label="Buscar por nome ou apartamento"
            enterKeyHint="search"
          />
        </label>
      </div>

      <main className="home-body">
        {loading && (
          <>
            <SkeletonDay />
            <SkeletonDay />
          </>
        )}

        {!loading && result.error && (
          <p className="hs-message hs-error">
            Não foi possível carregar o histórico: {result.error}
          </p>
        )}

        {!loading && !result.error && allPeople.length === 0 && (
          <p className="hs-message">
            {term
              ? `Nenhuma reserva de "${query.trim()}" nesse período.`
              : "Ninguém reservou a academia nesse período."}
          </p>
        )}

        {!loading && !result.error && allPeople.length > 0 && (
          <>
            <p className="hs-summary">
              {reservedCount} {reservedCount === 1 ? "reserva" : "reservas"} ·{" "}
              {apartmentCount}{" "}
              {apartmentCount === 1 ? "apartamento" : "apartamentos"}
            </p>

            {groups.map((g) => {
              const dayReserved = g.slots.reduce(
                (n, s) => n + s.people.filter((p) => p.reserved).length,
                0,
              );
              return (
                <section key={g.day} className="hs-day">
                  <div className="day-heading">
                    <h2>{formatLongDate(g.day)}</h2>
                    {dayReserved > 0 && (
                      <span className="hs-day-count">
                        {dayReserved}{" "}
                        {dayReserved === 1 ? "reserva" : "reservas"}
                      </span>
                    )}
                  </div>

                  {g.slots.length === 0 ? (
                    <p className="hs-day-empty">Ninguém reservou.</p>
                  ) : (
                    <ul className="slot-group">
                      {g.slots.map((s) => {
                        const upcoming =
                          slotEndsAt(g.day, s.start, s.end) > result.loadedAt;
                        return (
                          <li key={s.start} className="hs-slot">
                            <span className="slot-time">
                              <strong>{s.start}</strong>
                              <small>até {s.end}</small>
                            </span>
                            <ul className="hs-people">
                              {s.people.map((p) => (
                                <li key={p.userId} className="hs-person">
                                  <span className="hs-name">{p.name}</span>
                                  <span className="hs-apt">
                                    Apto {p.apartment}
                                  </span>
                                  {p.treadmill.map((type) => (
                                    <span key={type} className="hs-tag">
                                      {treadmillLabel(type, p.reserved)}
                                    </span>
                                  ))}
                                </li>
                              ))}
                            </ul>
                            {upcoming && (
                              <span className="hs-upcoming">agendado</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </>
        )}
      </main>
    </div>
  );
}
