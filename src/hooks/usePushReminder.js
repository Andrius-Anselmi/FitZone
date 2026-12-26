// Estado do lembrete por push neste celular, para o convite da tela de
// Horários e o interruptor da aba Você. `refreshKey` muda quando a tela
// volta a aparecer, para reler o estado (a outra tela pode ter mudado).
import { useEffect, useState } from "react";
import {
  disablePush,
  enablePush,
  getNudge,
  getPushStatus,
  pushSupported,
  saveNudge,
} from "../services/pushService";

export function usePushReminder(refreshKey) {
  // "checking" | "unsupported" | "denied" | "on" | "off"
  const [status, setStatus] = useState(() =>
    pushSupported() ? "checking" : "unsupported",
  );
  // Incentivo "bora treinar": true | false | null (não disponível)
  const [nudge, setNudgeState] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) return;
    let cancelled = false;
    getPushStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch(() => !cancelled && setStatus("off"));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (status !== "on") return;
    let cancelled = false;
    getNudge()
      .then((value) => !cancelled && setNudgeState(value))
      .catch(() => !cancelled && setNudgeState(null));
    return () => {
      cancelled = true;
    };
  }, [status, refreshKey]);

  // Chamar direto no onClick: o pedido de permissão precisa do toque.
  // Devolve a mensagem de erro, ou null se deu certo.
  async function enable() {
    setBusy(true);
    try {
      await enablePush();
      setStatus("on");
      return null;
    } catch (e) {
      setStatus(await getPushStatus().catch(() => "off"));
      return e.message || "Não foi possível ativar o lembrete.";
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      await disablePush();
      setStatus("off");
      return null;
    } catch (e) {
      return e.message || "Não foi possível desativar o lembrete.";
    } finally {
      setBusy(false);
    }
  }

  async function setNudge(enabled) {
    setBusy(true);
    try {
      setNudgeState(await saveNudge(enabled));
      return null;
    } catch (e) {
      return e.message || "Não foi possível mudar o incentivo.";
    } finally {
      setBusy(false);
    }
  }

  return { status, busy, enable, disable, nudge, setNudge };
}
