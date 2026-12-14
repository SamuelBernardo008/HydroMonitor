import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";
import { useMQTT } from "../hooks/useMQTT";
import { useDispositivos } from "../hooks/useDispositivos";
import { useHistorico } from "../hooks/useHistorico";
import { useNotificacaoNivel } from "../hooks/useNotificacaoNivel";
import {
  Unplug,
  AlertTriangle,
  Lock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  HelpCircle,
  X,
} from "lucide-react";
import "../themes.css";
import "./Dashboard.css";
import MapaSaoPaulo3D from "../components/MapaSaoPaulo3D";
import { DeviceDrawer } from "../components/DeviceDrawer";
import Header from "../components/Header";
import Reservatorio from "../components/Reservatorio";
import GraficoHistorico from "../components/GraficoHistorico";
import PainelDados from "../components/PainelDados";

import { DISTANCIA_CHEIO_CM, PROFUNDIDADE_PADRAO_CM, LIMIAR_TAMPA_LUZ } from "../config";

export function calcularPercentual(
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

export default function Dashboard({ usuario, onLogout, onAtualizarUsuario }) {
  const [perfilUsuario, setPerfilUsuario] = useState(() => ({
    id: usuario?.id ?? null,
    nome: usuario?.nome || "Usuário",
    email: usuario?.email || "",
    foto_url: usuario?.foto_url || null,
  }));

  const [dispositivoAtivo, setDispositivoAtivo] = useState(null);

  const [drawerAberto, setDrawerAberto] = useState(false);
  const [menuUsuarioAberto, setMenuUsuarioAberto] = useState(false);
  const [editandoNome, setEditandoNome] = useState(false);
  const [novoNomeInput, setNovoNomeInput] = useState("");
  const [menuFotoAberto, setMenuFotoAberto] = useState(false);
  const [salvandoPerfil, setSalvandoPerfil] = useState(false);
  const [erroPerfil, setErroPerfil] = useState("");
  const [modalLegal, setModalLegal] = useState(null); // "privacidade" | "termos" | null

  const [periodoGrafico, setPeriodoGrafico] = useState("todos");
  const [servidorAtivo, setServidorAtivo] = useState(false);
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem("hydrosaver-theme") || "ocean";
  });
  const [paginaAtual, setPaginaAtual] = useState("dashboard");

  const userMenuRef = useRef(null);
  const userHoverTimeoutRef = useRef(null);
  const fotoInputRef = useRef(null);

  // Estados compartilhados ficam no Dashboard; cada hook cuida de uma responsabilidade.
  const {
    telemetria,
    setTelemetria,
    mqttConectado,
    telemetriaAtiva,
    telemetriaExpirada,
    ultimaHora,
  } = useMQTT(dispositivoAtivo);
  const { historico, setHistorico } = useHistorico(dispositivoAtivo, setServidorAtivo);
  const {
    dispositivos,
    enviarComando,
    enviandoComando,
    comandoEmExecucao,
    statusComando,
    handleConectarDispositivo,
    handleDesconectarDispositivo,
    handleAdicionarDispositivo,
    handleAtualizarProfundidade,
    handleRemoverDispositivo,
  } = useDispositivos({
    usuario, dispositivoAtivo, setDispositivoAtivo, mqttConectado,
    telemetria, setTelemetria, setHistorico, setServidorAtivo, setDrawerAberto,
  });

  const leituraValida = Boolean(
    telemetria?.sensor_valido && dispositivoAtivo?.id && telemetria.device_id === dispositivoAtivo.id
  );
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
    tampaAberta: leituraValida && Number(telemetria.luz) > LIMIAR_TAMPA_LUZ,
    porcentagem: leituraValida ? calcularPercentual(
      telemetria.distancia_cm,
      Number(telemetria.nivel),
      dispositivoAtivo.profundidade ?? PROFUNDIDADE_PADRAO_CM
    ) : null,
    distanciaCm: leituraValida ? telemetria.distancia_cm : null,
    luz: leituraValida ? telemetria.luz : null,
    leitura: telemetria,
  });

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
    apiFetch(`/api/usuarios/${encodeURIComponent(usuario.id)}`)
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
        const res = await apiFetch(
          `/api/usuarios/${encodeURIComponent(perfilUsuario.id)}/perfil`,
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
        const res = await apiFetch(
          `/api/usuarios/${encodeURIComponent(perfilUsuario.id)}/perfil`,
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

  // --- SINCRONIZA O TEMA NO HTML, LOCALSTORAGE E GRÁFICO ---
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("hydrosaver-theme", theme);
  }, [theme]);

  // --- CÁLCULOS VISUAIS DO RESERVATÓRIO ---
  const tampaAberta = (telemetria?.luz ?? 0) > LIMIAR_TAMPA_LUZ;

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

  const profundidadeAtiva =
    dispositivoAtivo?.profundidade ?? PROFUNDIDADE_PADRAO_CM;

  let percent = null;
  let NivelIcon = HelpCircle;
  let nivelTexto = "Dispositivo Desconectado";
  let nivelClasse = "level-badge level-0";

  if (telemetria) {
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
      percent = null;
      NivelIcon = HelpCircle;
      nivelTexto = "Falha de leitura do sensor";
      nivelClasse = "level-badge level-0";
    }
  }

  if (telemetria && !telemetria.sensor_valido) {
    percent = null;
    NivelIcon = AlertTriangle;
    nivelTexto = "Falha de leitura do sensor";
    nivelClasse = "level-badge level-0";
  }
  if (telemetria?.protecao_ativa) {
    NivelIcon = AlertTriangle;
    nivelTexto = "Proteção ativa — válvula bloqueada";
    nivelClasse = "level-badge level-2";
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
        telemetriaAtiva={telemetriaAtiva}
        telemetriaExpirada={telemetriaExpirada}
        servidorAtivo={servidorAtivo}
        ultimaHora={ultimaHora}
        telemetria={telemetria}
        theme={theme}
        setTheme={setTheme}
      />

      {/* HEADER ÚNICO COMPARTILHADO */}
      <Header
        setDrawerAberto={setDrawerAberto}
        setPaginaAtual={setPaginaAtual}
        paginaAtual={paginaAtual}
        notificacoesAtivas={notificacoesAtivas}
        alternarNotificacoes={alternarNotificacoes}
        tituloNotificacao={tituloNotificacao}
        solicitandoNotificacao={solicitandoNotificacao}
        userMenuRef={userMenuRef}
        abrirMenuUsuarioHover={abrirMenuUsuarioHover}
        fecharMenuUsuarioHover={fecharMenuUsuarioHover}
        menuUsuarioAberto={menuUsuarioAberto}
        fecharMenuUsuario={fecharMenuUsuario}
        setMenuUsuarioAberto={setMenuUsuarioAberto}
        nomeCompleto={nomeCompleto}
        fotoPerfil={fotoPerfil}
        iniciais={iniciais}
        primeiroNome={primeiroNome}
        fotoInputRef={fotoInputRef}
        handleSelecionarFoto={handleSelecionarFoto}
        menuFotoAberto={menuFotoAberto}
        setErroPerfil={setErroPerfil}
        setEditandoNome={setEditandoNome}
        setMenuFotoAberto={setMenuFotoAberto}
        salvandoPerfil={salvandoPerfil}
        editandoNome={editandoNome}
        salvarNovoNome={salvarNovoNome}
        novoNomeInput={novoNomeInput}
        setNovoNomeInput={setNovoNomeInput}
        iniciarEdicaoNome={iniciarEdicaoNome}
        perfilUsuario={perfilUsuario}
        handleRemoverFoto={handleRemoverFoto}
        erroPerfil={erroPerfil}
        onLogout={onLogout}
      />

      {paginaAtual === "mapa-sp" ? (
        <div className="map-page-wrapper">
          <MapaSaoPaulo3D
            usuario={perfilUsuario}
            telemetria={telemetria}
            dispositivoAtivo={dispositivoAtivo}
            dispositivos={dispositivos}
            mqttConectado={mqttConectado}
            calcularPercentual={calcularPercentual}
            onVoltar={() => setPaginaAtual("dashboard")}
          />
        </div>
      ) : (
        <main className="bento">
          {/* Reservatório: peça central da tela */}
          <Reservatorio
            bannerClasse={bannerClasse}
            BannerIcon={BannerIcon}
            bannerTexto={bannerTexto}
            percent={percent}
            nivelClasse={nivelClasse}
            NivelIcon={NivelIcon}
            nivelTexto={nivelTexto}
            mqttConectado={mqttConectado}
            dispositivoAtivo={dispositivoAtivo}
            enviarComando={enviarComando}
            enviandoComando={enviandoComando}
            comandoEmExecucao={comandoEmExecucao}
            statusComando={statusComando}
            telemetria={telemetria}
            tampaAberta={tampaAberta}
          />

          {/* Gráfico */}
          <GraficoHistorico
            periodoGrafico={periodoGrafico}
            setPeriodoGrafico={setPeriodoGrafico}
            dispositivoAtivo={dispositivoAtivo}
            setDrawerAberto={setDrawerAberto}
            historico={historico}
            theme={theme}
          />

          {/* Leituras ao vivo */}
          <PainelDados
            telemetria={telemetria}
            profundidadeAtiva={profundidadeAtiva}
            percent={percent}
            historico={historico}
            registrosRecentesPrimeiro={registrosRecentesPrimeiro}
          />
        </main>
      )}

      {/* Rodapé legal (Direitos Reservados, Política de Privacidade e Termos de Uso) */}
      <footer className="dashboard-legal-footer">
        <span className="dashboard-legal-copy">
          © 2026 HydroMonitor. Todos os direitos reservados.
        </span>
        <span className="dashboard-legal-sep" aria-hidden="true">
          •
        </span>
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