import { useCallback, useEffect, useRef, useState } from "react";

export function useNotificacaoNivel({
  emNivelCritico,
  porcentagem,
  distanciaCm,
  tampaAberta = false,
  luz,
  usuarioId,
  deviceId,
  nomeEstacao = "Reservatório",
  leituraValida = true,
  leitura,
}) {
  const notificacaoSuportada =
    typeof window !== "undefined" && "Notification" in window && window.isSecureContext;
  const [permissaoNotificacao, setPermissaoNotificacao] = useState(() =>
    notificacaoSuportada ? Notification.permission : "unsupported"
  );
  const chaveNotificacoes = `hydromonitor-notificacoes-${usuarioId ?? "anonimo"}`;
  const [preferenciaNotificacoes, setPreferenciaNotificacoes] = useState(null);
  let notificacoesPausadas = false;
  if (preferenciaNotificacoes?.chave === chaveNotificacoes) {
    notificacoesPausadas = preferenciaNotificacoes.pausadas;
  } else {
    try { notificacoesPausadas = localStorage.getItem(chaveNotificacoes) === "off"; } catch { }
  }
  const notificacoesAtivas = notificacaoSuportada &&
    permissaoNotificacao === "granted" && !notificacoesPausadas;
  const [solicitandoNotificacao, setSolicitandoNotificacao] = useState(false);
  const tituloNotificacao = !notificacaoSuportada
    ? "Notificações indisponíveis: use HTTPS ou localhost"
    : permissaoNotificacao === "denied"
      ? "Notificações bloqueadas — clique para saber como liberar"
      : notificacoesAtivas ? "Pausar notificações" : "Ativar notificações";

  const alertasNotificadosRef = useRef(new Map());

  // --- NOTIFICAÇÕES: permissão solicitada somente por ação do usuário ---
  useEffect(() => {
    if (!notificacaoSuportada) return;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch((erro) => {
        console.warn("Service Worker indisponível:", erro);
      });
    }

    let ativo = true;
    let statusPermissao;
    const sincronizarPermissao = () => {
      if (ativo) setPermissaoNotificacao(Notification.permission);
    };
    sincronizarPermissao();
    window.addEventListener("focus", sincronizarPermissao);
    document.addEventListener("visibilitychange", sincronizarPermissao);
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: "notifications" }).then((status) => {
        if (!ativo) return;
        statusPermissao = status;
        status.addEventListener("change", sincronizarPermissao);
        sincronizarPermissao();
      }).catch(() => { });
    }
    return () => {
      ativo = false;
      window.removeEventListener("focus", sincronizarPermissao);
      document.removeEventListener("visibilitychange", sincronizarPermissao);
      statusPermissao?.removeEventListener("change", sincronizarPermissao);
    };
  }, [notificacaoSuportada]);

  function salvarPreferenciaNotificacoes(pausadas) {
    setPreferenciaNotificacoes({ chave: chaveNotificacoes, pausadas });
    try {
      localStorage.setItem(chaveNotificacoes, pausadas ? "off" : "on");
    } catch { }
  }

  async function alternarNotificacoes() {
    if (!notificacaoSuportada) {
      window.alert("As notificações exigem um navegador compatível em HTTPS ou localhost.");
      return;
    }
    const permissao = Notification.permission;
    setPermissaoNotificacao(permissao);
    if (permissao === "denied") {
      window.alert("As notificações estão bloqueadas. Abra as permissões do site ao lado do endereço, permita Notificações e volte ao painel.");
      return;
    }
    if (permissao === "granted") {
      salvarPreferenciaNotificacoes(!notificacoesPausadas);
      return;
    }
    await solicitarPermissao();
  }

  const dispararNotificacao = useCallback(
    async (titulo, corpo, tag) => {
      if (!notificacaoSuportada || Notification.permission !== "granted") return false;
      const opcoes = {
        body: corpo,
        icon: `${window.location.origin}/logo-hydromonitor.png?v=2`,
        badge: `${window.location.origin}/logo-hydromonitor.png?v=2`,
        tag,
        renotify: true,
        requireInteraction: true,
        vibrate: [250, 100, 250, 100, 400],
      };
      try {
        if ("serviceWorker" in navigator) {
          // getRegistration não espera pela ativação como serviceWorker.ready.
          let reg = await navigator.serviceWorker.getRegistration();
          // No Android, aguarda brevemente a ativação, sem bloquear para sempre.
          if (reg && !reg.active) {
            let timer;
            try {
              reg = await Promise.race([
                navigator.serviceWorker.ready,
                new Promise(resolve => { timer = setTimeout(() => resolve(null), 2500); }),
              ]);
            } finally { clearTimeout(timer); }
          }
          if (reg?.active?.state === "activated") {
            await reg.showNotification(titulo, opcoes);
            return true;
          }
        }
      } catch (erro) {
        console.warn("Notificação pelo Service Worker falhou:", erro);
      }
      try {
        new Notification(titulo, opcoes);
        return true;
      } catch (erro) {
        console.warn("Notificação do navegador falhou:", erro);
        return false;
      }
    },
    [notificacaoSuportada]
  );

  const solicitarPermissao = useCallback(async () => {
    if (!notificacaoSuportada) return "unsupported";
    setSolicitandoNotificacao(true);
    try {
      const anterior = Notification.permission;
      const resultado = await Notification.requestPermission();
      setPermissaoNotificacao(resultado);
      if (resultado === "granted") {
        setPreferenciaNotificacoes({ chave: chaveNotificacoes, pausadas: false });
        try { localStorage.setItem(chaveNotificacoes, "on"); } catch { }
        if (anterior !== "granted") {
          await dispararNotificacao(
            "HydroMonitor — Alertas ativados",
            "Você será avisado sobre nível crítico e entrada de luz no reservatório.",
            `hydromonitor-alertas-ativados-${usuarioId ?? "anonimo"}`
          );
        }
      }
      return resultado;
    } catch (erro) {
      console.warn("Não foi possível solicitar notificações:", erro);
      return Notification.permission;
    } finally {
      setSolicitandoNotificacao(false);
    }
  }, [notificacaoSuportada, chaveNotificacoes, usuarioId, dispararNotificacao]);

  // Um aviso por condição, por conta e aparelho. Se o envio falhar,
  // permite uma nova tentativa após 15 segundos, na próxima leitura.
  useEffect(() => {
    if (!notificacoesAtivas) {
      alertasNotificadosRef.current.clear();
      return;
    }
    // Não interpretar perda de telemetria como normalização do reservatório.
    if (!leituraValida) return;
    const chave = `${usuarioId ?? "anonimo"}:${deviceId ?? "padrao"}`;
    const mapa = alertasNotificadosRef.current;
    let estados = mapa.get(chave);
    if (!estados) {
      estados = {};
      mapa.set(chave, estados);
    }
    function avaliar(tipo, condicao, titulo, corpo) {
      if (!condicao) {
        delete estados[tipo];
        return;
      }
      const anterior = estados[tipo];
      if (anterior?.enviado || anterior?.pendente || (anterior && Date.now() < anterior.tentarApos)) return;
      const tentativa = { pendente: true, enviado: false, tentarApos: 0 };
      estados[tipo] = tentativa;
      dispararNotificacao(titulo, corpo, `hydromonitor-${tipo}-${chave}`).then((enviado) => {
        if (mapa.get(chave) !== estados || estados[tipo] !== tentativa) return;
        tentativa.pendente = false;
        tentativa.enviado = enviado;
        tentativa.tentarApos = Date.now() + 15000;
      });
    }
    const nome = nomeEstacao || "Reservatório";
    const detalhes = [
      porcentagem != null ? `Nível atual: ${porcentagem}%` : null,
      distanciaCm != null ? `Distância: ${distanciaCm} cm` : null,
    ].filter(Boolean).join(" • ");
    avaliar("nivel-critico", Boolean(emNivelCritico), "Nível de água CRÍTICO",
      `${nome} atingiu nível crítico.${detalhes ? ` ${detalhes}.` : ""} Verifique o reservatório.`);
    avaliar("tampa", Boolean(tampaAberta), "Possível abertura ou dano na tampa",
      `${nome}: entrada de luz detectada${luz != null ? ` (LDR ${luz})` : ""}. Verifique se a tampa está aberta, mal encaixada ou danificada.`);
  }, [notificacoesAtivas, leituraValida, usuarioId, deviceId, nomeEstacao, emNivelCritico,
    porcentagem, distanciaCm, tampaAberta, luz, leitura, dispararNotificacao]);

  return {
    suportado: notificacaoSuportada,
    permissao: permissaoNotificacao,
    solicitarPermissao,
    notificacoesAtivas,
    solicitandoNotificacao,
    tituloNotificacao,
    alternarNotificacoes,
  };
}