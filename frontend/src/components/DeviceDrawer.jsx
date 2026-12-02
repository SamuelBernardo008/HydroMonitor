import { useEffect, useState } from "react";
import {
  X,
  Wifi,
  WifiOff,
  Database,
  ServerOff,
  Clock,
  Cpu,
  Plus,
  Trash2,
  Power,
  Radio,
} from "lucide-react";
import "./DeviceDrawer.css";

export function DeviceDrawer({
  aberto,
  onFechar,
  dispositivos,
  dispositivoAtivo,
  onConectar,
  onDesconectar,
  onAdicionar,
  onRemover,
  mqttConectado,
  servidorAtivo,
  ultimaHora,
}) {
  const [novoId, setNovoId] = useState("");
  const [novoNome, setNovoNome] = useState("");

  useEffect(() => {
    if (!aberto) return;
    function handleKeyDown(e) {
      if (e.key === "Escape") onFechar();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [aberto, onFechar]);

  function handleSubmit(e) {
    e.preventDefault();
    const idLimpo = novoId.trim();
    if (!idLimpo) return;

    const nomeLimpo = novoNome.trim() || `Reservatório (${idLimpo})`;
    onAdicionar({ id: idLimpo, nome: nomeLimpo });
    setNovoId("");
    setNovoNome("");
  }

  return (
    <>
      <div
        className={`drawer-backdrop ${aberto ? "open" : ""}`}
        onClick={onFechar}
      />

      <aside
        className={`device-drawer ${aberto ? "open" : ""}`}
        aria-hidden={!aberto}
      >
        <div className="drawer-header">
          <div className="drawer-title">
            <span className="drawer-title-icon">
              <Radio size={20} />
            </span>
            <div>
              <h2>Dispositivos</h2>
              <p>Gerenciar conexão e reservatórios</p>
            </div>
          </div>

          <button
            type="button"
            className="btn-drawer-close"
            onClick={onFechar}
            aria-label="Fechar menu lateral"
          >
            <X size={18} />
          </button>
        </div>

        {/* Status movidos do topo do dashboard */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">Status da Conexão</h3>
          <div className="drawer-status-grid">
            <span className={`drawer-status-pill ${mqttConectado ? "ok" : "bad"}`}>
              {mqttConectado ? <Wifi size={14} /> : <WifiOff size={14} />}
              MQTT {mqttConectado ? "conectado" : "desconectado"}
            </span>
            <span className={`drawer-status-pill ${servidorAtivo ? "ok" : "bad"}`}>
              {servidorAtivo ? <Database size={14} /> : <ServerOff size={14} />}
              Banco {servidorAtivo ? "ativo" : "fora do ar"}
            </span>
            <span className="drawer-status-pill">
              <Clock size={14} />
              <b>{ultimaHora}</b>
            </span>
          </div>
        </section>

        {/* Lista estilo Bluetooth */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">
            Aparelhos Salvos ({dispositivos.length})
          </h3>

          {dispositivos.length === 0 ? (
            <p className="device-empty">
              Nenhum dispositivo vinculado. Cadastre o ID do seu ESP32 abaixo.
            </p>
          ) : (
            <div className="device-list">
              {dispositivos.map((dev) => {
                const conectado = dispositivoAtivo?.id === dev.id;
                return (
                  <div
                    key={dev.id}
                    className={`device-item ${conectado ? "active" : ""}`}
                  >
                    <div className="device-info">
                      <span className="device-icon">
                        <Cpu size={18} />
                      </span>
                      <div className="device-meta">
                        <strong>{dev.nome}</strong>
                        <span>ID: {dev.id}</span>
                      </div>
                    </div>

                    <div className="device-actions">
                      {conectado ? (
                        <button
                          type="button"
                          className="btn-device-toggle connected"
                          onClick={onDesconectar}
                        >
                          <Power size={13} />
                          <span>Desconectar</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-device-toggle"
                          onClick={() => onConectar(dev)}
                        >
                          <Power size={13} />
                          <span>Conectar</span>
                        </button>
                      )}

                      {dev.id !== "projeto/estacao" && (
                        <button
                          type="button"
                          className="btn-device-remove"
                          onClick={() => onRemover(dev.id)}
                          title="Remover dispositivo"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Cadastro de novo dispositivo por ID */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">Parear Novo Dispositivo</h3>
          <form className="device-form" onSubmit={handleSubmit}>
            <input
              type="text"
              placeholder="ID do ESP32 (ex: HM-A4F9C2)"
              value={novoId}
              onChange={(e) => setNovoId(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="Apelido (ex: Caixa Principal)"
              value={novoNome}
              onChange={(e) => setNovoNome(e.target.value)}
            />
            <button type="submit" className="btn-device-add">
              <Plus size={16} />
              <span>Cadastrar e Conectar</span>
            </button>
            <p className="device-hint">
              Cada ID escuta exclusivamente o tópico{" "}
              <b>hydromonitor/&lt;ID&gt;/dados</b> no broker MQTT.
            </p>
          </form>
        </section>
      </aside>
    </>
  );
}