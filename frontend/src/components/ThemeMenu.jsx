import { useState, useEffect, useLayoutEffect, useRef } from "react";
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
  RotateCcw,
} from "lucide-react";

export function ThemeMenu({ theme, setTheme, align = "right" }) {
  const [open, setOpen] = useState(false);
  const [screenWidth, setScreenWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const [zoom, setZoom] = useState(() => {
    const saved = Number(localStorage.getItem("hydrosaver-zoom"));
    return saved >= 80 && saved <= 130 ? saved : 100;
  });

  const menuRef = useRef(null);
  const dropdownRef = useRef(null);
  const lockedZoomRef = useRef(zoom);
  const lockedRectRef = useRef(null);

  useEffect(() => {
    const handleResize = () => {
      setScreenWidth(window.innerWidth);
      // Reancora o popup se a janela mudar de tamanho enquanto estiver aberto
      lockedRectRef.current = null;
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Aplica o zoom e mantém o popup travado no mesmo tamanho e posição enquanto estiver aberto
  useLayoutEffect(() => {
    document.documentElement.style.zoom = `${zoom}%`;
    localStorage.setItem("hydrosaver-zoom", String(zoom));

    const el = dropdownRef.current;
    if (!open || !el) {
      lockedZoomRef.current = zoom;
      lockedRectRef.current = null;
      return;
    }

    // Momento em que o popup acabou de abrir: salva o zoom e a posição inicial na tela
    if (!lockedRectRef.current) {
      el.style.transformOrigin = "top left";
      el.style.transform = "";
      lockedZoomRef.current = zoom;
      lockedRectRef.current = el.getBoundingClientRect();
      return;
    }

    // Enquanto estiver aberto, compensa a escala e o deslocamento para o botão não fugir do cursor
    const currentFactor = zoom / 100;
    const scaleRatio = lockedZoomRef.current / zoom;

    el.style.transformOrigin = "top left";
    el.style.transform = `scale(${scaleRatio})`;

    const currentRect = el.getBoundingClientRect();
    const dx = (lockedRectRef.current.left - currentRect.left) / currentFactor;
    const dy = (lockedRectRef.current.top - currentRect.top) / currentFactor;

    el.style.transform = `translate(${dx}px, ${dy}px) scale(${scaleRatio})`;
  }, [zoom, open, screenWidth]);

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
  const handleZoomReset = () => setZoom(100);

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
  const isLeft = align === "left";

  const wrapperStyle = {
    position: "relative",
    zIndex: 1000,
    display: "flex",
    alignItems: "center",
    ...(isLeft ? { width: "100%" } : {}),
  };

  const anchorStyle = {
    position: "relative",
    ...(isLeft ? { width: "100%" } : {}),
  };

  const triggerStyle = {
    ...(isTablet
      ? {
          padding: isMobile ? "6px 9px" : "7px 12px",
          fontSize: isMobile ? "0.78rem" : "0.82rem",
          gap: "5px",
        }
      : {}),
    ...(isLeft
      ? {
          width: "100%",
          justifyContent: "space-between",
        }
      : {}),
  };

  const dropdownStyle = {
    position: "absolute",
    top: "calc(100% + 10px)",
    ...(isLeft
      ? {
          left: 0,
          right: "auto",
          width: "100%",
        }
      : {
          right: 0,
          left: "auto",
          width: "290px",
        }),
    maxWidth: "calc(100vw - 24px)",
    zIndex: 1001,
  };

  return (
    <div className="theme-menu-wrapper" style={wrapperStyle} ref={menuRef}>
      <div className="theme-dropdown-anchor" style={anchorStyle}>
        <button
          type="button"
          className="theme-menu-trigger"
          style={triggerStyle}
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-label="Abrir menu de aparência e acessibilidade"
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
            <Palette size={17} />
            <span>Aparência</span>
          </span>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>

        {open && (
          <div
            ref={dropdownRef}
            className="theme-menu-dropdown"
            style={dropdownStyle}
            role="menu"
          >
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

            <div className="theme-menu-divider" />

            {/* Controles de Zoom integrados ao popup */}
            <div className="theme-zoom-header">
              <span className="theme-menu-title" style={{ padding: 0 }}>
                Zoom da Interface
              </span>
              {zoom !== 100 && (
                <button
                  type="button"
                  className="theme-zoom-reset"
                  onClick={handleZoomReset}
                  title="Restaurar zoom para 100%"
                >
                  <RotateCcw size={12} />
                  <span>Resetar</span>
                </button>
              )}
            </div>

            <div className="theme-zoom-controls">
              <button
                type="button"
                className="theme-zoom-step"
                onClick={handleZoomOut}
                disabled={zoom <= 80}
                title="Diminuir zoom"
                aria-label="Diminuir zoom"
              >
                <ZoomOut size={16} />
              </button>

              <button
                type="button"
                className="theme-zoom-value"
                onClick={handleZoomReset}
                title="Clique para restaurar 100%"
              >
                {zoom}%
              </button>

              <button
                type="button"
                className="theme-zoom-step"
                onClick={handleZoomIn}
                disabled={zoom >= 130}
                title="Aumentar zoom"
                aria-label="Aumentar zoom"
              >
                <ZoomIn size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default ThemeMenu;