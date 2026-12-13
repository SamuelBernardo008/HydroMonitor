import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../services/api";
import { HISTORICO_INTERVALO_MS } from "../config";

// Busca os registros do dispositivo selecionado; o gráfico decide como exibi-los.
export function useHistorico(dispositivoAtivo, setServidorAtivo) {
  const [historico, setHistorico] = useState([]);

  // --- BUSCA HISTÓRICO DO BANCO DE DADOS (API FLASK) ---
  const carregarHistorico = useCallback(async () => {
    if (!dispositivoAtivo) {
      setHistorico([]);
      return;
    }

    try {
      const query = encodeURIComponent(dispositivoAtivo.id);
      const res = await apiFetch(`/api/historico?device_id=${query}`);
      if (!res.ok) throw new Error("Servidor offline");
      const resposta = await res.json();

      setServidorAtivo(true);

      const lista = Array.isArray(resposta) ? resposta : resposta.historico || [];
      setHistorico(lista);

    } catch (err) {
      console.error("Erro ao carregar histórico:", err);
      setServidorAtivo(false);
    }
  }, [dispositivoAtivo]);

  useEffect(() => {
    carregarHistorico();
    if (!dispositivoAtivo) return;

    const timer = setInterval(carregarHistorico, HISTORICO_INTERVALO_MS);
    return () => clearInterval(timer);
  }, [carregarHistorico, dispositivoAtivo]);

  return { historico, setHistorico, carregarHistorico };
}
