import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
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
  const triggerRef = useRef(null);
  const dropdownRef = useRef(null);
  const lockedZoomRef = useRef(zoom);
  const lockedRectRef = useRef(null);

  useEffect(() => {
    const handleResize = () => {
      setScreenWidth(window.innerWidth);
      lockedRectRef.current = null;
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Posiciona o popup fora do fluxo do menu lateral (via portal) e mantém travado durante o zoom
  useLayoutEffect(() => {
    document.documentElement.style.zoom = `${zoom}%`;
    localStorage.setItem("hydrosaver-zoom", String(zoom));

    const triggerEl = triggerRef.current;
    const dropEl = dropdownRef.current;
    if (!open || !triggerEl || !dropEl) {
      lockedZoomRef.current = zoom;
      lockedRectRef.current = null;
      return;
    }

    const factor = zoom / 100;

    if (!lockedRectRef.current) {
      const tRect = triggerEl.getBoundingClientRect();
      const desiredWidth = align === "left" ? Math.max(tRect.width, 310) : 290;
      const maxCssWidth = (window.innerWidth - 24) / factor;
      const finalWidth = Math.min(desiredWidth, maxCssWidth);

      let cssLeft =
        align === "left"
          ? tRect.left / factor
          : tRect.right / factor - finalWidth;

      const maxLeft = (window.innerWidth - 12) / factor - finalWidth;
      cssLeft = Math.max(12 / factor, Math.min(cssLeft, maxLeft));

      let cssTop = (tRect.bottom + 8) / factor;

      dropEl.style.position = "fixed";
      dropEl.style.width = `${finalWidth}px`;
      dropEl.style.left = `${cssLeft}px`;
      dropEl.style.top = `${cssTop}px`;
      dropEl.style.right = "auto";
      dropEl.style.zIndex = "2500";
      dropEl.style.transformOrigin = "top left";
      dropEl.style.transform = "";

      const dRect = dropEl.getBoundingClientRect();
      if (dRect.bottom > window.innerHeight - 12) {
        const overflowY = (dRect.bottom - (window.innerHeight - 12)) / factor;
        cssTop = Math.max(12 / factor, cssTop - overflowY);
        dropEl.style.top = `${cssTop}px`;
      }

      lockedZoomRef.current = zoom;
      lockedRectRef.current = dropEl.getBoundingClientRect();
      return;
    }

    const scaleRatio = lockedZoomRef.current / zoom;
    dropEl.style.transformOrigin = "top left";
    dropEl.style.transform = `scale(${scaleRatio})`;

    const currentRect = dropEl.getBoundingClientRect();
    const dx = (lockedRectRef.current.left - currentRect.left) / factor;
    const dy = (lockedRectRef.current.top - currentRect.top) / factor;

    dropEl.style.transform = `translate(${dx}px, ${dy}px) scale(${scaleRatio})`;
  }, [zoom, open, screenWidth, align]);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (e) => {
      const clicouNoTrigger =
        menuRef.current && menuRef.current.contains(e.target);
      const clicouNoDropdown =
        dropdownRef.current && dropdownRef.current.contains(e.target);
      if (!clicouNoTrigger && !clicouNoDropdown) {
        setOpen(false);
      }
    };

    const handleEsc = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const handleScroll = (e) => {
      if (dropdownRef.current && dropdownRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc, true);
    window.addEventListener("scroll", handleScroll, true);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc, true);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open]);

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

  const cycleMainTheme = () => {
    if (currentTheme === "ocean") {
      setTheme("light");
    } else if (currentTheme === "light") {
      setTheme("dark");
    } else {
      setTheme("ocean");
    }
  };

  const toggleContrast = () => {
    setTheme(isContrast ? "ocean" : "contrast");
  };

  const toggleComfort = () => {
    setTheme(isComfort ? "ocean" : "comfort");
  };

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

  const dropdownContent = open ? (
    <div
      ref={dropdownRef}
      className="theme-menu-dropdown theme-menu-portal"
      role="menu"
    >
      <div className="theme-menu-title">Exibição e Acessibilidade</div>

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
  ) : null;

  return (
    <div className="theme-menu-wrapper" style={wrapperStyle} ref={menuRef}>
      <div className="theme-dropdown-anchor" style={anchorStyle}>
        <button
          ref={triggerRef}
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
      </div>

      {typeof document !== "undefined" && dropdownContent
        ? createPortal(dropdownContent, document.body)
        : null}
    </div>
  );
}

export default ThemeMenu;