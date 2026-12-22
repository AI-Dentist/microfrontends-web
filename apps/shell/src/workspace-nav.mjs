export const groups = [
  { label: 'Resumen', links: [
    { label: 'Resumen', path: '/erp/dashboard', icon: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' },
    { label: 'Indicadores', path: '/erp/kpis', icon: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2' },
  ] },
  { label: 'Finanzas', links: [{ label: 'Cobros', path: '/erp/billing', icon: 'M3 7h18v12H3z M3 10h18 M7 15h4' }] },
  { label: 'Pacientes y catálogos', links: [
    { label: 'Pacientes', path: '/erp/catalogs/patients', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 8 0 0 1 16 0' },
    { label: 'Médicos y consultorios', path: '/erp/catalogs/doctors', icon: 'M6 3v6a4 4 0 0 0 8 0V3 M4 3h4 M12 3h4 M10 13v3a4 4 0 0 0 8 0v-1 M18 11a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' },
    { label: 'Aranceles', path: '/erp/catalogs/services', icon: 'M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h4' },
    { label: 'Empresa y seguridad', path: '/erp/catalogs/company', icon: 'M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6z M9 12l2 2 4-4' },
  ] },
  { label: 'Operaciones', links: [
    { label: 'Agenda', path: '/operations/citas', icon: 'M4 6h16v15H4z M8 3v6 M16 3v6 M4 10h16 M8 14h3' },
    { label: 'Horarios', path: '/operations/horarios', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2' },
    { label: 'Inventario', path: '/operations/stock', icon: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10' },
  ] },
  { label: 'Clínica', links: [
    { label: 'Consultas', path: '/clinical/consultas', icon: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z' },
    { label: 'Historias clínicas', path: '/clinical/consulta', icon: 'M6 3h12v18H6z M9 7h6 M9 11h6 M9 15h4' },
    { label: 'Odontograma', path: '/clinical/odontograma', icon: 'M5 5c2-3 5-1 7 0 2-1 5-3 7 0 2 4-1 6-2 11-1 5-3 6-4 1l-1-3-1 3c-1 5-3 4-4-1C6 11 3 9 5 5z' },
    { label: 'Estudios', path: '/clinical/estudios', icon: 'M5 3h10l4 4v14H5z M15 3v5h4 M8 13h8 M8 17h6' },
  ] },
  { label: 'Inteligencia', links: [
    { label: 'Agente y reportes', path: '/erp/agent-console', icon: 'M4 5h16v12H9l-5 4z M8 9h8 M8 13h5' },
    { label: 'Supervisor de negocio', path: '/erp/supervisor', icon: 'M3 12h4l3-8 4 16 3-8h4' },
  ] },
  { label: 'Sin conexión', links: [{ label: 'Trabajo sin conexión', path: '/offline/erp', icon: 'M3 3l18 18 M8 8a10 10 0 0 1 13 2 M5 12a7 7 0 0 1 7-2 M8 15a4 4 0 0 1 5-1 M12 19h.01' }] },
];

export function activeLink(url) {
  const pathname = url.split(/[?#]/, 1)[0];
  return groups.flatMap(group => group.links)
    .filter(link => pathname === link.path || pathname.startsWith(`${link.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
}
