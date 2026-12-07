import { useState, useEffect, useMemo } from 'react';
import {
  obtenerDirecciones,
  obtenerEmpleados,
  crearDireccion,
  actualizarDireccion,
  eliminarDireccion,
} from '../api/unifiApi';

const FORM_INICIAL = {
  nombre_direccion: '',
  responsables_cedulas: [],
  telefono_aprobacion: '',
  activa: true,
};

const normalizarTexto = (texto) =>
  String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const PanelDirecciones = () => {
  const [direcciones, setDirecciones] = useState([]);
  const [empleados, setEmpleados] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [exito, setExito] = useState('');
  const [editandoId, setEditandoId] = useState(null);
  const [formulario, setFormulario] = useState(FORM_INICIAL);
  const [busquedaResponsable, setBusquedaResponsable] = useState('');
  const [listaAbierta, setListaAbierta] = useState(false);

  const recargarDirecciones = async () => {
    const lista = await obtenerDirecciones();
    setDirecciones(Array.isArray(lista) ? lista : []);
  };

  useEffect(() => {
    let cancelado = false;
    const inicializar = async () => {
      try {
        const [listaDir, listaEmp] = await Promise.all([
          obtenerDirecciones(),
          obtenerEmpleados(),
        ]);
        if (cancelado) return;
        setDirecciones(Array.isArray(listaDir) ? listaDir : []);
        setEmpleados(Array.isArray(listaEmp) ? listaEmp : []);
      } catch (err) {
        if (!cancelado) {
          setError(
            err?.response?.data?.error ||
              'No se pudieron cargar las direcciones/áreas o la lista de empleados.'
          );
        }
      } finally {
        if (!cancelado) {
          setCargando(false);
        }
      }
    };
    inicializar();
    return () => {
      cancelado = true;
    };
  }, []);

  const empleadosPorCedula = useMemo(() => {
    const mapa = new Map();
    for (const emp of empleados) {
      mapa.set(String(emp.cedula), emp);
    }
    return mapa;
  }, [empleados]);

  const empleadosDisponibles = useMemo(() => {
    const seleccionadas = new Set(formulario.responsables_cedulas);
    return empleados.filter((emp) => !seleccionadas.has(String(emp.cedula)));
  }, [empleados, formulario.responsables_cedulas]);

  const empleadosFiltrados = useMemo(() => {
    const termino = normalizarTexto(busquedaResponsable);
    if (!termino) return empleadosDisponibles;
    return empleadosDisponibles.filter((emp) => {
      const nombre = normalizarTexto(emp.nombre_completo);
      const cedula = normalizarTexto(emp.cedula);
      return nombre.includes(termino) || cedula.includes(termino);
    });
  }, [empleadosDisponibles, busquedaResponsable]);

  const manejarCambio = (campo, valor) => {
    setFormulario((prev) => ({ ...prev, [campo]: valor }));
  };

  const agregarResponsable = (cedula) => {
    const cedulaLimpia = String(cedula || '').trim();
    if (!cedulaLimpia) return;
    setFormulario((prev) => {
      if (prev.responsables_cedulas.includes(cedulaLimpia)) return prev;
      return {
        ...prev,
        responsables_cedulas: [...prev.responsables_cedulas, cedulaLimpia],
      };
    });
    setBusquedaResponsable('');
  };

  const quitarResponsable = (cedula) => {
    setFormulario((prev) => ({
      ...prev,
      responsables_cedulas: prev.responsables_cedulas.filter((c) => c !== cedula),
    }));
  };

  const iniciarEdicion = (dir) => {
    setError('');
    setExito('');
    setEditandoId(dir.id_direccion);
    const cedulasResp = Array.isArray(dir.responsables)
      ? dir.responsables.map((r) => String(r.cedula))
      : [];
    setFormulario({
      nombre_direccion: dir.nombre_direccion || '',
      responsables_cedulas: cedulasResp,
      telefono_aprobacion: dir.telefono_aprobacion || '',
      activa: Number(dir.activa) !== 0,
    });
  };

  const cancelarEdicion = () => {
    setEditandoId(null);
    setFormulario(FORM_INICIAL);
  };

  const manejarGuardar = async (evento) => {
    evento.preventDefault();
    setError('');
    setExito('');

    if (!formulario.nombre_direccion.trim()) {
      setError('El nombre de la dirección/área es obligatorio.');
      return;
    }

    if (
      formulario.responsables_cedulas.length === 0 &&
      !formulario.telefono_aprobacion.trim()
    ) {
      setError('Selecciona al menos un responsable/encargado de la lista de empleados.');
      return;
    }

    setGuardando(true);
    try {
      const payload = {
        nombre_direccion: formulario.nombre_direccion.trim(),
        responsables_cedulas: formulario.responsables_cedulas,
        telefono_aprobacion: formulario.telefono_aprobacion.trim(),
        activa: formulario.activa ? 1 : 0,
      };

      if (editandoId) {
        await actualizarDireccion(editandoId, payload);
        setExito('Dirección/área actualizada correctamente.');
      } else {
        await crearDireccion(payload);
        setExito('Dirección/área creada correctamente.');
      }
      setEditandoId(null);
      setFormulario(FORM_INICIAL);
      await recargarDirecciones();
    } catch (err) {
      setError(err?.response?.data?.error || 'No se pudo guardar la dirección/área.');
    } finally {
      setGuardando(false);
    }
  };

  const manejarEliminar = async (dir) => {
    const confirmado = window.confirm(
      `¿Eliminar la dirección "${dir.nombre_direccion}"? Esta acción no borra visitas históricas.`
    );
    if (!confirmado) return;

    setError('');
    setExito('');
    try {
      await eliminarDireccion(dir.id_direccion);
      setExito(`Dirección "${dir.nombre_direccion}" eliminada.`);
      if (editandoId === dir.id_direccion) {
        cancelarEdicion();
      }
      await recargarDirecciones();
    } catch (err) {
      setError(err?.response?.data?.error || 'No se pudo eliminar la dirección/área.');
    }
  };

  return (
    <main className="dashboard-content">
      {error && (
        <div className="error-banner" style={{ marginBottom: '1rem' }}>
          {error}
        </div>
      )}
      {exito && (
        <div className="success-banner" style={{ marginBottom: '1rem' }}>
          {exito}
        </div>
      )}

      <section className="invitacion-card" style={{ marginBottom: '1.5rem' }}>
        <h2 className="stats-title">
          {editandoId ? 'Editar Dirección / Área' : 'Nueva Dirección / Área'}
        </h2>
        <p className="stats-subtitle" style={{ marginBottom: '1rem' }}>
          Las direcciones activas aparecen en el formulario público de visitantes. Todos los
          responsables asignados recibirán las solicitudes de aprobación por WhatsApp y cualquiera
          de ellos podrá autorizar el ingreso.
        </p>

        <form onSubmit={manejarGuardar} className="invitacion-form-grid">
          <div className="filter-group">
            <label htmlFor="dir-nombre">Nombre de la Dirección / Área *</label>
            <input
              id="dir-nombre"
              type="text"
              placeholder="Ej. Dirección Comercial, Operaciones, Gerencia..."
              value={formulario.nombre_direccion}
              onChange={(e) => manejarCambio('nombre_direccion', e.target.value)}
              required
            />
          </div>

          <div className="filter-group">
            <label htmlFor="dir-activa">Estado</label>
            <select
              id="dir-activa"
              value={formulario.activa ? '1' : '0'}
              onChange={(e) => manejarCambio('activa', e.target.value === '1')}
            >
              <option value="1">Activa (visible en formulario)</option>
              <option value="0">Inactiva (oculta)</option>
            </select>
          </div>

          <div className="filter-group invitacion-full">
            <label htmlFor="dir-selector-responsables">
              Responsables / Encargados * (busca por nombre y selecciona 1 o más)
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="dir-selector-responsables"
                type="text"
                autoComplete="off"
                placeholder={
                  empleados.length === 0
                    ? 'No hay empleados cargados (sincroniza desde UniFi primero)'
                    : empleadosDisponibles.length === 0
                      ? 'Todos los empleados ya fueron asignados'
                      : 'Escribe el nombre del empleado para buscar y seleccionar...'
                }
                value={busquedaResponsable}
                onFocus={() => setListaAbierta(true)}
                onBlur={() => setListaAbierta(false)}
                onChange={(e) => {
                  setBusquedaResponsable(e.target.value);
                  setListaAbierta(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setListaAbierta(false);
                  } else if (e.key === 'Enter' && listaAbierta && empleadosFiltrados.length > 0) {
                    e.preventDefault();
                    agregarResponsable(empleadosFiltrados[0].cedula);
                  }
                }}
                disabled={cargando || empleados.length === 0 || empleadosDisponibles.length === 0}
                style={{ width: '100%' }}
              />

              {listaAbierta && empleadosDisponibles.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Empleados disponibles"
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    zIndex: 30,
                    backgroundColor: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    boxShadow: '0 8px 20px rgba(0, 0, 0, 0.12)',
                    maxHeight: '220px',
                    overflowY: 'auto',
                    marginTop: '4px',
                  }}
                >
                  {empleadosFiltrados.length === 0 ? (
                    <div
                      style={{
                        padding: '0.65rem 0.9rem',
                        color: '#64748b',
                        fontSize: '0.9rem',
                      }}
                    >
                      No se encontraron empleados que coincidan con "{busquedaResponsable}".
                    </div>
                  ) : (
                    empleadosFiltrados.map((emp) => (
                      <button
                        key={emp.cedula}
                        type="button"
                        role="option"
                        aria-selected="false"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          agregarResponsable(emp.cedula);
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          width: '100%',
                          textAlign: 'left',
                          padding: '0.6rem 0.9rem',
                          border: 'none',
                          borderBottom: '1px solid #f1f5f9',
                          backgroundColor: '#ffffff',
                          cursor: 'pointer',
                          fontSize: '0.92rem',
                          color: '#1e293b',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#eff6ff';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = '#ffffff';
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>{emp.nombre_completo}</span>
                        <span style={{ color: '#64748b', fontSize: '0.84rem' }}>
                          {emp.telefono || 'Sin teléfono'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {formulario.responsables_cedulas.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  marginTop: '0.6rem',
                }}
              >
                {formulario.responsables_cedulas.map((cedula) => {
                  const emp = empleadosPorCedula.get(String(cedula));
                  const nombre = emp ? emp.nombre_completo : `C.C. ${cedula}`;
                  const telefono = emp?.telefono || '';
                  return (
                    <span
                      key={cedula}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        padding: '0.35rem 0.7rem',
                        borderRadius: '999px',
                        backgroundColor: '#e8f1fb',
                        border: '1px solid #b6d4fe',
                        color: '#084298',
                        fontSize: '0.88rem',
                        fontWeight: 500,
                      }}
                    >
                      <span>
                        {nombre}
                        {telefono ? ` (${telefono})` : ' — sin teléfono'}
                      </span>
                      <button
                        type="button"
                        onClick={() => quitarResponsable(cedula)}
                        aria-label={`Quitar a ${nombre}`}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#084298',
                          fontWeight: 700,
                          fontSize: '1rem',
                          lineHeight: 1,
                          cursor: 'pointer',
                          padding: '0 0.15rem',
                        }}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="filter-group invitacion-full">
            <label htmlFor="dir-telefono">
              WhatsApp adicional del área (opcional)
            </label>
            <input
              id="dir-telefono"
              type="tel"
              placeholder="Solo si deseas agregar una línea extra aparte del WhatsApp de los responsables"
              value={formulario.telefono_aprobacion}
              onChange={(e) => manejarCambio('telefono_aprobacion', e.target.value)}
            />
          </div>

          <div
            className="invitacion-actions invitacion-full"
            style={{ display: 'flex', gap: '0.75rem' }}
          >
            <button type="submit" className="apply-filters-button" disabled={guardando}>
              {guardando
                ? 'Guardando...'
                : editandoId
                  ? 'Guardar Cambios'
                  : '+ Agregar Dirección'}
            </button>
            {editandoId && (
              <button
                type="button"
                className="clear-filters-button"
                onClick={cancelarEdicion}
              >
                Cancelar edición
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="invitacion-card">
        <h2 className="stats-title">Direcciones / Áreas Registradas ({direcciones.length})</h2>
        {cargando ? (
          <p className="stats-subtitle" style={{ marginTop: '0.75rem' }}>
            Cargando direcciones...
          </p>
        ) : direcciones.length === 0 ? (
          <p className="stats-subtitle" style={{ marginTop: '0.75rem' }}>
            Aún no hay direcciones creadas. Agrega la primera arriba para habilitar la selección por
            dirección en el formulario de visitantes.
          </p>
        ) : (
          <div className="table-container" style={{ marginTop: '1rem' }}>
            <table className="visits-table">
              <thead>
                <tr>
                  <th>Dirección / Área</th>
                  <th>Responsables / Encargados</th>
                  <th>WhatsApp de Aprobación</th>
                  <th>Estado</th>
                  <th style={{ textAlign: 'center' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {direcciones.map((dir) => {
                  const listaResp = Array.isArray(dir.responsables) ? dir.responsables : [];
                  const telefonosResp = listaResp
                    .map((r) => r.telefono)
                    .filter((t) => Boolean(t && String(t).trim()));
                  const todosTelefonos = Array.from(
                    new Set([
                      ...telefonosResp,
                      ...(dir.telefono_aprobacion ? [dir.telefono_aprobacion] : []),
                    ])
                  );

                  return (
                    <tr key={dir.id_direccion}>
                      <td>
                        <strong>{dir.nombre_direccion}</strong>
                      </td>
                      <td>
                        {listaResp.length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                            {listaResp.map((r) => (
                              <span
                                key={r.cedula}
                                style={{
                                  padding: '0.18rem 0.55rem',
                                  borderRadius: '999px',
                                  backgroundColor: '#f1f5f9',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '0.84rem',
                                }}
                              >
                                {r.nombre_completo}
                              </span>
                            ))}
                          </div>
                        ) : (
                          dir.responsable_nombre || '—'
                        )}
                      </td>
                      <td>
                        {todosTelefonos.length > 0
                          ? todosTelefonos.join(', ')
                          : 'Sin teléfono (usa respaldo)'}
                      </td>
                      <td>
                        <span
                          className={
                            Number(dir.activa) !== 0
                              ? 'badge-en-edificio'
                              : 'badge-qr-expirado'
                          }
                        >
                          {Number(dir.activa) !== 0 ? 'Activa' : 'Inactiva'}
                        </span>
                      </td>
                      <td
                        style={{
                          textAlign: 'center',
                          display: 'flex',
                          gap: '0.5rem',
                          justifyContent: 'center',
                        }}
                      >
                        <button
                          type="button"
                          className="clear-filters-button"
                          onClick={() => iniciarEdicion(dir)}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="logout-button"
                          onClick={() => manejarEliminar(dir)}
                        >
                          Eliminar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
};

export default PanelDirecciones;
