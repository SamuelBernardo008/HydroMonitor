import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";
import { HISTORICO_INTERVALO_MS } from "../config";

const INTERVALO_MINIMO_MS = 30000;

export function useHistorico(dispositivoAtivo, setServidorAtivo) {
  const [historico, setHistorico] = useState([]);
  const deviceId = dispositivoAtivo?.id ?? null;
  const emAndamentoRef = useRef(false);

  const carregarHistorico = useCallback(async () => {
    if (!deviceId) {
      setHistorico([]);
      return;
    }
    if (emAndamentoRef.current) return;

    emAndamentoRef.current = true;
    try {
      const query = encodeURIComponent(deviceId);
      const res = await apiFetch(`/api/historico?device_id=${query}`);
      if (!res.ok) throw new Error("Servidor offline");
      const resposta = await res.json();

      setServidorAtivo(true);

      const lista = Array.isArray(resposta) ? resposta : resposta.historico || [];
      setHistorico((prev) => {
        if (
          prev.length === lista.length &&
          prev[prev.length - 1]?.id === lista[lista.length - 1]?.id
        ) {
          return prev;
        }
        return lista;
      });
    } catch (err) {
      console.error("Erro ao carregar histórico:", err);
      setServidorAtivo(false);
    } finally {
      emAndamentoRef.current = false;
    }
  }, [deviceId, setServidorAtivo]);

  useEffect(() => {
    carregarHistorico();
    if (!deviceId) return;

    const intervaloSeguro = Math.max(
      Number(HISTORICO_INTERVALO_MS) || INTERVALO_MINIMO_MS,
      INTERVALO_MINIMO_MS
    );
    const timer = setInterval(carregarHistorico, intervaloSeguro);
    return () => clearInterval(timer);
  }, [carregarHistorico, deviceId]);

  return { historico, setHistorico, carregarHistorico };
}