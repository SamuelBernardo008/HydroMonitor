import { useState, useEffect, useCallback } from "react";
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
} from "lucide-react";
import "./MapaSaoPaulo3D.css";

const API_URL = import.meta.env.VITE_API_URL || "http://192.168.137.71:5000";

const ZONAS_GEOMETRIA = [
  {
    id: "Zona Norte",
    label: "Zona Norte",
    path: "M 175 45 L 285 35 L 330 95 L 295 155 L 210 155 L 165 110 Z",
    labelPos: { x: 245, y: 98 },
    slots: [
      { x: 215, y: 85 },
      { x: 265, y: 115 },
      { x: 235, y: 130 },
    ],
  },
  {
    id: "Centro",
    label: "Centro",
    path: "M 210 155 L 295 155 L 305 215 L 220 220 Z",
    labelPos: { x: 260, y: 188 },
    slots: [
      { x: 245, y: 175 },
      { x: 278, y: 198 },
    ],
  },
  {
    id: "Zona Oeste",
    label: "Zona Oeste",
    path: "M 110 135 L 210 155 L 220 220 L 175 265 L 105 225 Z",
    labelPos: { x: 162, y: 202 },
    slots: [
      { x: 145, y: 182 },
      { x: 185, y: 215 },
      { x: 140, y: 222 },
    ],
  },
  {
    id: "Zona Leste",
    label: "Zona Leste",
    path: "M 295 155 L 445 140 L 475 225 L 385 265 L 305 215 Z",
    labelPos: { x: 385, y: 198 },
    slots: [
      { x: 340, y: 180 },
      { x: 405, y: 175 },
      { x: 375, y: 225 },
      { x: 435, y: 210 },
    ],
  },
  {
    id: "Zona Sul",
    label: "Zona Sul",
    path: "M 175 265 L 220 220 L 305 215 L 340 295 L 250 335 L 170 315 Z",
    labelPos: { x: 255, y: 278 },
    slots: [
      { x: 225, y: 255 },
      { x: 285, y: 265 },
      { x: 250, y: 305 },
    ],
  },
  {
    id: "Extremo Sul",
    label: "Extremo Sul",
    path: "M 170 315 L 250 335 L 275 435 L 195 450 L 155 385 Z",
    labelPos: { x: 215, y: 385 },
    slots: [
      { x: 205, y: 355 },
      { x: 230, y: 405 },
    ],
  },
];

function formatarCep(valor) {
  const digitos = valor.replace(/\D/g, "").slice(0, 8);
  if (digitos.length > 5) {
    return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
  }
  return digitos;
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
  const raio = 15 + Math.min(extraIdx * 4, 22);
  return {
    x: geo.labelPos.x + Math.cos(angulo) * raio,
    y: geo.labelPos.y + Math.sin(angulo) * (raio * 0.72),
  };
}

