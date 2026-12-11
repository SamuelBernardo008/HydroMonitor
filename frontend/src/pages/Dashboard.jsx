import { useCallback, useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import mqtt from "mqtt";
import { useNotificacaoNivel } from "../hooks/useNotificacaoNivel";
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
  Pencil,
  Camera,
  Check,
  X,
  Trash2,
  Upload,
} from "lucide-react";
import "../themes.css";
import "./Dashboard.css";
import MapaSaoPaulo3D from "../components/MapaSaoPaulo3D";
import { DeviceDrawer } from "../components/DeviceDrawer";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const MQTT_HOST = import.meta.env.VITE_MQTT_HOST || "broker.emqx.io";
const MQTT_PORT = Number(import.meta.env.VITE_MQTT_PORT) || 8084;
const MQTT_URL = import.meta.env.VITE_MQTT_URL ||
  `${MQTT_PORT === 8083 ? "ws" : "wss"}://${MQTT_HOST}:${MQTT_PORT}/mqtt`;

const DISTANCIA_CHEIO_CM = 4; // Fixo: distância mínima estável do sensor (100%)
const PROFUNDIDADE_PADRAO_CM = 28;
const PERIODOS_GRAFICO = [
  { id: "todos", label: "Todos", ms: Infinity },
  { id: "1h", label: "1h", ms: 3600000 },
  { id: "6h", label: "6h", ms: 21600000 },
  { id: "1d", label: "1d", ms: 86400000 },
  { id: "1sem", label: "1sem", ms: 604800000 },
  { id: "1m", label: "1m", ms: 2592000000 },
];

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

