export function Navigation({ activeTab, onSelectTab }) {
  return (
    <nav className="nav-tabs" aria-label="Navegación del módulo">
      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'consulta' ? 'active' : ''}`}
        aria-current={activeTab === 'consulta' ? 'page' : undefined}
        onClick={() => onSelectTab('consulta')}
      >
        Consultar expediente
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'crear' ? 'active' : ''}`}
        aria-current={activeTab === 'crear' ? 'page' : undefined}
        onClick={() => onSelectTab('crear')}
      >
        Nueva historia clínica
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'actualizar' ? 'active' : ''}`}
        aria-current={activeTab === 'actualizar' ? 'page' : undefined}
        onClick={() => onSelectTab('actualizar')}
      >
        Actualizar antecedentes
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'conectividad' ? 'active' : ''}`}
        aria-current={activeTab === 'conectividad' ? 'page' : undefined}
        onClick={() => onSelectTab('conectividad')}
      >
        Conectividad
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'gestion' ? 'active' : ''}`}
        aria-current={activeTab === 'gestion' ? 'page' : undefined}
        onClick={() => onSelectTab('gestion')}
      >
        Gestión clínica
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'consultas' || activeTab === 'detalle-consulta' ? 'active' : ''}`}
        aria-current={activeTab === 'consultas' || activeTab === 'detalle-consulta' ? 'page' : undefined}
        onClick={() => onSelectTab('consultas')}
      >
        Consultas odontológicas
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'abrir-consulta' ? 'active' : ''}`}
        aria-current={activeTab === 'abrir-consulta' ? 'page' : undefined}
        onClick={() => onSelectTab('abrir-consulta')}
      >
        Abrir consulta
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'atencion-consulta' ? 'active' : ''}`}
        aria-current={activeTab === 'atencion-consulta' ? 'page' : undefined}
        onClick={() => onSelectTab('atencion-consulta')}
      >
        Atención en sillón
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'odontograma' ? 'active' : ''}`}
        aria-current={activeTab === 'odontograma' ? 'page' : undefined}
        onClick={() => onSelectTab('odontograma')}
      >
        Odontograma
      </button>

      <button
        type="button"
        className={`nav-tab-btn ${activeTab === 'estudios' ? 'active' : ''}`}
        aria-current={activeTab === 'estudios' ? 'page' : undefined}
        onClick={() => onSelectTab('estudios')}
      >
        Estudios e imagenología
      </button>
    </nav>
  );
}
