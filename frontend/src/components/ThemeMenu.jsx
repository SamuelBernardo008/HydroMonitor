import { useState, useEffect, useRef } from "react";
import {
  ZoomOut,
  ZoomIn,
  Palette,
  ChevronDown,
  ChevronUp,
  Droplets,
  Sun,
  Moon,
  Contrast,
  Leaf,
} from "lucide-react";

export function ThemeMenu({ theme, setTheme }) {
  const [open, setOpen] = useState(false);
  const [screenWidth, setScreenWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const [zoom, setZoom] = useState(() => {
    const saved = Number(localStorage.getItem("hydrosaver-zoom"));
    return saved >= 80 && saved <= 130 ? saved : 100;
  });

  const menuRef = useRef(null);

  useEffect(() => {
    const handleResize = () => setScreenWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    document.documentElement.style.zoom = `${zoom}%`;
    localStorage.setItem("hydrosaver-zoom", String(zoom));
  }, [zoom]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, []);

  const handleZoomOut = () => setZoom((prev) => Math.max(80, prev - 10));
  const handleZoomIn = () => setZoom((prev) => Math.min(130, prev + 10));

  const currentTheme = theme || "ocean";
  const isBaseTheme =
    currentTheme === "ocean" ||
    currentTheme === "light" ||
    currentTheme === "dark";
  const isContrast = currentTheme === "contrast";
  const isComfort = currentTheme === "comfort";

  // Ciclo no mesmo botão: Azul Oceano (Padrão) -> Modo Claro -> Modo Escuro -> Azul Oceano
  const cycleMainTheme = () => {
    if (currentTheme === "ocean") {
      setTheme("light");
    } else if (currentTheme === "light") {
      setTheme("dark");
    } else {
      setTheme("ocean");
    }
  };

  // Alterna Alto Contraste (volta para o padrão Azul Oceano se desativar)
  const toggleContrast = () => {
    setTheme(isContrast ? "ocean" : "contrast");
  };

  // Alterna Modo Conforto (volta para o padrão Azul Oceano se desativar)
  const toggleComfort = () => {
    setTheme(isComfort ? "ocean" : "comfort");
  };

  // Textos e ícones dinâmicos para o botão cíclico
  let MainIcon = Sun;
  let mainLabel = "Mudar para Modo Claro";
  let mainDesc = "Atual: Azul Oceano (Padrão)";

  if (currentTheme === "light") {
    MainIcon = Moon;
    mainLabel = "Mudar para Modo Escuro";
    mainDesc = "Atual: Modo Claro";
  } else if (currentTheme === "dark") {
    MainIcon = Droplets;
    mainLabel = "Voltar para Azul Oceano";
    mainDesc = "Atual: Modo Escuro";
  } else {
    MainIcon = Droplets;
    mainLabel = "Alternar Tema Principal";
    mainDesc = "Ciclo: Oceano → Claro → Escuro";
  }

  const isTablet = screenWidth <= 900;
  const isMobile = screenWidth <= 640;

  const wrapperStyle = {
    position: "relative",
    zIndex: 1000,
    display: "flex",
    alignItems: "center",
    gap: isMobile ? "5px" : "8px",
  };

  const triggerStyle = isTablet
    ? {
        padding: isMobile ? "6px 9px" : "7px 12px",
        fontSize: isMobile ? "0.78rem" : "0.82rem",
        gap: "5px",
      }
    : {};

  const dropdownStyle = {
    position: "absolute",
    top: "calc(100% + 10px)",
    left: 0,
    right: "auto",
    width: "285px",
    maxWidth: "calc(100vw - 24px)",
    zIndex: 1001,
  };

  return (
    <div className="theme-menu-wrapper" style={wrapperStyle} ref={menuRef}>
      {/* Botão -Zoom */}
      <button
        type="button"
        className="theme-menu-trigger zoom-btn"
        style={triggerStyle}
        onClick={handleZoomOut}
        disabled={zoom <= 80}
        title={`Diminuir zoom (Atual: ${zoom}%)`}
        aria-label="Diminuir zoom"
      >
        <ZoomOut size={16} />
        {!isMobile && <span>Zoom</span>}
      </button>

      {/* Botão +Zoom */}
      <button
        type="button"
        className="theme-menu-trigger zoom-btn"
        style={triggerStyle}
        onClick={handleZoomIn}
        disabled={zoom >= 130}
        title={`Aumentar zoom (Atual: ${zoom}%)`}
        aria-label="Aumentar zoom"
      >
        <ZoomIn size={16} />
        {!isMobile && <span>Zoom</span>}
      </button>

      {/* Menu Suspenso de Aparência */}
      <div className="theme-dropdown-anchor" style={{ position: "relative" }}>
        <button
          type="button"
          className="theme-menu-trigger"
          style={triggerStyle}
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-label="Abrir menu de aparência e acessibilidade"
        >
          <Palette size={17} />
          <span>Aparência</span>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>

        {open && (
          <div className="theme-menu-dropdown" style={dropdownStyle} role="menu">
            <div className="theme-menu-title">Exibição e Acessibilidade</div>

            {/* Botão 1 (Cíclico): Azul Oceano (Padrão) -> Modo Claro -> Modo Escuro */}
            <button
              type="button"
              role="menuitem"
              className={`theme-option-btn ${isBaseTheme ? "active" : ""}`}
              onClick={cycleMainTheme}
            >
              <div className="theme-option-info">
                <span className="theme-option-label">
                  <MainIcon size={16} /> {mainLabel}
                </span>
                <span className="theme-option-desc">{mainDesc}</span>
              </div>
              {isBaseTheme && <span className="theme-badge-active">Ativo</span>}
            </button>

            {/* Botão 2 (Separado): Alto Contraste */}
            <button
              type="button"
              role="menuitem"
              className={`theme-option-btn ${isContrast ? "active" : ""}`}
              onClick={toggleContrast}
            >
              <div className="theme-option-info">
                <span className="theme-option-label">
                  <Contrast size={16} /> Alto Contraste
                </span>
                <span className="theme-option-desc">
                  Fundo preto, bordas nítidas e leitura máxima
                </span>
              </div>
              {isContrast && <span className="theme-badge-active">Ativo</span>}
            </button>

            {/* Botão 3 (Separado): Modo Conforto */}
            <button
              type="button"
              role="menuitem"
              className={`theme-option-btn ${isComfort ? "active" : ""}`}
              onClick={toggleComfort}
            >
              <div className="theme-option-info">
                <span className="theme-option-label">
                  <Leaf size={16} /> Modo Conforto
                </span>
                <span className="theme-option-desc">
                  Cores quentes suaves para descanso ocular
                </span>
              </div>
              {isComfort && <span className="theme-badge-active">Ativo</span>}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default ThemeMenu;