import { useCallback, useEffect, useRef, useState } from "react";
import mqtt from "mqtt";

import {
  MQTT_URL,
  MQTT_TOPIC_PREFIX,
  MQTT_KEEPALIVE_S,
  MQTT_CONNECT_TIMEOUT_MS,
  MQTT_RECONNECT_MS,
  TELEMETRIA_TIMEOUT_MS,
} from "../config";

function getTopicoDados(deviceId) {
  return `${MQTT_TOPIC_PREFIX}/${String(deviceId).trim().toUpperCase()}/dados`;
}

// Uma conexão por Dashboard; as mensagens são filtradas pelo aparelho selecionado.
export function useMQTT(dispositivoAtivo) {
  const [telemetria, setTelemetriaState] = useState(null);
  const [mqttConectado, setMqttConectado] = useState(false);
  const [ultimaHora, setUltimaHora] = useState("--:--:--");
  const [ultimoRecebimentoMs, setUltimoRecebimentoMs] = useState(null);
  const [telemetriaExpirada, setTelemetriaExpirada] = useState(false);

  const mqttClientRef = useRef(null);
  const topicoInscritoRef = useRef(null);
  const dispositivoAtivoRef = useRef(null);

  useEffect(() => {
    dispositivoAtivoRef.current = dispositivoAtivo;
  }, [dispositivoAtivo]);

  // Limpa telemetria anterior imediatamente ao trocar ou desconectar o aparelho ativo
  useEffect(() => {
    setTelemetriaState(null);
    setUltimoRecebimentoMs(null);
    setTelemetriaExpirada(false);
    setUltimaHora("--:--:--");
  }, [dispositivoAtivo?.id]);

  // Wrapper compatível com useDispositivos: garante que limpar telemetria zere o relógio
  const setTelemetria = useCallback((valor) => {
    if (!valor) {
      setTelemetriaState(null);
      setUltimoRecebimentoMs(null);
      setTelemetriaExpirada(false);
      return;
    }
    setTelemetriaState(valor);
  }, []);

  const aplicarLeitura = useCallback((data, deviceId) => {
    if (!data || typeof data !== "object") return;
    const agora = Date.now();

    setTelemetriaState({
      device_id: deviceId,
      distancia_cm: data.distancia_cm ?? data.distancia ?? 0,
      luz: data.luz ?? 0,
      nivel: data.nivel ?? 0,
      servo_angulo: data.servo_angulo ?? data.servo ?? 0,
      modo_manual: Boolean(data.modo_manual),
      alarme_silenciado: Boolean(data.alarme_silenciado),
      profundidade_cm: data.profundidade_cm ?? null,
      sensor_valido:
        typeof data.sensor_valido === "boolean"
          ? data.sensor_valido
          : Number(data.nivel) > 0 && Number(data.distancia_cm ?? data.distancia) > 0,
      protecao_ativa: data.protecao_ativa === true,
    });
    setUltimoRecebimentoMs(agora);
    setTelemetriaExpirada(false);
    setUltimaHora(new Date(agora).toLocaleTimeString());
  }, []);

  // Rebaixa o status para sem telemetria após 20 segundos sem novos pacotes
  useEffect(() => {
    if (!mqttConectado || ultimoRecebimentoMs === null) return;

    const verificarTimeout = () => {
      if (Date.now() - ultimoRecebimentoMs > TELEMETRIA_TIMEOUT_MS) {
        setTelemetriaState(null);
        setUltimoRecebimentoMs(null);
        setTelemetriaExpirada(true);
      }
    };

    const intervalId = setInterval(verificarTimeout, 1000);
    return () => clearInterval(intervalId);
  }, [mqttConectado, ultimoRecebimentoMs]);

  // --- MQTT DIRETO NO BROKER (SEM WEBSOCKET LOCAL) ---
  useEffect(() => {
    let ativo = true;
    const client = mqtt.connect(MQTT_URL, {
      clientId: `hydromonitor_web_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      clean: true,
      keepalive: MQTT_KEEPALIVE_S,
      connectTimeout: MQTT_CONNECT_TIMEOUT_MS,
      reconnectPeriod: MQTT_RECONNECT_MS,
      resubscribe: false,
    });
    mqttClientRef.current = client;

    const marcarOffline = () => {
      if (!ativo) return;
      topicoInscritoRef.current = null;
      setMqttConectado(false);
      setTelemetriaState(null);
      setUltimoRecebimentoMs(null);
      setTelemetriaExpirada(false);
    };

    client.on("connect", () => {
      if (!ativo) return;
      setMqttConectado(true);
      const dev = dispositivoAtivoRef.current;
      if (dev) {
        const topico = getTopicoDados(dev.id);
        client.subscribe(topico, { qos: 0 });
        topicoInscritoRef.current = topico;
      }
    });

    client.on("message", (topic, payload) => {
      if (!ativo) return;
      const dev = dispositivoAtivoRef.current;
      if (!dev || topic !== getTopicoDados(dev.id)) return;
      try {
        aplicarLeitura(JSON.parse(payload.toString()), dev.id);
      } catch (err) {
        console.error("Erro ao ler mensagem MQTT:", err);
      }
    });

    client.on("close", marcarOffline);
    client.on("offline", marcarOffline);
    client.on("error", (err) => console.warn("Erro na conexão MQTT:", err));

    const marcarOnline = () => {
      if (!ativo || !client.connected) return;
      setMqttConectado(true);
      const dev = dispositivoAtivoRef.current;
      if (dev) {
        const topico = getTopicoDados(dev.id);
        client.subscribe(topico, { qos: 0 });
        topicoInscritoRef.current = topico;
      }
    };

    window.addEventListener("offline", marcarOffline);
    window.addEventListener("online", marcarOnline);

    return () => {
      ativo = false;
      window.removeEventListener("offline", marcarOffline);
      window.removeEventListener("online", marcarOnline);
      mqttClientRef.current = null;
      topicoInscritoRef.current = null;
      client.end(true);
    };
  }, [aplicarLeitura]);

  // Inscreve apenas no aparelho ativo e ignora mensagens de inscrições antigas.
  useEffect(() => {
    const client = mqttClientRef.current;
    if (!client?.connected || !mqttConectado) return;
    const novoTopico = dispositivoAtivo ? getTopicoDados(dispositivoAtivo.id) : null;
    if (topicoInscritoRef.current === novoTopico) return;
    if (topicoInscritoRef.current) client.unsubscribe(topicoInscritoRef.current);
    topicoInscritoRef.current = novoTopico;
    if (novoTopico) client.subscribe(novoTopico, { qos: 0 });
  }, [mqttConectado, dispositivoAtivo]);

  const telemetriaAtiva = Boolean(
    mqttConectado &&
      dispositivoAtivo?.id &&
      telemetria &&
      ultimoRecebimentoMs !== null
  );

  return {
    telemetria,
    setTelemetria,
    mqttConectado,
    telemetriaAtiva,
    telemetriaExpirada,
    ultimaHora,
  };
}