function KpiWaveDecoration({ tone = "accent", id }) {
  const gradId = `kpi-wave-grad-${id}`;

  return (
    <svg
      className={`kpi-sparkline kpi-sparkline-${tone}`}
      viewBox="0 0 180 48"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.34" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
        </linearGradient>
      </defs>
      {/* Onda secundária suave ao fundo */}
      <path
        d="M 0 38 C 35 28, 65 44, 105 26 C 135 14, 160 24, 180 18 L 180 48 L 0 48 Z"
        fill="currentColor"
        fillOpacity="0.12"
      />
      {/* Preenchimento gradiente da onda principal */}
      <path
        d="M 0 42 C 42 40, 72 16, 112 24 C 142 30, 162 12, 180 14 L 180 48 L 0 48 Z"
        fill={`url(#${gradId})`}
      />
      {/* Linha brilhante da onda principal */}
      <path
        d="M 0 42 C 42 40, 72 16, 112 24 C 142 30, 162 12, 180 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function redimensionarImagemParaAvatar(file, tamanho = 256) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) {
      reject(new Error("Selecione um arquivo de imagem válido (PNG, JPG ou WebP)."));
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      reject(new Error("A imagem deve ter no máximo 8 MB."));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Arquivo de imagem inválido."));
      img.onload = () => {
        const lado = Math.min(img.width, img.height);
        const sx = (img.width - lado) / 2;
        const sy = (img.height - lado) / 2;

        const canvas = document.createElement("canvas");
        canvas.width = tamanho;
        canvas.height = tamanho;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          reject(new Error("Erro ao processar a imagem."));
          return;
        }

        ctx.drawImage(img, sx, sy, lado, lado, 0, 0, tamanho, tamanho);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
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

export default function Dashboard({ usuario, onLogout, onAtualizarUsuario }) {
  const [perfilUsuario, setPerfilUsuario] = useState(() => ({
    id: usuario?.id ?? null,
    nome: usuario?.nome || "Usuário",
    email: usuario?.email || "",
    foto_url: usuario?.foto_url || null,
  }));

  const [dispositivos, setDispositivos] = useState([]);
  const [dispositivoAtivo, setDispositivoAtivo] = useState(null);

  const [drawerAberto, setDrawerAberto] = useState(false);
  const [menuUsuarioAberto, setMenuUsuarioAberto] = useState(false);
  const [editandoNome, setEditandoNome] = useState(false);
  const [novoNomeInput, setNovoNomeInput] = useState("");
  const [menuFotoAberto, setMenuFotoAberto] = useState(false);
  const [salvandoPerfil, setSalvandoPerfil] = useState(false);
  const [erroPerfil, setErroPerfil] = useState("");
  const [modalLegal, setModalLegal] = useState(null); // "privacidade" | "termos" | null

  const [telemetria, setTelemetria] = useState(null);
  const [historico, setHistorico] = useState([]);
  const [periodoGrafico, setPeriodoGrafico] = useState("todos");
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
  const dispositivoAtivoRef = useRef(null);
  const ultimaLeituraMQTTRef = useRef(null);
  const userMenuRef = useRef(null);
  const userHoverTimeoutRef = useRef(null);
  const fotoInputRef = useRef(null);

  const leituraValida = Boolean(
    telemetria && dispositivoAtivo?.id && telemetria.device_id === dispositivoAtivo.id
  );
  const profundidadeRecebida = Number(telemetria?.profundidade_cm);
  const profundidadeAtiva =
    leituraValida && Number.isFinite(profundidadeRecebida) && profundidadeRecebida >= 10 && profundidadeRecebida <= 380
      ? profundidadeRecebida
      : dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO_CM;
  const {
    notificacoesAtivas,
    solicitandoNotificacao,
    tituloNotificacao,
    alternarNotificacoes,
  } = useNotificacaoNivel({
    usuarioId: usuario?.id,
    deviceId: dispositivoAtivo?.id,
    nomeEstacao: dispositivoAtivo?.nome,
    leituraValida,
    emNivelCritico: leituraValida && Number(telemetria.nivel) === 3,
    tampaAberta: leituraValida && Number(telemetria.luz) > 200,
    porcentagem: leituraValida ? calcularPercentual(
      telemetria.distancia_cm,
      Number(telemetria.nivel),
      profundidadeAtiva
    ) : null,
    distanciaCm: leituraValida ? telemetria.distancia_cm : null,
    luz: leituraValida ? telemetria.luz : null,
    leitura: telemetria,
  });

  useEffect(() => {
    dispositivoAtivoRef.current = dispositivoAtivo;
  }, [dispositivoAtivo]);

  // Sincroniza estado local quando a prop usuario mudar e carrega perfil mais recente do banco
  useEffect(() => {
    setPerfilUsuario({
      id: usuario?.id ?? null,
      nome: usuario?.nome || "Usuário",
      email: usuario?.email || "",
      foto_url: usuario?.foto_url || null,
    });

    if (!usuario?.id) return;

    let cancelado = false;
    fetch(`${API_URL}/api/usuarios/${encodeURIComponent(usuario.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelado && data?.usuario) {
          setPerfilUsuario(data.usuario);
          onAtualizarUsuario?.(data.usuario);
        }
      })
      .catch(() => {
        // Mantém os dados recebidos via prop se o backend estiver offline
      });

    return () => {
      cancelado = true;
    };
  }, [usuario?.id, usuario?.nome, usuario?.email, usuario?.foto_url, onAtualizarUsuario]);

  const fecharMenuUsuario = useCallback(() => {
    setMenuUsuarioAberto(false);
    setEditandoNome(false);
    setMenuFotoAberto(false);
    setErroPerfil("");
  }, []);

  // --- FECHA O MENU DO USUÁRIO OU MODAL LEGAL AO CLICAR FORA / PRESSIONAR ESC ---
  useEffect(() => {
    function handleClickFora(e) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        fecharMenuUsuario();
      }
    }

    function handleEsc(e) {
      if (e.key !== "Escape") return;
      if (modalLegal) {
        setModalLegal(null);
        return;
      }
      if (editandoNome) {
        setEditandoNome(false);
        setErroPerfil("");
        return;
      }
      if (menuFotoAberto) {
        setMenuFotoAberto(false);
        setErroPerfil("");
        return;
      }
      fecharMenuUsuario();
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
  }, [modalLegal, editandoNome, menuFotoAberto, fecharMenuUsuario]);

  function abrirMenuUsuarioHover() {
    if (userHoverTimeoutRef.current) {
      clearTimeout(userHoverTimeoutRef.current);
      userHoverTimeoutRef.current = null;
    }
    setMenuUsuarioAberto(true);
  }

  function fecharMenuUsuarioHover() {
    if (editandoNome || menuFotoAberto || salvandoPerfil) return;
    userHoverTimeoutRef.current = setTimeout(() => {
      fecharMenuUsuario();
    }, 150);
  }

  function iniciarEdicaoNome() {
    setErroPerfil("");
    setMenuFotoAberto(false);
    setNovoNomeInput(perfilUsuario.nome || "");
    setEditandoNome(true);
  }

  async function salvarNovoNome(e) {
    e?.preventDefault();
    const nomeLimpo = novoNomeInput.trim();
    if (nomeLimpo.length < 2) {
      setErroPerfil("Informe um nome com pelo menos 2 caracteres.");
      return;
    }

    if (nomeLimpo === (perfilUsuario.nome || "").trim()) {
      setEditandoNome(false);
      setErroPerfil("");
      return;
    }

    setErroPerfil("");
    setSalvandoPerfil(true);

    try {
      if (perfilUsuario.id) {
        const res = await fetch(
          `${API_URL}/api/usuarios/${encodeURIComponent(perfilUsuario.id)}/perfil`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ nome: nomeLimpo }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.erro || "Não foi possível renomear o usuário.");
        }
        const atualizado = data.usuario || { ...perfilUsuario, nome: nomeLimpo };
        setPerfilUsuario(atualizado);
        onAtualizarUsuario?.(atualizado);
      } else {
        const atualizado = { ...perfilUsuario, nome: nomeLimpo };
        setPerfilUsuario(atualizado);
        onAtualizarUsuario?.(atualizado);
      }

      setEditandoNome(false);
    } catch (err) {
      setErroPerfil(err.message || "Erro ao salvar o novo nome.");
    } finally {
      setSalvandoPerfil(false);
    }
  }

  async function persistirFotoPerfil(novaFotoUrl) {
    setErroPerfil("");
    setSalvandoPerfil(true);

    try {
      if (perfilUsuario.id) {
        const res = await fetch(
          `${API_URL}/api/usuarios/${encodeURIComponent(perfilUsuario.id)}/perfil`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ foto_url: novaFotoUrl }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.erro || "Não foi possível atualizar a foto de perfil.");
        }
        const atualizado = data.usuario || { ...perfilUsuario, foto_url: novaFotoUrl };
        setPerfilUsuario(atualizado);
        onAtualizarUsuario?.(atualizado);
      } else {
        const atualizado = { ...perfilUsuario, foto_url: novaFotoUrl };
        setPerfilUsuario(atualizado);
        onAtualizarUsuario?.(atualizado);
      }

      setMenuFotoAberto(false);
    } catch (err) {
      setErroPerfil(err.message || "Erro ao salvar a foto de perfil.");
    } finally {
      setSalvandoPerfil(false);
    }
  }

  async function handleSelecionarFoto(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const dataUrl = await redimensionarImagemParaAvatar(file, 256);
      await persistirFotoPerfil(dataUrl);
    } catch (err) {
      setErroPerfil(err.message || "Não foi possível processar a imagem.");
    }
  }

  async function handleRemoverFoto() {
    await persistirFotoPerfil(null);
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

  const aplicarLeitura = useCallback((data, deviceId) => {
    if (!data) return;
    const leitura = {
      device_id: deviceId,
      distancia_cm: data.distancia_cm ?? data.distancia ?? 0,
      luz: data.luz ?? 0,
      nivel: data.nivel ?? 0,
      servo_angulo: data.servo_angulo ?? data.servo ?? 0,
      modo_manual: Boolean(data.modo_manual),
      alarme_silenciado: Boolean(data.alarme_silenciado),
      profundidade_cm: data.profundidade_cm ?? null,
    };
    ultimaLeituraMQTTRef.current = leitura;
    setTelemetria(leitura);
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

  // --- MQTT DIRETO NO BROKER (SEM WEBSOCKET LOCAL) ---
  useEffect(() => {
    let ativo = true;
    const client = mqtt.connect(MQTT_URL, {
      clientId: `hydromonitor_web_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      clean: true,
      keepalive: 15,
      connectTimeout: 10000,
      reconnectPeriod: 2000,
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

  // --- BUSCA HISTÓRICO DO BANCO DE DADOS (API FLASK) ---
  const carregarHistorico = useCallback(async () => {
    if (!dispositivoAtivo) {
      setHistorico([]);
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

  // O filtro atua somente no gráfico; tabela e limite original de 100 leituras permanecem.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart?.canvas || paginaAtual !== "dashboard") return;
    const periodo = PERIODOS_GRAFICO.find((p) => p.id === periodoGrafico);
    const agora = Date.now();
    const lista = periodoGrafico === "todos" ? historico : historico.filter((row) => {
      const ts = Date.parse(String(row.timestamp || "").replace(" ", "T"));
      return Number.isFinite(ts) && ts <= agora && agora - ts <= periodo.ms;
    });
    chart.data.labels = lista.map((row) => row.timestamp ? row.timestamp.split(" ")[1] || row.timestamp : "");
    chart.data.datasets[0].data = lista.map((row) => row.distancia_cm ?? row.distancia ?? 0);
    chart.update("none");
  }, [historico, periodoGrafico, paginaAtual]);

  // --- COMANDOS VIA API REST -> MQTT (PRESERVA O LOG NO SQLITE) ---
  async function enviarComandoParaDispositivo(deviceId, cmd) {
    if (!deviceId) return false;
    try {
      const res = await fetch(`${API_URL}/api/comandos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: String(deviceId).trim().toUpperCase(),
          comando: cmd,
        }),
      });
      if (!res.ok) throw new Error(`Falha ao publicar comando (${res.status})`);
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

    setTelemetria(null);
    setHistorico([]);
    setDispositivoAtivo(devNorm);
    setDispositivos((prev) =>
      prev.map((d) => ({ ...d, conectado: d.id === devNorm.id }))
    );
    setDrawerAberto(false);

    // Selecionar um dispositivo não deve sobrescrever sua calibração física.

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
    const valor = Number(profundidade);
    if (!usuario?.id || !Number.isFinite(valor) || valor < 10 || valor > 380) {
      return { ok: false, erro: "Informe uma profundidade válida e verifique a sessão." };
    }
    try {
      const res = await fetch(
        `${API_URL}/api/dispositivos/${encodeURIComponent(deviceId)}/profundidade`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario_id: usuario.id, profundidade_cm: valor }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.dispositivo) {
        return { ok: false, erro: data.erro || "Não foi possível salvar a profundidade." };
      }
      const salvo = normalizarDispositivo(data.dispositivo);
      setDispositivos((prev) => prev.map((d) => d.id === deviceId ? { ...d, profundidade: salvo.profundidade } : d));
      setDispositivoAtivo((prev) => prev?.id === deviceId ? { ...prev, profundidade: salvo.profundidade } : prev);
      const leituraAnterior = ultimaLeituraMQTTRef.current;
      const enviadoMqtt = await enviarComandoParaDispositivo(deviceId, `PROFUNDIDADE:${salvo.profundidade}`);
      if (!enviadoMqtt) return { ok: true, enviadoMqtt: false, confirmado: false };

      // O sucesso do POST confirma a publicação, não a execução no ESP32.
      // Aguardar uma leitura nova do aparelho com a profundidade aplicada.
      const prazo = Date.now() + 8000;
      while (Date.now() < prazo && dispositivoAtivoRef.current?.id === deviceId) {
        const leitura = ultimaLeituraMQTTRef.current;
        if (leitura && leitura !== leituraAnterior && leitura.device_id === deviceId &&
            Math.abs(Number(leitura.profundidade_cm) - salvo.profundidade) < 0.05) {
          return { ok: true, enviadoMqtt: true, confirmado: true };
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return { ok: true, enviadoMqtt: true, confirmado: false };
    } catch (err) {
      console.error("Erro ao salvar profundidade:", err);
      return { ok: false, erro: "Não foi possível confirmar o salvamento no servidor. Tente novamente." };
    }
  }

  async function handleRemoverDispositivo(id) {
    setDispositivos((prev) => prev.filter((d) => d.id !== id));
    if (dispositivoAtivo?.id === id) {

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

  let percent = 0;
  let NivelIcon = HelpCircle;
  let nivelTexto = "Dispositivo Desconectado";
  let nivelClasse = "level-badge level-0";

  if (leituraValida) {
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

  const nomeCompleto = (perfilUsuario?.nome || "Usuário").trim();
  const partesNome = nomeCompleto.split(/\s+/);
  const primeiroNome = partesNome[0];
  const iniciais =
    partesNome.length > 1
      ? `${partesNome[0][0]}${partesNome[partesNome.length - 1][0]}`.toUpperCase()
      : primeiroNome.slice(0, 2).toUpperCase();
  const fotoPerfil = perfilUsuario?.foto_url || null;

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

          <button
            type="button"
            className="brand"
            onClick={() => setPaginaAtual("dashboard")}
            aria-label="HydroMonitor — ir para o dashboard"
            title="Ir para o dashboard"
          >
            <span className="brand-mark" aria-hidden="true">
              <Droplets size={22} />
            </span>
            <span className="brand-copy">
              <span className="brand-title">
                HYDRO<span className="header-accent">MONITOR</span>
              </span>
              <span className="brand-subtitle">Monitoramento hídrico em tempo real</span>
            </span>
          </button>
        </div>

        <div className="header-right">
          {paginaAtual === "dashboard" ? (
            <button
              type="button"
              className="btn-mapa-sp"
              aria-label="Mapa SP e API Pública"
              title="Mapa SP e API Pública"
              onClick={() => setPaginaAtual("mapa-sp")}
            >
              <MapPin size={15} />
              <span>Mapa SP & API Pública</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-mapa-sp"
              aria-label="Painel Principal"
              title="Painel Principal"
              onClick={() => setPaginaAtual("dashboard")}
            >
              <LayoutDashboard size={15} />
              <span>Painel Principal</span>
            </button>
          )}

          {/* Controle discreto das notificações do navegador */}
          <button
            type="button"
            className={`btn-notificacoes ${notificacoesAtivas ? "notificacoes-ativas" : ""}`}
            onClick={alternarNotificacoes}
            title={tituloNotificacao}
            aria-label={tituloNotificacao}
            aria-pressed={notificacoesAtivas}
            disabled={solicitandoNotificacao}
          >
            {notificacoesAtivas ? <Bell size={19} /> : <BellOff size={19} />}
          </button>

          {/* Saudação estilo Shopee com menu suspenso ao passar o mouse ou clicar */}
          <div
            ref={userMenuRef}
            className="user-menu-wrapper"
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") abrirMenuUsuarioHover();
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") fecharMenuUsuarioHover();
            }}
          >
            <button
              type="button"
              className={`user-greeting-trigger ${menuUsuarioAberto ? "open" : ""}`}
              onClick={() => {
                if (menuUsuarioAberto) {
                  fecharMenuUsuario();
                } else {
                  setMenuUsuarioAberto(true);
                }
              }}
              aria-label={`Menu de perfil de ${nomeCompleto}`}
              aria-expanded={menuUsuarioAberto}
              aria-haspopup="menu"
            >
              <span className="user-avatar-circle">
                {fotoPerfil ? (
                  <img
                    src={fotoPerfil}
                    alt={nomeCompleto}
                    className="user-avatar-img"
                  />
                ) : (
                  iniciais
                )}
              </span>
              <span className="user-greeting-text">
                Olá, <strong>{primeiroNome}</strong>
              </span>
              <ChevronDown size={15} className="user-greeting-chevron" />
            </button>

            <input
              ref={fotoInputRef}
              type="file"
              accept="image/*"
              className="user-photo-input-hidden"
              onChange={handleSelecionarFoto}
            />

            {menuUsuarioAberto && (
              <div className="user-dropdown" role="menu">
                <div className="user-dropdown-header">
                  <button
                    type="button"
                    className={`user-dropdown-avatar-btn ${menuFotoAberto ? "active" : ""}`}
                    onClick={() => {
                      setErroPerfil("");
                      setEditandoNome(false);
                      setMenuFotoAberto((prev) => !prev);
                    }}
                    disabled={salvandoPerfil}
                    title="Clique para trocar a foto de perfil"
                    aria-label="Trocar foto de perfil"
                  >
                    {fotoPerfil ? (
                      <img
                        src={fotoPerfil}
                        alt={nomeCompleto}
                        className="user-avatar-img"
                      />
                    ) : (
                      <span>{iniciais}</span>
                    )}
                    <span className="user-dropdown-avatar-overlay">
                      <Camera size={16} />
                    </span>
                  </button>

                  <div className="user-dropdown-identity">
                    {editandoNome ? (
                      <form className="user-rename-form" onSubmit={salvarNovoNome}>
                        <input
                          type="text"
                          className="user-rename-input"
                          value={novoNomeInput}
                          onChange={(e) => setNovoNomeInput(e.target.value)}
                          maxLength={80}
                          placeholder="Seu nome"
                          disabled={salvandoPerfil}
                          autoFocus
                        />
                        <button
                          type="submit"
                          className="user-rename-action save"
                          disabled={salvandoPerfil}
                          title="Salvar nome"
                          aria-label="Salvar nome"
                        >
                          <Check size={14} />
                        </button>
                        <button
                          type="button"
                          className="user-rename-action cancel"
                          disabled={salvandoPerfil}
                          onClick={() => {
                            setEditandoNome(false);
                            setErroPerfil("");
                          }}
                          title="Cancelar"
                          aria-label="Cancelar edição do nome"
                        >
                          <X size={14} />
                        </button>
                      </form>
                    ) : (
                      <div className="user-dropdown-name-row">
                        <strong>{nomeCompleto}</strong>
                        <button
                          type="button"
                          className="user-rename-btn"
                          onClick={iniciarEdicaoNome}
                          disabled={salvandoPerfil}
                          title="Renomear usuário"
                          aria-label="Renomear usuário"
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    )}

                    {perfilUsuario?.email && (
                      <span className="user-dropdown-email">
                        {perfilUsuario.email}
                      </span>
                    )}
                  </div>
                </div>

                {menuFotoAberto && (
                  <div className="user-photo-actions">
                    <button
                      type="button"
                      className="user-photo-action-btn"
                      disabled={salvandoPerfil}
                      onClick={() => fotoInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      <span>{fotoPerfil ? "Trocar foto" : "Escolher foto"}</span>
                    </button>

                    {fotoPerfil && (
                      <button
                        type="button"
                        className="user-photo-action-btn remove"
                        disabled={salvandoPerfil}
                        onClick={handleRemoverFoto}
                        title="Remover foto atual"
                      >
                        <Trash2 size={13} />
                        <span>Remover</span>
                      </button>
                    )}
                  </div>
                )}

                {erroPerfil && (
                  <div className="user-profile-feedback" role="alert">
                    {erroPerfil}
                  </div>
                )}

                <button
                  type="button"
                  role="menuitem"
                  className="user-dropdown-item"
                  onClick={() => {
                    fecharMenuUsuario();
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
                    fecharMenuUsuario();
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
                    fecharMenuUsuario();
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
            usuario={perfilUsuario}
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

            <div className="tank-wrapper tank-3d">
              <div className={`tank-lid ${telemetria && tampaAberta ? "open" : ""}`} />
              <div className="tank-container">
                <div className="tank-water" style={{ height: `${percent}%` }}>
                  {percent > 0 && (
                    <div className="tank-waves" aria-hidden="true">
                      <svg
                        className="wave wave-back"
                        viewBox="0 0 1200 300"
                        preserveAspectRatio="none"
                      >
                        <path d="M0,12 C150,24 300,0 450,12 C525,18 562,15 600,12 C750,24 900,0 1050,12 C1125,18 1162,15 1200,12 L1200,300 L0,300 Z" />
                      </svg>
                      <svg
                        className="wave wave-mid"
                        viewBox="0 0 1200 300"
                        preserveAspectRatio="none"
                      >
                        <path d="M0,10 C150,0 300,22 450,10 C525,5 562,7 600,10 C750,0 900,22 1050,10 C1125,5 1162,7 1200,10 L1200,300 L0,300 Z" />
                      </svg>
                      <svg
                        className="wave wave-front"
                        viewBox="0 0 1200 300"
                        preserveAspectRatio="none"
                      >
                        <defs>
                          <linearGradient id="waterFillGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--wave-top, #00f5d4)" />
                            <stop offset="55%" stopColor="var(--wave-mid-fill, #0ea5e9)" />
                            <stop offset="100%" stopColor="var(--wave-bottom, #0369a1)" />
                          </linearGradient>
                        </defs>
                        <path
                          fill="url(#waterFillGrad)"
                          d="M0,14 C150,4 300,24 450,14 C525,9 562,11 600,14 C750,4 900,24 1050,14 C1125,9 1162,11 1200,14 L1200,300 L0,300 Z"
                        />
                      </svg>
                    </div>
                  )}

                  {percent > 5 && (
                    <div className="tank-bubbles" aria-hidden="true">
                      <span
                        className="bubble"
                        style={{ left: "16%", animationDelay: "0s", width: "6px", height: "6px" }}
                      />
                      <span
                        className="bubble"
                        style={{ left: "34%", animationDelay: "1.4s", width: "8px", height: "8px" }}
                      />
                      <span
                        className="bubble"
                        style={{ left: "54%", animationDelay: "0.6s", width: "5px", height: "5px" }}
                      />
                      <span
                        className="bubble"
                        style={{ left: "72%", animationDelay: "2.1s", width: "7px", height: "7px" }}
                      />
                      <span
                        className="bubble"
                        style={{ left: "86%", animationDelay: "1.1s", width: "5px", height: "5px" }}
                      />
                    </div>
                  )}
                </div>

                {/* Camadas de vidro 3D cilíndrico */}
                <div className="tank-glass-rim" aria-hidden="true" />
                <div className="tank-glass-specular" aria-hidden="true" />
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
              <div className="chart-title-group">
                <span className="chart-title-badge" aria-hidden="true">
                  <BarChart3 size={18} />
                </span>
                <div>
                  <h2>Histórico da distância</h2>
                  <p className="chart-subtitle">
                    Acompanhe a variação da distância ao longo do tempo
                  </p>
                </div>
              </div>
              <div className="chart-controls">
                <div className="chart-period-group" role="group" aria-label="Filtrar até 100 leituras por período">
                  {PERIODOS_GRAFICO.map((p) => (
                    <button key={p.id} type="button"
                      className={`chart-period-btn ${periodoGrafico === p.id ? "active" : ""}`}
                      aria-pressed={periodoGrafico === p.id}
                      onClick={() => setPeriodoGrafico(p.id)}>{p.label}</button>
                  ))}
                </div>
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
            </div>
            <div className="chart-container">
              <canvas ref={canvasRef} />
            </div>
          </section>

          {/* Leituras ao vivo */}
          <section className="kpis">
            <div className="card kpi kpi-dist">
              <Ruler size={18} className="kpi-icon" />
              <span>Distância</span>
              <strong>{telemetria ? `${telemetria.distancia_cm} cm` : "-- cm"}</strong>
              <KpiWaveDecoration id="dist" tone="aqua" />
            </div>
            <div className="card kpi kpi-luz">
              <Sun size={18} className="kpi-icon" />
              <span>Luminosidade</span>
              <strong>{telemetria ? telemetria.luz : "--"}</strong>
              <KpiWaveDecoration id="luz" tone="sky" />
            </div>
            <div className={`card kpi kpi-alarme ${telemetria?.alarme_silenciado ? "kpi-alert" : ""}`}>
              {telemetria?.alarme_silenciado ? (
                <BellOff size={18} className="kpi-icon" />
              ) : (
                <Bell size={18} className="kpi-icon" />
              )}
              <span>Alarme</span>
              <strong>
                {!telemetria ? "--" : telemetria.alarme_silenciado ? "Silenciado" : "Ativo"}
              </strong>
              <KpiWaveDecoration id="alarme" tone={telemetria?.nivel === 3 && !telemetria?.alarme_silenciado ? "danger" : "pink"} />
            </div>
            <div className="card kpi kpi-manual">
              <Hand size={18} className="kpi-icon" />
              <span>Modo manual</span>
              <strong>{telemetria ? (telemetria.modo_manual ? "Sim" : "Não") : "--"}</strong>
              <KpiWaveDecoration id="manual" tone="azure" />
            </div>
            <div className="card kpi kpi-valve">
              <Gauge size={18} className="kpi-icon" />
              <span>Ângulo da válvula</span>
              <strong>{telemetria ? `${telemetria.servo_angulo}°` : "--°"}</strong>
              <KpiWaveDecoration id="valvula" tone="cobalt" />
            </div>
          </section>

          {/* Parâmetros de operação */}
          <section className="card ops-card">
            <h2>Como o sistema opera</h2>
            <ul className="ops-list">
              <li><Clock size={15} className="icon-fixed" /><span>Gravação no banco</span><b>Por mudança</b></li>
              <li><RefreshCw size={15} className="icon-fixed" /><span>Consulta ao histórico</span><b>2 s</b></li>
              <li><Ruler size={15} className="icon-fixed" /><span>Telemetria MQTT</span><b>1 s</b></li>
              <li><Sun size={15} className="icon-fixed" /><span>Tampa aberta acima de</span><b>LDR 200</b></li>
              <li><Ruler size={15} className="icon-fixed" /><span>Profundidade da caixa</span><b>{profundidadeAtiva} cm</b></li>
              <li><BarChart3 size={15} className="icon-fixed" /><span>Capacidade estimada</span><b>{telemetria ? `${percent}%` : "0%"}</b></li>
            </ul>
            <p className="ops-rule">
              <ShieldCheck size={16} className="icon-fixed" />
              <span>
                No modo automático, a válvula acompanha o nível da água; o alarme sinaliza o nível crítico.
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

      {/* Rodapé legal (Política de Privacidade e Termos de Uso) */}
      <footer className="dashboard-legal-footer">
        <button
          type="button"
          className="dashboard-legal-link"
          onClick={() => setModalLegal("privacidade")}
        >
          Política de Privacidade
        </button>
        <span className="dashboard-legal-sep" aria-hidden="true">
          •
        </span>
        <button
          type="button"
          className="dashboard-legal-link"
          onClick={() => setModalLegal("termos")}
        >
          Termos de Uso
        </button>
      </footer>

      {modalLegal && (
        <div
          className="dashboard-modal-backdrop"
          onClick={() => setModalLegal(null)}
        >
          <div
            className="dashboard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dashboard-legal-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dashboard-modal-header">
              <h2 id="dashboard-legal-modal-title">
                {modalLegal === "privacidade"
                  ? "Política de Privacidade"
                  : "Termos de Uso"}
              </h2>
              <button
                type="button"
                className="dashboard-modal-close"
                onClick={() => setModalLegal(null)}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="dashboard-modal-body">
              {modalLegal === "privacidade" ? (
                <>
                  <p>
                    O <strong>HydroMonitor</strong> coleta apenas os dados
                    necessários para autenticação (nome e e-mail) e as leituras
                    de telemetria do reservatório (nível, distância, luminosidade
                    e estado da válvula).
                  </p>
                  <p>
                    As informações são armazenadas localmente no banco de dados
                    do sistema e não são compartilhadas com terceiros.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Ao utilizar o <strong>HydroMonitor</strong>, você concorda
                    em operar os comandos remotos (silenciamento de alarme e
                    acionamento da válvula) de forma responsável.
                  </p>
                  <p>
                    As regras automáticas de segurança permanecem ativas para
                    prevenir transbordamento ou operação a seco do reservatório.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
