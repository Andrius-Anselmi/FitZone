// Aba "Você": a semana de treinos, os próximos horários marcados (com o
// lembrete) e os treinos feitos, mês a mês, com as anotações. Reaproveita o
// cabeçalho e a lista agrupada da tela de Horários (HomeScreen.css).
import { useEffect, useMemo, useState } from "react";
import { getCurrentUser } from "../services/authService";
import { getUserReservations } from "../services/reservationsService";
import { getPhoto, savePhotoData } from "../services/activityPhotos";
import AvatarCropper from "./AvatarCropper";
import { getNote, saveNote } from "../services/activityNotes";
import FlameIcon from "./FlameIcon";
import {
  BellIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  MegaphoneIcon,
} from "./icons";
import { usePushReminder } from "../hooks/usePushReminder";
import { REMINDER_DISMISSED_KEY } from "../services/pushService";
import { addDays, formatDate, formatLongDate, MONTHS } from "../utils/dates";
import { parseDay, slotEnd, weekStart, weekStreak } from "../utils/streak";
import "./ProfileScreen.css";

const REMINDER_HINTS = {
  on: "Ativado neste celular.",
  off: "Receba um aviso antes de cada treino.",
  denied: "Notificações bloqueadas nos ajustes do celular.",
  unsupported: "Disponível com o app adicionado à tela de início.",
  checking: "",
};

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function initials(name = "") {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] || "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

