import { useState } from 'react';
import { tabFromContext, navigateTab } from './remote-session.js';
import { DevAuthProvider } from './context/DevAuthContext.jsx';
import { Header } from './components/layout/Header.jsx';
import { Navigation } from './components/layout/Navigation.jsx';
import { Footer } from './components/layout/Footer.jsx';
import { ConsultaHistoriaPage } from './pages/ConsultaHistoriaPage.jsx';
import { CrearHistoriaPage } from './pages/CrearHistoriaPage.jsx';
import { ActualizarAntecedentesPage } from './pages/ActualizarAntecedentesPage.jsx';
import { ConectividadPage } from './pages/ConectividadPage.jsx';
import { GestionClinicaPage } from './pages/GestionClinicaPage.jsx';
import { ListadoConsultasPage } from './pages/ListadoConsultasPage.jsx';
import { DetalleConsultaPage } from './pages/DetalleConsultaPage.jsx';
import { AbrirConsultaPage } from './pages/AbrirConsultaPage.jsx';
import { AtencionConsultaPage } from './pages/AtencionConsultaPage.jsx';
import { OdontogramaPage } from './pages/OdontogramaPage.jsx';
import { EstudiosPage } from './pages/EstudiosPage.jsx';

import './styles/theme.css';
import './styles/components.css';
import './styles/workspace.css';

