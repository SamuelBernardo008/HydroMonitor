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

export default function MapaSaoPaulo3D({ usuario, onVoltar }) {
  const [aba, setAba] = useState("mapa"); // "mapa" | "cadastro" | "api"
  const [dadosApi, setDadosApi] = useState(null);
  const [zonaHover, setZonaHover] = useState(null);
  const [zonaSelecionada, setZonaSelecionada] = useState("Zona Leste");
  const [carregando, setCarregando] = useState(true);
  const [copiado, setCopiado] = useState(false);

  // Estados do formulário de CEP
  const [cepInput, setCepInput] = useState("");
  const [enderecoCep, setEnderecoCep] = useState(null);
  const [erroCep, setErroCep] = useState("");
  const [sucessoCadastro, setSucessoCadastro] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);

  const carregarDados = useCallback(async () => {
    try {
      const resp = await fetch(`${API_URL}/api/public/abastecimento`);
      const json = await resp.json();
      setDadosApi(json);
    } catch (err) {
      console.error("Erro ao carregar mapa SP:", err);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregarDados();
    const interval = setInterval(carregarDados, 15000);
    return () => clearInterval(interval);
  }, [carregarDados]);

  async function handleBuscarCep(e) {
    e.preventDefault();
    setErroCep("");
    setSucessoCadastro("");
    setEnderecoCep(null);
    setBuscandoCep(true);

    try {
      const resp = await fetch(`${API_URL}/api/cep/${cepInput}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.erro || "CEP não encontrado.");
      }
      setEnderecoCep(data);
    } catch (err) {
      setErroCep(err.message);
    } finally {
      setBuscandoCep(false);
    }
  }

  async function handleCadastrarUnidade() {
    if (!enderecoCep) return;
    setErroCep("");
    setSucessoCadastro("");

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
      if (!resp.ok) throw new Error(data.erro);

      setSucessoCadastro(data.mensagem);
      setZonaSelecionada(enderecoCep.zona);
      setCepInput("");
      setEnderecoCep(null);
      await carregarDados();
      setAba("mapa");
    } catch (err) {
      setErroCep(err.message);
    }
  }

  async function alternarStatusCasa(unidadeId, semAguaAtual) {
    try {
      await fetch(`${API_URL}/api/unidades/${unidadeId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sem_agua: !semAguaAtual }),
      });
      await carregarDados();
    } catch (err) {
      console.error("Erro ao alternar status:", err);
    }
  }

  function copiarEndpoint() {
    navigator.clipboard.writeText(`${API_URL}/api/public/abastecimento`);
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
            Passe o mouse sobre as regiões de SP para inspecionar bairros e alertas de distribuição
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
            <svg viewBox="0 0 560 490" className="sp3d-svg">
              <defs>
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

              {ZONAS_GEOMETRIA.map((geo) => {
                const regiao = regioesMap[geo.id];
                const emAlerta = regiao?.status === "ALERTA_DISTRIBUICAO";
                const isHover = zonaHover === geo.id;
                const isSelected = zonaSelecionada === geo.id;
                const unidades = regiao?.unidades || [];

                return (
                  <g
                    key={geo.id}
                    className={`sp3d-region-group ${isHover || isSelected ? "elevated" : ""} ${
                      emAlerta ? "alerta" : "normal"
                    }`}
                    onMouseEnter={() => setZonaHover(geo.id)}
                    onMouseLeave={() => setZonaHover(null)}
                    onClick={() => setZonaSelecionada(geo.id)}
                  >
                    {/* Base extrudada 3D (sombra/profundidade) */}
                    <path d={geo.path} className="sp3d-extrude-base" />

                    {/* Superfície superior */}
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

                    {/* Pinos das casas monitoradas */}
                    {unidades.slice(0, geo.slots.length).map((u, idx) => {
                      const slot = geo.slots[idx];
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
            Informe o CEP da residência para localizar automaticamente o bairro e a zona no mapa 3D.
          </p>

          <form onSubmit={handleBuscarCep} className="sp3d-cep-form">
            <input
              type="text"
              placeholder="Ex: 01310-100"
              maxLength={9}
              value={cepInput}
              onChange={(e) => setCepInput(e.target.value)}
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
              >
                <CheckCircle2 size={16} /> Adicionar ao Mapa 3D
              </button>
            </div>
          )}
        </div>
      )}

      {/* ABA 3: DOCUMENTAÇÃO E JSON DA API PÚBLICA */}
      {aba === "api" && (
        <div className="sp3d-api-panel">
          <div className="sp3d-endpoint-bar">
            <span className="sp3d-method">GET</span>
            <code>{API_URL}/api/public/abastecimento</code>
            <button type="button" className="sp3d-copy-btn" onClick={copiarEndpoint}>
              {copiado ? <Check size={15} /> : <Copy size={15} />}
              {copiado ? "Copiado!" : "Copiar URL"}
            </button>
          </div>

          <p className="sp3d-api-desc">
            Endpoint público aberto para consulta de bairros afetados e alertas de distribuição em
            São Paulo. Suporta filtro opcional por zona: <code>?zona=Zona%20Leste</code>.
          </p>

          <pre className="sp3d-json-box">
            {JSON.stringify(dadosApi, null, 2)}
          </pre>
        </div>
      )}
    </section>
  );
}