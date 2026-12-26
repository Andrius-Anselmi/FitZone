// Lembrete por push: liga, desliga e confere se este celular recebe o
// aviso de 15 minutos antes da reserva. Quem envia é a Edge Function
// lembrete-reservas (pasta supabase/functions).
import { supabase } from "../supabaseClient";

// Chave pública VAPID: é pública por natureza (vai para o celular). A
// privada fica só nos segredos da Edge Function.
const VAPID_PUBLIC_KEY =
  "BFDlgQ2VACKT0sDzRVcKBiqB4pzAR5w2LDaeHXMd6DztAvgJ8FsKeuEEIVkrv1MPcmQbya4nMaJy8Ihq7rBfaD4";

// "Agora não" no convite, ou lembrete desligado na aba Você: o convite da
// tela de Horários não aparece mais neste celular.
export const REMINDER_DISMISSED_KEY = "lembreteDispensado";

function base64UrlToBytes(value) {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

// No iPhone, só existe com o app adicionado à tela de início (iOS 16.4+)
export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function saveSubscription(subscription) {
  const { endpoint, keys } = subscription.toJSON();
  const { error } = await supabase.rpc("salvar_inscricao_push", {
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
  });
  if (error) throw error;
}

let syncedThisSession = false;

// "unsupported" | "denied" | "on" | "off"
export async function getPushStatus() {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration
    ? await registration.pushManager.getSubscription()
    : null;
  if (Notification.permission !== "granted" || !subscription) return "off";

  // Regrava uma vez por sessão: se outra conta entrou neste celular, o
  // lembrete passa a ir para quem está logado agora.
  if (!syncedThisSession) {
    syncedThisSession = true;
    saveSubscription(subscription).catch(() => {
      syncedThisSession = false;
    });
  }
  return "on";
}

export async function enablePush() {
  // Tem que ser a primeira coisa depois do toque: o iPhone só mostra o
  // pedido de permissão em resposta direta a um toque.
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "As notificações foram bloqueadas. Libere nos ajustes do celular."
        : "A permissão para notificações não foi concedida.",
    );
  }

  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY),
    }));

  await saveSubscription(subscription);
  syncedThisSession = true;
}

async function currentEndpoint() {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  return subscription?.endpoint;
}

// Incentivo "bora treinar" neste celular: true, false, ou null quando ainda
// não há inscrição gravada (ou o banco ainda não tem a função).
export async function getNudge() {
  const endpoint = await currentEndpoint();
  if (!endpoint) return null;
  const { data, error } = await supabase.rpc("ler_incentivo_push", {
    p_endpoint: endpoint,
  });
  return error ? null : data;
}

export async function saveNudge(enabled) {
  const { data, error } = await supabase.rpc("definir_incentivo_push", {
    p_endpoint: await currentEndpoint(),
    p_ativo: enabled,
  });
  if (error) throw error;
  if (data === null) throw new Error("Ative o lembrete neste celular antes.");
  return data;
}

export async function disablePush() {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration
    ? await registration.pushManager.getSubscription()
    : null;
  if (!subscription) return;

  const { error } = await supabase.rpc("remover_inscricao_push", {
    p_endpoint: subscription.endpoint,
  });
  if (error) throw error;
  await subscription.unsubscribe();
}
