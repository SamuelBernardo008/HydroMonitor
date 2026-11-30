import { useState, useEffect, useRef } from "react";
import { Droplets } from "lucide-react";
import { useGoogleLogin } from "@react-oauth/google";
import "./Auth.css";
import "../themes.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const GITHUB_CLIENT_ID = import.meta.env.VITE_GITHUB_CLIENT_ID || "";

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
  const githubCodeProcessado = useRef(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem("hydrosaver-theme") || "dark";
    document.documentElement.setAttribute("data-theme", savedTheme);
  }, []);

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

  return (
    <div className="auth-container">
      <div className="auth-card">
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
                className="btn-social"
                onClick={() => loginComGoogle()}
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
                    fill="#EA4335"
                    d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.5 12.3c0-.8-.1-1.7-.2-2.5H12v4.8h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.3 14.8c-.2-.7-.4-1.5-.4-2.3s.2-1.6.4-2.3L1.6 7.4C.6 9.4 0 11.6 0 14s.6 4.6 1.6 6.6l3.7-2.8z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"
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
      </div>
    </div>
  );
}