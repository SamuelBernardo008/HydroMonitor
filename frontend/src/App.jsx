import { useState, useEffect } from "react";
import SplashScreen from "./components/SplashScreen";
import Auth from "./pages/Auth";
import Dashboard from "./pages/Dashboard";

export default function App() {
  const [usuario, setUsuario] = useState(null);
  const [mostrandoSplash, setMostrandoSplash] = useState(() => {
    // Se já existir sessão salva, pula a splash e vai direto pro Dashboard
    const token = localStorage.getItem("hydrosystem_token");
    const savedUser = localStorage.getItem("hydrosystem_user");
    return !(token && savedUser);
  });

  // Recupera a sessão salva caso o usuário recarregue a página
  useEffect(() => {
    const token = localStorage.getItem("hydrosystem_token");
    const savedUser = localStorage.getItem("hydrosystem_user");

    if (token && savedUser) {
      setUsuario(JSON.parse(savedUser));
    }
  }, []);

  // Limpa a sessão e volta para a tela de login
  function handleLogout() {
    localStorage.removeItem("hydrosystem_token");
    localStorage.removeItem("hydrosystem_user");
    setUsuario(null);
  }

  // Tela inicial com degradê e logo HydroMonitor antes do login
  if (mostrandoSplash && !usuario) {
    return (
      <SplashScreen
        duracaoMs={3500}
        onFinish={() => setMostrandoSplash(false)}
      />
    );
  }

  // Bloqueia o acesso ao painel se não estiver logado (RF10)
  if (!usuario) {
    return <Auth onLoginSuccess={(userData) => setUsuario(userData)} />;
  }

  // Libera o painel principal passando os dados do usuário e a função de sair
  return <Dashboard usuario={usuario} onLogout={handleLogout} />;
}