import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  MapPin,
  AlertTriangle,
  CheckCircle2,
  PlusCircle,
  Code2,
  Copy,
  Check,
  RefreshCw,
  Droplets,
  Play,
  Radio,
  WifiOff,
  Building2,
  Trash2,
  Info,
  Maximize2,
  ArrowLeft,
  Clock,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import "./MapaSaoPaulo3D.css";

import {
  API_URL,
  MAPA_INTERVALO_MS,
  DISTANCIA_CHEIO_CM,
  PROFUNDIDADE_PADRAO_CM,
  LIMIAR_ALERTA_ZONA_DISPOSITIVOS,
} from "../config";

const ZONAS_GEOMETRIA = [
  {
    id: "Zona Norte",
    label: "Zona Norte",
    path: "M 175 45 L 285 35 L 330 95 L 295 155 L 210 155 L 165 110 Z",
    labelPos: { x: 245, y: 98 },
    slots: [
      { x: 215, y: 82 },
      { x: 272, y: 112 },
      { x: 225, y: 128 },
      { x: 268, y: 74 },
    ],
  },
  {
    id: "Centro",
    label: "Centro",
    path: "M 205 155 L 300 155 L 308 215 L 215 220 Z",
    labelPos: { x: 257, y: 186 },
    slots: [
      { x: 234, y: 174 },
      { x: 280, y: 200 },
      { x: 278, y: 172 },
      { x: 236, y: 202 },
    ],
  },
  {
    id: "Zona Oeste",
    label: "Zona Oeste",
    path: "M 110 135 L 205 155 L 215 220 L 175 265 L 105 225 Z",
    labelPos: { x: 160, y: 202 },
    slots: [
      { x: 142, y: 178 },
      { x: 186, y: 214 },
      { x: 138, y: 220 },
      { x: 178, y: 176 },
    ],
  },
  {
    id: "Zona Leste",
    label: "Zona Leste",
    path: "M 300 155 L 445 140 L 475 225 L 385 265 L 308 215 Z",
    labelPos: { x: 385, y: 198 },
    slots: [
      { x: 338, y: 182 },
      { x: 412, y: 172 },
      { x: 372, y: 226 },
      { x: 438, y: 212 },
      { x: 376, y: 176 },
    ],
  },
  {
    id: "Zona Sul",
    label: "Zona Sul",
    path: "M 175 265 L 215 220 L 308 215 L 340 295 L 250 335 L 170 315 Z",
    labelPos: { x: 255, y: 278 },
    slots: [
      { x: 222, y: 254 },
      { x: 288, y: 264 },
      { x: 248, y: 306 },
      { x: 268, y: 238 },
    ],
  },
  {
    id: "Extremo Sul",
    label: "Extremo Sul",
    path: "M 170 315 L 250 335 L 275 435 L 195 450 L 155 385 Z",
    labelPos: { x: 215, y: 385 },
    slots: [
      { x: 204, y: 352 },
      { x: 232, y: 406 },
      { x: 194, y: 394 },
      { x: 236, y: 364 },
    ],
  },
];

const TIPOS_IMOVEL = [
  "Residencial",
  "Comercial",
  "Condomínio",
  "Institucional / Público",
];

const LIMITE_AGRUPAMENTO_BAIRRO = 5;
const MAX_MARCADORES_VISIVEIS = 8;
const INTERVALO_DUPLO_TOQUE_MS = 450;

function calcularPercentualFallback(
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

function obterTokenSessao(usuario) {
  if (usuario?.token) return usuario.token;

  const storages = [window.localStorage, window.sessionStorage];
  const chavesDiretas = [
    "hydrosystem_token",
    "token",
    "hydrosaver_token",
    "auth_token",
    "hydromonitor_token",
  ];
  const chavesObj = [
    "hydrosystem_user",
    "usuario",
    "user",
    "hydrosaver_usuario",
    "hydrosaver_auth",
  ];

  for (const storage of storages) {
    try {
      for (const chave of chavesDiretas) {
        const val = storage.getItem(chave);
        if (val && val !== "null" && val !== "undefined") {
          return val.replace(/^"|"$/g, "").trim();
        }
      }
      for (const chave of chavesObj) {
        const raw = storage.getItem(chave);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.token && typeof parsed.token === "string") {
            return parsed.token.trim();
          }
        }
      }
    } catch {
      // Ignora falha de leitura no storage
    }
  }

  const formatoToken = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
  for (const storage of storages) {
    try {
      for (let i = 0; i < storage.length; i += 1) {
        const chave = storage.key(i);
        const valor = storage.getItem(chave);
        if (!valor) continue;

        const limpo = valor.replace(/^"|"$/g, "").trim();
        if (formatoToken.test(limpo)) {
          return limpo;
        }
        if (limpo.startsWith("{")) {
          const parsed = JSON.parse(limpo);
          if (parsed?.token && typeof parsed.token === "string") {
            return parsed.token.trim();
          }
        }
      }
    } catch {
      // Ignora entradas não-JSON no storage
    }
  }

  return "";
}

