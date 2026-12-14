import { useEffect, useState } from "react";
import { LIMIAR_TAMPA_LUZ, HISTORICO_INTERVALO_MS } from "../config";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Droplets,
  Gauge,
  Hand,
  HelpCircle,
  Lock,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Sun,
  X,
  XCircle,
} from "lucide-react";

const LIMIAR_ZONA_CEGA_CM = 4;

function formatarDataHoraBrasilia(raw) {
  if (!raw) return "--";
  const texto = String(raw).trim().replace(/([+-]\d{2}:?\d{2})[zZ]$/, "$1");
  const iso = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(texto)
    ? texto.replace(" ", "T")
    : `${texto.replace(" ", "T")}Z`;
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return texto;

  return data.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function obterDistancia(row) {
  const valor = Number(row?.distancia_cm ?? row?.distancia);
  return Number.isFinite(valor) ? valor : null;
}

function obterInfoNivel(nivel) {
  const codigo = Number(nivel);
  if (codigo === 1) {
    return { texto: "Normal", classe: "1", Icon: CheckCircle2 };
  }
  if (codigo === 2) {
    return { texto: "Médio", classe: "2", Icon: AlertCircle };
  }
  if (codigo === 3) {
    return { texto: "Crítico", classe: "3", Icon: XCircle };
  }
  return { texto: "Sem leitura", classe: "0", Icon: HelpCircle };
}

function KpiWaveDecoration({ tone = "accent", id }) {
  const gradId = `kpi-wave-grad-${id}`;

  return (
    <svg
      className={`kpi-sparkline kpi-sparkline-${tone}`}
      viewBox="0 0 360 48"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.34" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
        </linearGradient>
      </defs>
      <path
        d="M 0 31 C 25 41, 65 41, 90 31 C 115 21, 155 21, 180 31 C 205 41, 245 41, 270 31 C 295 21, 335 21, 360 31 L 360 48 L 0 48 Z"
        fill="currentColor"
        fillOpacity="0.12"
      />
      <path
        d="M 0 28 C 22 15, 68 15, 90 28 C 112 41, 158 41, 180 28 C 202 15, 248 15, 270 28 C 292 41, 338 41, 360 28 L 360 48 L 0 48 Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M 0 28 C 22 15, 68 15, 90 28 C 112 41, 158 41, 180 28 C 202 15, 248 15, 270 28 C 292 41, 338 41, 360 28"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function PainelDados({
  telemetria,
  profundidadeAtiva,
  percent,
  historico,
  registrosRecentesPrimeiro,
}) {
  const [registroSelecionado, setRegistroSelecionado] = useState(null);

  useEffect(() => {
    if (!registroSelecionado) return;
    function handleEsc(e) {
      if (e.key === "Escape") {
        setRegistroSelecionado(null);
      }
    }
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [registroSelecionado]);

  const distanciaModal = registroSelecionado ? obterDistancia(registroSelecionado) : null;
  const emZonaCegaModal = distanciaModal !== null && distanciaModal < LIMIAR_ZONA_CEGA_CM;
  const infoNivelModal = registroSelecionado
    ? obterInfoNivel(registroSelecionado.nivel)
    : null;
  const ModalNivelIcon = infoNivelModal?.Icon ?? HelpCircle;
  const tampaAbertaModal =
    registroSelecionado && Number(registroSelecionado.luz) > LIMIAR_TAMPA_LUZ;
  const intervaloSegundosExibicao = Math.max(
    Math.round((Number(HISTORICO_INTERVALO_MS) || 30000) / 1000),
    30
  );

  return (
    <>
      <section className="kpis">
        <div className="card kpi kpi-dist">
          <Ruler size={18} className="kpi-icon" />
          <span>Distância</span>
          <strong>
            {telemetria?.sensor_valido ? `${telemetria.distancia_cm} cm` : "-- cm"}
          </strong>
          <KpiWaveDecoration id="dist" tone="aqua" />
        </div>
        <div className="card kpi kpi-luz">
          <Sun size={18} className="kpi-icon" />
          <span>Luminosidade</span>
          <strong>{telemetria ? telemetria.luz : "--"}</strong>
          <KpiWaveDecoration id="luz" tone="sky" />
        </div>
        <div
          className={`card kpi kpi-alarme ${telemetria?.alarme_silenciado ? "kpi-alert" : ""}`}
        >
          {telemetria?.alarme_silenciado ? (
            <BellOff size={18} className="kpi-icon" />
          ) : (
            <Bell size={18} className="kpi-icon" />
          )}
          <span>Alarme</span>
          <strong>
            {!telemetria ? "--" : telemetria.alarme_silenciado ? "Silenciado" : "Ativo"}
          </strong>
          <KpiWaveDecoration
            id="alarme"
            tone={telemetria?.nivel === 3 && !telemetria?.alarme_silenciado ? "danger" : "pink"}
          />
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

      <section className="card ops-card">
        <h2>Como o sistema opera</h2>
        <ul className="ops-list">
          <li>
            <Clock size={15} className="icon-fixed" />
            <span>Gravação no banco</span>
            <b>Por mudança</b>
          </li>
          <li>
            <RefreshCw size={15} className="icon-fixed" />
            <span>Consulta ao histórico</span>
            <b>{intervaloSegundosExibicao} s</b>
          </li>
          <li>
            <Ruler size={15} className="icon-fixed" />
            <span>Telemetria MQTT</span>
            <b>1 s</b>
          </li>
          <li>
            <Sun size={15} className="icon-fixed" />
            <span>Tampa aberta acima de</span>
            <b>LDR {LIMIAR_TAMPA_LUZ}</b>
          </li>
          <li>
            <Ruler size={15} className="icon-fixed" />
            <span>Profundidade da caixa</span>
            <b>{profundidadeAtiva} cm</b>
          </li>
          <li>
            <BarChart3 size={15} className="icon-fixed" />
            <span>Capacidade estimada</span>
            <b>{percent == null ? "--%" : `${percent}%`}</b>
          </li>
        </ul>
        <p className="ops-rule">
          <ShieldCheck size={16} className="icon-fixed" />
          <span>
            Em nível crítico ou cheio, o servo ajusta a válvula sozinho e o alarme dispara.
          </span>
        </p>
      </section>

      <section className="card table-card">
        <div className="card-table-header">
          <h2>Últimos registros ({historico.length} de 100)</h2>
          {registrosRecentesPrimeiro.length > 0 && (
            <span className="table-hint">Clique em um registro para detalhes</span>
          )}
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
                registrosRecentesPrimeiro.map((row, index) => {
                  const dist = obterDistancia(row);
                  const emZonaCega = dist !== null && dist < LIMIAR_ZONA_CEGA_CM;
                  const infoNivel = obterInfoNivel(row.nivel);

                  return (
                    <tr
                      key={row.id ?? `${row.timestamp}-${index}`}
                      className="table-row-clickable"
                      tabIndex={0}
                      onClick={() => setRegistroSelecionado(row)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setRegistroSelecionado(row);
                        }
                      }}
                    >
                      <td>{formatarDataHoraBrasilia(row.timestamp)}</td>
                      <td>
                        <span
                          className={`table-dist-cell ${emZonaCega ? "table-dist-warn" : ""}`}
                          title={
                            emZonaCega
                              ? "Abaixo de 4 cm: possível imprecisão do sensor"
                              : undefined
                          }
                        >
                          {dist !== null ? `${dist} cm` : "-- cm"}
                          {emZonaCega && <AlertTriangle size={13} aria-hidden="true" />}
                        </span>
                      </td>
                      <td>{row.luz}</td>
                      <td>
                        <span className={`table-level-pill table-level-${infoNivel.classe}`}>
                          {infoNivel.texto}
                        </span>
                      </td>
                      <td>{row.servo_angulo ?? row.servo}°</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {registroSelecionado && infoNivelModal && (
        <div
          className="dashboard-modal-backdrop"
          onClick={() => setRegistroSelecionado(null)}
        >
          <div
            className="dashboard-modal-card record-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-detail-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dashboard-modal-header">
              <div>
                <h2 id="record-detail-modal-title">Detalhes do Registro</h2>
                <p className="record-modal-subtitle">
                  {formatarDataHoraBrasilia(registroSelecionado.timestamp)}
                </p>
              </div>
              <button
                type="button"
                className="dashboard-modal-close"
                onClick={() => setRegistroSelecionado(null)}
                aria-label="Fechar detalhes do registro"
              >
                <X size={18} />
              </button>
            </div>

            <div className="record-modal-content">
              <div className={`record-status-banner record-status-${infoNivelModal.classe}`}>
                <div className="record-status-label">
                  <Droplets size={17} aria-hidden="true" />
                  <span>Nível da água</span>
                </div>
                <span className={`record-status-pill record-status-pill-${infoNivelModal.classe}`}>
                  <ModalNivelIcon size={15} aria-hidden="true" />
                  <strong>{infoNivelModal.texto}</strong>
                </span>
              </div>

              <div className="record-metrics-grid">
                <div className={`record-metric-card ${emZonaCegaModal ? "is-warn" : ""}`}>
                  <span className="record-metric-label">
                    <Ruler size={14} aria-hidden="true" />
                    Distância
                  </span>
                  <strong className="record-metric-value">
                    {distanciaModal !== null ? `${distanciaModal} cm` : "-- cm"}
                  </strong>
                  <span className="record-metric-sub">
                    {emZonaCegaModal ? "Zona cega (< 4 cm)" : "Faixa confiável"}
                  </span>
                </div>

                <div className="record-metric-card">
                  <span className="record-metric-label">
                    <Gauge size={14} aria-hidden="true" />
                    Válvula
                  </span>
                  <strong className="record-metric-value">
                    {registroSelecionado.servo_angulo ?? registroSelecionado.servo ?? "--"}°
                  </strong>
                  <span className="record-metric-sub">Posição registrada</span>
                </div>

                <div className="record-metric-card">
                  <span className="record-metric-label">
                    <Sun size={14} aria-hidden="true" />
                    Luminosidade
                  </span>
                  <strong className="record-metric-value">
                    {registroSelecionado.luz ?? "--"}
                  </strong>
                  <span className="record-metric-sub">Leitura LDR</span>
                </div>

                <div className="record-metric-card">
                  <span className="record-metric-label">
                    {tampaAbertaModal ? (
                      <AlertTriangle size={14} aria-hidden="true" />
                    ) : (
                      <Lock size={14} aria-hidden="true" />
                    )}
                    Tampa
                  </span>
                  <strong className="record-metric-value">
                    {tampaAbertaModal ? "Aberta" : "Fechada"}
                  </strong>
                  <span className="record-metric-sub">
                    {tampaAbertaModal ? "Luz detectada" : "Vedação normal"}
                  </span>
                </div>
              </div>

              {emZonaCegaModal && (
                <div className="record-blindzone-alert" role="note">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>
                    {distanciaModal <= 0
                      ? "Leitura zerada: o sensor ultrassônico pode ter sofrido falha momentânea ou obstrução."
                      : "Distância abaixo de 4 cm: leituras muito próximas ao sensor HC-SR04 entram na zona cega e podem apresentar imprecisão."}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}