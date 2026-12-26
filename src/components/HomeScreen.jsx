import { useEffect, useState } from "react";
import { getCurrentUser, logout } from "../services/authService";
import { timeSlots } from "../models/timeSlots";
import SplashScreen from "./SplashScreen";
import FlameIcon from "./FlameIcon";
import {
  SunIcon,
  MoonIcon,
  LogoutIcon,
  ChevronDownIcon,
  MegaphoneIcon,
  CloseIcon,
  CheckIcon,
  PlusIcon,
  BellIcon,
} from "./icons";
import { usePushReminder } from "../hooks/usePushReminder";
import { REMINDER_DISMISSED_KEY } from "../services/pushService";
import "./HomeScreen.css";
import { formatDate, formatLongDate } from "../utils/dates";
import { weekStreak } from "../utils/streak";
import {
  listenToDayReservations,
  getUserReservations,
  createReservation,
  cancelReservation,
  listenToDayBlocks,
  blockSlot,
  unblockSlot,
} from "../services/reservationsService";

import {
  listenToAnnouncements,
  createAnnouncement,
  removeAnnouncement,
} from "../services/announcementsService";

import {
  listenToDayTreadmill,
  createTreadmillReservation,
  cancelTreadmillReservation,
} from "../services/treadmillService";

const TREADMILL_AFTER_MINUTES = 20;
const CAPACITY_PER_SLOT = 3;

const WEEKDAYS_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const BOOKING_WINDOW_DAYS = 7;

// Cor da barra de status do celular, igual ao fundo de cada tema
const THEME_BG = { light: "#f2efe9", dark: "#0b0e14" };

// Ícone de halter (usa currentColor, então a cor vem do CSS do badge)
export function DumbbellIcon({ size = 22 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="-100 -100 200 200"
      aria-hidden="true"
    >
      <g transform="rotate(-35)" fill="currentColor">
        <rect x="-50" y="-6" width="100" height="12" rx="3" opacity="0.5" />
        <rect x="-92" y="-12" width="10" height="24" rx="4" opacity="0.55" />
        <rect x="-84" y="-27" width="18" height="54" rx="6" opacity="0.75" />
        <rect x="-68" y="-38" width="22" height="76" rx="7" />
        <rect x="82" y="-12" width="10" height="24" rx="4" opacity="0.55" />
        <rect x="66" y="-27" width="18" height="54" rx="6" opacity="0.75" />
        <rect x="46" y="-38" width="22" height="76" rx="7" />
      </g>
    </svg>
  );
}

