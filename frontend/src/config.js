// Infraestrutura (variáveis VITE_* são públicas no navegador).
export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");
export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
export const GITHUB_CLIENT_ID = import.meta.env.VITE_GITHUB_CLIENT_ID || "";

const MQTT_HOST = import.meta.env.VITE_MQTT_HOST || "broker.emqx.io";
const MQTT_PORT = Number(import.meta.env.VITE_MQTT_PORT) || 8084;
export const MQTT_URL = import.meta.env.VITE_MQTT_URL ||
  `${MQTT_PORT === 8083 ? "ws" : "wss"}://${MQTT_HOST}:${MQTT_PORT}/mqtt`;
export const MQTT_TOPIC_PREFIX = "hydromonitor";
export const MQTT_KEEPALIVE_S = 15;
export const MQTT_CONNECT_TIMEOUT_MS = 10000;
export const MQTT_RECONNECT_MS = 2000;
export const TELEMETRIA_TIMEOUT_MS = 10000;

// Parâmetros físicos: manter sincronizados com backend e firmware.
export const DISTANCIA_CHEIO_CM = 4;
export const PROFUNDIDADE_PADRAO_CM = 28;
export const PROFUNDIDADE_MIN_CM = 10;
export const PROFUNDIDADE_MAX_CM = 380;
export const LIMIAR_TAMPA_LUZ = 200;

// Quantidade mínima de HydroSavers com nível baixo/crítico para deixar a zona vermelha no mapa.
export const LIMIAR_ALERTA_ZONA_DISPOSITIVOS = 5;

// Intervalos de consulta HTTP (milissegundos).
export const HISTORICO_INTERVALO_MS = 2000;
export const MAPA_INTERVALO_MS = 5000;