function criarHeadersAuth(usuario, comJson = false) {
  const headers = {};
  if (comJson) {
    headers["Content-Type"] = "application/json";
  }
  const token = obterTokenSessao(usuario);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function formatarCep(valor) {
  const digitos = valor.replace(/\D/g, "").slice(0, 8);
  if (digitos.length > 5) {
    return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
  }
  return digitos;
}

function formatarDataCurta(timestamp) {
  if (!timestamp) return "Sem registro";
  const texto = String(timestamp).trim();
  const match = texto.match(/(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]} às ${match[4]}:${match[5]}`;
  }
  return texto;
}

function classificarZonaPorCepSP(cepLimpo) {
  const prefixo = parseInt(cepLimpo.slice(0, 3), 10);
  if (prefixo >= 10 && prefixo <= 15) return "Centro";
  if (prefixo >= 20 && prefixo <= 29) return "Zona Norte";
  if ((prefixo >= 30 && prefixo <= 39) || (prefixo >= 80 && prefixo <= 84)) {
    return "Zona Leste";
  }
  if ((prefixo >= 48 && prefixo <= 49) || prefixo === 58) return "Extremo Sul";
  if ((prefixo >= 40 && prefixo <= 47) || (prefixo >= 56 && prefixo <= 57)) {
    return "Zona Sul";
  }
  if (prefixo >= 50 && prefixo <= 55) return "Zona Oeste";
  return "Centro";
}

function calcularPosicaoPino(geo, idx) {
  if (idx < geo.slots.length) {
    return geo.slots[idx];
  }
  const extraIdx = idx - geo.slots.length;
  const angulo = (extraIdx * 137.5 * Math.PI) / 180;
  // Raio limitado para nunca escapar do interior do polígono da zona
  const raio = 10 + Math.min(extraIdx * 3.2, 16);
  return {
    x: geo.labelPos.x + Math.cos(angulo) * raio,
    y: geo.labelPos.y + Math.sin(angulo) * (raio * 0.68),
  };
}

/**
 * Quando há muitos pontos na mesma região, agrupa por bairro para evitar
 * sobrecarga visual no mapa inclinado.
 */
function criarGruposMarcadores(unidades) {
  if (!unidades || unidades.length === 0) {
    return { grupos: [], ocultos: 0 };
  }

  // Até 5 pontos na zona: cada dispositivo tem seu próprio pino
  if (unidades.length <= LIMITE_AGRUPAMENTO_BAIRRO) {
    return {
      grupos: unidades.map((u) => ({
        key: `u-${u.id}`,
        titulo: u.bairro,
        unidades: [u],
        temAlerta: u.status === "SEM_AGUA",
        temOnline: Boolean(u.mqtt_online),
        temProprietario: Boolean(u.eh_proprietario),
      })),
      ocultos: 0,
    };
  }

  // Acima de 5 pontos: consolida por bairro
  const mapaBairros = new Map();
  unidades.forEach((u) => {
    const chave = (u.bairro || "Outros").trim().toLowerCase();
    if (!mapaBairros.has(chave)) {
      mapaBairros.set(chave, {
        key: `b-${chave}`,
        titulo: u.bairro || "Outros",
        unidades: [],
        temAlerta: false,
        temOnline: false,
        temProprietario: false,
      });
    }
    const grupo = mapaBairros.get(chave);
    grupo.unidades.push(u);
    if (u.status === "SEM_AGUA") grupo.temAlerta = true;
    if (u.mqtt_online) grupo.temOnline = true;
    if (u.eh_proprietario) grupo.temProprietario = true;
  });

  // Prioriza bairros com alerta crítico e bairros onde o usuário tem sensor
  const ordenados = Array.from(mapaBairros.values()).sort((a, b) => {
    if (a.temAlerta !== b.temAlerta) return a.temAlerta ? -1 : 1;
    if (a.temProprietario !== b.temProprietario) return a.temProprietario ? -1 : 1;
    return b.unidades.length - a.unidades.length;
  });

  const visiveis = ordenados.slice(0, MAX_MARCADORES_VISIVEIS);
  const ocultos = ordenados
    .slice(MAX_MARCADORES_VISIVEIS)
    .reduce((acc, g) => acc + g.unidades.length, 0);

  return { grupos: visiveis, ocultos };
}

/**
 * Normaliza e amplia o polígono da região selecionada para um plano 460x300
 * utilizado na vista 3D inclinada ("deitada") com tópicos flutuantes.
 */
function projetarRegiaoAmpliada(geo, grupos) {
  const PLANE_W = 460;
  const PLANE_H = 300;
  const PAD_X = 46;
  const PAD_Y = 34;

  const vertices = [];
  const regex = /([0-9.]+)\s+([0-9.]+)/g;
  let match;
  while ((match = regex.exec(geo.path)) !== null) {
    vertices.push({ x: parseFloat(match[1]), y: parseFloat(match[2]) });
  }

  const slotsOriginais = grupos.map((_, idx) => calcularPosicaoPino(geo, idx));
  const todosPontos = [...vertices, ...slotsOriginais];

  if (todosPontos.length === 0) {
    return {
      width: PLANE_W,
      height: PLANE_H,
      scaledPath: geo.path,
      labelPos: { x: PLANE_W / 2, y: PLANE_H / 2 },
      pontos: [],
    };
  }

  const minX = Math.min(...todosPontos.map((p) => p.x));
  const maxX = Math.max(...todosPontos.map((p) => p.x));
  const minY = Math.min(...todosPontos.map((p) => p.y));
  const maxY = Math.max(...todosPontos.map((p) => p.y));

  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const scale = Math.min(
    (PLANE_W - PAD_X * 2) / spanX,
    (PLANE_H - PAD_Y * 2) / spanY
  );

  const offsetX = (PLANE_W - spanX * scale) / 2 - minX * scale;
  const offsetY = (PLANE_H - spanY * scale) / 2 - minY * scale;

  const project = (pt) => ({
    x: Number((pt.x * scale + offsetX).toFixed(1)),
    y: Number((pt.y * scale + offsetY).toFixed(1)),
  });

  const scaledVertices = vertices.map(project);
  const scaledPath =
    scaledVertices
      .map((v, i) => `${i === 0 ? "M" : "L"} ${v.x} ${v.y}`)
      .join(" ") + " Z";

  const stemHeights = [26, 48, 32, 54];
  const pontos = grupos.map((grupo, idx) => {
    const pos = project(slotsOriginais[idx]);
    const leftPct = (pos.x / PLANE_W) * 100;
    const topPct = (pos.y / PLANE_H) * 100;
    // Se o pino estiver muito no topo do polígono, reduz a haste para não cortar o card
    const baseStem = stemHeights[idx % stemHeights.length];
    const stemHeight = topPct < 34 ? Math.min(baseStem, 20) : baseStem;

    return {
      grupo,
      x: pos.x,
      y: pos.y,
      leftPct,
      topPct,
      stemHeight,
    };
  });

  return {
    width: PLANE_W,
    height: PLANE_H,
    scaledPath,
    labelPos: project(geo.labelPos),
    pontos,
  };
}

export default function MapaSaoPaulo3D({
  usuario,
  telemetria,
  dispositivoAtivo,
  dispositivos = [],
  mqttConectado = false,
  calcularPercentual,
  onVoltar,
}) {
  const [aba, setAba] = useState("mapa"); // "mapa" | "cadastro" | "api"
  const [dadosApi, setDadosApi] = useState(null);
  const [dadosPublicosPreview, setDadosPublicosPreview] = useState(null);
  const [erroApi, setErroApi] = useState("");
  const [zonaHover, setZonaHover] = useState(null);
  const [zonaSelecionada, setZonaSelecionada] = useState("Zona Leste");
  const [regiaoAmpliada, setRegiaoAmpliada] = useState(null); // string | null
  const [unidadeDestacadaId, setUnidadeDestacadaId] = useState(null);
  const [indicesCluster, setIndicesCluster] = useState({});
  const [carregando, setCarregando] = useState(true);
  const [atualizandoSabesp, setAtualizandoSabesp] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [excluindoId, setExcluindoId] = useState(null);

  const [dispositivosConta, setDispositivosConta] = useState([]);

  const [cepInput, setCepInput] = useState("");
  const [enderecoCep, setEnderecoCep] = useState(null);
  const [deviceIdSelecionado, setDeviceIdSelecionado] = useState("");
  const [tipoImovel, setTipoImovel] = useState("Residencial");
  const [erroCep, setErroCep] = useState("");
  const [sucessoCadastro, setSucessoCadastro] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [salvandoUnidade, setSalvandoUnidade] = useState(false);

  const [filtroZonaApi, setFiltroZonaApi] = useState("");
  const [respostaTesteApi, setRespostaTesteApi] = useState(null);
  const [statusTesteApi, setStatusTesteApi] = useState(null);
  const [testandoApi, setTestandoApi] = useState(false);

  const ultimoCliqueZonaRef = useRef({ zonaId: null, timestamp: 0 });

  const carregarDados = useCallback(async (forcarRefresh = false) => {
    try {
      const params = new URLSearchParams();
      if (forcarRefresh) params.set("refresh", "1");
      if (usuario?.id) params.set("usuario_id", String(usuario.id));
      const qs = params.toString();
      const url = qs
        ? `${API_URL}/api/public/abastecimento?${qs}`
        : `${API_URL}/api/public/abastecimento`;

      const resp = await fetch(url, {
        headers: criarHeadersAuth(usuario),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      setDadosApi(json);
      setErroApi("");
    } catch (err) {
      console.error("Erro ao carregar mapa SP:", err);
      setErroApi("Sem conexão com o endpoint público do servidor.");
    } finally {
      setCarregando(false);
    }
  }, [usuario]);

  const carregarDispositivosConta = useCallback(async () => {
    if (!usuario?.id) {
      setDispositivosConta([]);
      setDeviceIdSelecionado("");
      return;
    }
    try {
      const resp = await fetch(
        `${API_URL}/api/dispositivos?usuario_id=${encodeURIComponent(usuario.id)}`,
        {
          headers: criarHeadersAuth(usuario),
        }
      );
      if (resp.status === 401) {
        setDispositivosConta([]);
        setDeviceIdSelecionado("");
        setErroCep(
          "Sessão expirada ou sem token ativo. Faça logout e login novamente no painel principal."
        );
        return;
      }
      if (resp.ok) {
        const data = await resp.json();
        const todos = data.dispositivos || [];
        setDispositivosConta(todos);
        setDeviceIdSelecionado((atual) => {
          if (todos.some((d) => d.id === atual)) return atual;
          const ativoNoPainel = todos.find((d) => Boolean(d.conectado));
          return ativoNoPainel?.id || todos[0]?.id || "";
        });
        setErroCep((prev) =>
          prev.includes("Sessão expirada") ? "" : prev
        );
      }
    } catch {
      // Ignora falha transitória de rede
    }
  }, [usuario]);

  useEffect(() => {
    carregarDados(false);
    carregarDispositivosConta();
    const interval = setInterval(() => {
      carregarDados(false);
      carregarDispositivosConta();
    }, MAPA_INTERVALO_MS);
    return () => clearInterval(interval);
  }, [carregarDados, carregarDispositivosConta]);

  useEffect(() => {
    if (!regiaoAmpliada) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setRegiaoAmpliada(null);
        setUnidadeDestacadaId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [regiaoAmpliada]);

  useEffect(() => {
    if (aba !== "api") return;
    let ativo = true;
    fetch(`${API_URL}/api/public/abastecimento`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (ativo && json) setDadosPublicosPreview(json);
      })
      .catch(() => {});
    return () => {
      ativo = false;
    };
  }, [aba]);

  async function handleAtualizarSabesp() {
    setAtualizandoSabesp(true);
    try {
      await carregarDados(true);
    } finally {
      setAtualizandoSabesp(false);
    }
  }

  async function handleBuscarCep(e) {
    e.preventDefault();
    setErroCep("");
    setSucessoCadastro("");
    setEnderecoCep(null);

    const cepLimpo = cepInput.replace(/\D/g, "");
    if (cepLimpo.length !== 8) {
      setErroCep("Informe um CEP válido com 8 dígitos.");
      return;
    }

    setBuscandoCep(true);
    try {
      let data = null;

      try {
        const resp = await fetch(`${API_URL}/api/cep/${cepLimpo}`);
        if (resp.ok) {
          data = await resp.json();
        } else if (resp.status === 400 || resp.status === 422 || resp.status === 404) {
          const errJson = await resp.json();
          throw new Error(errJson.erro || "CEP fora da área de cobertura de São Paulo.");
        }
      } catch (backendErr) {
        if (
          backendErr.message?.includes("cobertura") ||
          backendErr.message?.includes("pertence") ||
          backendErr.message?.includes("encontrado")
        ) {
          throw backendErr;
        }
      }

      if (!data) {
        const respBr = await fetch(`https://brasilapi.com.br/api/cep/v2/${cepLimpo}`);
        if (!respBr.ok) {
          throw new Error("CEP não encontrado na base nacional.");
        }
        const br = await respBr.json();
        if (br.state !== "SP" || br.city?.toLowerCase() !== "são paulo") {
          throw new Error(
            `CEP pertence a ${br.city || "outra cidade"}/${br.state || ""}. Apenas São Paulo/SP é suportado.`
          );
        }
        data = {
          cep: formatarCep(cepLimpo),
          logradouro: br.street || "",
          bairro: br.neighborhood || "Centro",
          cidade: br.city,
          uf: br.state,
          zona: classificarZonaPorCepSP(cepLimpo),
        };
      }

      setEnderecoCep(data);
    } catch (err) {
      setErroCep(err.message || "Erro ao consultar CEP.");
    } finally {
      setBuscandoCep(false);
    }
  }

  async function handleCadastrarUnidade() {
    if (!enderecoCep) return;
    if (!usuario?.id) {
      setErroCep("Você precisa estar logado para vincular um dispositivo ao mapa.");
      return;
    }
    if (!deviceIdSelecionado) {
      setErroCep("Cadastre um dispositivo na sua conta no painel principal antes de vincular um CEP.");
      return;
    }

    setErroCep("");
    setSucessoCadastro("");
    setSalvandoUnidade(true);

    try {
      const resp = await fetch(`${API_URL}/api/unidades`, {
        method: "POST",
        headers: criarHeadersAuth(usuario, true),
        body: JSON.stringify({
          usuario_id: usuario.id,
          device_id: deviceIdSelecionado,
          tipo_imovel: tipoImovel,
          cep: enderecoCep.cep,
          logradouro: enderecoCep.logradouro,
          bairro: enderecoCep.bairro,
          zona: enderecoCep.zona,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.erro || "Falha ao salvar unidade.");

      setSucessoCadastro(data.mensagem || "Dispositivo vinculado ao mapa com sucesso!");
      setZonaSelecionada(enderecoCep.zona);
      setRegiaoAmpliada(enderecoCep.zona);
      if (data.unidade?.id) {
        setUnidadeDestacadaId(data.unidade.id);
      }
      setCepInput("");
      setEnderecoCep(null);
      await Promise.all([carregarDados(false), carregarDispositivosConta()]);
      setAba("mapa");
    } catch (err) {
      setErroCep(err.message);
    } finally {
      setSalvandoUnidade(false);
    }
  }

  async function handleExcluirUnidade(unidade) {
    if (!usuario?.id || !unidade?.id) return;
    const confirmar = window.confirm(
      `Remover o dispositivo ${unidade.device_id} (${unidade.bairro}) do mapa de São Paulo?`
    );
    if (!confirmar) return;

    setExcluindoId(unidade.id);
    try {
      const resp = await fetch(
        `${API_URL}/api/unidades/${unidade.id}?usuario_id=${encodeURIComponent(usuario.id)}`,
        {
          method: "DELETE",
          headers: criarHeadersAuth(usuario, true),
          body: JSON.stringify({ usuario_id: usuario.id }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.erro || "Não foi possível excluir o dispositivo.");
      }
      await carregarDados(false);
    } catch (err) {
      window.alert(err.message);
    } finally {
      setExcluindoId(null);
    }
  }

  const endpointAtual = filtroZonaApi
    ? `${API_URL}/api/public/abastecimento?zona=${encodeURIComponent(filtroZonaApi)}`
    : `${API_URL}/api/public/abastecimento`;

  async function testarEndpointPublico() {
    setTestandoApi(true);
    try {
      const resp = await fetch(endpointAtual);
      setStatusTesteApi(resp.status);
      const json = await resp.json();
      setRespostaTesteApi(json);
    } catch {
      setStatusTesteApi("OFFLINE");
      setRespostaTesteApi({
        erro: "Não foi possível conectar ao servidor Flask.",
        endpoint: endpointAtual,
      });
    } finally {
      setTestandoApi(false);
    }
  }

  function copiarEndpoint() {
    navigator.clipboard.writeText(endpointAtual);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  // Sincroniza os dados da API com a telemetria ao vivo e aplica o limiar de 5 HydroSavers críticos por zona
  const dadosApiSincronizados = useMemo(() => {
    if (!dadosApi) return null;

    const calcFn =
      typeof calcularPercentual === "function"
        ? calcularPercentual
        : calcularPercentualFallback;

    const regioesAtualizadas = (dadosApi.regioes || []).map((regiao) => {
      const unidadesAtualizadas = (regiao.unidades || []).map((u) => {
        const devicePareado =
          (u.device_id && dispositivoAtivo?.id === u.device_id
            ? dispositivoAtivo
            : null) ||
          (u.device_id ? dispositivos.find((d) => d.id === u.device_id) : null) ||
          (u.device_id
            ? dispositivosConta.find((d) => d.id === u.device_id)
            : null);

        const profundidade =
          devicePareado?.profundidade ?? u.profundidade ?? PROFUNDIDADE_PADRAO_CM;

        const correspondeTelemetria =
          Boolean(telemetria) &&
          Boolean(u.device_id) &&
          (telemetria.device_id === u.device_id ||
            (!telemetria.device_id && dispositivoAtivo?.id === u.device_id));

        if (correspondeTelemetria) {
          const leituraValida = telemetria.sensor_valido !== false;
          const nivelNum = Number(telemetria.nivel);
          const percentualAoVivo = leituraValida
            ? calcFn(telemetria.distancia_cm, nivelNum, profundidade)
            : null;
          const semAguaAoVivo = leituraValida && nivelNum === 3;

          return {
            ...u,
            nivel_percentual: percentualAoVivo,
            status: semAguaAoVivo ? "SEM_AGUA" : "NORMAL",
            mqtt_online: Boolean(mqttConectado || telemetria),
            atualizado_em:
              telemetria.timestamp ||
              telemetria.atualizado_em ||
              "Agora (ao vivo)",
          };
        }

        if (
          devicePareado?.profundidade !== undefined &&
          u.distancia_cm !== null &&
          u.distancia_cm !== undefined &&
          u.nivel !== null &&
          u.nivel !== undefined
        ) {
          const percentualRecalculado = calcFn(
            u.distancia_cm,
            Number(u.nivel),
            profundidade
          );
          return {
            ...u,
            nivel_percentual: percentualRecalculado,
          };
        }

        return u;
      });

      const casasSemAgua = unidadesAtualizadas.filter(
        (u) => u.status === "SEM_AGUA"
      ).length;
      const emAlertaRegional = casasSemAgua >= LIMIAR_ALERTA_ZONA_DISPOSITIVOS;

      return {
        ...regiao,
        unidades: unidadesAtualizadas,
        total_casas_monitoradas: unidadesAtualizadas.length,
        casas_sem_agua: casasSemAgua,
        status: emAlertaRegional ? "ALERTA_DISTRIBUICAO" : "NORMAL",
      };
    });

    const alertasAtivos = regioesAtualizadas
      .filter((r) => r.status === "ALERTA_DISTRIBUICAO")
      .map((r) => ({
        zona: r.zona,
        casas_sem_agua: r.casas_sem_agua,
        total_casas_monitoradas: r.total_casas_monitoradas,
        mensagem: `${r.zona}: ${r.casas_sem_agua} de ${r.total_casas_monitoradas} HydroSaver(s) com nível baixo/crítico`,
      }));

    return {
      ...dadosApi,
      regioes: regioesAtualizadas,
      alertas: alertasAtivos,
      total_alertas_ativos: alertasAtivos.length,
    };
  }, [
    dadosApi,
    telemetria,
    dispositivoAtivo,
    dispositivos,
    dispositivosConta,
    mqttConectado,
    calcularPercentual,
  ]);

  const regioesMap = useMemo(() => {
    const map = {};
    (dadosApiSincronizados?.regioes || []).forEach((r) => {
      map[r.zona] = r;
    });
    return map;
  }, [dadosApiSincronizados]);

  const infoAtual = regioesMap[zonaSelecionada] || {
    zona: zonaSelecionada,
    status: "NORMAL",
    total_casas_monitoradas: 0,
    casas_sem_agua: 0,
    bairros_afetados: [],
    unidades: [],
  };

  const projecaoAmpliada = useMemo(() => {
    if (!regiaoAmpliada) return null;
    const geo = ZONAS_GEOMETRIA.find((z) => z.id === regiaoAmpliada);
    if (!geo) return null;
    const regiao = regioesMap[regiaoAmpliada] || {
      zona: regiaoAmpliada,
      status: "NORMAL",
      unidades: [],
    };
    const { grupos, ocultos } = criarGruposMarcadores(regiao.unidades || []);
    return {
      geo,
      regiao,
      ocultos,
      agrupadoPorBairro: (regiao.unidades || []).length > LIMITE_AGRUPAMENTO_BAIRRO,
      ...projetarRegiaoAmpliada(geo, grupos),
    };
  }, [regiaoAmpliada, regioesMap]);

  // Define qual marcador fica expandido (apenas 1 por vez para nunca sobrepor)
  const marcadorExpandidoKey = useMemo(() => {
    if (!projecaoAmpliada || projecaoAmpliada.pontos.length === 0) return null;

    if (unidadeDestacadaId !== null) {
      const encontrado = projecaoAmpliada.pontos.find((pt) =>
        pt.grupo.unidades.some((u) => u.id === unidadeDestacadaId)
      );
      if (encontrado) return encontrado.grupo.key;
    }

    const alerta = projecaoAmpliada.pontos.find((pt) => pt.grupo.temAlerta);
    if (alerta) return alerta.grupo.key;

    const proprio = projecaoAmpliada.pontos.find((pt) => pt.grupo.temProprietario);
    if (proprio) return proprio.grupo.key;

    return projecaoAmpliada.pontos[0].grupo.key;
  }, [projecaoAmpliada, unidadeDestacadaId]);

  const jsonExibido = respostaTesteApi ?? dadosPublicosPreview ?? {
    status: erroApi ? "offline" : "carregando",
    mensagem: erroApi || "Aguardando resposta da API pública...",
  };

  function abrirVistaAmpliada(zonaId) {
    ultimoCliqueZonaRef.current = { zonaId: null, timestamp: 0 };
    setZonaHover(null);
    setZonaSelecionada(zonaId);
    setRegiaoAmpliada(zonaId);
    setUnidadeDestacadaId(null);
  }

  function handleInteracaoZona(zonaId) {
    const agora = Date.now();
    const { zonaId: ultimaZona, timestamp } = ultimoCliqueZonaRef.current;

    if (ultimaZona === zonaId && agora - timestamp <= INTERVALO_DUPLO_TOQUE_MS) {
      abrirVistaAmpliada(zonaId);
      return;
    }

    ultimoCliqueZonaRef.current = { zonaId, timestamp: agora };
    setZonaSelecionada(zonaId);
  }

  function selecionarZona(zonaId) {
    setZonaSelecionada(zonaId);
    if (regiaoAmpliada) {
      setRegiaoAmpliada(zonaId);
      setUnidadeDestacadaId(null);
    }
  }

  function navegarUnidadeNoCluster(grupo, delta, e) {
    e.stopPropagation();
    const total = grupo.unidades.length;
    if (total <= 1) return;
    const atual = indicesCluster[grupo.key] || 0;
    const proximo = (atual + delta + total) % total;
    setIndicesCluster((prev) => ({ ...prev, [grupo.key]: proximo }));
    setUnidadeDestacadaId(grupo.unidades[proximo].id);
  }

  return (
    <section className="sp3d-wrapper">
      {onVoltar && (
        <div className="sp3d-back-row">
          <button type="button" className="sp3d-back-btn" onClick={onVoltar}>
            ← Voltar ao Painel Principal
          </button>
        </div>
      )}

      <div className="sp3d-topbar">
        <div>
          <h2 className="sp3d-title">
            <MapPin size={20} className="sp3d-icon-aqua" />
            Monitoramento Urbano & API Pública — São Paulo
          </h2>
          <p className="sp3d-subtitle">
            Telemetria em tempo real dos dispositivos HydroSaver cadastrados e georreferenciados por CEP
          </p>
        </div>

        <div className="sp3d-tabs">
          <button
            type="button"
            className={`sp3d-tab ${aba === "mapa" ? "active" : ""}`}
            onClick={() => setAba("mapa")}
          >
            Mapa 3D
          </button>
          <button
            type="button"
            className={`sp3d-tab ${aba === "cadastro" ? "active" : ""}`}
            onClick={() => setAba("cadastro")}
          >
            <PlusCircle size={15} /> Vincular Dispositivo & CEP
          </button>
          <button
            type="button"
            className={`sp3d-tab ${aba === "api" ? "active" : ""}`}
            onClick={() => setAba("api")}
          >
            <Code2 size={15} /> API Pública
          </button>
        </div>
      </div>

      {/* Faixa de Mananciais RMSP (Dados Reais Sabesp) */}
      {dadosApiSincronizados && (
        <div className="sp3d-mananciais-strip">
          <span className="sp3d-manancial-tag">
            <Droplets size={14} />
            Mananciais RMSP (Sabesp
            {dadosApiSincronizados.mananciais_meta?.data_referencia
              ? ` • ${dadosApiSincronizados.mananciais_meta.data_referencia.split("-").reverse().join("/")}`
              : ""}
            ):
          </span>

          {dadosApiSincronizados.mananciais?.length > 0 ? (
            dadosApiSincronizados.mananciais.map((m) => (
              <span
                key={m.nome}
                className="sp3d-manancial-pill"
                title={
                  m.chuva_dia_mm != null
                    ? `Chuva dia: ${m.chuva_dia_mm} mm | Mês: ${m.chuva_mes_mm ?? "-"} mm`
                    : m.nome
                }
              >
                <strong>{m.nome}</strong> {m.volume_percentual}%
                {typeof m.variacao_dia === "number" && (
                  <small
                    className={
                      m.variacao_dia > 0
                        ? "var-up"
                        : m.variacao_dia < 0
                        ? "var-down"
                        : "var-flat"
                    }
                  >
                    {" "}
                    ({m.variacao_dia > 0 ? `+${m.variacao_dia}` : m.variacao_dia}%)
                  </small>
                )}
              </span>
            ))
          ) : (
            <span className="sp3d-empty">
              {dadosApiSincronizados.mananciais_meta?.erro ||
                "Boletim da Sabesp indisponível no momento."}
            </span>
          )}

          <button
            type="button"
            className="sp3d-toggle-btn"
            style={{ marginLeft: "auto" }}
            disabled={atualizandoSabesp}
            title="Consultar boletim mais recente na API da Sabesp"
            onClick={handleAtualizarSabesp}
          >
            <RefreshCw size={12} />
            {atualizandoSabesp ? "Consultando..." : "Atualizar Sabesp"}
          </button>
        </div>
      )}

      {/* Faixa de Alertas Ativos (a partir de 5 HydroSavers críticos na região) */}
      {dadosApiSincronizados?.alertas?.length > 0 && (
        <div className="sp3d-alert-banner" role="alert">
          <AlertTriangle size={18} />
          <span>
            <strong>
              {dadosApiSincronizados.total_alertas_ativos} alerta(s) crítico(s) de distribuição:
            </strong>{" "}
            {dadosApiSincronizados.alertas.map((a) => a.mensagem).join(" | ")}
          </span>
        </div>
      )}

      {/* ABA 1: MAPA 3D INTERATIVO */}
      {aba === "mapa" && (
        <div className="sp3d-grid">
          <div className={`sp3d-stage ${projecaoAmpliada ? "zoomed" : ""}`}>
            {!projecaoAmpliada ? (
              <>
                <div className="sp3d-stage-hint">
                  Clique ou toque 2x sobre uma região para abrir em vista 3D inclinada
                </div>

                <svg
                  viewBox="0 0 560 490"
                  className="sp3d-svg"
                  role="img"
                  aria-label="Mapa 3D das zonas de São Paulo"
                >
                  <defs>
                    <pattern id="sp3dGrid" width="28" height="28" patternUnits="userSpaceOnUse">
                      <path
                        d="M 28 0 L 0 0 0 28"
                        fill="none"
                        stroke="rgba(255,255,255,0.06)"
                        strokeWidth="1"
                      />
                    </pattern>
                    <filter id="glowAqua" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                    <filter id="glowPink" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="6" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  <rect x="20" y="15" width="520" height="460" rx="24" fill="url(#sp3dGrid)" />

                  {ZONAS_GEOMETRIA.map((geo) => {
                    const regiao = regioesMap[geo.id];
                    const emAlerta = regiao?.status === "ALERTA_DISTRIBUICAO";
                    const isHover = zonaHover === geo.id;
                    const isSelected = zonaSelecionada === geo.id;
                    const unidades = regiao?.unidades || [];
                    const unidadesPino = unidades.slice(0, 12);

                    return (
                      <g
                        key={geo.id}
                        className={`sp3d-region-group ${isSelected ? "selected" : ""} ${
                          isHover ? "hovered" : ""
                        } ${emAlerta ? "alerta" : "normal"}`}
                        onPointerEnter={(e) => {
                          if (e.pointerType === "mouse") setZonaHover(geo.id);
                        }}
                        onPointerLeave={(e) => {
                          if (e.pointerType === "mouse") setZonaHover(null);
                        }}
                        onClick={() => handleInteracaoZona(geo.id)}
                      >
                        <path d={geo.path} transform="translate(0, 15)" className="sp3d-extrude-base" />
                        <path d={geo.path} transform="translate(0, 8)" className="sp3d-extrude-mid" />

                        <g className="sp3d-top-layer">
                          <path
                            d={geo.path}
                            className="sp3d-surface"
                            filter={
                              isHover || isSelected
                                ? emAlerta
                                  ? "url(#glowPink)"
                                  : "url(#glowAqua)"
                                : undefined
                            }
                          />

                          {unidadesPino.map((u, idx) => {
                            const slot = calcularPosicaoPino(geo, idx);
                            const semAgua = u.status === "SEM_AGUA";
                            const mqttOnline = Boolean(u.mqtt_online);
                            return (
                              <g key={u.id || idx} transform={`translate(${slot.x}, ${slot.y})`}>
                                {semAgua && <circle r="10" className="sp3d-pin-pulse" />}
                                <circle
                                  r="5"
                                  className={
                                    semAgua
                                      ? "sp3d-pin-alert"
                                      : mqttOnline
                                      ? "sp3d-pin-ok"
                                      : "sp3d-pin-offline"
                                  }
                                />
                              </g>
                            );
                          })}

                          <text
                            x={geo.labelPos.x}
                            y={geo.labelPos.y}
                            textAnchor="middle"
                            className="sp3d-region-label"
                          >
                            {geo.label}
                          </text>

                          {(isHover || isSelected) && regiao && (
                            <text
                              x={geo.labelPos.x}
                              y={geo.labelPos.y + 14}
                              textAnchor="middle"
                              className="sp3d-region-sublabel"
                            >
                              {regiao.casas_sem_agua >= LIMIAR_ALERTA_ZONA_DISPOSITIVOS
                                ? `${regiao.casas_sem_agua} crítico(s) • ALERTA`
                                : regiao.casas_sem_agua > 0
                                ? `${regiao.casas_sem_agua}/${LIMIAR_ALERTA_ZONA_DISPOSITIVOS} crítico(s)`
                                : `${regiao.total_casas_monitoradas} ponto(s)`}
                            </text>
                          )}
                        </g>
                      </g>
                    );
                  })}
                </svg>
              </>
            ) : (
              /* VISTA 3D AMPLIADA DA REGIÃO DEITADA + TÓPICOS FLUTUANTES */
              <div className="sp3d-zoom-view">
                <div className="sp3d-zoom-topbar">
                  <button
                    type="button"
                    className="sp3d-zoom-back"
                    onClick={() => {
                      setRegiaoAmpliada(null);
                      setUnidadeDestacadaId(null);
                    }}
                  >
                    <ArrowLeft size={14} /> Mapa Completo
                  </button>

                  <div className="sp3d-zoom-meta">
                    {projecaoAmpliada.agrupadoPorBairro && (
                      <span className="sp3d-zoom-cluster-badge">
                        Agrupado por bairro
                      </span>
                    )}
                    <span className="sp3d-zoom-title">
                      {projecaoAmpliada.geo.label} • Vista Isométrica
                    </span>
                  </div>
                </div>

                <div className="sp3d-zoom-scene">
                  <div className="sp3d-zoom-plane">
                    <svg
                      viewBox={`0 0 ${projecaoAmpliada.width} ${projecaoAmpliada.height}`}
                      className="sp3d-zoom-svg"
                      role="img"
                      aria-label={`Região ${projecaoAmpliada.geo.label} em perspectiva 3D`}
                    >
                      <defs>
                        <pattern id="sp3dZoomGrid" width="22" height="22" patternUnits="userSpaceOnUse">
                          <path
                            d="M 22 0 L 0 0 0 22"
                            fill="none"
                            stroke="rgba(255,255,255,0.08)"
                            strokeWidth="1"
                          />
                        </pattern>
                      </defs>

                      <rect
                        x="6"
                        y="6"
                        width={projecaoAmpliada.width - 12}
                        height={projecaoAmpliada.height - 12}
                        rx="22"
                        fill="url(#sp3dZoomGrid)"
                        className="sp3d-zoom-deck"
                      />

                      <g
                        className={`sp3d-region-group selected ${
                          projecaoAmpliada.regiao.status === "ALERTA_DISTRIBUICAO"
                            ? "alerta"
                            : "normal"
                        }`}
                      >
                        <path
                          d={projecaoAmpliada.scaledPath}
                          transform="translate(0, 18)"
                          className="sp3d-extrude-base"
                        />
                        <path
                          d={projecaoAmpliada.scaledPath}
                          transform="translate(0, 9)"
                          className="sp3d-extrude-mid"
                        />
                        <path
                          d={projecaoAmpliada.scaledPath}
                          className="sp3d-surface"
                        />

                        <text
                          x={projecaoAmpliada.labelPos.x}
                          y={projecaoAmpliada.labelPos.y + 6}
                          textAnchor="middle"
                          className="sp3d-zoom-watermark"
                        >
                          {projecaoAmpliada.geo.label}
                        </text>
                      </g>
                    </svg>

                    {/* Marcadores 3D: apenas 1 card expandido + demais como pílulas leves */}
                    {projecaoAmpliada.pontos.map((pt) => {
                      const { grupo } = pt;
                      const isExpanded = marcadorExpandidoKey === grupo.key;

                      const idxPorDestaque = grupo.unidades.findIndex(
                        (u) => u.id === unidadeDestacadaId
                      );
                      const idxAtual =
                        idxPorDestaque >= 0
                          ? idxPorDestaque
                          : (indicesCluster[grupo.key] || 0) % grupo.unidades.length;

                      const u = grupo.unidades[idxAtual];
                      const semAgua = u.status === "SEM_AGUA";
                      const mqttOnline = Boolean(u.mqtt_online);
                      const temNivel =
                        u.nivel_percentual !== null && u.nivel_percentual !== undefined;

                      const statusGrupo = grupo.temAlerta
                        ? "alert"
                        : grupo.temOnline
                        ? "ok"
                        : "offline";

                      const alignClass =
                        pt.leftPct < 30
                          ? "align-left"
                          : pt.leftPct > 70
                          ? "align-right"
                          : "align-center";

                      return (
                        <div
                          key={grupo.key}
                          className={`sp3d-float-anchor ${isExpanded ? "active" : "compact"}`}
                          style={{
                            left: `${pt.leftPct}%`,
                            top: `${pt.topPct}%`,
                            zIndex: isExpanded ? 40 : 12,
                          }}
                          onClick={() => setUnidadeDestacadaId(u.id)}
                        >
                          <span className={`sp3d-surface-beacon ${statusGrupo}`} />

                          <div className={`sp3d-float-upright ${alignClass}`}>
                            {isExpanded ? (
                              <div
                                className={`sp3d-float-card ${
                                  semAgua ? "alert" : mqttOnline ? "ok" : "offline"
                                }`}
                              >
                                <div className="sp3d-float-head">
                                  <strong>{u.bairro}</strong>
                                  <span
                                    className={`sp3d-float-status ${
                                      !mqttOnline ? "offline" : semAgua ? "alert" : "ok"
                                    }`}
                                  >
                                    {mqttOnline ? "Ao Vivo" : "Offline"}
                                  </span>
                                </div>

                                {grupo.unidades.length > 1 && (
                                  <div className="sp3d-cluster-nav">
                                    <span>
                                      Ponto {idxAtual + 1} de {grupo.unidades.length} neste bairro
                                    </span>
                                    <div className="sp3d-cluster-btns">
                                      <button
                                        type="button"
                                        aria-label="Ponto anterior neste bairro"
                                        onClick={(e) => navegarUnidadeNoCluster(grupo, -1, e)}
                                      >
                                        <ChevronLeft size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Próximo ponto neste bairro"
                                        onClick={(e) => navegarUnidadeNoCluster(grupo, 1, e)}
                                      >
                                        <ChevronRight size={13} />
                                      </button>
                                    </div>
                                  </div>
                                )}

                                <div className="sp3d-float-level-row">
                                  <span>
                                    {temNivel
                                      ? `Nível: ${u.nivel_percentual}%`
                                      : "Aguardando sensor"}
                                  </span>
                                  <span className="sp3d-float-code">
                                    {u.eh_proprietario && u.device_id
                                      ? u.device_id
                                      : u.unidade_codigo || `UN-${u.id}`}
                                  </span>
                                </div>

                                {temNivel && (
                                  <div className="sp3d-float-bar">
                                    <div
                                      className="sp3d-float-bar-fill"
                                      style={{ width: `${Math.max(4, u.nivel_percentual)}%` }}
                                    />
                                  </div>
                                )}

                                <ul className="sp3d-float-topics">
                                  <li>
                                    <Building2 size={11} /> {u.tipo_imovel || "Residencial"}
                                  </li>
                                  <li>
                                    <MapPin size={11} />{" "}
                                    {u.logradouro ? `${u.logradouro} • ` : ""}CEP {u.cep}
                                  </li>
                                  <li>
                                    <Clock size={11} /> {formatarDataCurta(u.atualizado_em)}
                                  </li>
                                </ul>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={`sp3d-float-pill ${statusGrupo}`}
                                title={`Inspecionar ${grupo.titulo}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setUnidadeDestacadaId(u.id);
                                }}
                              >
                                <span className="sp3d-pill-name">{grupo.titulo}</span>
                                <span className="sp3d-pill-metric">
                                  {grupo.unidades.length > 1
                                    ? `${grupo.unidades.length} pts`
                                    : temNivel
                                    ? `${u.nivel_percentual}%`
                                    : "—"}
                                </span>
                              </button>
                            )}

                            <span
                              className={`sp3d-float-stem ${statusGrupo}`}
                              style={{ height: `${isExpanded ? pt.stemHeight : 14}px` }}
                            />
                          </div>
                        </div>
                      );
                    })}

                    {projecaoAmpliada.pontos.length === 0 && (
                      <div className="sp3d-zoom-empty-anchor">
                        <div className="sp3d-float-upright align-center">
                          <div className="sp3d-float-card empty">
                            <strong>Nenhum ponto vinculado</strong>
                            <span>Vincule um dispositivo com CEP desta zona para vê-lo aqui.</span>
                            <button
                              type="button"
                              className="sp3d-zoom-cta"
                              onClick={() => setAba("cadastro")}
                            >
                              + Vincular CEP agora
                            </button>
                          </div>
                          <span className="sp3d-float-stem offline" style={{ height: "24px" }} />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {projecaoAmpliada.ocultos > 0 && (
                  <div className="sp3d-zoom-overflow-note">
                    +{projecaoAmpliada.ocultos} ponto(s) adicionais disponíveis na lista ao lado
                  </div>
                )}
              </div>
            )}

            <div className="sp3d-legend">
              <span>
                <i className="dot-aqua" /> Telemetria ativa
              </span>
              <span>
                <i className="dot-muted" /> Sem sinal MQTT
              </span>
              <span>
                <i className="dot-pink" /> Nível crítico (alerta regional ≥{" "}
                {LIMIAR_ALERTA_ZONA_DISPOSITIVOS})
              </span>
            </div>
          </div>

          {/* Painel Lateral de Inspeção */}
          <aside className="sp3d-inspector">
            <div className="sp3d-zone-pills">
              {ZONAS_GEOMETRIA.map((z) => {
                const alertaZona = regioesMap[z.id]?.status === "ALERTA_DISTRIBUICAO";
                return (
                  <button
                    key={z.id}
                    type="button"
                    className={`sp3d-zone-pill ${zonaSelecionada === z.id ? "active" : ""} ${
                      alertaZona ? "alerta" : ""
                    }`}
                    onClick={() => selecionarZona(z.id)}
                  >
                    {z.label}
                  </button>
                );
              })}
            </div>

            <div className="sp3d-inspector-header">
              <h3>{infoAtual.zona}</h3>
              <div className="sp3d-inspector-header-actions">
                <button
                  type="button"
                  className="sp3d-toggle-btn"
                  title="Ampliar esta região em perspectiva 3D inclinada"
                  onClick={() =>
                    regiaoAmpliada === zonaSelecionada
                      ? setRegiaoAmpliada(null)
                      : abrirVistaAmpliada(zonaSelecionada)
                  }
                >
                  <Maximize2 size={12} />
                  {regiaoAmpliada === zonaSelecionada ? "Mapa Geral" : "Vista 3D"}
                </button>

                <span
                  className={`sp3d-badge ${
                    infoAtual.status === "ALERTA_DISTRIBUICAO" ? "danger" : "ok"
                  }`}
                >
                  {infoAtual.status === "ALERTA_DISTRIBUICAO"
                    ? "Alerta na Distribuição"
                    : "Operação Normal"}
                </span>
              </div>
            </div>

            <div className="sp3d-metrics">
              <div className="sp3d-metric-box">
                <span>Pontos Monitorados</span>
                <strong>{infoAtual.total_casas_monitoradas}</strong>
              </div>
              <div className="sp3d-metric-box">
                <span>
                  Nível Crítico (alerta ≥ {LIMIAR_ALERTA_ZONA_DISPOSITIVOS})
                </span>
                <strong
                  className={
                    infoAtual.casas_sem_agua >= LIMIAR_ALERTA_ZONA_DISPOSITIVOS
                      ? "text-pink"
                      : "text-aqua"
                  }
                >
                  {infoAtual.casas_sem_agua}
                </strong>
              </div>
            </div>

            <div className="sp3d-houses-list">
              <h4>Unidades e Sensores HydroSaver</h4>
              {carregando ? (
                <p className="sp3d-empty">Sincronizando telemetria...</p>
              ) : infoAtual.unidades.length === 0 ? (
                <p className="sp3d-empty">Nenhum dispositivo vinculado nesta zona.</p>
              ) : (
                infoAtual.unidades.map((u) => {
                  const semAgua = u.status === "SEM_AGUA";
                  const mqttOnline = Boolean(u.mqtt_online);
                  const temNivel =
                    u.nivel_percentual !== null && u.nivel_percentual !== undefined;
                  const ehDaMinhaConta = Boolean(u.eh_proprietario);
                  const isDestacado = unidadeDestacadaId === u.id;

                  return (
                    <div
                      key={u.id}
                      className={`sp3d-house-item ${semAgua ? "alert" : ""} ${
                        isDestacado ? "highlighted" : ""
                      }`}
                      onClick={() => setUnidadeDestacadaId(u.id)}
                      onMouseEnter={() => setUnidadeDestacadaId(u.id)}
                    >
                      <div className="sp3d-house-info">
                        <div className="sp3d-house-title-row">
                          <strong>{u.bairro}</strong>
                          {ehDaMinhaConta && u.device_id ? (
                            <span className="sp3d-device-tag">{u.device_id}</span>
                          ) : (
                            <span
                              className="sp3d-anon-tag"
                              title="Identificador físico protegido por privacidade"
                            >
                              {u.unidade_codigo || `Sensor #${u.id}`}
                            </span>
                          )}
                          {ehDaMinhaConta && (
                            <span className="sp3d-owner-tag">Sua conta</span>
                          )}
                        </div>
                        <span>
                          {u.tipo_imovel || "Residencial"} • CEP {u.cep} •{" "}
                          {temNivel
                            ? mqttOnline
                              ? `Nível ${u.nivel_percentual}%`
                              : `Último nível: ${u.nivel_percentual}%`
                            : "Aguardando leitura"}
                        </span>
                      </div>

                      <div className="sp3d-house-actions">
                        <span
                          className={`sp3d-live-pill ${
                            !mqttOnline ? "offline" : semAgua ? "alert" : "ok"
                          }`}
                        >
                          {mqttOnline ? <Radio size={12} /> : <WifiOff size={12} />}
                          {mqttOnline ? "MQTT Ao Vivo" : "MQTT Offline"}
                        </span>

                        {ehDaMinhaConta && (
                          <button
                            type="button"
                            className="sp3d-delete-btn"
                            title={`Excluir ${u.device_id} vinculado à sua conta`}
                            disabled={excluindoId === u.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleExcluirUnidade(u);
                            }}
                          >
                            <Trash2 size={13} />
                            {excluindoId === u.id ? "..." : "Excluir"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ABA 2: CADASTRO DE PONTO POR CEP + VÍNCULO HYDROSAVER */}
      {aba === "cadastro" && (
        <div className="sp3d-cep-panel">
          <h3>CEP de Instalação Física do Dispositivo (São Paulo - SP)</h3>
          <p>
            Escolha qualquer dispositivo cadastrado na sua conta para definir ou atualizar o CEP onde ele está instalado.
          </p>

          <div className="sp3d-cep-notice">
            <Info size={18} />
            <div>
              <strong>Atenção ao endereço informado:</strong> cadastre exclusivamente o CEP{" "}
              <strong>onde o reservatório e o sensor HydroSaver estão fisicamente instalados</strong>{" "}
              (mesmo que você esteja em outra cidade ou estado monitorando o imóvel de um familiar à distância).
            </div>
          </div>

          {dispositivosConta.length === 0 && (
            <div className="sp3d-msg error" style={{ marginBottom: "1rem" }}>
              Nenhum dispositivo está cadastrado na sua conta no momento. Adicione um dispositivo no painel principal antes de vincular um CEP.
            </div>
          )}

          <form onSubmit={handleBuscarCep} className="sp3d-cep-form">
            <input
              type="text"
              inputMode="numeric"
              aria-label="CEP do local onde o dispositivo está instalado"
              placeholder="CEP do local do sensor (ex: 01310-100)"
              maxLength={9}
              value={cepInput}
              onChange={(e) => setCepInput(formatarCep(e.target.value))}
              required
            />
            <button type="submit" className="sp3d-btn-primary" disabled={buscandoCep}>
              {buscandoCep ? "Consultando..." : "Consultar CEP"}
            </button>
          </form>

          {erroCep && <div className="sp3d-msg error">{erroCep}</div>}
          {sucessoCadastro && <div className="sp3d-msg success">{sucessoCadastro}</div>}

          {enderecoCep && (
            <div className="sp3d-cep-result">
              <div className="sp3d-cep-summary">
                <strong>{enderecoCep.bairro}</strong> — {enderecoCep.zona}
                <span>
                  {enderecoCep.logradouro ? `${enderecoCep.logradouro} • ` : ""}CEP{" "}
                  {enderecoCep.cep} ({enderecoCep.cidade}/{enderecoCep.uf})
                </span>
              </div>

              <div className="sp3d-cep-config">
                <label className="sp3d-field-group">
                  <span>Dispositivo Cadastrado na Conta</span>
                  <select
                    className="sp3d-select"
                    value={deviceIdSelecionado}
                    onChange={(e) => setDeviceIdSelecionado(e.target.value)}
                    disabled={dispositivosConta.length === 0}
                  >
                    {dispositivosConta.length === 0 ? (
                      <option value="">Nenhum dispositivo cadastrado</option>
                    ) : (
                      dispositivosConta.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.id} — {d.nome}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="sp3d-field-group">
                  <span>
                    <Building2 size={13} /> Tipo de Edificação
                  </span>
                  <select
                    className="sp3d-select"
                    value={tipoImovel}
                    onChange={(e) => setTipoImovel(e.target.value)}
                  >
                    {TIPOS_IMOVEL.map((tipo) => (
                      <option key={tipo} value={tipo}>
                        {tipo}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className="sp3d-btn-primary"
                  onClick={handleCadastrarUnidade}
                  disabled={salvandoUnidade || dispositivosConta.length === 0}
                >
                  <CheckCircle2 size={16} />{" "}
                  {salvandoUnidade ? "Vinculando..." : "Vincular ao Mapa 3D"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ABA 3: DOCUMENTAÇÃO E TESTE DA API PÚBLICA / GOVERNAMENTAL */}
      {aba === "api" && (
        <div className="sp3d-api-panel">
          <div className="sp3d-endpoint-bar">
            <span className="sp3d-method">GET</span>
            <code>{endpointAtual}</code>

            <select
              className="sp3d-zona-select"
              aria-label="Filtrar endpoint por zona"
              value={filtroZonaApi}
              onChange={(e) => setFiltroZonaApi(e.target.value)}
            >
              <option value="">Todas as Zonas</option>
              {ZONAS_GEOMETRIA.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="sp3d-copy-btn"
              onClick={testarEndpointPublico}
              disabled={testandoApi}
            >
              <Play size={14} />
              {testandoApi ? "Testando..." : "Testar"}
            </button>

            <button type="button" className="sp3d-copy-btn" onClick={copiarEndpoint}>
              {copiado ? <Check size={15} /> : <Copy size={15} />}
              {copiado ? "Copiado!" : "Copiar URL"}
            </button>
          </div>

          <p className="sp3d-api-desc">
            Endpoint aberto com anonimização LGPD (sem <code>device_id</code> ou endereço exato). Exemplo cURL:{" "}
            <code>curl -s "{endpointAtual}"</code>
            {statusTesteApi && (
              <span className="sp3d-http-pill">Status: {statusTesteApi}</span>
            )}
          </p>

          <pre className="sp3d-json-box">
            {JSON.stringify(jsonExibido, null, 2)}
          </pre>
        </div>
      )}
    </section>
  );
}