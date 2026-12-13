import { LIMIAR_TAMPA_LUZ, HISTORICO_INTERVALO_MS } from "../config";
import { Bell, BellOff, BarChart3, Clock, RefreshCw, Ruler, Sun, ShieldCheck, Gauge, Hand } from "lucide-react";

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

export default function PainelDados({
  telemetria,
  profundidadeAtiva,
  percent,
  historico,
  mqttConectado,
  dispositivoAtivo,
  carregarHistorico,
  registrosRecentesPrimeiro,
}) {
  return (
    <>
      <section className="kpis">
        <div className="card kpi kpi-dist">
          <Ruler size={18} className="kpi-icon" />
          <span>Distância</span>
          <strong>{telemetria?.sensor_valido ? `${telemetria.distancia_cm} cm` : "-- cm"}</strong>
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
          <li><RefreshCw size={15} className="icon-fixed" /><span>Consulta ao histórico</span><b>{HISTORICO_INTERVALO_MS / 1000} s</b></li>
          <li><Ruler size={15} className="icon-fixed" /><span>Telemetria MQTT</span><b>1 s</b></li>
          <li><Sun size={15} className="icon-fixed" /><span>Tampa aberta acima de</span><b>LDR {LIMIAR_TAMPA_LUZ}</b></li>
          <li><Ruler size={15} className="icon-fixed" /><span>Profundidade da caixa</span><b>{profundidadeAtiva} cm</b></li>
          <li><BarChart3 size={15} className="icon-fixed" /><span>Capacidade estimada</span><b>{percent == null ? "--%" : `${percent}%`}</b></li>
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
    </>
  );
}
