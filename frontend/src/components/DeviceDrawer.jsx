import { useEffect, useState } from "react";
import {
  X,
  Wifi,
  WifiOff,
  Server,
  ServerOff,
  Activity,
  Clock,
  Cpu,
  Plus,
  Trash2,
  Power,
  Radio,
  Ruler,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Check,
} from "lucide-react";
import { ThemeMenu } from "./ThemeMenu";
import "./DeviceDrawer.css";

import {
  PROFUNDIDADE_PADRAO_CM as PROFUNDIDADE_PADRAO,
  PROFUNDIDADE_MIN_CM,
  PROFUNDIDADE_MAX_CM,
  DISTANCIA_CHEIO_CM,
} from "../config";

export function DeviceDrawer({
  aberto,
  onFechar,
  dispositivos,
  dispositivoAtivo,
  onConectar,
  onDesconectar,
  onAdicionar,
  onRemover,
  onAtualizarProfundidade,
  mqttConectado,
  telemetriaAtiva,
  telemetriaExpirada,
  servidorAtivo,
  ultimaHora,
  telemetria,
  theme,
  setTheme,
}) {
  const [parearAberto, setParearAberto] = useState(false);
  const [novoId, setNovoId] = useState("");
  const [novoNome, setNovoNome] = useState("");
  const [novaProfundidade, setNovaProfundidade] = useState(
    String(PROFUNDIDADE_PADRAO)
  );
  const [feedbackCadastro, setFeedbackCadastro] = useState(null);

  const [editandoProfundidade, setEditandoProfundidade] = useState(false);
  const [calProfundidade, setCalProfundidade] = useState(
    String(PROFUNDIDADE_PADRAO)
  );
  const [salvandoProfundidade, setSalvandoProfundidade] = useState(false);
  const [feedbackCalibracao, setFeedbackCalibracao] = useState(null);

  useEffect(() => {
    if (!aberto) {
      setFeedbackCadastro(null);
      setParearAberto(false);
      setEditandoProfundidade(false);
      return;
    }
    function handleKeyDown(e) {
      if (e.key === "Escape") onFechar();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [aberto, onFechar]);

  useEffect(() => {
    setEditandoProfundidade(false);
    if (!dispositivoAtivo) {
      setFeedbackCalibracao(null);
      return;
    }
    setCalProfundidade(
      String(dispositivoAtivo.profundidade ?? PROFUNDIDADE_PADRAO)
    );
    setFeedbackCalibracao(null);
  }, [dispositivoAtivo]);

  function validarProfundidade(valor) {
    const profundidade = Number(valor);
    if (!Number.isFinite(profundidade)) {
      return { erro: "Informe um valor numérico válido em centímetros." };
    }
    if (profundidade < PROFUNDIDADE_MIN_CM || profundidade > PROFUNDIDADE_MAX_CM) {
      return {
        erro: `A profundidade da caixa deve ficar entre ${PROFUNDIDADE_MIN_CM} cm e ${PROFUNDIDADE_MAX_CM} cm.`,
      };
    }
    return { profundidade: Math.round(profundidade * 10) / 10 };
  }

  function iniciarEdicaoProfundidade() {
    if (!dispositivoAtivo) return;
    setCalProfundidade(
      String(dispositivoAtivo.profundidade ?? PROFUNDIDADE_PADRAO)
    );
    setFeedbackCalibracao(null);
    setEditandoProfundidade(true);
  }

  function cancelarEdicaoProfundidade() {
    setCalProfundidade(
      String(dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO)
    );
    setEditandoProfundidade(false);
    setFeedbackCalibracao(null);
  }

  async function handleSalvarProfundidade(e) {
    e.preventDefault();
    if (!dispositivoAtivo || !onAtualizarProfundidade) return;

    const validacao = validarProfundidade(calProfundidade);
    if (validacao.erro) {
      setFeedbackCalibracao({ tipo: "erro", texto: validacao.erro });
      return;
    }

    setSalvandoProfundidade(true);
    try {
      const resultado = await onAtualizarProfundidade(
        dispositivoAtivo.id,
        validacao.profundidade
      );

      setEditandoProfundidade(false);

      if (resultado?.enviadoMqtt) {
        setFeedbackCalibracao({
          tipo: "ok",
          texto: `Profundidade (${validacao.profundidade} cm) salva e enviada ao HydroSaver!`,
        });
      } else {
        setFeedbackCalibracao({
          tipo: "aviso",
          texto: `Profundidade (${validacao.profundidade} cm) salva na conta. Conecte ao MQTT para sincronizar com o aparelho.`,
        });
      }
    } finally {
      setSalvandoProfundidade(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFeedbackCadastro(null);

    const idLimpo = novoId.trim().toUpperCase();
    if (!idLimpo) return;

    const validacao = validarProfundidade(novaProfundidade);
    if (validacao.erro) {
      setFeedbackCadastro({ tipo: "erro", texto: validacao.erro });
      return;
    }

    const nomeLimpo = novoNome.trim() || `Reservatório (${idLimpo})`;
    const resultado = await onAdicionar({
      id: idLimpo,
      nome: nomeLimpo,
      profundidade: validacao.profundidade,
    });

    if (resultado && !resultado.ok) {
      setFeedbackCadastro({ tipo: "erro", texto: resultado.erro });
      return;
    }

    setNovoId("");
    setNovoNome("");
    setNovaProfundidade(String(PROFUNDIDADE_PADRAO));
    setParearAberto(false);
  }

  const profundidadeAtiva =
    dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO;

  // Status compacto da telemetria real do HydroSaver
  let statusHydroClasse = "";
  let statusHydroTexto = "Sem aparelho";
  let statusHydroTitulo = "Nenhum dispositivo selecionado no painel";

  if (dispositivoAtivo) {
    if (!mqttConectado) {
      statusHydroClasse = "bad";
      statusHydroTexto = "HydroSaver offline";
      statusHydroTitulo = "Broker MQTT desconectado — sem telemetria";
    } else if (telemetriaAtiva) {
      statusHydroClasse = "ok";
      statusHydroTexto = "Recebendo leituras";
      statusHydroTitulo = "HydroSaver enviando leituras em tempo real";
    } else if (telemetriaExpirada) {
      statusHydroClasse = "warn";
      statusHydroTexto = "Sem telemetria (>20s)";
      statusHydroTitulo = "HydroSaver sem telemetria há mais de 20 segundos";
    } else {
      statusHydroClasse = "warn";
      statusHydroTexto = "Aguardando leituras";
      statusHydroTitulo = "Broker conectado, aguardando leituras do HydroSaver";
    }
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
              <h2>Menu & Dispositivos</h2>
              <p>Conexão, aparência e reservatórios</p>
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

        {/* Status da Conexão em pílulas compactas */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">Status da Conexão</h3>
          <div className="drawer-status-grid">
            <span
              className={`drawer-status-pill ${mqttConectado ? "ok" : "bad"}`}
              title="Canal de comunicação com o broker MQTT"
            >
              {mqttConectado ? <Wifi size={14} /> : <WifiOff size={14} />}
              Broker {mqttConectado ? "conectado" : "desconectado"}
            </span>

            <span
              className={`drawer-status-pill ${servidorAtivo ? "ok" : "bad"}`}
              title="Disponibilidade do servidor backend Flask"
            >
              {servidorAtivo ? <Server size={14} /> : <ServerOff size={14} />}
              Flask {servidorAtivo ? "disponível" : "indisponível"}
            </span>

            <span
              className={`drawer-status-pill ${statusHydroClasse}`}
              title={statusHydroTitulo}
            >
              <Activity size={14} />
              {statusHydroTexto}
            </span>

            <span
              className="drawer-status-pill"
              title="Horário da última leitura recebida"
            >
              <Clock size={14} />
              <b>{ultimaHora}</b>
            </span>
          </div>
        </section>

        {/* Aparência (renderiza flutuando para fora do menu lateral via portal) */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">Aparência do Painel</h3>
          <div className="drawer-theme-wrapper">
            <ThemeMenu theme={theme} setTheme={setTheme} align="left" />
          </div>
        </section>

        {/* Lista de dispositivos vinculados à conta */}
        <section className="drawer-section">
          <h3 className="drawer-section-label">
            Aparelhos na Conta ({dispositivos.length})
          </h3>

          {dispositivos.length === 0 ? (
            <p className="device-empty">
              Nenhum dispositivo vinculado a esta conta. Use o botão abaixo para parear um novo dispositivo HydroSaver.
            </p>
          ) : (
            <div className="device-list">
              {dispositivos.map((dev) => {
                const selecionado = dispositivoAtivo?.id === dev.id;
                const profDev = dev.profundidade ?? PROFUNDIDADE_PADRAO;

                return (
                  <div
                    key={dev.id}
                    className={`device-item ${selecionado ? "active" : ""}`}
                  >
                    <div className="device-info">
                      <span className="device-icon">
                        <Cpu size={18} />
                      </span>
                      <div className="device-meta">
                        <strong>{dev.nome}</strong>
                        <span>
                          ID: {dev.id} • {profDev} cm
                        </span>
                      </div>
                    </div>

                    <div className="device-actions">
                      {selecionado ? (
                        <button
                          type="button"
                          className="btn-device-toggle connected"
                          onClick={onDesconectar}
                          title="Pausar monitoramento neste painel"
                        >
                          <Power size={13} />
                          <span>Desconectar</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-device-toggle"
                          onClick={() => onConectar(dev)}
                          title="Ativar monitoramento deste dispositivo"
                        >
                          <Power size={13} />
                          <span>Conectar</span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn-device-remove"
                        onClick={() => onRemover(dev.id)}
                        title="Remover dispositivo desta conta"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Profundidade da caixa d'água: edição sob demanda igual ao renomear nome */}
        {dispositivoAtivo && (
          <section className="drawer-section">
            <h3 className="drawer-section-label">Profundidade da Caixa d&apos;Água</h3>
            <div className="device-form">
              <div className="calibration-header">
                <Ruler size={15} />
                <span>{dispositivoAtivo.nome}</span>
              </div>

              {editandoProfundidade ? (
                <form
                  className="depth-inline-form"
                  onSubmit={handleSalvarProfundidade}
                >
                  <input
                    type="number"
                    className="depth-inline-input"
                    min={String(PROFUNDIDADE_MIN_CM)}
                    max={String(PROFUNDIDADE_MAX_CM)}
                    step="0.5"
                    value={calProfundidade}
                    onChange={(e) => setCalProfundidade(e.target.value)}
                    disabled={salvandoProfundidade}
                    aria-label="Profundidade total em centímetros"
                    autoFocus
                    required
                  />
                  <span className="depth-inline-unit">cm</span>
                  <button
                    type="submit"
                    className="depth-inline-action save"
                    disabled={salvandoProfundidade}
                    title="Salvar profundidade"
                    aria-label="Salvar profundidade"
                  >
                    <Check size={15} />
                  </button>
                  <button
                    type="button"
                    className="depth-inline-action cancel"
                    disabled={salvandoProfundidade}
                    onClick={cancelarEdicaoProfundidade}
                    title="Cancelar edição"
                    aria-label="Cancelar edição"
                  >
                    <X size={15} />
                  </button>
                </form>
              ) : (
                <div className="depth-display-row">
                  <div className="depth-display-info">
                    <span>Profundidade calibrada</span>
                    <strong>{profundidadeAtiva} cm</strong>
                  </div>
                  <button
                    type="button"
                    className="depth-edit-btn"
                    onClick={iniciarEdicaoProfundidade}
                    title="Editar profundidade da caixa"
                    aria-label="Editar profundidade da caixa"
                  >
                    <Pencil size={14} />
                  </button>
                </div>
              )}

              {feedbackCalibracao && (
                <p className={`calibration-feedback ${feedbackCalibracao.tipo}`}>
                  {feedbackCalibracao.tipo === "ok" ? (
                    <CheckCircle2 size={14} />
                  ) : (
                    <AlertCircle size={14} />
                  )}
                  <span>{feedbackCalibracao.texto}</span>
                </p>
              )}

              {telemetria?.profundidade_cm != null && (
                <p className="calibration-hw-status">
                  Confirmado no HydroSaver: <b>{telemetria.profundidade_cm} cm</b> de
                  profundidade.
                </p>
              )}

              <p className="device-hint">
                Aceita de <b>{PROFUNDIDADE_MIN_CM} cm</b> a <b>{PROFUNDIDADE_MAX_CM} cm</b> (topo fixo em <b>{DISTANCIA_CHEIO_CM} cm</b>).
              </p>
            </div>
          </section>
        )}

        {/* Botão + largura total que expande para baixo o pareamento */}
        <section className="drawer-section">
          <button
            type="button"
            className={`btn-pair-expand ${parearAberto ? "open" : ""}`}
            onClick={() => {
              setParearAberto((prev) => !prev);
              setFeedbackCadastro(null);
            }}
            aria-expanded={parearAberto}
          >
            <span className="btn-pair-expand-icon">
              <Plus size={18} />
            </span>
            <span>Parear novo dispositivo</span>
          </button>

          <div
            className={`pair-collapse ${parearAberto ? "open" : ""}`}
            aria-hidden={!parearAberto}
          >
            <div className="pair-collapse-inner">
              <form className="device-form" onSubmit={handleSubmit}>
                <input
                  type="text"
                  placeholder="ID de fábrica (ex: HS-001)"
                  value={novoId}
                  onChange={(e) => setNovoId(e.target.value)}
                  tabIndex={parearAberto ? 0 : -1}
                  required
                />
                <input
                  type="text"
                  placeholder="Apelido (ex: Caixa Principal)"
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  tabIndex={parearAberto ? 0 : -1}
                />
                <label className="calibration-field">
                  <span>Profundidade da caixa (cm)</span>
                  <input
                    type="number"
                    min={String(PROFUNDIDADE_MIN_CM)}
                    max={String(PROFUNDIDADE_MAX_CM)}
                    step="0.5"
                    value={novaProfundidade}
                    onChange={(e) => setNovaProfundidade(e.target.value)}
                    tabIndex={parearAberto ? 0 : -1}
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="btn-device-add"
                  tabIndex={parearAberto ? 0 : -1}
                >
                  <Plus size={16} />
                  <span>Cadastrar e Conectar</span>
                </button>

                {feedbackCadastro && (
                  <p className={`calibration-feedback ${feedbackCadastro.tipo}`}>
                    <AlertCircle size={14} />
                    <span>{feedbackCadastro.texto}</span>
                  </p>
                )}

                <p className="device-hint">
                  Várias contas podem monitorar o mesmo <b>ID</b> simultaneamente pelo tópico{" "}
                  <b>hydromonitor/&lt;ID&gt;/dados</b>.
                </p>
              </form>
            </div>
          </div>
        </section>
      </aside>
    </>
  );
}