export default function HomeScreen({ active = true, onOpenProfile }) {
  const [user, setUser] = useState(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [selectedDay, setSelectedDay] = useState(formatDate(new Date()));
  const [reservations, setReservations] = useState([]);
  const [confirming, setConfirming] = useState(null);
  const [cancelingId, setCancelingId] = useState(null);
  const [toast, setToast] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [blockingSlot, setBlockingSlot] = useState(null);
  const [blockReason, setBlockReason] = useState("Manutenção");
  const [unblockingSlot, setUnblockingSlot] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [postingAnnouncement, setPostingAnnouncement] = useState(false);
  const [newAnnouncement, setNewAnnouncement] = useState("");
  const [treadmill, setTreadmill] = useState([]);
  const [expandedSlots, setExpandedSlots] = useState(() => new Set());
  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return "light";
    return localStorage.getItem("homeTheme") || "light";
  });

  const [showPast, setShowPast] = useState(false);
  const [streak, setStreak] = useState(null); // null: ainda não carregou
  const reminder = usePushReminder(active);
  const [reminderDismissed, setReminderDismissed] = useState(false);
  // Relido a cada render: a aba Você também grava quando desliga
  const reminderHidden =
    reminderDismissed || localStorage.getItem(REMINDER_DISMISSED_KEY) === "1";

  async function handleEnableReminder() {
    const failure = await reminder.enable();
    showToast(
      failure ||
        "Lembrete ativado. Você será avisado 15 minutos antes de cada reserva.",
    );
  }

  function dismissReminder() {
    localStorage.setItem(REMINDER_DISMISSED_KEY, "1");
    setReminderDismissed(true);
  }

  useEffect(() => {
    localStorage.setItem("homeTheme", theme);
    // Fundo da página e barra de status no tom do tema, para o app não
    // mostrar uma faixa escura ao puxar a tela no modo claro.
    document.documentElement.style.background = THEME_BG[theme];
    document.body.style.background = THEME_BG[theme];
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", THEME_BG[theme]);
  }, [theme]);

  function toggleExpanded(slotStart) {
    setExpandedSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slotStart)) {
        next.delete(slotStart);
      } else {
        next.add(slotStart);
      }
      return next;
    });
  }

  function showToast(message) {
    setToast({ id: Date.now(), message });
  }

  function isSlotClosed(dayStr, slot) {
    return new Date() >= getSlotEnd(dayStr, slot);
  }

  function getSlotEnd(dayStr, slot) {
    const end = new Date(`${dayStr}T${slot.end}:00`);
    if (slot.end <= slot.start) end.setDate(end.getDate() + 1);
    return end;
  }

  // Depois que o horário começa, a reserva não pode mais ser cancelada
  function hasSlotStarted(dayStr, startTime) {
    return new Date() >= new Date(`${dayStr}T${startTime}:00`);
  }

  const CANCEL_LOCKED_MESSAGE =
    "O horário já começou. A reserva não pode mais ser cancelada.";

  function isSlotNotYetOpen(dayStr, slot) {
    const slotDateTime = new Date(`${dayStr}T${slot.start}:00`);
    const openCutoff = new Date(slotDateTime.getTime() - 48 * 60 * 60 * 1000); // abre 48h antes
    return new Date() < openCutoff;
  }

  function getTreadmillInterval(dayStr, slot, type) {
    const start = new Date(`${dayStr}T${slot.start}:00`);
    const end = getSlotEnd(dayStr, slot);

    if (type === "during") return { from: start, to: end };

    return {
      from: end,
      to: new Date(end.getTime() + TREADMILL_AFTER_MINUTES * 60 * 1000),
    };
  }

  // Retorna { status, reservation?, label? }
  // status: "free" | "mine" | "taken" | "limit" | "needs-reservation" | "unavailable"
  function getTreadmillState({ slot, type, myReservation, blockedSlot }) {
    const existing = treadmill.find(
      (t) => t.slotStart === slot.start && t.type === type,
    );
    if (existing) {
      return existing.userId === user.id
        ? { status: "mine", reservation: existing }
        : { status: "taken", reservation: existing };
    }

    const interval = getTreadmillInterval(selectedDay, slot, type);

    if (treadmill.some((t) => t.userId === user.id)) return { status: "limit" };

    if (blockedSlot) return { status: "unavailable" };
    if (isSlotNotYetOpen(selectedDay, slot)) return { status: "unavailable" };
    if (new Date() >= interval.to) return { status: "unavailable" };

    if (type === "after" && !myReservation)
      return { status: "needs-reservation" };

    return { status: "free" };
  }

  async function handleTreadmillClick(slot, type, state) {
    if (state.status === "mine") {
      const { from } = getTreadmillInterval(selectedDay, slot, type);
      if (new Date() >= from) {
        showToast(
          "Não dá para cancelar a esteira depois que o horário começou.",
        );
        return;
      }

      const removed = state.reservation;
      setTreadmill((prev) => prev.filter((t) => t.id !== removed.id));
      try {
        await cancelTreadmillReservation({ userId: user.id, id: removed.id });
      } catch (e) {
        setTreadmill((prev) => [...prev, removed]);
        showToast(e.message || "Não foi possível cancelar a esteira.");
      }
      return;
    }

    if (state.status === "limit") {
      showToast(
        "Você já tem um uso de esteira nesse dia. Cancele-o para escolher outro.",
      );
      return;
    }
    if (state.status === "needs-reservation") {
      showToast(
        "Para usar a esteira depois, você precisa ter reservado esse horário de treino.",
      );
      return;
    }
    if (state.status !== "free") return;

    const tempId = `temp-${Date.now()}`;
    setTreadmill((prev) => [
      ...prev,
      {
        id: tempId,
        userId: user.id,
        apartment: user.apartment,
        residentName: user.name,
        date: selectedDay,
        slotStart: slot.start,
        type,
      },
    ]);

    try {
      await createTreadmillReservation({
        userId: user.id,
        apartment: user.apartment,
        name: user.name,
        date: selectedDay,
        slotStart: slot.start,
        type,
      });
    } catch (e) {
      setTreadmill((prev) => prev.filter((t) => t.id !== tempId));
      showToast(e.message || "Erro ao reservar a esteira");
    }
  }

  function renderTreadmillButton(slot, type, myReservation, blockedSlot) {
    const state = getTreadmillState({ slot, type, myReservation, blockedSlot });
    const title = type === "during" ? "Durante o treino" : "20 min depois";

    const hasOwner = state.status === "mine" || state.status === "taken";
    const owner = hasOwner
      ? `${state.reservation.residentName} · ${state.reservation.apartment}`
      : "";

    const hints = {
      limit: "Você já tem esteira nesse dia",
      "needs-reservation": "Só quem treinou nesse horário",
      unavailable: "Indisponível",
    };

    const disabled = state.status === "taken" || state.status === "unavailable";

    const canCancel =
      state.status === "mine" &&
      new Date() < getTreadmillInterval(selectedDay, slot, type).from;

    return (
      <div className="treadmill-item" key={type}>
        <button
          className={`treadmill-button treadmill-${state.status}`}
          disabled={disabled}
          title={
            hints[state.status] ||
            (type === "after" ? "20 minutos após o treino" : "")
          }
          onClick={(e) => {
            e.stopPropagation();
            handleTreadmillClick(slot, type, state);
          }}
        >
          {state.status === "mine" && <CheckIcon size={14} />}
          {title}
          {canCancel && <CloseIcon size={13} />}
        </button>
        <span className="treadmill-owner">{owner}</span>
      </div>
    );
  }

  function formatVagas(quantidade) {
    if (quantidade === 1) return "1 vaga livre";
    return `${quantidade} vagas livres`;
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    getCurrentUser().then((u) => {
      setUser(u);
      setLoadingUser(false);
    });
  }, []);

  // Refeita a cada vez que a aba abre, porque um treino pode ter terminado.
  // Se falhar, a chama só não aparece: a tela funciona sem ela.
  const userId = user?.id;
  useEffect(() => {
    if (!active || !userId) return;
    let cancelled = false;
    getUserReservations(userId)
      .then((list) => !cancelled && setStreak(weekStreak(list)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, userId]);

  useEffect(() => {
    const stopListening = listenToDayReservations(selectedDay, setReservations);
    return stopListening;
  }, [selectedDay]);

  useEffect(() => {
    const stopListening = listenToDayBlocks(selectedDay, setBlocks);
    return stopListening;
  }, [selectedDay]);

  useEffect(() => {
    const stopListening = listenToAnnouncements(setAnnouncements);
    return stopListening;
  }, []);

  useEffect(() => {
    const stop = listenToDayTreadmill(selectedDay, setTreadmill);
    return stop;
  }, [selectedDay]);

  async function handleConfirm(slot) {
    if (!user) return;

    const alreadyHasReservationToday = reservations.some(
      (r) => r.userId === user.id,
    );
    if (alreadyHasReservationToday) {
      showToast("Você já tem uma reserva nesse dia.");
      setConfirming(null);
      return;
    }

    const tempId = `temp-${Date.now()}`;
    const optimisticReservation = {
      id: tempId,
      userId: user.id,
      apartment: user.apartment,
      residentName: user.name,
      date: selectedDay,
      startTime: slot.start,
      endTime: slot.end,
    };
    setReservations((prev) => [...prev, optimisticReservation]);
    setConfirming(null);

    try {
      await createReservation({
        userId: user.id,
        apartment: user.apartment,
        name: user.name,
        date: selectedDay,
        startTime: slot.start,
        endTime: slot.end,
      });
    } catch (e) {
      setReservations((prev) => prev.filter((r) => r.id !== tempId));
      showToast(e.message || "Erro ao reservar");
    }
  }

  async function handleCancel(reservationId) {
    const target = reservations.find((r) => r.id === reservationId);
    if (target && hasSlotStarted(target.date, target.startTime)) {
      showToast(CANCEL_LOCKED_MESSAGE);
      return;
    }

    setCancelingId(reservationId);

    let removedReservation;
    setReservations((prev) => {
      removedReservation = prev.find((r) => r.id === reservationId);
      return prev.filter((r) => r.id !== reservationId);
    });

    try {
      await cancelReservation(reservationId);
    } catch (e) {
      if (removedReservation) {
        setReservations((prev) => [...prev, removedReservation]);
      }
      showToast(e.message || "Não foi possível cancelar a reserva.");
    } finally {
      setCancelingId(null);
    }
  }

  function openBlockModal(slot) {
    setBlockReason("Manutenção");
    setBlockingSlot(slot);
  }

  function openUnblockConfirm(slot) {
    setUnblockingSlot(slot);
  }

  async function handleConfirmBlock() {
    if (!blockingSlot || !user) return;
    try {
      await blockSlot({
        userId: user.id,
        date: selectedDay,
        startTime: blockingSlot.start,
        reason: blockReason,
      });
    } catch (e) {
      showToast(e.message || "Erro ao bloquear");
    } finally {
      setBlockingSlot(null);
    }
  }

  async function handleConfirmUnblock() {
    if (!unblockingSlot || !user) return;
    try {
      await unblockSlot({
        userId: user.id,
        date: selectedDay,
        startTime: unblockingSlot.start,
      });
    } catch (e) {
      showToast(e.message || "Erro ao desbloquear");
    } finally {
      setUnblockingSlot(null);
    }
  }

  async function handlePostAnnouncement() {
    if (!newAnnouncement.trim() || !user) return;
    try {
      await createAnnouncement({
        userId: user.id,
        name: user.name,
        apartment: user.apartment,
        message: newAnnouncement.trim(),
      });
      setNewAnnouncement("");
      setPostingAnnouncement(false);
    } catch (e) {
      showToast(e.message || "Erro ao postar aviso");
    }
  }

  async function handleRemoveAnnouncement(announcementId) {
    try {
      await removeAnnouncement(announcementId);
    } catch (e) {
      showToast(e.message || "Não foi possível remover o aviso");
    }
  }

  if (loadingUser) {
    return <SplashScreen />;
  }

  if (!user) {
    return (
      <div className="loading-screen">
        <p>Não foi possível carregar seu usuário.</p>
        <button onClick={logout}>Voltar ao login</button>
      </div>
    );
  }

  const today = new Date();
  const todayStr = formatDate(today);
  const days = Array.from({ length: BOOKING_WINDOW_DAYS }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    return d;
  });

  const firstName = user.name.trim().split(/\s+/)[0];
  const myReservationToday = reservations.find((r) => r.userId === user.id);

  // Monta o estado de cada horário uma vez, para poder separar os que já
  // acabaram (recolhidos no topo) dos que ainda podem ser usados.
  const slotViews = timeSlots.map((slot) => {
    const slotReservations = reservations.filter(
      (r) => r.startTime === slot.start,
    );
    const occupied = slotReservations.length;
    const myReservation = slotReservations.find((r) => r.userId === user.id);
    const full = occupied >= CAPACITY_PER_SLOT;
    const closed = isSlotClosed(selectedDay, slot);
    const notYetOpen = isSlotNotYetOpen(selectedDay, slot);
    const started = hasSlotStarted(selectedDay, slot.start);
    const bookable = !closed && !notYetOpen;
    const blockedSlot = blocks.find(
      (b) => b.hora_inicio.slice(0, 5) === slot.start,
    );
    const blockedByDailyLimit = Boolean(myReservationToday) && !myReservation;

    let tone = "available";
    let statusText = formatVagas(CAPACITY_PER_SLOT - occupied);
    if (blockedSlot) {
      tone = "muted";
      statusText = blockedSlot.motivo
        ? `Bloqueado · ${blockedSlot.motivo}`
        : "Bloqueado";
    } else if (myReservation) {
      tone = "mine";
      statusText = closed ? "Você treinou aqui" : "Sua reserva";
    } else if (full) {
      tone = "full";
      // "Lotado" já aparece na etiqueta vermelha à direita
      statusText = "Sem vagas";
    } else if (closed) {
      tone = "muted";
      statusText = "Encerrado";
    } else if (notYetOpen) {
      tone = "muted";
      statusText = "Abre 48h antes";
    }

    const canBook =
      !blockedSlot && !myReservation && !full && bookable && !blockedByDailyLimit;

    return {
      slot,
      slotReservations,
      occupied,
      myReservation,
      blockedSlot,
      blockedByDailyLimit,
      closed,
      canBook,
      tone,
      statusText,
      showDots: !blockedSlot && !closed && !notYetOpen,
      canCancel: Boolean(myReservation) && !started,
    };
  });

  const pastViews = slotViews.filter((v) => v.closed);
  const activeViews = slotViews.filter((v) => !v.closed);

  function renderSlot(view) {
    const {
      slot,
      slotReservations,
      occupied,
      myReservation,
      blockedSlot,
      blockedByDailyLimit,
      canBook,
      canCancel,
      closed,
      tone,
      statusText,
      showDots,
    } = view;
    const isExpanded = expandedSlots.has(slot.start);

    function handleRowClick() {
      if (canBook) {
        setConfirming(slot);
        return;
      }
      if (blockedByDailyLimit && !blockedSlot && view.showDots) {
        showToast(
          "Você já tem uma reserva nesse dia. Cancele-a para escolher outro horário.",
        );
        return;
      }
      toggleExpanded(slot.start);
    }

    return (
      <li
        key={slot.start}
        className={`slot slot-${tone} ${isExpanded ? "is-open" : ""}`}
      >
        <div className="slot-head">
          <button type="button" className="slot-row" onClick={handleRowClick}>
            <span className="slot-time">
              <strong>{slot.start}</strong>
              <small>até {slot.end}</small>
            </span>
            <span className="slot-info">
              <span className="slot-status">{statusText}</span>
              {showDots && (
                <span className="slot-dots" aria-hidden="true">
                  {Array.from({ length: CAPACITY_PER_SLOT }, (_, i) => {
                    const r = slotReservations[i];
                    const cls = !r
                      ? ""
                      : r.userId === user.id
                        ? "is-mine"
                        : "is-taken";
                    return <span key={i} className={`slot-dot ${cls}`} />;
                  })}
                </span>
              )}
            </span>
            {canBook && <span className="slot-cta">Reservar</span>}
            {tone === "full" && (
              <span className="slot-cta slot-cta-full">Lotado</span>
            )}
            {tone === "mine" && (
              <span className="slot-tag">
                <CheckIcon size={14} />
                Reservado
              </span>
            )}
          </button>
          <button
            type="button"
            className="slot-more"
            onClick={() => toggleExpanded(slot.start)}
            aria-expanded={isExpanded}
            aria-label={
              isExpanded
                ? `Fechar detalhes das ${slot.start}`
                : `Ver detalhes das ${slot.start}`
            }
          >
            <ChevronDownIcon size={18} />
          </button>
        </div>

        {isExpanded && (
          <div className="slot-details">
            <div className="slot-section">
              <span className="slot-label">
                Quem vai · {occupied} de {CAPACITY_PER_SLOT}
              </span>
              {slotReservations.length > 0 ? (
                <div className="slot-people">
                  {slotReservations.map((r) => (
                    <span key={r.id} className="slot-person">
                      {r.residentName} · {r.apartment}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="slot-empty">
                  Ninguém reservou esse horário ainda.
                </span>
              )}
            </div>

            <div className="slot-section">
              <span className="slot-label">Esteira</span>
              <div className="sc-treadmill-row">
                {renderTreadmillButton(
                  slot,
                  "during",
                  myReservation,
                  blockedSlot,
                )}
                {renderTreadmillButton(
                  slot,
                  "after",
                  myReservation,
                  blockedSlot,
                )}
              </div>
            </div>

            {myReservation && !canCancel && !closed && (
              <p className="slot-note">{CANCEL_LOCKED_MESSAGE}</p>
            )}

            {(canCancel || user.isAdmin) && (
              <div className="slot-actions">
                {canCancel && (
                  <button
                    type="button"
                    className="slot-action slot-action-danger"
                    disabled={cancelingId === myReservation.id}
                    onClick={() => handleCancel(myReservation.id)}
                  >
                    {cancelingId === myReservation.id
                      ? "Cancelando..."
                      : "Cancelar reserva"}
                  </button>
                )}
                {user.isAdmin && (
                  <button
                    type="button"
                    className="slot-action"
                    onClick={() =>
                      blockedSlot
                        ? openUnblockConfirm(slot)
                        : openBlockModal(slot)
                    }
                  >
                    {blockedSlot ? "Desbloquear horário" : "Bloquear horário"}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="home-container" data-theme={theme}>
      <header className="app-header">
        <div className="app-header-row">
          <div>
            <h1 className="app-title">Horários</h1>
            <p className="app-subtitle">
              {firstName} · Apto {user.apartment}
            </p>
          </div>
          <div className="app-header-actions">
            {streak !== null && (
              <button
                type="button"
                className="streak-button"
                onClick={onOpenProfile}
                aria-label={`${streak} ${
                  streak === 1 ? "semana seguida" : "semanas seguidas"
                } de treino. Abrir a aba Você`}
              >
                <FlameIcon size={22} muted={streak === 0} />
                {streak}
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={() =>
                setTheme((t) => (t === "light" ? "dark" : "light"))
              }
              aria-label={
                theme === "light" ? "Usar tema escuro" : "Usar tema claro"
              }
            >
              {theme === "light" ? <MoonIcon /> : <SunIcon />}
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={logout}
              aria-label="Sair"
            >
              <LogoutIcon />
            </button>
          </div>
        </div>
      </header>

      <nav className="day-strip" aria-label="Escolha o dia">
        {days.map((d) => {
          const dayStr = formatDate(d);
          const active = dayStr === selectedDay;
          return (
            <button
              type="button"
              key={dayStr}
              className={`day-chip ${active ? "is-active" : ""}`}
              onClick={() => {
                setSelectedDay(dayStr);
                setShowPast(false);
              }}
              aria-pressed={active}
            >
              <span className="day-chip-week">
                {dayStr === todayStr ? "hoje" : WEEKDAYS_SHORT[d.getDay()]}
              </span>
              <span className="day-chip-num">{d.getDate()}</span>
            </button>
          );
        })}
      </nav>

      <main className="home-body">
        {reminder.status === "off" && !reminderHidden && (
          <section className="reminder-card" aria-label="Lembrete do treino">
            <span className="reminder-icon">
              <BellIcon size={20} />
            </span>
            <div className="reminder-text">
              <strong>Lembrete do treino</strong>
              <span>
                Receba um aviso 15 minutos antes de cada reserva e um incentivo
                nos dias de semana em que ainda não treinou.
              </span>
            </div>
            <div className="reminder-actions">
              <button
                type="button"
                className="text-button reminder-later"
                onClick={dismissReminder}
              >
                Agora não
              </button>
              <button
                type="button"
                className="reminder-enable"
                onClick={handleEnableReminder}
                disabled={reminder.busy}
              >
                {reminder.busy ? "Ativando..." : "Ativar"}
              </button>
            </div>
          </section>
        )}

        <section className="notice-card" aria-label="Avisos">
          <div className="notice-head">
            <span className="notice-title">
              <MegaphoneIcon size={18} />
              Avisos
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() => setPostingAnnouncement(true)}
            >
              <PlusIcon size={16} />
              Novo aviso
            </button>
          </div>

          {announcements.length === 0 ? (
            <p className="notice-empty">Nenhum aviso no momento.</p>
          ) : (
            announcements.map((a) => (
              <div key={a.id} className="notice-item">
                <div className="notice-text">
                  <p className="notice-message">{a.message}</p>
                  <span className="notice-meta">
                    {a.residentName} · Apto {a.apartment}
                  </span>
                </div>
                {(a.userId === user.id || user.isAdmin) && (
                  <button
                    type="button"
                    className="notice-remove"
                    onClick={() => handleRemoveAnnouncement(a.id)}
                    aria-label="Remover aviso"
                  >
                    <CloseIcon size={16} />
                  </button>
                )}
              </div>
            ))
          )}
        </section>

        <div className="day-heading">
          <h2>{formatLongDate(selectedDay)}</h2>
          {myReservationToday && (
            <span className="day-heading-mine">
              Você treina às {myReservationToday.startTime}
            </span>
          )}
        </div>

        {pastViews.length > 0 && (
          <button
            type="button"
            className={`past-toggle ${showPast ? "is-open" : ""}`}
            onClick={() => setShowPast((v) => !v)}
            aria-expanded={showPast}
          >
            <span>
              {pastViews.length === 1
                ? "1 horário encerrado"
                : `${pastViews.length} horários encerrados`}
            </span>
            <ChevronDownIcon size={18} />
          </button>
        )}

        {showPast && pastViews.length > 0 && (
          <ul className="slot-group slot-group-past">
            {pastViews.map(renderSlot)}
          </ul>
        )}

        {activeViews.length > 0 ? (
          <ul className="slot-group">{activeViews.map(renderSlot)}</ul>
        ) : (
          <p className="slot-group-empty">
            Os horários de hoje já acabaram. Escolha outro dia acima.
          </p>
        )}
      </main>

      {confirming && (
        <div className="modal-overlay" onClick={() => setConfirming(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>
              Reservar {confirming.start}–{confirming.end}
            </h3>
            <p>{formatLongDate(selectedDay)}</p>
            <div className="modal-buttons">
              <button
                className="button-secondary"
                onClick={() => setConfirming(null)}
              >
                Voltar
              </button>
              <button
                className="button-primary"
                onClick={() => handleConfirm(confirming)}
              >
                Confirmar reserva
              </button>
            </div>
          </div>
        </div>
      )}

      {blockingSlot && (
        <div className="modal-overlay" onClick={() => setBlockingSlot(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>
              {blockingSlot.start} – {blockingSlot.end}
            </h3>
            <p>Motivo do bloqueio:</p>
            <input
              type="text"
              className="block-reason-input"
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              autoFocus
            />
            <div className="modal-buttons">
              <button
                className="button-secondary"
                onClick={() => setBlockingSlot(null)}
              >
                Cancelar
              </button>
              <button className="button-primary" onClick={handleConfirmBlock}>
                Bloquear
              </button>
            </div>
          </div>
        </div>
      )}

      {unblockingSlot && (
        <div className="modal-overlay" onClick={() => setUnblockingSlot(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>
              {unblockingSlot.start} – {unblockingSlot.end}
            </h3>
            <p>Desbloquear esse horário?</p>
            <div className="modal-buttons">
              <button
                className="button-secondary"
                onClick={() => setUnblockingSlot(null)}
              >
                Cancelar
              </button>
              <button className="button-primary" onClick={handleConfirmUnblock}>
                Desbloquear
              </button>
            </div>
          </div>
        </div>
      )}

      {postingAnnouncement && (
        <div
          className="modal-overlay"
          onClick={() => setPostingAnnouncement(false)}
        >
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Novo aviso</h3>
            <textarea
              className="announcement-textarea"
              value={newAnnouncement}
              onChange={(e) => setNewAnnouncement(e.target.value)}
              maxLength={200}
              rows={3}
              autoFocus
            />
            <div className="modal-buttons">
              <button
                className="button-secondary"
                onClick={() => setPostingAnnouncement(false)}
              >
                Cancelar
              </button>
              <button
                className="button-primary"
                onClick={handlePostAnnouncement}
              >
                Publicar
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast">
          <span>{toast.message}</span>
          <button
            className="toast-close"
            onClick={() => setToast(null)}
            aria-label="Fechar aviso"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
