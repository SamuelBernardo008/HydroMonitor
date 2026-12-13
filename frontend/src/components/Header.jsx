import { Droplets, Bell, BellOff, LogOut, MapPin, Menu, LayoutDashboard, ChevronDown, Cpu, Pencil, Camera, Check, X, Trash2, Upload } from "lucide-react";

export default function Header({
  setDrawerAberto,
  setPaginaAtual,
  paginaAtual,
  notificacoesAtivas,
  alternarNotificacoes,
  tituloNotificacao,
  solicitandoNotificacao,
  userMenuRef,
  abrirMenuUsuarioHover,
  fecharMenuUsuarioHover,
  menuUsuarioAberto,
  fecharMenuUsuario,
  setMenuUsuarioAberto,
  nomeCompleto,
  fotoPerfil,
  iniciais,
  primeiroNome,
  fotoInputRef,
  handleSelecionarFoto,
  menuFotoAberto,
  setErroPerfil,
  setEditandoNome,
  setMenuFotoAberto,
  salvandoPerfil,
  editandoNome,
  salvarNovoNome,
  novoNomeInput,
  setNovoNomeInput,
  iniciarEdicaoNome,
  perfilUsuario,
  handleRemoverFoto,
  erroPerfil,
  onLogout,
}) {
  return (
    <header className="main-header">
      <div className="header-left">
        <button
          type="button"
          className="btn-drawer-trigger"
          onClick={() => setDrawerAberto(true)}
          aria-label="Abrir menu lateral"
          title="Dispositivos e aparência"
        >
          <Menu size={20} />
        </button>

        <button
          type="button"
          className="brand"
          onClick={() => setPaginaAtual("dashboard")}
          aria-label="HydroMonitor — ir para o dashboard"
          title="Ir para o dashboard"
        >
          <span className="brand-mark" aria-hidden="true">
            <Droplets size={22} />
          </span>
          <span className="brand-copy">
            <span className="brand-title">
              HYDRO<span className="header-accent">MONITOR</span>
            </span>
            <span className="brand-subtitle">Monitoramento hídrico em tempo real</span>
          </span>
        </button>
      </div>

      <div className="header-right">
        {paginaAtual === "dashboard" ? (
          <button
            type="button"
            className="btn-mapa-sp"
            aria-label="Mapa SP e API Pública"
            title="Mapa SP e API Pública"
            onClick={() => setPaginaAtual("mapa-sp")}
          >
            <MapPin size={15} />
            <span>Mapa SP & API Pública</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn-mapa-sp"
            aria-label="Painel Principal"
            title="Painel Principal"
            onClick={() => setPaginaAtual("dashboard")}
          >
            <LayoutDashboard size={15} />
            <span>Painel Principal</span>
          </button>
        )}

        {/* Controle discreto das notificações do navegador */}
        <button
          type="button"
          className={`btn-notificacoes ${notificacoesAtivas ? "notificacoes-ativas" : ""}`}
          onClick={alternarNotificacoes}
          title={tituloNotificacao}
          aria-label={tituloNotificacao}
          aria-pressed={notificacoesAtivas}
          disabled={solicitandoNotificacao}
        >
          {notificacoesAtivas ? <Bell size={19} /> : <BellOff size={19} />}
        </button>

        {/* Saudação estilo Shopee com menu suspenso ao passar o mouse ou clicar */}
        <div
          ref={userMenuRef}
          className="user-menu-wrapper"
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") abrirMenuUsuarioHover();
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") fecharMenuUsuarioHover();
          }}
        >
          <button
            type="button"
            className={`user-greeting-trigger ${menuUsuarioAberto ? "open" : ""}`}
            onClick={() => {
              if (menuUsuarioAberto) {
                fecharMenuUsuario();
              } else {
                setMenuUsuarioAberto(true);
              }
            }}
            aria-label={`Menu de perfil de ${nomeCompleto}`}
            aria-expanded={menuUsuarioAberto}
            aria-haspopup="menu"
          >
            <span className="user-avatar-circle">
              {fotoPerfil ? (
                <img
                  src={fotoPerfil}
                  alt={nomeCompleto}
                  className="user-avatar-img"
                />
              ) : (
                iniciais
              )}
            </span>
            <span className="user-greeting-text">
              Olá, <strong>{primeiroNome}</strong>
            </span>
            <ChevronDown size={15} className="user-greeting-chevron" />
          </button>

          <input
            ref={fotoInputRef}
            type="file"
            accept="image/*"
            className="user-photo-input-hidden"
            onChange={handleSelecionarFoto}
          />

          {menuUsuarioAberto && (
            <div className="user-dropdown" role="menu">
              <div className="user-dropdown-header">
                <button
                  type="button"
                  className={`user-dropdown-avatar-btn ${menuFotoAberto ? "active" : ""}`}
                  onClick={() => {
                    setErroPerfil("");
                    setEditandoNome(false);
                    setMenuFotoAberto((prev) => !prev);
                  }}
                  disabled={salvandoPerfil}
                  title="Clique para trocar a foto de perfil"
                  aria-label="Trocar foto de perfil"
                >
                  {fotoPerfil ? (
                    <img
                      src={fotoPerfil}
                      alt={nomeCompleto}
                      className="user-avatar-img"
                    />
                  ) : (
                    <span>{iniciais}</span>
                  )}
                  <span className="user-dropdown-avatar-overlay">
                    <Camera size={16} />
                  </span>
                </button>

                <div className="user-dropdown-identity">
                  {editandoNome ? (
                    <form className="user-rename-form" onSubmit={salvarNovoNome}>
                      <input
                        type="text"
                        className="user-rename-input"
                        value={novoNomeInput}
                        onChange={(e) => setNovoNomeInput(e.target.value)}
                        maxLength={80}
                        placeholder="Seu nome"
                        disabled={salvandoPerfil}
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="user-rename-action save"
                        disabled={salvandoPerfil}
                        title="Salvar nome"
                        aria-label="Salvar nome"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        type="button"
                        className="user-rename-action cancel"
                        disabled={salvandoPerfil}
                        onClick={() => {
                          setEditandoNome(false);
                          setErroPerfil("");
                        }}
                        title="Cancelar"
                        aria-label="Cancelar edição do nome"
                      >
                        <X size={14} />
                      </button>
                    </form>
                  ) : (
                    <div className="user-dropdown-name-row">
                      <strong>{nomeCompleto}</strong>
                      <button
                        type="button"
                        className="user-rename-btn"
                        onClick={iniciarEdicaoNome}
                        disabled={salvandoPerfil}
                        title="Renomear usuário"
                        aria-label="Renomear usuário"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  )}

                  {perfilUsuario?.email && (
                    <span className="user-dropdown-email">
                      {perfilUsuario.email}
                    </span>
                  )}
                </div>
              </div>

              {menuFotoAberto && (
                <div className="user-photo-actions">
                  <button
                    type="button"
                    className="user-photo-action-btn"
                    disabled={salvandoPerfil}
                    onClick={() => fotoInputRef.current?.click()}
                  >
                    <Upload size={13} />
                    <span>{fotoPerfil ? "Trocar foto" : "Escolher foto"}</span>
                  </button>

                  {fotoPerfil && (
                    <button
                      type="button"
                      className="user-photo-action-btn remove"
                      disabled={salvandoPerfil}
                      onClick={handleRemoverFoto}
                      title="Remover foto atual"
                    >
                      <Trash2 size={13} />
                      <span>Remover</span>
                    </button>
                  )}
                </div>
              )}

              {erroPerfil && (
                <div className="user-profile-feedback" role="alert">
                  {erroPerfil}
                </div>
              )}

              <button
                type="button"
                role="menuitem"
                className="user-dropdown-item"
                onClick={() => {
                  fecharMenuUsuario();
                  setDrawerAberto(true);
                }}
              >
                <Cpu size={15} />
                <span>Meus Dispositivos</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="user-dropdown-item"
                onClick={() => {
                  fecharMenuUsuario();
                  setPaginaAtual((prev) =>
                    prev === "dashboard" ? "mapa-sp" : "dashboard"
                  );
                }}
              >
                {paginaAtual === "dashboard" ? (
                  <>
                    <MapPin size={15} />
                    <span>Mapa SP & API Pública</span>
                  </>
                ) : (
                  <>
                    <LayoutDashboard size={15} />
                    <span>Painel Principal</span>
                  </>
                )}
              </button>

              <div className="user-dropdown-divider" />

              <button
                type="button"
                role="menuitem"
                className="user-dropdown-item danger"
                onClick={() => {
                  fecharMenuUsuario();
                  onLogout();
                }}
              >
                <LogOut size={15} />
                <span>Sair da conta</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
