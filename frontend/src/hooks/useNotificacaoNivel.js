import { useCallback, useEffect, useRef, useState } from "react";

export function useNotificacaoNivel({ emNivelCritico, porcentagem, distanciaCm }) {
  const suportado = typeof window !== "undefined" && "Notification" in window;

  const [permissao, setPermissao] = useState(() =>
    suportado ? Notification.permission : "unsupported"
  );

  const estavaCriticoRef = useRef(false);

  // Registra o Service Worker (necessário para barra de notificações no Android)
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  const enviarNotificacao = useCallback(async (titulo, corpo) => {
    if (!suportado || Notification.permission !== "granted") return;

    const opcoes = {
      body: corpo,
      tag: "hydromonitor-nivel-critico", // substitui alerta anterior em vez de empilhar vários
      renotify: true,
      requireInteraction: true, // mantém visível no PC até o usuário ver
      vibrate: [250, 100, 250, 100, 400], // vibração no celular
    };

    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(titulo, opcoes);
        return;
      }
    } catch {
      // Cai no fallback abaixo se o SW ainda não estiver ativo
    }

    new Notification(titulo, opcoes);
  }, [suportado]);

  // Navegadores exigem clique do usuário para abrir o pedido de permissão
  const solicitarPermissao = useCallback(async () => {
    if (!suportado) return "unsupported";

    const resultado = await Notification.requestPermission();
    setPermissao(resultado);

    if (resultado === "granted") {
      await enviarNotificacao(
        "HydroMonitor — Alertas ativados",
        "Você será avisado aqui quando o nível da água entrar em estado crítico."
      );
    }

    return resultado;
  }, [suportado, enviarNotificacao]);

  // Dispara automaticamente apenas na transição para nível crítico
  useEffect(() => {
    if (emNivelCritico && !estavaCriticoRef.current) {
      const detalhes = [
        porcentagem != null ? `Nível atual: ${porcentagem}%` : null,
        distanciaCm != null ? `Distância: ${distanciaCm} cm` : null,
      ]
        .filter(Boolean)
        .join(" • ");

      enviarNotificacao(
        "⚠️ Nível de água CRÍTICO — HydroMonitor",
        detalhes || "O reservatório atingiu o nível crítico. Verifique a válvula."
      );
    }

    estavaCriticoRef.current = Boolean(emNivelCritico);
  }, [emNivelCritico, porcentagem, distanciaCm, enviarNotificacao]);

  return {
    suportado,
    permissao,
    solicitarPermissao,
  };
}