// Botão que abre a câmera/galeria e devolve o arquivo escolhido.
function FilePick({ onFile, className, children, label }) {
  return (
    <label className={className} aria-label={label}>
      {children}
      <input
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

// Linha com interruptor. `checked` null: só o texto, sem interruptor (ex.:
// notificações bloqueadas no celular).
function SwitchRow({ Icon, title, hint, checked, disabled, onToggle }) {
  return (
    <li className="slot pf-reminder">
      <span className="pf-reminder-icon">
        <Icon size={20} />
      </span>
      <span className="pf-reminder-text">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
      {checked !== null && (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={title}
          className={`pf-switch ${checked ? "is-on" : ""}`}
          disabled={disabled}
          onClick={onToggle}
        >
          <span />
        </button>
      )}
    </li>
  );
}

export default function ProfileScreen({ active }) {
  const [user, setUser] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [avatar, setAvatar] = useState(null);
  const [cropFile, setCropFile] = useState(null);
  // { [chaveMes]: bool }. Sem valor, vale o padrão: só o mês mais recente aberto
  const [openMonths, setOpenMonths] = useState({});
  const [notes, setNotes] = useState({}); // { [idReserva]: texto }
  const [openId, setOpenId] = useState(null); // treino expandido
  const [mode, setMode] = useState("read"); // "read" | "edit"
  const [draft, setDraft] = useState("");
  const [toast, setToast] = useState("");
  const reminder = usePushReminder(active);

  async function toggleReminder() {
    const turningOff = reminder.status === "on";
    const failure = turningOff
      ? await reminder.disable()
      : await reminder.enable();
    if (failure) flash(failure);
    // Quem desligou de propósito não precisa ver o convite de novo
    else if (turningOff) localStorage.setItem(REMINDER_DISMISSED_KEY, "1");
  }

  async function toggleNudge() {
    const failure = await reminder.setNudge(!reminder.nudge);
    if (failure) flash(failure);
  }

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    (async () => {
      try {
        const u = await getCurrentUser();
        const list = await getUserReservations(u.id);
        if (cancelled) return;
        setUser(u);
        setItems(list);

        setAvatar(getPhoto(`avatar-${u.id}`));
        const loaded = {};
        list.forEach((r) => {
          const n = getNote(r.id);
          if (n) loaded[r.id] = n;
        });
        setNotes(loaded);
        setError("");
      } catch (e) {
        if (!cancelled)
          setError(e.message || "Não foi possível carregar seu histórico.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [active]);

  function flash(msg) {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }

  function confirmCrop(dataUrl) {
    try {
      setAvatar(savePhotoData(`avatar-${user?.id}`, dataUrl));
    } catch (e) {
      flash(e.message);
    }
    setCropFile(null);
  }

  function toggleRow(r) {
    if (openId === r.id) return setOpenId(null);
    setOpenId(r.id);
    setDraft(notes[r.id] || "");
    setMode(notes[r.id] ? "read" : "edit");
  }

  function submitNote(id) {
    try {
      const text = saveNote(id, draft);
      setNotes((n) => {
        const next = { ...n };
        if (text) next[id] = text;
        else delete next[id];
        return next;
      });
      setMode("read");
      if (!text) setOpenId(null);
    } catch (e) {
      flash(e.message);
    }
  }

  const { total, months, upcoming, monthCount, weekDays, streak } = useMemo(() => {
    const now = new Date();
    const finished = items.filter((r) => slotEnd(r) <= now);
    // A lista vem do mais novo para o mais antigo; o próximo treino vem primeiro
    const next = items.filter((r) => slotEnd(r) > now).reverse();

    const grouped = [];
    finished.forEach((r) => {
      const d = parseDay(r.date);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      let group = grouped.find((g) => g.key === key);
      if (!group) {
        const year =
          d.getFullYear() === now.getFullYear() ? "" : ` de ${d.getFullYear()}`;
        group = { key, label: `${MONTHS[d.getMonth()]}${year}`, rows: [] };
        grouped.push(group);
      }
      group.rows.push(r);
    });

    const currentKey = `${now.getFullYear()}-${now.getMonth()}`;
    const today = formatDate(now);
    const start = weekStart(now);
    const week = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      const iso = formatDate(day);
      return {
        iso,
        label: iso === today ? "hoje" : WEEKDAYS[day.getDay()],
        number: day.getDate(),
        trained: finished.some((r) => r.date === iso),
        booked: next.some((r) => r.date === iso),
        today: iso === today,
      };
    });

    return {
      total: finished.length,
      months: grouped,
      upcoming: next,
      monthCount: grouped.find((g) => g.key === currentKey)?.rows.length || 0,
      weekDays: week,
      streak: weekStreak(items, now),
    };
  }, [items]);

  // O tema é escolhido na tela de Horários; relido sempre que a aba muda
  const theme = localStorage.getItem("homeTheme") || "light";
  const ready = !loading && !error;
  const canSwitch = reminder.status === "on" || reminder.status === "off";

  function renderDate(r) {
    const d = parseDay(r.date);
    return (
      <span className="slot-time pf-date">
        <strong>{d.getDate()}</strong>
        <small>{WEEKDAYS[d.getDay()]}</small>
      </span>
    );
  }

  function renderDone(r) {
    const note = notes[r.id];
    const open = openId === r.id;
    return (
      <li key={r.id} className={`slot ${open ? "is-open" : ""}`}>
        <button
          type="button"
          className="slot-row pf-row"
          aria-expanded={open}
          aria-label={`${formatLongDate(r.date)}, ${r.startTime} às ${r.endTime}. ${
            note ? "Ver anotação" : "Anotar treino"
          }`}
          onClick={() => toggleRow(r)}
        >
          {renderDate(r)}
          <span className="slot-info pf-info">
            <span className="pf-hours">
              {r.startTime} às {r.endTime}
            </span>
            {note && !open && <span className="pf-preview">{note}</span>}
          </span>
          {note || open ? (
            <span className="pf-chevron">
              <ChevronDownIcon size={18} />
            </span>
          ) : (
            <span className="pf-add">Anotar</span>
          )}
        </button>

        {open && mode === "read" && (
          <div className="pf-body">
            <p className="pf-note">{note}</p>
            <button
              type="button"
              className="slot-action"
              onClick={() => setMode("edit")}
            >
              Editar anotação
            </button>
          </div>
        )}

        {open && mode === "edit" && (
          <div className="pf-body">
            <textarea
              className="pf-textarea"
              autoFocus
              rows={4}
              maxLength={600}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Anotação do treino"
              placeholder="Ex.: perna, agachamento 4x8, leg press, stiff"
            />
            <div className="pf-editor-actions">
              <button
                type="button"
                className="slot-action"
                onClick={() => (note ? setMode("read") : setOpenId(null))}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="slot-action pf-save"
                onClick={() => submitNote(r.id)}
              >
                Salvar
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="home-container profile-screen" data-theme={theme}>
      <header className="app-header">
        <div className="app-header-row pf-header-row">
          <div className="pf-id">
            <h1
              className={`app-title pf-name ${
                user?.name?.length > 24 ? "is-long" : ""
              }`}
            >
              {user?.name || "Você"}
            </h1>
            <p className="app-subtitle">
              {user ? `Apto ${user.apartment}` : "\u00a0"}
            </p>
          </div>
          <FilePick
            className="pf-avatar"
            label="Trocar foto de perfil"
            onFile={setCropFile}
          >
            {avatar ? (
              <img src={avatar} alt="" />
            ) : (
              <span>{initials(user?.name)}</span>
            )}
            <span className="pf-avatar-cam">
              <CameraIcon size={14} />
            </span>
          </FilePick>
        </div>
      </header>

      <main className="home-body">
        {loading && (
          <span className="hs-skel pf-skel-week" aria-hidden="true" />
        )}

        {error && (
          <p className="hs-message hs-error">
            Não foi possível carregar seus treinos: {error}
          </p>
        )}

        {ready && (
          <section className="pf-week" aria-label="Sua semana">
            <p className="pf-streak">
              <FlameIcon size={30} muted={streak === 0} />
              {streak === 0
                ? "Treine esta semana para começar uma sequência"
                : streak === 1
                  ? "1 semana seguida"
                  : `${streak} semanas seguidas`}
            </p>
            <ol className="pf-days">
              {weekDays.map((d) => (
                <li
                  key={d.iso}
                  className={`pf-day ${d.trained ? "is-done" : ""} ${
                    d.booked ? "is-booked" : ""
                  } ${d.today ? "is-today" : ""}`}
                >
                  <span className="pf-day-label">{d.label}</span>
                  <span className="pf-day-mark">
                    {d.trained ? <CheckIcon size={18} /> : d.number}
                  </span>
                  <span className="pf-sr">
                    {d.trained ? "treinou" : d.booked ? "treino marcado" : ""}
                  </span>
                </li>
              ))}
            </ol>
            {total > 0 && (
              <p className="pf-totals">
                <span>
                  <strong>{monthCount}</strong> neste mês
                </span>
                <span>
                  <strong>{total}</strong> no total
                </span>
              </p>
            )}
          </section>
        )}

        <div className="day-heading">
          <h2>Próximos treinos</h2>
        </div>
        <ul className="slot-group">
          {loading && (
            <li className="slot pf-upcoming" aria-hidden="true">
              <span className="hs-skel pf-skel-line" />
            </li>
          )}
          {ready && upcoming.length === 0 && (
            <li className="slot pf-empty">
              Nenhum treino marcado. Reserve um horário na aba Horários.
            </li>
          )}
          {upcoming.map((r) => (
            <li key={r.id} className="slot pf-upcoming">
              {renderDate(r)}
              <span className="slot-info pf-hours">
                {r.startTime} às {r.endTime}
              </span>
              <span className="slot-tag">
                <CheckIcon size={14} />
                Reservado
              </span>
            </li>
          ))}
          <SwitchRow
            Icon={BellIcon}
            title="Lembrete 15 minutos antes"
            hint={REMINDER_HINTS[reminder.status]}
            checked={canSwitch ? reminder.status === "on" : null}
            disabled={reminder.busy}
            onToggle={toggleReminder}
          />
          {reminder.status === "on" && reminder.nudge !== null && (
            <SwitchRow
              Icon={MegaphoneIcon}
              title="Bora treinar"
              hint="Um aviso às 18h, de segunda a sexta, se você ainda não treinou."
              checked={reminder.nudge}
              disabled={reminder.busy}
              onToggle={toggleNudge}
            />
          )}
        </ul>

        {ready && months.length > 0 && (
          <>
            <div className="day-heading">
              <h2>Treinos feitos</h2>
            </div>
            {months.map((m, i) => {
              const isOpen = openMonths[m.key] ?? i === 0;
              return (
                <section key={m.key} className="slot-group">
                  <button
                    type="button"
                    className={`pf-month ${isOpen ? "is-open" : ""}`}
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpenMonths((o) => ({ ...o, [m.key]: !isOpen }))
                    }
                  >
                    <span className="pf-month-name">{m.label}</span>
                    <span className="pf-month-count">
                      {m.rows.length}{" "}
                      {m.rows.length === 1 ? "treino" : "treinos"}
                    </span>
                    <ChevronDownIcon size={18} />
                  </button>
                  {isOpen && (
                    <ul className="pf-month-rows">{m.rows.map(renderDone)}</ul>
                  )}
                </section>
              );
            })}
          </>
        )}
      </main>

      {cropFile && (
        <AvatarCropper
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onConfirm={confirmCrop}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
