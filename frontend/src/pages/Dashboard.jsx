import { useCallback, useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import {
  Droplets,
  Unplug,
  AlertTriangle,
  Lock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  HelpCircle,
  Bell,
  BellOff,
  Settings,
  BarChart3,
  Clock,
  RefreshCw,
  Ruler,
  Sun,
  ShieldCheck,
  LogOut,
  Gauge,
  Hand,
  MapPin,
  Menu,
  Radio,
  LayoutDashboard,
  ChevronDown,
  Cpu,
} from "lucide-react";
import "../themes.css";
import "./Dashboard.css";
import MapaSaoPaulo3D from "../components/MapaSaoPaulo3D";
import { DeviceDrawer } from "../components/DeviceDrawer";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const MQTT_HOST = import.meta.env.VITE_MQTT_HOST || "test.mosquitto.org";
const RAW_PORT = Number(import.meta.env.VITE_MQTT_PORT) || 8081;
const PORTA_WEBSOCKETS = RAW_PORT === 8080 ? 8081 : RAW_PORT;

const DISTANCIA_CHEIO_CM = 4; // Fixo: distância mínima estável do sensor (100%)
const PROFUNDIDADE_PADRAO_CM = 28;

function normalizarDispositivo(dev) {
  if (!dev) return null;
  const profundidade = Number(dev.profundidade ?? dev.profundidade_cm);
  const profValida =
    Number.isFinite(profundidade) && profundidade >= 10 && profundidade <= 380
      ? profundidade
      : PROFUNDIDADE_PADRAO_CM;

  return {
    ...dev,
    id: String(dev.id || "").trim().toUpperCase(),
    profundidade: profValida,
  };
}

function calcularPercentual(
  distanciaCm,
  nivel,
  profundidade = PROFUNDIDADE_PADRAO_CM
) {
  const dist = Number(distanciaCm);
  const vazio = Number(profundidade);
  if (
    !Number.isFinite(dist) ||
    dist <= 0 ||
    nivel === 0 ||
    !Number.isFinite(vazio) ||
    vazio <= DISTANCIA_CHEIO_CM
  ) {
    return 0;
  }

  const bruto = ((vazio - dist) / (vazio - DISTANCIA_CHEIO_CM)) * 100;
  return Math.round(Math.min(100, Math.max(0, bruto)));
}

const CHART_PALETTES = {
  dark: {
    border: "#2DF5DC",
    fill: "rgba(25, 195, 255, 0.22)",
    pointBorder: "#00142F",
    legend: "#f5fbff",
    ticks: "#cfe6ff",
    grid: "rgba(150, 215, 255, 0.22)",
  },
  light: {
    border: "#0284c7",
    fill: "rgba(2, 132, 199, 0.16)",
    pointBorder: "#ffffff",
    legend: "#1e293b",
    ticks: "#334155",
    grid: "rgba(15, 23, 42, 0.1)",
  },
  contrast: {
    border: "#00ffff",
    fill: "rgba(0, 255, 255, 0.2)",
    pointBorder: "#000000",
    legend: "#ffffff",
    ticks: "#ffd600",
    grid: "rgba(255, 255, 255, 0.3)",
  },
  comfort: {
    border: "#2a6f63",
    fill: "rgba(42, 111, 99, 0.16)",
    pointBorder: "#f6f1e6",
    legend: "#2b2720",
    ticks: "#5c5446",
    grid: "rgba(92, 84, 70, 0.15)",
  },
};

function getTopicoDados(deviceId) {
  return `hydromonitor/${String(deviceId).trim().toUpperCase()}/dados`;
}

function getTopicoComandos(deviceId) {
  return `hydromonitor/${String(deviceId).trim().toUpperCase()}/comandos`;
}

export default function Dashboard({ usuario, onLogout }) {
  const notificacaoSuportada =
    typeof window !== "undefined" && "Notification" in window;

  const [dispositivos, setDispositivos] = useState([]);
  const [dispositivoAtivo, setDispositivoAtivo] = useState(null);

  const [drawerAberto, setDrawerAberto] = useState(false);
  const [menuUsuarioAberto, setMenuUsuarioAberto] = useState(false);
  const [telemetria, setTelemetria] = useState(null);
  const [historico, setHistorico] = useState([]);
  const [mqttConectado, setMqttConectado] = useState(false);
  const [servidorAtivo, setServidorAtivo] = useState(false);
  const [ultimaHora, setUltimaHora] = useState("--:--:--");
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem("hydrosaver-theme") || "dark";
  });
  const [paginaAtual, setPaginaAtual] = useState("dashboard");

  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const mqttClientRef = useRef(null);
  const topicoInscritoRef = useRef(null);
  const estavaCriticoRef = useRef(false);
  const userMenuRef = useRef(null);
  const userHoverTimeoutRef = useRef(null);

  // --- FECHA O MENU DO USUÁRIO AO CLICAR FORA OU PRESSIONAR ESC ---
  useEffect(() => {
    function handleClickFora(e) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setMenuUsuarioAberto(false);
      }
    }

    function handleEsc(e) {
      if (e.key === "Escape") {
        setMenuUsuarioAberto(false);
      }
    }

    document.addEventListener("mousedown", handleClickFora);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickFora);
      window.removeEventListener("keydown", handleEsc);
      if (userHoverTimeoutRef.current) {
        clearTimeout(userHoverTimeoutRef.current);
      }
    };
  }, []);

  function abrirMenuUsuarioHover() {
    if (userHoverTimeoutRef.current) {
      clearTimeout(userHoverTimeoutRef.current);
      userHoverTimeoutRef.current = null;
    }
    setMenuUsuarioAberto(true);
  }

  function fecharMenuUsuarioHover() {
    userHoverTimeoutRef.current = setTimeout(() => {
      setMenuUsuarioAberto(false);
    }, 150);
  }

  // --- CARREGA OS DISPOSITIVOS DA CONTA DO USUÁRIO NO BANCO (SQLITE) ---
  const carregarDispositivosUsuario = useCallback(async () => {
    if (!usuario?.id) {
      setDispositivos([]);
      setDispositivoAtivo(null);
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/api/dispositivos?usuario_id=${encodeURIComponent(usuario.id)}`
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

  // --- REGISTRA SERVICE WORKER E ABRE O POP-UP NATIVO DO NAVEGADOR ---
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    if (notificacaoSuportada && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }, [notificacaoSuportada]);

  const dispararNotificacao = useCallback(
    async (titulo, corpo) => {
      if (!notificacaoSuportada || Notification.permission !== "granted") return;

      const opcoes = {
        body: corpo,
        icon: `${window.location.origin}/logo-hydromonitor.png?v=2`,
        badge: `${window.location.origin}/logo-hydromonitor.png?v=2`,
        tag: "hydromonitor-nivel-critico",
        renotify: true,
        requireInteraction: true,
        vibrate: [250, 100, 250, 100, 400],
      };

      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification(titulo, opcoes);
          return;
        }
      } catch {
        // Fallback para Notification direta no desktop se o SW não estiver ativo
      }

      new Notification(titulo, opcoes);
    },
    [notificacaoSuportada]
  );

  // --- DISPARA NOTIFICAÇÃO QUANDO O NÍVEL ENTRA EM CRÍTICO (nivel === 3) ---
  useEffect(() => {
    const emNivelCritico = telemetria?.nivel === 3;

    if (emNivelCritico && !estavaCriticoRef.current) {
      const nomeEstacao = dispositivoAtivo?.nome || "Reservatório";
      const distancia =
        telemetria?.distancia_cm != null
          ? ` • Distância: ${telemetria.distancia_cm} cm`
          : "";

      const percentCritico = calcularPercentual(
        telemetria?.distancia_cm,
        telemetria?.nivel,
        dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO_CM
      );

      dispararNotificacao(
        "Nível de água CRÍTICO",
        `${nomeEstacao} atingiu nível crítico (${percentCritico}%)${distancia}. Verifique o reservatório.`
      );
    }

    estavaCriticoRef.current = emNivelCritico;
  }, [telemetria, dispositivoAtivo, dispararNotificacao]);

  const aplicarLeitura = useCallback((data) => {
    if (!data) return;
    setTelemetria({
      distancia_cm: data.distancia_cm ?? data.distancia ?? 0,
      luz: data.luz ?? 0,
      nivel: data.nivel ?? 0,
      servo_angulo: data.servo_angulo ?? data.servo ?? 0,
      modo_manual: Boolean(data.modo_manual),
      alarme_silenciado: Boolean(data.alarme_silenciado),
      profundidade_cm: data.profundidade_cm ?? null,
    });
    setUltimaHora(new Date().toLocaleTimeString());
  }, []);

  // --- INICIALIZAÇÃO DO GRÁFICO (Chart.js) ---
  useEffect(() => {
    if (paginaAtual !== "dashboard" || !canvasRef.current) return;
    const initialTheme = localStorage.getItem("hydrosaver-theme") || "dark";
    const palette = CHART_PALETTES[initialTheme] || CHART_PALETTES.dark;

    Chart.getChart(canvasRef.current)?.destroy();
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "Distância (cm)",
            data: [],
            borderColor: palette.border,
            backgroundColor: palette.fill,
            pointBackgroundColor: palette.border,
            pointBorderColor: palette.pointBorder,
            fill: true,
            tension: 0.35,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            labels: { color: palette.legend },
          },
        },
        scales: {
          x: {
            ticks: { color: palette.ticks },
            grid: { color: palette.grid },
          },
          y: {
            beginAtZero: true,
            ticks: { color: palette.ticks },
            grid: { color: palette.grid },
          },
        },
      },
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [paginaAtual]);

  // --- SINCRONIZA O TEMA NO HTML, LOCALSTORAGE E GRÁFICO ---
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("hydrosaver-theme", theme);

    const chart = chartRef.current;
    const palette = CHART_PALETTES[theme] || CHART_PALETTES.dark;
    if (chart && chart.canvas) {
      chart.data.datasets[0].borderColor = palette.border;
      chart.data.datasets[0].backgroundColor = palette.fill;
      chart.data.datasets[0].pointBackgroundColor = palette.border;
      chart.data.datasets[0].pointBorderColor = palette.pointBorder;
      chart.options.plugins.legend.labels.color = palette.legend;
      chart.options.scales.x.ticks.color = palette.ticks;
      chart.options.scales.x.grid.color = palette.grid;
      chart.options.scales.y.ticks.color = palette.ticks;
      chart.options.scales.y.grid.color = palette.grid;
      chart.update();
    }
  }, [theme]);

  // --- CONEXÃO MQTT ---
  useEffect(() => {
    if (!window.Paho?.MQTT) return;

    let ativo = true;
    let reconnectTimer = null;

    const clientId = "web_" + Math.floor(Math.random() * 100000);
    const wsPath = MQTT_HOST.includes("emqx") ? "/mqtt" : "";
    const client = new window.Paho.MQTT.Client(
      MQTT_HOST,
      Number(PORTA_WEBSOCKETS),
      wsPath,
      clientId
    );
    mqttClientRef.current = client;

    const agendarReconexao = () => {
      if (!ativo || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (ativo && !client.isConnected()) {
          conectar();
        }
      }, 4000);
    };

    const handleOffline = () => {
      topicoInscritoRef.current = null;
      if (ativo) {
        setMqttConectado(false);
        setTelemetria(null);
      }
      try {
        if (client.isConnected()) {
          client.disconnect();
        }
      } catch {
        // Ignora erro ao encerrar socket offline
      }
    };

    const handleOnline = () => {
      if (ativo && !client.isConnected()) {
        conectar();
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    client.onConnectionLost = (response) => {
      console.log("Conexão MQTT perdida:", response);
      topicoInscritoRef.current = null;
      if (ativo) {
        setMqttConectado(false);
        setTelemetria(null);
        agendarReconexao();
      }
    };

    client.onMessageArrived = (message) => {
      try {
        const data = JSON.parse(message.payloadString);
        aplicarLeitura(data);
      } catch (e) {
        console.error("Erro ao ler mensagem MQTT:", e);
      }
    };

    function conectar() {
      if (!ativo || !navigator.onLine) return;
      try {
        const usarSSL =
          Number(PORTA_WEBSOCKETS) === 8081 || Number(PORTA_WEBSOCKETS) === 8084;
        client.connect({
          useSSL: usarSSL,
          keepAliveInterval: 5,
          timeout: 5,
          onSuccess: () => {
            if (!ativo || !client.isConnected()) return;
            setMqttConectado(true);
          },
          onFailure: (err) => {
            console.warn("Falha ao conectar MQTT:", err);
            if (ativo) {
              setMqttConectado(false);
              setTelemetria(null);
              agendarReconexao();
            }
          },
        });
      } catch {
        if (ativo) {
          setMqttConectado(false);
          setTelemetria(null);
          agendarReconexao();
        }
      }
    }

    conectar();

    return () => {
      ativo = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      topicoInscritoRef.current = null;
      client.onConnectionLost = () => {};
      client.onMessageArrived = () => {};
      try {
        if (client.isConnected()) {
          client.disconnect();
        }
      } catch {
        // Ignora erro ao encerrar socket
      }
    };
  }, [aplicarLeitura]);

  // --- INSCRIÇÃO DINÂMICA POR DISPOSITIVO ---
  useEffect(() => {
    const client = mqttClientRef.current;
    if (!client || !mqttConectado || !client.isConnected()) return;

    if (topicoInscritoRef.current) {
      try {
        client.unsubscribe(topicoInscritoRef.current);
      } catch {
        // Ignora se já desinscrito
      }
      topicoInscritoRef.current = null;
    }

    if (!dispositivoAtivo) return;

    const novoTopico = getTopicoDados(dispositivoAtivo.id);
    try {
      client.subscribe(novoTopico);
      topicoInscritoRef.current = novoTopico;
    } catch (err) {
      console.warn("Erro ao inscrever no tópico:", novoTopico, err);
    }
  }, [mqttConectado, dispositivoAtivo]);

  // --- BUSCA HISTÓRICO DO BANCO DE DADOS (API FLASK) ---
  const carregarHistorico = useCallback(async () => {
    if (!dispositivoAtivo) {
      setHistorico([]);
      if (chartRef.current && chartRef.current.canvas) {
        chartRef.current.data.labels = [];
        chartRef.current.data.datasets[0].data = [];
        chartRef.current.update();
      }
      return;
    }

    try {
      const query = encodeURIComponent(dispositivoAtivo.id);
      const res = await fetch(`${API_URL}/api/historico?device_id=${query}`);
      if (!res.ok) throw new Error("Servidor offline");
      const resposta = await res.json();

      setServidorAtivo(true);

      const lista = Array.isArray(resposta) ? resposta : resposta.historico || [];
      setHistorico(lista);

      if (chartRef.current && chartRef.current.canvas) {
        const labels = lista.map((row) =>
          row.timestamp ? row.timestamp.split(" ")[1] || row.timestamp : ""
        );
        const valoresDistancia = lista.map(
          (row) => row.distancia_cm ?? row.distancia ?? 0
        );

        chartRef.current.data.labels = labels;
        chartRef.current.data.datasets[0].data = valoresDistancia;
        chartRef.current.update();
      }
    } catch (err) {
      console.error("Erro ao carregar histórico:", err);
      setServidorAtivo(false);
    }
  }, [dispositivoAtivo]);

  useEffect(() => {
    carregarHistorico();
    if (!dispositivoAtivo) return;

    const timer = setInterval(carregarHistorico, 2000);
    return () => clearInterval(timer);
  }, [carregarHistorico, dispositivoAtivo]);

  // --- ENVIO DE COMANDOS ("MUTE", "SERVO" ou "PROFUNDIDADE:<cm>" VIA MQTT) ---
  function enviarComandoParaDispositivo(deviceId, cmd) {
    if (!deviceId) return false;

    const client = mqttClientRef.current;
    if (!client || !mqttConectado || !client.isConnected()) {
      return false;
    }

    try {
      const msg = new window.Paho.MQTT.Message(cmd);
      msg.destinationName = getTopicoComandos(deviceId);
      client.send(msg);
      return true;
    } catch (err) {
      console.error("Erro ao enviar comando via MQTT:", err);
      return false;
    }
  }

  function enviarComando(cmd) {
    if (!dispositivoAtivo) return false;
    return enviarComandoParaDispositivo(dispositivoAtivo.id, cmd);
  }

  // --- AÇÕES DA GAVETA DE DISPOSITIVOS (PERSISTIDAS NO SQLITE) ---
  async function handleConectarDispositivo(dev) {
    const devNorm = normalizarDispositivo(dev);
    estavaCriticoRef.current = false;
    setTelemetria(null);
    setHistorico([]);
    setDispositivoAtivo(devNorm);
    setDispositivos((prev) =>
      prev.map((d) => ({ ...d, conectado: d.id === devNorm.id }))
    );
    setDrawerAberto(false);

    enviarComandoParaDispositivo(
      devNorm.id,
      `PROFUNDIDADE:${devNorm.profundidade}`
    );

    if (!usuario?.id) return;
    try {
      await fetch(
        `${API_URL}/api/dispositivos/${encodeURIComponent(devNorm.id)}/conexao`,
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
    estavaCriticoRef.current = false;
    setDispositivoAtivo(null);
    setTelemetria(null);
    setHistorico([]);
    setDispositivos((prev) => prev.map((d) => ({ ...d, conectado: false })));

    if (!usuario?.id || !idAtual) return;
    try {
      await fetch(
        `${API_URL}/api/dispositivos/${encodeURIComponent(idAtual)}/conexao`,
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
      const res = await fetch(`${API_URL}/api/dispositivos`, {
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
      estavaCriticoRef.current = false;
      setTelemetria(null);
      setHistorico([]);
      setDispositivoAtivo(salvo);
      setDrawerAberto(false);
      enviarComandoParaDispositivo(
        salvo.id,
        `PROFUNDIDADE:${salvo.profundidade}`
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
        await fetch(
          `${API_URL}/api/dispositivos/${encodeURIComponent(deviceId)}/profundidade`,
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

    const enviadoMqtt = enviarComandoParaDispositivo(
      deviceId,
      `PROFUNDIDADE:${profundidade}`
    );

    return { enviadoMqtt };
  }

  async function handleRemoverDispositivo(id) {
    setDispositivos((prev) => prev.filter((d) => d.id !== id));
    if (dispositivoAtivo?.id === id) {
      estavaCriticoRef.current = false;
      setDispositivoAtivo(null);
      setTelemetria(null);
      setHistorico([]);
    }

    if (!usuario?.id) return;
    try {
      await fetch(
        `${API_URL}/api/dispositivos/${encodeURIComponent(id)}?usuario_id=${encodeURIComponent(usuario.id)}`,
        { method: "DELETE" }
      );
    } catch (err) {
      console.error("Erro ao excluir dispositivo no servidor:", err);
    }
  }

  // --- CÁLCULOS VISUAIS DO RESERVATÓRIO ---
  const tampaAberta = (telemetria?.luz ?? 0) > 200;

  let BannerIcon = Unplug;
  let bannerTexto = "Dispositivo Desconectado";
  let bannerClasse = "alert-banner alert-offline";

  if (telemetria) {
    if (tampaAberta) {
      BannerIcon = AlertTriangle;
      bannerTexto = "TAMPA ABERTA (Luz Detectada!)";
      bannerClasse = "alert-banner alert-warn";
    } else {
      BannerIcon = Lock;
      bannerTexto = "Reservatório Fechado";
      bannerClasse = "alert-banner alert-ok";
    }
  }

  const profundidadeAtiva =
    dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO_CM;

  let percent = 0;
  let NivelIcon = HelpCircle;
  let nivelTexto = "Dispositivo Desconectado";
  let nivelClasse = "level-badge level-0";

  if (telemetria) {
    percent = calcularPercentual(
      telemetria.distancia_cm,
      telemetria.nivel,
      profundidadeAtiva
    );

    if (telemetria.nivel === 1) {
      NivelIcon = CheckCircle2;
      nivelTexto = "Nível CHEIO";
      nivelClasse = "level-badge level-1";
    } else if (telemetria.nivel === 2) {
      NivelIcon = AlertCircle;
      nivelTexto = "Nível MÉDIO";
      nivelClasse = "level-badge level-2";
    } else if (telemetria.nivel === 3) {
      NivelIcon = XCircle;
      nivelTexto = "Nível CRÍTICO";
      nivelClasse = "level-badge level-3";
    } else {
      percent = 0;
      NivelIcon = HelpCircle;
      nivelTexto = "Status Indeterminado / Fora do Alcance";
      nivelClasse = "level-badge level-0";
    }
  }

  const registrosRecentesPrimeiro = [...historico].reverse();

  const nomeCompleto = (usuario?.nome || "Usuário").trim();
  const partesNome = nomeCompleto.split(/\s+/);
  const primeiroNome = partesNome[0];
  const iniciais =
    partesNome.length > 1
      ? `${partesNome[0][0]}${partesNome[partesNome.length - 1][0]}`.toUpperCase()
      : primeiroNome.slice(0, 2).toUpperCase();

  return (
    <div className="app-shell">
      <DeviceDrawer
        aberto={drawerAberto}
        onFechar={() => setDrawerAberto(false)}
        dispositivos={dispositivos}
        dispositivoAtivo={dispositivoAtivo}
        onConectar={handleConectarDispositivo}
        onDesconectar={handleDesconectarDispositivo}
        onAdicionar={handleAdicionarDispositivo}
        onRemover={handleRemoverDispositivo}
        onAtualizarProfundidade={handleAtualizarProfundidade}
        mqttConectado={mqttConectado}
        servidorAtivo={servidorAtivo}
        ultimaHora={ultimaHora}
        telemetria={telemetria}
        theme={theme}
        setTheme={setTheme}
      />

      {/* HEADER ÚNICO COMPARTILHADO */}
      <header className="main-header">
        <div className="header-left">
          <button
            type="button"
            className="btn-drawer-trigger"
            onClick={() => setDrawerAberto(true)}
            aria-label="Abrir menu lateral"
            title="Dispositivos e aparência"
          >
            <Menu size={20} />
          </button>

          <div className="brand">
            <span className="brand-mark">
              <Droplets size={22} />
            </span>
            <div>
              <h1>
                HYDRO<span className="header-accent">MONITOR</span>
              </h1>
              <p>Monitoramento hídrico em tempo real</p>
            </div>
          </div>
        </div>

        <div className="header-right">
          {paginaAtual === "dashboard" ? (
            <button
              type="button"
              className="btn-mapa-sp"
              onClick={() => setPaginaAtual("mapa-sp")}
            >
              <MapPin size={15} />
              <span>Mapa SP & API Pública</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-mapa-sp"
              onClick={() => setPaginaAtual("dashboard")}
            >
              <LayoutDashboard size={15} />
              <span>Painel Principal</span>
            </button>
          )}

          {/* Saudação estilo Shopee com menu suspenso ao passar o mouse ou clicar */}
          <div
            ref={userMenuRef}
            className="user-menu-wrapper"
            onMouseEnter={abrirMenuUsuarioHover}
            onMouseLeave={fecharMenuUsuarioHover}
          >
            <button
              type="button"
              className={`user-greeting-trigger ${menuUsuarioAberto ? "open" : ""}`}
              onClick={() => setMenuUsuarioAberto((prev) => !prev)}
              aria-expanded={menuUsuarioAberto}
              aria-haspopup="menu"
            >
              <span className="user-avatar-circle">{iniciais}</span>
              <span className="user-greeting-text">
                Olá, <strong>{primeiroNome}</strong>
              </span>
              <ChevronDown size={15} className="user-greeting-chevron" />
            </button>

            {menuUsuarioAberto && (
              <div className="user-dropdown" role="menu">
                <div className="user-dropdown-header">
                  <strong>{nomeCompleto}</strong>
                  {usuario?.email && <span>{usuario.email}</span>}
                </div>

                <button
                  type="button"
                  role="menuitem"
                  className="user-dropdown-item"
                  onClick={() => {
                    setMenuUsuarioAberto(false);
                    setDrawerAberto(true);
                  }}
                >
                  <Cpu size={15} />
                  <span>Meus Dispositivos</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="user-dropdown-item"
                  onClick={() => {
                    setMenuUsuarioAberto(false);
                    setPaginaAtual((prev) =>
                      prev === "dashboard" ? "mapa-sp" : "dashboard"
                    );
                  }}
                >
                  {paginaAtual === "dashboard" ? (
                    <>
                      <MapPin size={15} />
                      <span>Mapa SP & API Pública</span>
                    </>
                  ) : (
                    <>
                      <LayoutDashboard size={15} />
                      <span>Painel Principal</span>
                    </>
                  )}
                </button>

                <div className="user-dropdown-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="user-dropdown-item danger"
                  onClick={() => {
                    setMenuUsuarioAberto(false);
                    onLogout();
                  }}
                >
                  <LogOut size={15} />
                  <span>Sair da conta</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {paginaAtual === "mapa-sp" ? (
        <div className="map-page-wrapper">
          <MapaSaoPaulo3D
            usuario={usuario}
            onVoltar={() => setPaginaAtual("dashboard")}
          />
        </div>
      ) : (
        <main className="bento">
          {/* Reservatório: peça central da tela */}
          <section className="card hero">
            <div className={bannerClasse}>
              <BannerIcon size={17} className="icon-fixed" />
              <span>{bannerTexto}</span>
            </div>

            <div className="tank-wrapper">
              <div className={`tank-lid ${telemetria && tampaAberta ? "open" : ""}`} />
              <div className="tank-container">
                <div className="tank-water" style={{ height: `${percent}%` }} />
                <span className="tank-percent">{percent}%</span>
              </div>
            </div>

            <div className={nivelClasse}>
              <NivelIcon size={17} className="icon-fixed" />
              <span>{nivelTexto}</span>
            </div>

            <div className="btn-group">
              <button
                className="btn btn-mute"
                disabled={!mqttConectado || !dispositivoAtivo}
                onClick={() => enviarComando("MUTE")}
              >
                <BellOff size={17} />
                <span>Silenciar alarme</span>
              </button>
              <button
                className="btn btn-servo"
                disabled={!mqttConectado || !dispositivoAtivo}
                onClick={() => enviarComando("SERVO")}
              >
                <Settings size={17} />
                <span>Válvula</span>
              </button>
            </div>
          </section>

          {/* Gráfico */}
          <section className="card chart-card">
            <div className="chart-header">
              <h2>Histórico da distância</h2>
              <button
                type="button"
                className={`active-device-pill ${dispositivoAtivo ? "" : "offline"}`}
                onClick={() => setDrawerAberto(true)}
              >
                <Radio size={14} />
                <span>
                  {dispositivoAtivo
                    ? `Conectado: ${dispositivoAtivo.nome}`
                    : "Nenhum dispositivo conectado"}
                </span>
              </button>
            </div>
            <div className="chart-container">
              <canvas ref={canvasRef} />
            </div>
          </section>

          {/* Leituras ao vivo */}
          <section className="kpis">
            <div className="card kpi">
              <Ruler size={18} className="kpi-icon" />
              <span>Distância</span>
              <strong>{telemetria ? `${telemetria.distancia_cm} cm` : "-- cm"}</strong>
            </div>
            <div className="card kpi">
              <Sun size={18} className="kpi-icon" />
              <span>Luminosidade</span>
              <strong>{telemetria ? telemetria.luz : "--"}</strong>
            </div>
            <div className={`card kpi ${telemetria?.alarme_silenciado ? "kpi-alert" : ""}`}>
              {telemetria?.alarme_silenciado ? (
                <BellOff size={18} className="kpi-icon" />
              ) : (
                <Bell size={18} className="kpi-icon" />
              )}
              <span>Alarme</span>
              <strong>
                {!telemetria ? "--" : telemetria.alarme_silenciado ? "Silenciado" : "Ativo"}
              </strong>
            </div>
            <div className="card kpi">
              <Hand size={18} className="kpi-icon" />
              <span>Modo manual</span>
              <strong>{telemetria ? (telemetria.modo_manual ? "Sim" : "Não") : "--"}</strong>
            </div>
            <div className="card kpi kpi-valve">
              <Gauge size={18} className="kpi-icon" />
              <span>Ângulo da válvula</span>
              <strong>{telemetria ? `${telemetria.servo_angulo}°` : "--°"}</strong>
            </div>
          </section>

          {/* Parâmetros de operação */}
          <section className="card ops-card">
            <h2>Como o sistema opera</h2>
            <ul className="ops-list">
              <li><Clock size={15} className="icon-fixed" /><span>Gravação no banco</span><b>2 s</b></li>
              <li><RefreshCw size={15} className="icon-fixed" /><span>Atualização da tela</span><b>2 s</b></li>
              <li><Ruler size={15} className="icon-fixed" /><span>Leitura serial</span><b>500 ms</b></li>
              <li><Sun size={15} className="icon-fixed" /><span>Tampa aberta acima de</span><b>LDR 200</b></li>
              <li><Ruler size={15} className="icon-fixed" /><span>Profundidade da caixa</span><b>{profundidadeAtiva} cm</b></li>
              <li><BarChart3 size={15} className="icon-fixed" /><span>Capacidade estimada</span><b>{telemetria ? `${percent}%` : "0%"}</b></li>
            </ul>
            <p className="ops-rule">
              <ShieldCheck size={16} className="icon-fixed" />
              <span>
                Em nível crítico ou cheio, o servo ajusta a válvula sozinho e o alarme dispara.
              </span>
            </p>
          </section>

          {/* Tabela */}
          <section className="card table-card">
            <div className="card-table-header">
              <h2>Últimos registros ({historico.length} de 100)</h2>
              <button
                className="btn-refresh"
                disabled={!mqttConectado || !dispositivoAtivo}
                onClick={carregarHistorico}
              >
                <RefreshCw size={15} />
                <span>Atualizar</span>
              </button>
            </div>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Data/Hora</th>
                    <th>Distância</th>
                    <th>Luz</th>
                    <th>Nível</th>
                    <th>Válvula</th>
                  </tr>
                </thead>
                <tbody>
                  {registrosRecentesPrimeiro.length === 0 ? (
                    <tr>
                      <td colSpan="5">Nenhuma leitura registrada ainda.</td>
                    </tr>
                  ) : (
                    registrosRecentesPrimeiro.map((row, index) => (
                      <tr key={row.id ?? `${row.timestamp}-${index}`}>
                        <td>{row.timestamp}</td>
                        <td>{row.distancia_cm ?? row.distancia} cm</td>
                        <td>{row.luz}</td>
                        <td>{row.nivel}</td>
                        <td>{row.servo_angulo ?? row.servo}°</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}