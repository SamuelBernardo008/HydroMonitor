import { useState, useEffect, useRef } from "react";
import { Droplets, Contrast, X } from "lucide-react";
import { useGoogleLogin } from "@react-oauth/google";
import "./Auth.css";
import "../themes.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const GITHUB_CLIENT_ID = import.meta.env.VITE_GITHUB_CLIENT_ID || "";
const THEME_STORAGE_KEY = "hydrosaver-theme";

function solicitarPermissaoNotificacao() {
  if (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "default"
  ) {
    Notification.requestPermission().catch(() => {});
  }
}

export default function Auth({ onLoginSuccess }) {
  // Modos: "login" | "register" | "forgot" | "reset"
  const [modo, setModo] = useState("login");
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmarSenha, setConfirmarSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [tempoRestante, setTempoRestante] = useState(0);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [modalLegal, setModalLegal] = useState(null); // "privacidade" | "termos" | null
  const [temaAtual, setTemaAtual] = useState(() => {
    return localStorage.getItem(THEME_STORAGE_KEY) || "dark";
  });
  const [temaAnterior, setTemaAnterior] = useState(() => {
    const salvo = localStorage.getItem(THEME_STORAGE_KEY) || "dark";
    return salvo === "contrast" ? "ocean" : salvo;
  });

  const githubCodeProcessado = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", temaAtual);
    localStorage.setItem(THEME_STORAGE_KEY, temaAtual);
  }, [temaAtual]);

  function alternarAltoContraste() {
    if (temaAtual === "contrast") {
      setTemaAtual(temaAnterior || "ocean");
    } else {
      setTemaAnterior(temaAtual);
      setTemaAtual("contrast");
    }
  }

  // Contagem regressiva de 10 minutos na tela de redefinição
  useEffect(() => {
    if (modo !== "reset" || tempoRestante <= 0) return;

    const timer = setInterval(() => {
      setTempoRestante((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [modo, tempoRestante]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");

    if (code && !githubCodeProcessado.current) {
      githubCodeProcessado.current = true;
      window.history.replaceState({}, document.title, window.location.pathname);

      async function finalizarLoginGithub() {
        setErro("");
        setCarregando(true);
        try {
          const response = await fetch(`${API_URL}/api/auth/github`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code }),
          });

          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.erro || "Falha ao autenticar com GitHub.");
          }

          localStorage.setItem("hydrosystem_token", data.token);
          localStorage.setItem("hydrosystem_user", JSON.stringify(data.usuario));
          onLoginSuccess(data.usuario);
        } catch (err) {
          setErro(err.message);
        } finally {
          setCarregando(false);
        }
      }

      finalizarLoginGithub();
    }
  }, [onLoginSuccess]);

  function irParaModo(novoModo) {
    setModo(novoModo);
    setErro("");
    setSucesso("");
    setSenha("");
    setConfirmarSenha("");
    if (novoModo === "login" || novoModo === "register") {
      setCodigo("");
      setTempoRestante(0);
    }
  }

  const loginComGoogle = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      setErro("");
      setCarregando(true);
      try {
        const response = await fetch(`${API_URL}/api/auth/google`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            access_token: tokenResponse.access_token,
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.erro || "Falha ao autenticar com Google.");
        }

        localStorage.setItem("hydrosystem_token", data.token);
        localStorage.setItem("hydrosystem_user", JSON.stringify(data.usuario));
        onLoginSuccess(data.usuario);
      } catch (err) {
        setErro(err.message);
      } finally {
        setCarregando(false);
      }
    },
    onError: () => {
      setErro("Não foi possível concluir o login com o Google.");
    },
  });

  function loginComGithub() {
    if (!GITHUB_CLIENT_ID) {
      setErro("Configure VITE_GITHUB_CLIENT_ID no arquivo .env do frontend.");
      return;
    }

    const redirectUri = encodeURIComponent(window.location.origin);
    const scope = encodeURIComponent("read:user user:email");
    window.location.href = `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&redirect_uri=${redirectUri}&scope=${scope}`;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErro("");
    setSucesso("");

    if (modo === "register" || modo === "reset") {
      if (senha.length < 6) {
        setErro("A senha deve ter pelo menos 6 caracteres.");
        return;
      }
      if (senha !== confirmarSenha) {
        setErro("As senhas não coincidem.");
        return;
      }
    }

    if (modo === "login") {
      solicitarPermissaoNotificacao();
    }

    setCarregando(true);

    try {
      if (modo === "forgot") {
        const response = await fetch(`${API_URL}/api/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.erro || "Erro ao solicitar recuperação.");
        }

        setSucesso(data.mensagem);
        setCodigo("");
        setTempoRestante(600);
        setModo("reset");
        return;
      }

      if (modo === "reset") {
        const response = await fetch(`${API_URL}/api/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, codigo, nova_senha: senha }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.erro || "Erro ao redefinir senha.");
        }

        setSucesso(data.mensagem);
        setModo("login");
        setSenha("");
        setConfirmarSenha("");
        setCodigo("");
        setTempoRestante(0);
        return;
      }

      const endpoint = modo === "register" ? "/api/register" : "/api/login";
      const payload =
        modo === "register" ? { nome, email, senha } : { email, senha };

      const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.erro || "Falha na comunicação com o servidor.");
      }

      if (modo === "register") {
        setSucesso("Conta criada com sucesso! Faça login para continuar.");
        setModo("login");
        setSenha("");
        setConfirmarSenha("");
      } else {
        localStorage.setItem("hydrosystem_token", data.token);
        localStorage.setItem("hydrosystem_user", JSON.stringify(data.usuario));
        onLoginSuccess(data.usuario);
      }
    } catch (err) {
      setErro(err.message);
    } finally {
      setCarregando(false);
    }
  }

  const titulos = {
    login: {
      h1: "Acessar Painel",
      p: "Entre com suas credenciais para monitorar o sistema",
      btn: "Entrar",
    },
    register: {
      h1: "Criar Conta",
      p: "Cadastre-se para gerenciar seu reservatório",
      btn: "Cadastrar",
    },
    forgot: {
      h1: "Recuperar Senha",
      p: "Informe seu e-mail cadastrado para receber o código de verificação",
      btn: "Enviar código",
    },
    reset: {
      h1: "Redefinir Senha",
      p: "Digite o código enviado ao seu e-mail e escolha sua nova senha",
      btn: "Salvar nova senha",
    },
  };

  const minutos = String(Math.floor(tempoRestante / 60)).padStart(2, "0");
  const segundos = String(tempoRestante % 60).padStart(2, "0");
  const isContrast = temaAtual === "contrast";

  return (
    <div className="auth-container">
      <div className="auth-card">
        <button
          type="button"
          className={`auth-contrast-btn ${isContrast ? "is-active" : ""}`}
          onClick={alternarAltoContraste}
          aria-label={
            isContrast
              ? "Desativar alto contraste"
              : "Ativar alto contraste"
          }
          title={
            isContrast
              ? "Desativar alto contraste"
              : "Alternar para alto contraste"
          }
          aria-pressed={isContrast}
        >
          <Contrast size={18} />
        </button>

        <div className="auth-header">
          <div className="auth-logo">
            <Droplets size={28} className="header-icon" />
            <span>
              HIDRO<span className="header-accent">MONITOR</span>
            </span>
          </div>
          <h1>{titulos[modo].h1}</h1>
          <p>{titulos[modo].p}</p>
        </div>

        {erro && <div className="auth-alert auth-error">{erro}</div>}
        {sucesso && <div className="auth-alert auth-success">{sucesso}</div>}

        <form onSubmit={handleSubmit} className="auth-form">
          {modo === "register" && (
            <div className="form-group">
              <label htmlFor="nome">Nome completo</label>
              <input
                id="nome"
                type="text"
                placeholder="Ex: Samuel Bernardo"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                required
              />
            </div>
          )}

          <div className="form-group">
            <label htmlFor="email">E-mail</label>
            <input
              id="email"
              type="email"
              placeholder="seuemail@exemplo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={modo === "reset"}
              required
            />
          </div>

          {modo === "reset" && (
            <div className="form-group">
              <div className="label-row">
                <label htmlFor="codigo">Código de verificação (6 dígitos)</label>
                <span
                  style={{
                    fontSize: "0.8rem",
                    fontFamily: "monospace",
                    color:
                      tempoRestante > 60
                        ? "var(--accent-primary, #00f5d4)"
                        : "#ff4d6d",
                  }}
                >
                  {tempoRestante > 0
                    ? `Expira em ${minutos}:${segundos}`
                    : "Código expirado"}
                </span>
              </div>
              <input
                id="codigo"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                disabled={tempoRestante === 0}
                required
              />
              {tempoRestante === 0 && (
                <button
                  type="button"
                  className="forgot-link"
                  style={{ marginTop: "6px", textAlign: "left" }}
                  onClick={() => irParaModo("forgot")}
                >
                  Solicitar novo código
                </button>
              )}
            </div>
          )}

          {(modo === "login" || modo === "register" || modo === "reset") && (
            <div className="form-group">
              <label htmlFor="senha">
                {modo === "reset" ? "Nova senha" : "Senha"}
              </label>
              <input
                id="senha"
                type="password"
                placeholder="••••••••"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                disabled={modo === "reset" && tempoRestante === 0}
                required
              />
            </div>
          )}

          {(modo === "register" || modo === "reset") && (
            <div className="form-group">
              <label htmlFor="confirmarSenha">Confirmar senha</label>
              <input
                id="confirmarSenha"
                type="password"
                placeholder="••••••••"
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(e.target.value)}
                disabled={modo === "reset" && tempoRestante === 0}
                required
              />
            </div>
          )}

          <button
            type="submit"
            className="auth-btn"
            disabled={carregando || (modo === "reset" && tempoRestante === 0)}
          >
            {carregando ? "Processando..." : titulos[modo].btn}
          </button>

          {modo === "login" && (
            <button
              type="button"
              className="forgot-link forgot-below-btn"
              onClick={() => irParaModo("forgot")}
            >
              Esqueci minha senha
            </button>
          )}
        </form>

        {(modo === "login" || modo === "register") && (
          <>
            <div className="auth-divider">
              <span>ou</span>
            </div>

            <div className="social-auth-group">
              <button
                type="button"
                className="btn-social btn-social--google"
                onClick={() => {
                  solicitarPermissaoNotificacao();
                  loginComGoogle();
                }}
                disabled={carregando}
              >
                <svg
                  className="social-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden="true"
                >
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.78-.07-1.53-.2-2.25H12v4.51h6.47c-.28 1.5-1.13 2.77-2.4 3.62v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.89z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.11C3.25 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.28c-.24-.72-.38-1.49-.38-2.28s.14-1.56.38-2.28V6.61H1.27C.46 8.22 0 10.05 0 12s.46 3.78 1.27 5.39l4.01-3.11z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.7 1.27 6.61l4.01 3.11c.95-2.84 3.6-4.95 6.72-4.95z"
                  />
                </svg>
                <span>Continuar com Google</span>
              </button>

              <button
                type="button"
                className="btn-social"
                onClick={loginComGithub}
                disabled={carregando}
              >
                <svg
                  className="social-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
                </svg>
                <span>Continuar com GitHub</span>
              </button>
            </div>
          </>
        )}

        <div className="auth-footer">
          {modo === "login" && (
            <>
              <span>Ainda não tem conta?</span>
              <button
                type="button"
                onClick={() => irParaModo("register")}
                className="auth-link"
              >
                Criar conta
              </button>
            </>
          )}

          {modo === "register" && (
            <>
              <span>Já possui cadastro?</span>
              <button
                type="button"
                onClick={() => irParaModo("login")}
                className="auth-link"
              >
                Fazer login
              </button>
            </>
          )}

          {(modo === "forgot" || modo === "reset") && (
            <>
              <span>Lembrou a senha?</span>
              <button
                type="button"
                onClick={() => irParaModo("login")}
                className="auth-link"
              >
                Voltar ao login
              </button>
            </>
          )}
        </div>

        <div className="auth-legal-footer">
          <button
            type="button"
            className="auth-legal-link"
            onClick={() => setModalLegal("privacidade")}
          >
            Política de Privacidade
          </button>
          <span className="auth-legal-sep" aria-hidden="true">
            •
          </span>
          <button
            type="button"
            className="auth-legal-link"
            onClick={() => setModalLegal("termos")}
          >
            Termos de Uso
          </button>
        </div>
      </div>

      {modalLegal && (
        <div
          className="auth-modal-backdrop"
          onClick={() => setModalLegal(null)}
        >
          <div
            className="auth-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="auth-modal-header">
              <h2>
                {modalLegal === "privacidade"
                  ? "Política de Privacidade"
                  : "Termos de Uso"}
              </h2>
              <button
                type="button"
                className="auth-modal-close"
                onClick={() => setModalLegal(null)}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="auth-modal-body">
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