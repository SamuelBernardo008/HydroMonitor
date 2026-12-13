import { useState, useCallback } from "react";
import SplashScreen from "./components/SplashScreen";
import Auth from "./pages/Auth";
import Dashboard from "./pages/Dashboard";

const SPLASH_STORAGE_KEY = "hm_splash_visto";

export default function App() {
  // Recupera a sessão salva imediatamente para evitar piscar a tela de login ao atualizar
  const [usuario, setUsuario] = useState(() => {
    try {
      const token = localStorage.getItem("hydrosystem_token");
      const savedUser = localStorage.getItem("hydrosystem_user");
      return token && savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });

  // Exibe a splash screen apenas na primeira entrada da sessão
  const [mostrandoSplash, setMostrandoSplash] = useState(() => {
    try {
      return sessionStorage.getItem(SPLASH_STORAGE_KEY) !== "1";
    } catch {
      return true;
    }
  });

  const handleFinishSplash = useCallback(() => {
    try {
      sessionStorage.setItem(SPLASH_STORAGE_KEY, "1");
    } catch {
      // Ignora bloqueio de storage em modo privado restrito
    }
    setMostrandoSplash(false);
  }, []);

  const handleAtualizarUsuario = useCallback((dadosAtualizados) => {
    if (!dadosAtualizados) return;
    setUsuario((prev) => {
      const proximo = prev ? { ...prev, ...dadosAtualizados } : dadosAtualizados;
      try {
        localStorage.setItem("hydrosystem_user", JSON.stringify(proximo));
      } catch {
        // Ignora bloqueio de storage em modo privado restrito
      }
      return proximo;
    });
  }, []);

  // Limpa a sessão e volta para a tela de login
  function handleLogout() {
    localStorage.removeItem("hydrosystem_token");
    localStorage.removeItem("hydrosystem_user");
    setUsuario(null);
  }

  // Tela inicial com degradê e logo HydroMonitor apenas na primeira abertura
  if (mostrandoSplash) {
    return (
      <SplashScreen
        duracaoMs={3500}
        onFinish={handleFinishSplash}
      />
    );
  }

  // Bloqueia o acesso ao painel se não estiver logado (RF10)
  if (!usuario) {
    return <Auth onLoginSuccess={(userData) => setUsuario(userData)} />;
  }

  // key={usuario.id} garante que o Dashboard reinicie o estado ao trocar de conta
  return (
    <Dashboard
      key={usuario.id}
      usuario={usuario}
      onLogout={handleLogout}
      onAtualizarUsuario={handleAtualizarUsuario}
    />
  );
}