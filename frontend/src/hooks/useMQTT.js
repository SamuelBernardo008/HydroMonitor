import { useCallback, useEffect, useRef, useState } from "react";
import mqtt from "mqtt";

import { MQTT_URL, MQTT_TOPIC_PREFIX, MQTT_KEEPALIVE_S, MQTT_CONNECT_TIMEOUT_MS, MQTT_RECONNECT_MS } from "../config";

function getTopicoDados(deviceId) {
  return `${MQTT_TOPIC_PREFIX}/${String(deviceId).trim().toUpperCase()}/dados`;
}

// Uma conexão por Dashboard; as mensagens são filtradas pelo aparelho selecionado.
export function useMQTT(dispositivoAtivo) {
  const [telemetria, setTelemetria] = useState(null);
  const [mqttConectado, setMqttConectado] = useState(false);
  const [ultimaHora, setUltimaHora] = useState("--:--:--");
  const mqttClientRef = useRef(null);
  const topicoInscritoRef = useRef(null);
  const dispositivoAtivoRef = useRef(null);

  useEffect(() => {
    dispositivoAtivoRef.current = dispositivoAtivo;
  }, [dispositivoAtivo]);

  const aplicarLeitura = useCallback((data, deviceId) => {
    if (!data) return;
    setTelemetria({
      device_id: deviceId,
      distancia_cm: data.distancia_cm ?? data.distancia ?? 0,
      luz: data.luz ?? 0,
      nivel: data.nivel ?? 0,
      servo_angulo: data.servo_angulo ?? data.servo ?? 0,
      modo_manual: Boolean(data.modo_manual),
      alarme_silenciado: Boolean(data.alarme_silenciado),
      profundidade_cm: data.profundidade_cm ?? null,
      sensor_valido: typeof data.sensor_valido === "boolean"
        ? data.sensor_valido : Number(data.nivel) > 0 && Number(data.distancia_cm ?? data.distancia) > 0,
      protecao_ativa: data.protecao_ativa === true,
    });
    setUltimaHora(new Date().toLocaleTimeString());
  }, []);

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
      setTelemetria(null);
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

  return { telemetria, setTelemetria, mqttConectado, ultimaHora };
}
