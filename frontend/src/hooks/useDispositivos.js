import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";

import { PROFUNDIDADE_PADRAO_CM, PROFUNDIDADE_MIN_CM, PROFUNDIDADE_MAX_CM } from "../config";

function normalizarDispositivo(dev) {
  if (!dev) return null;
  const profundidade = Number(dev.profundidade ?? dev.profundidade_cm);
  const profValida =
    Number.isFinite(profundidade) && profundidade >= PROFUNDIDADE_MIN_CM && profundidade <= PROFUNDIDADE_MAX_CM
      ? profundidade
      : PROFUNDIDADE_PADRAO_CM;

  return {
    ...dev,
    id: String(dev.id || "").trim().toUpperCase(),
    profundidade: profValida,
  };
}

function obterMensagemAckExecutado(cmd, mensagemServidor) {
  if (mensagemServidor) return mensagemServidor;
  if (cmd === "MUTE") return "Alarme atualizado no ESP32.";
  if (cmd === "SERVO") return "Válvula acionada no ESP32.";
  return "Comando executado pelo ESP32.";
}

// O aparelho ativo e a disponibilidade do servidor são compartilhados pelos hooks.
export function useDispositivos({
  usuario, dispositivoAtivo, setDispositivoAtivo, mqttConectado,
  setTelemetria, setHistorico, setServidorAtivo, setDrawerAberto,
}) {
  const [dispositivos, setDispositivos] = useState([]);
  const [enviandoComando, setEnviandoComando] = useState(false);
  const [statusComando, setStatusComando] = useState(null);
  const timerStatusComandoRef = useRef(null);

  const limparStatusComando = useCallback(() => {
    if (timerStatusComandoRef.current) {
      clearTimeout(timerStatusComandoRef.current);
      timerStatusComandoRef.current = null;
    }
    setStatusComando(null);
  }, []);

  const definirStatusComandoTemporario = useCallback((novoStatus, duracaoMs = 5000) => {
    if (timerStatusComandoRef.current) {
      clearTimeout(timerStatusComandoRef.current);
      timerStatusComandoRef.current = null;
    }
    setStatusComando(novoStatus);
    if (novoStatus && duracaoMs > 0) {
      timerStatusComandoRef.current = setTimeout(() => {
        setStatusComando(null);
        timerStatusComandoRef.current = null;
      }, duracaoMs);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (timerStatusComandoRef.current) {
        clearTimeout(timerStatusComandoRef.current);
      }
    };
  }, []);

  // --- CARREGA OS DISPOSITIVOS DA CONTA DO USUÁRIO NO BANCO (SQLITE) ---
  const carregarDispositivosUsuario = useCallback(async () => {
    if (!usuario?.id) {
      setDispositivos([]);
      setDispositivoAtivo(null);
      return;
    }

    try {
      const res = await apiFetch(
        `/api/dispositivos?usuario_id=${encodeURIComponent(usuario.id)}`
      );
      if (!res.ok) throw new Error("Falha ao buscar dispositivos");
      const data = await res.json();
      setServidorAtivo(true);

      const lista = (data.dispositivos || []).map(normalizarDispositivo);
      setDispositivos(lista);

      const ativoNoBanco = lista.find((d) => d.conectado) || null;
      setDispositivoAtivo(ativoNoBanco);
    } catch (err) {
      console.error("Erro ao carregar dispositivos da conta:", err);
      setServidorAtivo(false);
    }
  }, [usuario?.id]);

  useEffect(() => {
    carregarDispositivosUsuario();
  }, [carregarDispositivosUsuario]);

  // --- COMANDOS VIA API REST -> MQTT (PRESERVA O LOG NO SQLITE E LÊ O ACK) ---
  async function enviarComandoParaDispositivo(deviceId, cmd, opcoes = {}) {
    const { silencioso = false } = opcoes;
    if (!deviceId || !mqttConectado) return false;

    if (!silencioso) {
      setEnviandoComando(true);
      definirStatusComandoTemporario(
        {
          estado: "enviando",
          comando: cmd,
          mensagem: "Aguardando confirmação do ESP32...",
        },
        0
      );
    }

    try {
      const res = await apiFetch(`/api/comandos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: String(deviceId).trim().toUpperCase(),
          comando: cmd,
        }),
      });

      const data = await res.json().catch(() => ({}));
      const ackStatus = String(data.ack_status || data.status || "").toLowerCase();

      if (ackStatus === "executado" || data.confirmado === true) {
        if (!silencioso) {
          definirStatusComandoTemporario({
            estado: "executado",
            comando: cmd,
            mensagem: obterMensagemAckExecutado(cmd, data.mensagem),
          });
        }
        return true;
      }

      if (ackStatus === "recusado" || res.status === 409) {
        if (!silencioso) {
          definirStatusComandoTemporario(
            {
              estado: "recusado",
              comando: cmd,
              mensagem:
                data.erro ||
                data.mensagem ||
                "Comando recusado pela proteção do ESP32.",
            },
            6500
          );
        }
        return false;
      }

      if (res.ok) {
        if (!silencioso) {
          definirStatusComandoTemporario({
            estado: "pendente",
            comando: cmd,
            mensagem:
              data.mensagem ||
              "Comando enviado, mas o ESP32 não respondeu a tempo.",
          });
        }
        return true;
      }

      throw new Error(data.erro || `Falha ao publicar comando (${res.status})`);
    } catch (err) {
      console.error("Erro ao enviar comando via MQTT:", err);
      if (!silencioso) {
        definirStatusComandoTemporario({
          estado: "erro",
          comando: cmd,
          mensagem: err?.message || "Erro ao enviar comando para o dispositivo.",
        });
      }
      return false;
    } finally {
      if (!silencioso) {
        setEnviandoComando(false);
      }
    }
  }

  function enviarComando(cmd) {
    if (!dispositivoAtivo) return false;
    return enviarComandoParaDispositivo(dispositivoAtivo.id, cmd, {
      silencioso: false,
    });
  }

  // --- AÇÕES DA GAVETA DE DISPOSITIVOS (PERSISTIDAS NO SQLITE) ---
  async function handleConectarDispositivo(dev) {
    const devNorm = normalizarDispositivo(dev);

    limparStatusComando();
    setTelemetria(null);
    setHistorico([]);
    setDispositivoAtivo(devNorm);
    setDispositivos((prev) =>
      prev.map((d) => ({ ...d, conectado: d.id === devNorm.id }))
    );
    setDrawerAberto(false);

    enviarComandoParaDispositivo(
      devNorm.id,
      `PROFUNDIDADE:${devNorm.profundidade}`,
      { silencioso: true }
    );

    if (!usuario?.id) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(devNorm.id)}/conexao`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario_id: usuario.id, conectado: true }),
        }
      );
    } catch (err) {
      console.error("Erro ao conectar dispositivo no servidor:", err);
    }
  }

  async function handleDesconectarDispositivo() {
    const idAtual = dispositivoAtivo?.id;

    limparStatusComando();
    setDispositivoAtivo(null);
    setTelemetria(null);
    setHistorico([]);
    setDispositivos((prev) => prev.map((d) => ({ ...d, conectado: false })));

    if (!usuario?.id || !idAtual) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(idAtual)}/conexao`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario_id: usuario.id, conectado: false }),
        }
      );
    } catch (err) {
      console.error("Erro ao desconectar dispositivo no servidor:", err);
    }
  }

  async function handleAdicionarDispositivo(novoDev) {
    const devNorm = normalizarDispositivo({ ...novoDev, conectado: true });

    if (!usuario?.id) {
      return { ok: false, erro: "Faça login novamente para parear dispositivos." };
    }

    try {
      const res = await apiFetch(`/api/dispositivos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          usuario_id: usuario.id,
          device_id: devNorm.id,
          apelido: devNorm.nome,
          profundidade_cm: devNorm.profundidade,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          erro: data.erro || "Não foi possível parear o dispositivo.",
        };
      }

      const salvo = normalizarDispositivo(data.dispositivo);
      setDispositivos((prev) => {
        const semAtual = prev
          .filter((d) => d.id !== salvo.id)
          .map((d) => ({ ...d, conectado: false }));
        return [...semAtual, salvo];
      });

      limparStatusComando();
      setTelemetria(null);
      setHistorico([]);
      setDispositivoAtivo(salvo);
      setDrawerAberto(false);
      enviarComandoParaDispositivo(
        salvo.id,
        `PROFUNDIDADE:${salvo.profundidade}`,
        { silencioso: true }
      );
      return { ok: true };
    } catch (err) {
      console.error("Erro ao cadastrar dispositivo no servidor:", err);
      return { ok: false, erro: "Servidor fora do ar. Tente novamente." };
    }
  }

  async function handleAtualizarProfundidade(deviceId, profundidade) {
    setDispositivos((prev) =>
      prev.map((d) =>
        d.id === deviceId ? normalizarDispositivo({ ...d, profundidade }) : d
      )
    );

    if (dispositivoAtivo?.id === deviceId) {
      setDispositivoAtivo((prev) =>
        prev ? normalizarDispositivo({ ...prev, profundidade }) : prev
      );
    }

    if (usuario?.id) {
      try {
        await apiFetch(
          `/api/dispositivos/${encodeURIComponent(deviceId)}/profundidade`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              usuario_id: usuario.id,
              profundidade_cm: profundidade,
            }),
          }
        );
      } catch (err) {
        console.error("Erro ao salvar profundidade no servidor:", err);
      }
    }

    const enviadoMqtt = await enviarComandoParaDispositivo(
      deviceId,
      `PROFUNDIDADE:${profundidade}`,
      { silencioso: true }
    );

    return { enviadoMqtt };
  }

  async function handleRemoverDispositivo(id) {
    setDispositivos((prev) => prev.filter((d) => d.id !== id));
    if (dispositivoAtivo?.id === id) {
      limparStatusComando();
      setDispositivoAtivo(null);
      setTelemetria(null);
      setHistorico([]);
    }

    if (!usuario?.id) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(id)}?usuario_id=${encodeURIComponent(usuario.id)}`,
        { method: "DELETE" }
      );
    } catch (err) {
      console.error("Erro ao excluir dispositivo no servidor:", err);
    }
  }

  return {
    dispositivos,
    enviarComando,
    enviandoComando,
    statusComando,
    limparStatusComando,
    handleConectarDispositivo,
    handleDesconectarDispositivo,
    handleAdicionarDispositivo,
    handleAtualizarProfundidade,
    handleRemoverDispositivo,
  };
}