export function AppContent({ remoteContext }) {
  const [localTab, setLocalTab] = useState('consulta');
  const activeTab = remoteContext ? tabFromContext(remoteContext) : localTab;
  const selectTab = (tab) => {
    if (remoteContext) navigateTab(remoteContext, tab);
    else setLocalTab(tab);
  };
  const setActiveTab = selectTab;
  const [historiaAEditarId, setHistoriaAEditarId] = useState('');
  const [historiaGestionId, setHistoriaGestionId] = useState('');
  const [gestionSubtab, setGestionSubtab] = useState('alergias');

  // Estados de navegación para Consultas Odontológicas
  const [consultasHistoriaId, setConsultasHistoriaId] = useState('');
  const [abrirHistoriaId, setAbrirHistoriaId] = useState('');
  const [abrirPacienteId, setAbrirPacienteId] = useState('');
  const [detalleConsultaId, setDetalleConsultaId] = useState('');
  const [atencionConsultaId, setAtencionConsultaId] = useState('');
  const [odontogramaHistoriaId, setOdontogramaHistoriaId] = useState('');

  // Estados de navegación para Estudios e Imagenología
  const [estudiosSubtab, setEstudiosSubtab] = useState('tipos');
  const [estudiosHistoriaId, setEstudiosHistoriaId] = useState('');
  const [estudiosConsultaId, setEstudiosConsultaId] = useState('');

  const handleEditarAntecedentes = (id) => {
    setHistoriaAEditarId(id);
    selectTab('actualizar');
  };

  const handleVerHistoriaCreada = (id) => {
    setHistoriaAEditarId(id);
    selectTab('consulta');
  };

  const handleGestionarClinica = (id, subtab = 'alergias') => {
    setHistoriaGestionId(id);
    setGestionSubtab(subtab);
    setActiveTab('gestion');
  };

  const handleVerConsultasDeHistoria = (hId) => {
    setConsultasHistoriaId(hId);
    setActiveTab('consultas');
  };

  const handleVerOdontogramaDeHistoria = (hId) => {
    setOdontogramaHistoriaId(hId);
    setActiveTab('odontograma');
  };

  const handleVerEstudiosDeHistoria = (hId) => {
    setEstudiosHistoriaId(hId);
    setEstudiosSubtab('historial');
    setActiveTab('estudios');
  };

  const handleSolicitarEstudio = (consId, hId = '') => {
    setEstudiosConsultaId(consId);
    if (hId) setEstudiosHistoriaId(hId);
    setEstudiosSubtab('solicitar');
    setActiveTab('estudios');
  };

  const handleAbrirConsulta = (hId = '', pacId = '') => {
    setAbrirHistoriaId(hId);
    setAbrirPacienteId(pacId);
    setActiveTab('abrir-consulta');
  };

  const handleVerDetalleConsulta = (consId) => {
    setDetalleConsultaId(consId);
    setActiveTab('detalle-consulta');
  };

  const handleEditarAtencion = (consId) => {
    setAtencionConsultaId(consId);
    setActiveTab('atencion-consulta');
  };

  const handleConsultaCreada = (consId, hId) => {
    setDetalleConsultaId(consId);
    if (hId) setConsultasHistoriaId(hId);
    setActiveTab('detalle-consulta');
  };

  return (
    <div className={`app-container ws-clinical${remoteContext ? ' hosted' : ''}`}>
      {!remoteContext && <Header />}
      <main className="main-content">
        {remoteContext && (
          <header className="page-heading">
            <h1>Expediente clínico</h1>
            <p>Historias clínicas, consultas, odontograma y estudios de los pacientes.</p>
          </header>
        )}
        <Navigation activeTab={activeTab} onSelectTab={selectTab} />

        {activeTab === 'consulta' && (
          <ConsultaHistoriaPage
            onEditarAntecedentes={handleEditarAntecedentes}
            onGestionarClinica={handleGestionarClinica}
            onVerConsultas={handleVerConsultasDeHistoria}
            onAbrirConsulta={handleAbrirConsulta}
            onVerOdontograma={handleVerOdontogramaDeHistoria}
            onVerEstudios={handleVerEstudiosDeHistoria}
          />
        )}

        {activeTab === 'crear' && (
          <CrearHistoriaPage onVerHistoria={handleVerHistoriaCreada} />
        )}

        {activeTab === 'actualizar' && (
          <ActualizarAntecedentesPage initialHistoriaId={historiaAEditarId} />
        )}

        {activeTab === 'gestion' && (
          <GestionClinicaPage
            key={`${historiaGestionId}-${gestionSubtab}`}
            initialHistoriaId={historiaGestionId}
            initialSubtab={gestionSubtab}
          />
        )}

        {activeTab === 'consultas' && (
          <ListadoConsultasPage
            key={consultasHistoriaId || 'consultas-default'}
            initialHistoriaId={consultasHistoriaId}
            onVerDetalle={handleVerDetalleConsulta}
            onAbrirConsulta={handleAbrirConsulta}
            onEditarAtencion={handleEditarAtencion}
          />
        )}

        {activeTab === 'detalle-consulta' && (
          <DetalleConsultaPage
            key={detalleConsultaId || 'detalle-default'}
            initialConsultaId={detalleConsultaId}
            onVolver={() => setActiveTab('consultas')}
            onVerHistoria={(hId) => {
              setHistoriaAEditarId(hId);
              setActiveTab('consulta');
            }}
            onEditarAtencion={handleEditarAtencion}
            onVerOdontograma={handleVerOdontogramaDeHistoria}
            onVerEstudios={handleVerEstudiosDeHistoria}
            onSolicitarEstudio={handleSolicitarEstudio}
          />
        )}

        {activeTab === 'odontograma' && (
          <OdontogramaPage
            key={odontogramaHistoriaId || 'odontograma-default'}
            initialHistoriaId={odontogramaHistoriaId}
            onVolverAHistoria={(hId) => {
              setHistoriaAEditarId(hId);
              setActiveTab('consulta');
            }}
            onVerConsultas={(hId) => {
              setConsultasHistoriaId(hId);
              setActiveTab('consultas');
            }}
          />
        )}

        {activeTab === 'estudios' && (
          <EstudiosPage
            key={`${estudiosSubtab}-${estudiosHistoriaId}-${estudiosConsultaId}`}
            initialSubtab={estudiosSubtab}
            initialHistoriaId={estudiosHistoriaId}
            initialConsultaId={estudiosConsultaId}
            onVerHistoria={(hId) => {
              setHistoriaAEditarId(hId);
              setActiveTab('consulta');
            }}
            onVerConsulta={(consId) => {
              setDetalleConsultaId(consId);
              setActiveTab('detalle-consulta');
            }}
          />
        )}

        {activeTab === 'atencion-consulta' && (
          <AtencionConsultaPage
            key={atencionConsultaId || 'atencion-default'}
            initialConsultaId={atencionConsultaId}
            onVolver={() => {
              if (atencionConsultaId) {
                setDetalleConsultaId(atencionConsultaId);
                setActiveTab('detalle-consulta');
              } else {
                setActiveTab('consultas');
              }
            }}
            onVerDetalle={(consId) => {
              setDetalleConsultaId(consId);
              setActiveTab('detalle-consulta');
            }}
          />
        )}

        {activeTab === 'abrir-consulta' && (
          <AbrirConsultaPage
            key={`${abrirHistoriaId}-${abrirPacienteId}`}
            initialHistoriaId={abrirHistoriaId}
            initialPacienteId={abrirPacienteId}
            onConsultaCreada={handleConsultaCreada}
            onCancelar={() => setActiveTab('consultas')}
          />
        )}

        {activeTab === 'conectividad' && <ConectividadPage />}
      </main>
      {!remoteContext && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <DevAuthProvider>
      <AppContent />
    </DevAuthProvider>
  );
}