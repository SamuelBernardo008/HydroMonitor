import { useEffect, useState } from "react";
import { Droplets, X } from "lucide-react";
import "./SplashScreen.css";

export default function SplashScreen({ onFinish, duracaoMs = 3500 }) {
  const [saindo, setSaindo] = useState(false);
  const [modalLegal, setModalLegal] = useState(null); // "privacidade" | "termos" | null

  useEffect(() => {
    // Pausa o redirecionamento automático se o usuário abrir Privacidade ou Termos
    if (modalLegal) return;

    const fadeTimer = setTimeout(() => {
      setSaindo(true);
    }, Math.max(0, duracaoMs - 450));

    const finishTimer = setTimeout(() => {
      onFinish?.();
    }, duracaoMs);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(finishTimer);
    };
  }, [duracaoMs, onFinish, modalLegal]);

  return (
    <div className={`splash-screen ${saindo ? "splash-exit" : ""}`}>
      {/* Camada de textura granulada */}
      <div className="splash-noise" aria-hidden="true" />

      {/* Centro: Logo HydroMonitor */}
      <main className="splash-center">
        <div className="splash-logo-badge">
          <Droplets size={44} strokeWidth={2.2} />
        </div>

        <h1 className="splash-title">
          HYDRO<span>MONITOR</span>
        </h1>

        <p className="splash-subtitle">
          Monitoramento hídrico inteligente em tempo real
        </p>

        <div className="splash-loader" aria-hidden="true">
          <div
            className="splash-loader-bar"
            style={{
              animationDuration: `${duracaoMs}ms`,
              animationPlayState: modalLegal ? "paused" : "running",
            }}
          />
        </div>
      </main>

      {/* Cantos Inferiores: Política de Privacidade e Termos de Uso */}
      <footer className="splash-footer">
        <button
          type="button"
          className="splash-legal-link"
          onClick={() => setModalLegal("privacidade")}
        >
          Política de Privacidade
        </button>

        <button
          type="button"
          className="splash-legal-link"
          onClick={() => setModalLegal("termos")}
        >
          Termos de Uso
        </button>
      </footer>

      {/* Modal rápido para visualização dos documentos legais */}
      {modalLegal && (
        <div
          className="splash-modal-backdrop"
          onClick={() => setModalLegal(null)}
        >
          <div
            className="splash-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="splash-modal-header">
              <h2>
                {modalLegal === "privacidade"
                  ? "Política de Privacidade"
                  : "Termos de Uso"}
              </h2>
              <button
                type="button"
                className="splash-modal-close"
                onClick={() => setModalLegal(null)}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="splash-modal-body">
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