export default function MapaSaoPaulo3D({ usuario, onVoltar }) {
  const [aba, setAba] = useState("mapa"); // "mapa" | "cadastro" | "api"
  const [dadosApi, setDadosApi] = useState(null);
  const [erroApi, setErroApi] = useState("");
  const [zonaHover, setZonaHover] = useState(null);
  const [zonaSelecionada, setZonaSelecionada] = useState("Zona Leste");
  const [carregando, setCarregando] = useState(true);
  const [atualizandoSabesp, setAtualizandoSabesp] = useState(false);
  const [copiado, setCopiado] = useState(false);

  // Estados do formulário de CEP
  const [cepInput, setCepInput] = useState("");
  const [enderecoCep, setEnderecoCep] = useState(null);
  const [erroCep, setErroCep] = useState("");
  const [sucessoCadastro, setSucessoCadastro] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [salvandoUnidade, setSalvandoUnidade] = useState(false);

  // Estados do explorador da API Pública
  const [filtroZonaApi, setFiltroZonaApi] = useState("");
  const [respostaTesteApi, setRespostaTesteApi] = useState(null);
  const [statusTesteApi, setStatusTesteApi] = useState(null);
  const [testandoApi, setTestandoApi] = useState(false);

  const carregarDados = useCallback(async (forcarRefresh = false) => {
    try {
      const url = forcarRefresh
        ? `${API_URL}/api/public/abastecimento?refresh=1`
        : `${API_URL}/api/public/abastecimento`;
      const resp = await fetch(url);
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
  }, []);

  useEffect(() => {
    carregarDados(false);
    const interval = setInterval(() => carregarDados(false), 15000);
    return () => clearInterval(interval);
  }, [carregarDados]);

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

      // 1. Tenta primeiro o endpoint do backend Flask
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

      // 2. Fallback automático para BrasilAPI v2 caso o Flask não esteja disponível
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
    setErroCep("");
    setSucessoCadastro("");
    setSalvandoUnidade(true);

    try {
      const resp = await fetch(`${API_URL}/api/unidades`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          usuario_id: usuario?.id || null,
          cep: enderecoCep.cep,
          logradouro: enderecoCep.logradouro,
          bairro: enderecoCep.bairro,
          zona: enderecoCep.zona,
          nivel_percentual: 100,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.erro || "Falha ao salvar unidade.");

      setSucessoCadastro(data.mensagem || "Unidade vinculada com sucesso!");
      setZonaSelecionada(enderecoCep.zona);
      setCepInput("");
      setEnderecoCep(null);
      await carregarDados(false);
      setAba("mapa");
    } catch (err) {
      setErroCep(err.message);
    } finally {
      setSalvandoUnidade(false);
    }
  }

  async function alternarStatusCasa(unidadeId, semAguaAtual) {
    try {
      await fetch(`${API_URL}/api/unidades/${unidadeId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sem_agua: !semAguaAtual }),
      });
      await carregarDados(false);
    } catch (err) {
      console.error("Erro ao alternar status:", err);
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

  const regioesMap = {};
  (dadosApi?.regioes || []).forEach((r) => {
    regioesMap[r.zona] = r;
  });

  const infoAtual = regioesMap[zonaSelecionada] || {
    zona: zonaSelecionada,
    status: "NORMAL",
    total_casas_monitoradas: 0,
    casas_sem_agua: 0,
    bairros_afetados: [],
    unidades: [],
  };

  const jsonExibido = respostaTesteApi ?? dadosApi ?? {
    status: erroApi ? "offline" : "carregando",
    mensagem: erroApi || "Aguardando resposta da API pública...",
  };

  return (
    <section className="sp3d-wrapper">
      {onVoltar && (
        <div style={{ marginBottom: "1rem" }}>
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
            Selecione ou passe o cursor sobre as macrozonas de SP para inspecionar bairros e alertas hídricos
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
            <PlusCircle size={15} /> Vincular CEP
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
      {dadosApi && (
        <div className="sp3d-mananciais-strip">
          <span className="sp3d-manancial-tag">
            <Droplets size={14} />
            Mananciais RMSP (Sabesp
            {dadosApi.mananciais_meta?.data_referencia
              ? ` • ${dadosApi.mananciais_meta.data_referencia.split("-").reverse().join("/")}`
              : ""}
            ):
          </span>

          {dadosApi.mananciais?.length > 0 ? (
            dadosApi.mananciais.map((m) => (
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
              {dadosApi.mananciais_meta?.erro || "Boletim da Sabesp indisponível no momento."}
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

      {/* Faixa de Alertas Ativos */}
      {dadosApi?.alertas?.length > 0 && (
        <div className="sp3d-alert-banner">
          <AlertTriangle size={18} />
          <span>
            <strong>{dadosApi.total_alertas_ativos} alerta(s) de distribuição:</strong>{" "}
            {dadosApi.alertas.map((a) => a.mensagem).join(" | ")}
          </span>
        </div>
      )}

      {/* ABA 1: MAPA 3D INTERATIVO */}
      {aba === "mapa" && (
        <div className="sp3d-grid">
          <div className="sp3d-stage">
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

                return (
                  <g
                    key={geo.id}
                    className={`sp3d-region-group ${isSelected ? "selected" : ""} ${
                      isHover ? "hovered" : ""
                    } ${emAlerta ? "alerta" : "normal"}`}
                    onMouseEnter={() => setZonaHover(geo.id)}
                    onMouseLeave={() => setZonaHover(null)}
                    onClick={() => setZonaSelecionada(geo.id)}
                  >
                    {/* Base extrudada 3D ancorada no plano */}
                    <path d={geo.path} transform="translate(0, 15)" className="sp3d-extrude-base" />
                    <path d={geo.path} transform="translate(0, 8)" className="sp3d-extrude-mid" />

                    {/* Superfície superior que levita com pinos e rótulos */}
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

                      {/* Pinos de todas as casas monitoradas */}
                      {unidades.map((u, idx) => {
                        const slot = calcularPosicaoPino(geo, idx);
                        const semAgua = u.status === "SEM_AGUA";
                        return (
                          <g key={u.id || idx} transform={`translate(${slot.x}, ${slot.y})`}>
                            {semAgua && <circle r="10" className="sp3d-pin-pulse" />}
                            <circle
                              r="5"
                              className={semAgua ? "sp3d-pin-alert" : "sp3d-pin-ok"}
                            />
                          </g>
                        );
                      })}

                      {/* Rótulo da zona */}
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
                          y={geo.labelPos.y + 15}
                          textAnchor="middle"
                          className="sp3d-region-sublabel"
                        >
                          {regiao.casas_sem_agua > 0
                            ? `${regiao.casas_sem_agua} sem água`
                            : `${regiao.total_casas_monitoradas} casas OK`}
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}
            </svg>

            <div className="sp3d-legend">
              <span>
                <i className="dot-aqua" /> Abastecimento normal
              </span>
              <span>
                <i className="dot-pink" /> Falta d'água / Alerta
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
                    onClick={() => setZonaSelecionada(z.id)}
                  >
                    {z.label}
                  </button>
                );
              })}
            </div>

            <div className="sp3d-inspector-header">
              <h3>{infoAtual.zona}</h3>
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

            <div className="sp3d-metrics">
              <div className="sp3d-metric-box">
                <span>Casas Monitoradas</span>
                <strong>{infoAtual.total_casas_monitoradas}</strong>
              </div>
              <div className="sp3d-metric-box">
                <span>Sem Água</span>
                <strong className={infoAtual.casas_sem_agua > 0 ? "text-pink" : "text-aqua"}>
                  {infoAtual.casas_sem_agua}
                </strong>
              </div>
            </div>

            <div className="sp3d-houses-list">
              <h4>Unidades e Bairros Monitorados</h4>
              {carregando ? (
                <p className="sp3d-empty">Carregando sensores...</p>
              ) : infoAtual.unidades.length === 0 ? (
                <p className="sp3d-empty">Nenhuma residência cadastrada nesta zona.</p>
              ) : (
                infoAtual.unidades.map((u) => {
                  const semAgua = u.status === "SEM_AGUA";
                  return (
                    <div key={u.id} className={`sp3d-house-item ${semAgua ? "alert" : ""}`}>
                      <div>
                        <strong>{u.bairro}</strong>
                        <span>
                          CEP {u.cep} • Reservatório {u.nivel_percentual}%
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sp3d-toggle-btn"
                        title="Simular falta ou retorno de água"
                        onClick={() => alternarStatusCasa(u.id, semAgua)}
                      >
                        <RefreshCw size={13} />
                        {semAgua ? "Normalizar" : "Simular falta"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ABA 2: CADASTRO DE RESIDÊNCIA POR CEP */}
      {aba === "cadastro" && (
        <div className="sp3d-cep-panel">
          <h3>Cadastrar Ponto de Monitoramento via CEP (São Paulo - SP)</h3>
          <p>
            Informe o CEP da residência para localizar automaticamente o bairro e a macrozona no mapa 3D.
          </p>

          <form onSubmit={handleBuscarCep} className="sp3d-cep-form">
            <input
              type="text"
              inputMode="numeric"
              placeholder="Ex: 01310-100"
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
              <div>
                <strong>{enderecoCep.bairro}</strong> — {enderecoCep.zona}
                <span>
                  {enderecoCep.logradouro ? `${enderecoCep.logradouro} • ` : ""}CEP{" "}
                  {enderecoCep.cep} ({enderecoCep.cidade}/{enderecoCep.uf})
                </span>
              </div>
              <button
                type="button"
                className="sp3d-btn-primary"
                onClick={handleCadastrarUnidade}
                disabled={salvandoUnidade}
              >
                <CheckCircle2 size={16} />{" "}
                {salvandoUnidade ? "Salvando..." : "Adicionar ao Mapa 3D"}
              </button>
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
            Endpoint aberto (CORS habilitado) para integração com Defesa Civil, Sabesp e portais de
            dados abertos municipais. Exemplo cURL: <code>curl -s "{endpointAtual}"</code>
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