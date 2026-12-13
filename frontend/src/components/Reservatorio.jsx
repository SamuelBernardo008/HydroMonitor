import { DISTANCIA_CHEIO_CM } from "../config";
import {
  BellOff,
  Settings,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";

export default function Reservatorio({
  bannerClasse,
  BannerIcon,
  bannerTexto,
  percent,
  nivelClasse,
  NivelIcon,
  nivelTexto,
  mqttConectado,
  dispositivoAtivo,
  enviarComando,
  enviandoComando = false,
  comandoEmExecucao = null,
  statusComando = null,
  telemetria,
  tampaAberta,
}) {
  const dispositivoOnline = Boolean(
    mqttConectado && dispositivoAtivo && telemetria
  );
  const ocupandoComandos = Boolean(enviandoComando || comandoEmExecucao);
  const carregandoMute = comandoEmExecucao === "MUTE";
  const carregandoServo = comandoEmExecucao === "SERVO";

  return (
    <section className="card hero">
      <div className={bannerClasse}>
        <BannerIcon size={17} className="icon-fixed" />
        <span>{bannerTexto}</span>
      </div>

      <div className="tank-wrapper tank-3d">
        <div className={`tank-lid ${telemetria && tampaAberta ? "open" : ""}`} />
        <div className="tank-container">
          <div className="tank-water" style={{ height: `${percent ?? 0}%` }}>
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
          <span className="tank-percent">
            {percent == null
              ? "--%"
              : `${telemetria?.protecao_ativa && telemetria.distancia_cm < DISTANCIA_CHEIO_CM ? "≈" : ""}${percent}%`}
          </span>
        </div>
      </div>

      <div className={nivelClasse}>
        <NivelIcon size={17} className="icon-fixed" />
        <span>{nivelTexto}</span>
      </div>

      {telemetria?.protecao_ativa && (
        <div className="alert-banner alert-warn" role="status">
          <span>
            Proteção contra transbordamento: abaixo de 4 cm a leitura pode ser imprecisa. A abertura da saída foi comandada e o controle manual permanece bloqueado até a recuperação do sensor.
          </span>
        </div>
      )}

      {telemetria && !telemetria.sensor_valido && !telemetria.protecao_ativa && (
        <div className="alert-banner alert-warn" role="status">
          <span>
            Leitura imprecisa ou falha no sensor ultrassônico: verifique o nível físico do reservatório. O controle manual da válvula permanece bloqueado até a leitura estabilizar.
          </span>
        </div>
      )}

      <div className="btn-group">
        <button
          type="button"
          className={`btn btn-mute ${carregandoMute ? "is-loading" : ""}`}
          disabled={!dispositivoOnline || ocupandoComandos}
          aria-busy={carregandoMute}
          onClick={() => enviarComando("MUTE")}
        >
          {carregandoMute ? (
            <Loader2 size={17} className="cmd-ack-spin" />
          ) : (
            <BellOff size={17} />
          )}
          <span>{carregandoMute ? "Silenciando..." : "Silenciar alarme"}</span>
        </button>
        <button
          type="button"
          className={`btn btn-servo ${carregandoServo ? "is-loading" : ""}`}
          disabled={
            !dispositivoOnline ||
            !telemetria?.sensor_valido ||
            telemetria?.protecao_ativa ||
            ocupandoComandos
          }
          aria-busy={carregandoServo}
          onClick={() => enviarComando("SERVO")}
        >
          {carregandoServo ? (
            <Loader2 size={17} className="cmd-ack-spin" />
          ) : (
            <Settings size={17} />
          )}
          <span>{carregandoServo ? "Movendo válvula..." : "Válvula"}</span>
        </button>
      </div>

      {statusComando && (
        <div
          className={`cmd-ack-status cmd-ack-${statusComando.estado}`}
          role="status"
          aria-live="polite"
        >
          {statusComando.estado === "enviando" && (
            <Loader2 size={16} className="cmd-ack-spin" />
          )}
          {statusComando.estado === "executado" && <CheckCircle2 size={16} />}
          {(statusComando.estado === "recusado" ||
            statusComando.estado === "erro") && <XCircle size={16} />}
          {statusComando.estado === "pendente" && <Clock size={16} />}
          <span>{statusComando.mensagem}</span>
        </div>
      )}
    </section>
  );
}