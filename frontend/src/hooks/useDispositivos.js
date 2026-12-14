import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";
import { aguardarAckMqtt } from "./useMQTT";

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

function obterChaveCache(usuarioId) {
  return usuarioId ? `hydrosaver-devices-${usuarioId}` : null;
}

function lerCacheDispositivos(usuarioId) {
  const chave = obterChaveCache(usuarioId);
  if (!chave) return [];
  try {
    const bruto = localStorage.getItem(chave);
    if (!bruto) return [];
    const parsed = JSON.parse(bruto);
    return Array.isArray(parsed) ? parsed.map(normalizarDispositivo).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function salvarCacheDispositivos(usuarioId, lista) {
  const chave = obterChaveCache(usuarioId);
  if (!chave) return;
  try {
    localStorage.setItem(chave, JSON.stringify(lista));
  } catch {
    // Ignora falha de quota do storage
  }
}

function obterMensagemAckExecutado(cmd, mensagemServidor) {
  if (mensagemServidor) return mensagemServidor;
  if (cmd === "MUTE") return "Alarme atualizado no ESP32.";
  if (cmd === "SERVO") return "Válvula acionada no ESP32.";
  return "Comando executado pelo ESP32.";
}

export function useDispositivos({
  usuario, dispositivoAtivo, setDispositivoAtivo, mqttConectado,
  telemetria = null, setTelemetria, setHistorico, setServidorAtivo, setDrawerAberto,
}) {
  const [dispositivos, setDispositivos] = useState(() => lerCacheDispositivos(usuario?.id));
  const [enviandoComando, setEnviandoComando] = useState(false);
  const [comandoEmExecucao, setComandoEmExecucao] = useState(null);
  const [statusComando, setStatusComando] = useState(null);

  const timerStatusComandoRef = useRef(null);
  const timerConclusaoAcaoRef = useRef(null);
  const acaoPendenteRef = useRef(null);
  const usuarioId = usuario?.id ?? null;

  useEffect(() => {
    if (!usuarioId) {
      setDispositivos([]);
      setDispositivoAtivo(null);
      return;
    }
    const cache = lerCacheDispositivos(usuarioId);
    if (cache.length > 0) {
      setDispositivos(cache);
      const ativoCache = cache.find((d) => d.conectado) || null;
      setDispositivoAtivo((prev) => prev || ativoCache);
    }
  }, [usuarioId, setDispositivoAtivo]);

  const finalizarExecucaoComando = useCallback(() => {
    if (timerConclusaoAcaoRef.current) {
      clearTimeout(timerConclusaoAcaoRef.current);
      timerConclusaoAcaoRef.current = null;
    }
    acaoPendenteRef.current = null;
    setComandoEmExecucao(null);
  }, []);

  const limparStatusComando = useCallback(() => {
    if (timerStatusComandoRef.current) {
      clearTimeout(timerStatusComandoRef.current);
      timerStatusComandoRef.current = null;
    }
    finalizarExecucaoComando();
    setStatusComando(null);
  }, [finalizarExecucaoComando]);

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
      if (timerConclusaoAcaoRef.current) {
        clearTimeout(timerConclusaoAcaoRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const pendente = acaoPendenteRef.current;
    if (!pendente || !pendente.ackConfirmado || !telemetria) return;

    const servoConcluido =
      pendente.cmd === "SERVO" &&
      pendente.servoInicial !== null &&
      telemetria.servo_angulo !== pendente.servoInicial;

    const muteConcluido =
      pendente.cmd === "MUTE" && Boolean(telemetria.alarme_silenciado);

    if (servoConcluido || muteConcluido) {
      if (timerConclusaoAcaoRef.current) {
        clearTimeout(timerConclusaoAcaoRef.current);
      }
      timerConclusaoAcaoRef.current = setTimeout(() => {
        finalizarExecucaoComando();
      }, servoConcluido ? 450 : 150);
    }
  }, [telemetria, finalizarExecucaoComando]);

  const carregarDispositivosUsuario = useCallback(async () => {
    if (!usuarioId) {
      setDispositivos([]);
      setDispositivoAtivo(null);
      return;
    }

    try {
      const res = await apiFetch(
        `/api/dispositivos?usuario_id=${encodeURIComponent(usuarioId)}`
      );
      if (!res.ok) throw new Error("Falha ao buscar dispositivos");
      const data = await res.json();
      setServidorAtivo(true);

      const lista = (data.dispositivos || []).map(normalizarDispositivo);
      setDispositivos(lista);
      salvarCacheDispositivos(usuarioId, lista);

      const ativoNoBanco = lista.find((d) => d.conectado) || null;
      setDispositivoAtivo((prev) => {
        if (!ativoNoBanco) return null;
        if (
          prev &&
          prev.id === ativoNoBanco.id &&
          prev.nome === ativoNoBanco.nome &&
          prev.profundidade === ativoNoBanco.profundidade
        ) {
          return prev;
        }
        return ativoNoBanco;
      });
    } catch (err) {
      console.error("Erro ao carregar dispositivos da conta:", err);
      setServidorAtivo(false);
    }
  }, [usuarioId, setDispositivoAtivo, setServidorAtivo]);

  useEffect(() => {
    carregarDispositivosUsuario();
  }, [carregarDispositivosUsuario]);

  async function enviarComandoParaDispositivo(deviceId, cmd, opcoes = {}) {
    const { silencioso = false } = opcoes;
    if (!deviceId || !mqttConectado) return false;

    const devIdNorm = String(deviceId).trim().toUpperCase();

    if (!silencioso) {
      if (timerConclusaoAcaoRef.current) {
        clearTimeout(timerConclusaoAcaoRef.current);
        timerConclusaoAcaoRef.current = null;
      }
      acaoPendenteRef.current = {
        cmd,
        comandoId: null,
        servoInicial: telemetria?.servo_angulo ?? null,
        ackConfirmado: false,
      };
      setComandoEmExecucao(cmd);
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
          device_id: devIdNorm,
          comando: cmd,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) {
        throw new Error(data.erro || `Falha ao publicar comando (${res.status})`);
      }

      let ackStatus = String(data.ack_status || data.status || "").toLowerCase();

      if (ackStatus === "aguardando_ws" && data.comando_id) {
        if (!silencioso && acaoPendenteRef.current) {
          acaoPendenteRef.current.comandoId = data.comando_id;
        }
        setEnviandoComando(false);

        const resultadoWs = await aguardarAckMqtt(data.comando_id, 10000);

        if (!silencioso && acaoPendenteRef.current?.comandoId !== data.comando_id) {
          return resultadoWs === "executado";
        }

        ackStatus = resultadoWs;

        if (resultadoWs === "executado" || resultadoWs === "recusado") {
          apiFetch(`/api/comandos/${encodeURIComponent(data.comando_id)}/confirmar`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              device_id: devIdNorm,
              status: resultadoWs,
            }),
          }).catch(() => {});
        }
      }

      if (ackStatus === "executado" || data.confirmado === true || ackStatus === "confirmado_por_telemetria") {
        if (!silencioso) {
          definirStatusComandoTemporario({
            estado: "executado",
            comando: cmd,
            mensagem: obterMensagemAckExecutado(cmd, data.mensagem),
          });
          if (acaoPendenteRef.current) {
            acaoPendenteRef.current.ackConfirmado = true;
          }
          timerConclusaoAcaoRef.current = setTimeout(() => {
            finalizarExecucaoComando();
          }, cmd === "SERVO" ? 1400 : 700);
        }
        return true;
      }

      if (ackStatus === "recusado" || res.status === 409) {
        if (!silencioso) {
          finalizarExecucaoComando();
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

      if (!silencioso) {
        finalizarExecucaoComando();
        definirStatusComandoTemporario({
          estado: "pendente",
          comando: cmd,
          mensagem:
            data.mensagem ||
            "Comando enviado, mas o ESP32 não respondeu a tempo.",
        });
      }
      return true;
    } catch (err) {
      console.error("Erro ao enviar comando via MQTT:", err);
      if (!silencioso) {
        finalizarExecucaoComando();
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

  async function handleConectarDispositivo(dev) {
    const devNorm = normalizarDispositivo(dev);

    limparStatusComando();
    setTelemetria(null);
    setHistorico([]);
    setDispositivoAtivo(devNorm);
    setDispositivos((prev) => {
      const atualizada = prev.map((d) => ({ ...d, conectado: d.id === devNorm.id }));
      salvarCacheDispositivos(usuarioId, atualizada);
      return atualizada;
    });
    setDrawerAberto(false);

    enviarComandoParaDispositivo(
      devNorm.id,
      `PROFUNDIDADE:${devNorm.profundidade}`,
      { silencioso: true }
    );

    if (!usuarioId) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(devNorm.id)}/conexao`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario_id: usuarioId, conectado: true }),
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
    setDispositivos((prev) => {
      const atualizada = prev.map((d) => ({ ...d, conectado: false }));
      salvarCacheDispositivos(usuarioId, atualizada);
      return atualizada;
    });

    if (!usuarioId || !idAtual) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(idAtual)}/conexao`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario_id: usuarioId, conectado: false }),
        }
      );
    } catch (err) {
      console.error("Erro ao desconectar dispositivo no servidor:", err);
    }
  }

  async function handleAdicionarDispositivo(novoDev) {
    const devNorm = normalizarDispositivo({ ...novoDev, conectado: true });

    if (!usuarioId) {
      return { ok: false, erro: "Faça login novamente para parear dispositivos." };
    }

    try {
      const res = await apiFetch(`/api/dispositivos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          usuario_id: usuarioId,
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
        const atualizada = [...semAtual, salvo];
        salvarCacheDispositivos(usuarioId, atualizada);
        return atualizada;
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
    setDispositivos((prev) => {
      const atualizada = prev.map((d) =>
        d.id === deviceId ? normalizarDispositivo({ ...d, profundidade }) : d
      );
      salvarCacheDispositivos(usuarioId, atualizada);
      return atualizada;
    });

    if (dispositivoAtivo?.id === deviceId) {
      setDispositivoAtivo((prev) =>
        prev ? normalizarDispositivo({ ...prev, profundidade }) : prev
      );
    }

    if (usuarioId) {
      try {
        await apiFetch(
          `/api/dispositivos/${encodeURIComponent(deviceId)}/profundidade`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              usuario_id: usuarioId,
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
    setDispositivos((prev) => {
      const atualizada = prev.filter((d) => d.id !== id);
      salvarCacheDispositivos(usuarioId, atualizada);
      return atualizada;
    });
    if (dispositivoAtivo?.id === id) {
      limparStatusComando();
      setDispositivoAtivo(null);
      setTelemetria(null);
      setHistorico([]);
    }

    if (!usuarioId) return;
    try {
      await apiFetch(
        `/api/dispositivos/${encodeURIComponent(id)}?usuario_id=${encodeURIComponent(usuarioId)}`,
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
    comandoEmExecucao,
    statusComando,
    limparStatusComando,
    handleConectarDispositivo,
    handleDesconectarDispositivo,
    handleAdicionarDispositivo,
    handleAtualizarProfundidade,
    handleRemoverDispositivo,
  };
}