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

function normalizarDeviceId(deviceId) {
  return String(deviceId || "").trim().toUpperCase();
}

function getTopicoDados(deviceId) {
  return `${MQTT_TOPIC_PREFIX}/${normalizarDeviceId(deviceId)}/dados`;
}

function getTopicoAck(deviceId) {
  return `${MQTT_TOPIC_PREFIX}/${normalizarDeviceId(deviceId)}/ack`;
}

// Fila e cache recente de ACKs recebidos via WebSocket MQTT (evita perda se o ACK
// chegar milissegundos antes da resposta HTTP 202 do backend).
const ackListeners = new Map();
const ackHistoricoRecente = new Map();

export function registrarAckMqtt(comandoId, status) {
  if (!comandoId || !status) return;
  const cid = String(comandoId).replace(/\0/g, "").trim().toLowerCase();
  const st = String(status).replace(/\0/g, "").trim().toLowerCase();
  if (cid.length !== 32 || (st !== "executado" && st !== "recusado")) return;

  const agora = Date.now();
  ackHistoricoRecente.set(cid, { status: st, ts: agora });
  if (ackHistoricoRecente.size > 100) {
    for (const [k, v] of ackHistoricoRecente.entries()) {
      if (agora - v.ts > 60000) ackHistoricoRecente.delete(k);
    }
  }

  const resolver = ackListeners.get(cid);
  if (resolver) {
    ackListeners.delete(cid);
    resolver(st);
  }
}

export function aguardarAckMqtt(comandoId, timeoutMs = 10000) {
  if (!comandoId) return Promise.resolve("timeout");
  const cid = String(comandoId).trim().toLowerCase();

  const jaRecebido = ackHistoricoRecente.get(cid);
  if (jaRecebido && Date.now() - jaRecebido.ts <= 30000) {
    return Promise.resolve(jaRecebido.status);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ackListeners.delete(cid);
      resolve("timeout");
    }, timeoutMs);

    ackListeners.set(cid, (status) => {
      clearTimeout(timer);
      resolve(status);
    });
  });
}

// Uma conexão por Dashboard; as mensagens são filtradas pelo aparelho selecionado.
export function useMQTT(dispositivoAtivo) {
  const [telemetria, setTelemetriaState] = useState(null);
  const [mqttConectado, setMqttConectado] = useState(false);
  const [ultimaHora, setUltimaHora] = useState("--:--:--");
  const [ultimoRecebimentoMs, setUltimoRecebimentoMs] = useState(null);
  const [telemetriaExpirada, setTelemetriaExpirada] = useState(false);

  const mqttClientRef = useRef(null);
  const deviceInscritoRef = useRef(null);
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

  // --- MQTT DIRETO NO BROKER (WEBSOCKET TLS) ---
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

    const inscreverDispositivo = (dev) => {
      if (!dev?.id) return;
      const did = normalizarDeviceId(dev.id);
      client.subscribe(getTopicoDados(did), { qos: 0 });
      client.subscribe(getTopicoAck(did), { qos: 1 });
      deviceInscritoRef.current = did;
    };

    const marcarOffline = () => {
      if (!ativo) return;
      deviceInscritoRef.current = null;
      setMqttConectado(false);
      setTelemetriaState(null);
      setUltimoRecebimentoMs(null);
      setTelemetriaExpirada(false);
    };

    client.on("connect", () => {
      if (!ativo) return;
      setMqttConectado(true);
      inscreverDispositivo(dispositivoAtivoRef.current);
    });

    client.on("message", (topic, payload) => {
      if (!ativo) return;
      const dev = dispositivoAtivoRef.current;
      if (!dev) return;

      const texto = payload.toString();

      if (topic === getTopicoAck(dev.id)) {
        const [cid, status] = texto.split("|", 2);
        registrarAckMqtt(cid, status);
        return;
      }

      if (topic !== getTopicoDados(dev.id)) return;
      try {
        const data = JSON.parse(texto);
        if (data?.ack_id && data?.ack_status) {
          registrarAckMqtt(data.ack_id, data.ack_status);
        }
        aplicarLeitura(data, dev.id);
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
      inscreverDispositivo(dispositivoAtivoRef.current);
    };

    window.addEventListener("offline", marcarOffline);
    window.addEventListener("online", marcarOnline);

    return () => {
      ativo = false;
      window.removeEventListener("offline", marcarOffline);
      window.removeEventListener("online", marcarOnline);
      mqttClientRef.current = null;
      deviceInscritoRef.current = null;
      client.end(true);
    };
  }, [aplicarLeitura]);

  // Inscreve apenas no aparelho ativo (dados + ack) e cancela inscrições antigas
  useEffect(() => {
    const client = mqttClientRef.current;
    if (!client?.connected || !mqttConectado) return;

    const novoDid = dispositivoAtivo ? normalizarDeviceId(dispositivoAtivo.id) : null;
    if (deviceInscritoRef.current === novoDid) return;

    if (deviceInscritoRef.current) {
      client.unsubscribe(getTopicoDados(deviceInscritoRef.current));
      client.unsubscribe(getTopicoAck(deviceInscritoRef.current));
    }

    deviceInscritoRef.current = novoDid;
    if (novoDid) {
      client.subscribe(getTopicoDados(novoDid), { qos: 0 });
      client.subscribe(getTopicoAck(novoDid), { qos: 1 });
    }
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