import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import TarjetaPaseQr from '../components/TarjetaPaseQr';
import './Dashboard.css';
import './RegistroVisitantePublico.css';

const URL_BASE_API = import.meta.env.VITE_UNIFI_API_BASE_URL || 'http://localhost:3006/api';

const OPCIONES_RH = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];

const RegistroVisitantePublico = () => {
  const { token } = useParams();
  const [cargandoToken, setCargandoToken] = useState(true);
  const [errorToken, setErrorToken] = useState('');
  const [infoInvitacion, setInfoInvitacion] = useState(null);

  // Flujo paso a paso: 'bienvenida' -> 'politicas' -> 'formulario' -> ('esperando' | 'qr' | 'rechazado_anfitrion')
  const [pasoActual, setPasoActual] = useState('bienvenida');

  const [formulario, setFormulario] = useState({
    cedula: '',
    nombre_completo: '',
    id_rol: '1',
    telefono: '',
    eps: '',
    arl: '',
    rh: '',
    id_direccion: '',
    persona_contacto: '',
    cedula_anfitrion: '',
    motivo: '',
  });

  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState('');
  const [qrGenerado, setQrGenerado] = useState(null);

  useEffect(() => {
    let cancelado = false;
    const validarToken = async () => {
      setCargandoToken(true);
      setErrorToken('');
      try {
        const resp = await axios.get(
          `${URL_BASE_API}/invitaciones-publicas/${encodeURIComponent(token || '')}`
        );
        if (!cancelado) {
          const data = resp.data || {};
          setInfoInvitacion(data);

          if (data.estado === 'COMPLETADA' && data.qr) {
            setQrGenerado(data.qr);
            return;
          }
          if (data.estado === 'PENDIENTE_APROBACION') {
            setPasoActual('esperando');
            return;
          }
          if (data.estado === 'RECHAZADA') {
            setPasoActual('rechazado_anfitrion');
            return;
          }

          setFormulario((prev) => ({
            ...prev,
            id_rol: String(data.rol_invitado || prev.id_rol || '1'),
            nombre_completo: prev.nombre_completo || data.nombre_sugerido || '',
            telefono: prev.telefono || data.telefono_sugerido || '',
            id_direccion: prev.id_direccion || String(data.id_direccion || ''),
            cedula_anfitrion: prev.cedula_anfitrion || data.cedula_anfitrion || '',
            motivo: prev.motivo || data.motivo || '',
          }));
        }
      } catch (err) {
        if (!cancelado) {
          setErrorToken(
            err?.response?.data?.error ||
              'Este enlace de invitación no es válido, ya fue utilizado o ha expirado.'
          );
        }
      } finally {
        if (!cancelado) setCargandoToken(false);
      }
    };

    validarToken();
    return () => {
      cancelado = true;
    };
  }, [token]);

  // Polling automático mientras espera aprobación del anfitrión
  useEffect(() => {
    if (pasoActual !== 'esperando' || qrGenerado) return undefined;

    let cancelado = false;
    const intervalo = setInterval(async () => {
      try {
        const resp = await axios.get(
          `${URL_BASE_API}/invitaciones-publicas/${encodeURIComponent(token || '')}`
        );
        if (cancelado) return;
        const data = resp.data || {};
        if (data.estado === 'COMPLETADA' && data.qr) {
          setInfoInvitacion((prev) => ({ ...prev, ...data }));
          setQrGenerado(data.qr);
        } else if (data.estado === 'RECHAZADA') {
          setInfoInvitacion((prev) => ({ ...prev, ...data }));
          setPasoActual('rechazado_anfitrion');
        }
      } catch {
        // Ignorar errores transitorios de red durante el polling
      }
    }, 4000);

    return () => {
      cancelado = true;
      clearInterval(intervalo);
    };
  }, [pasoActual, qrGenerado, token]);

  const esPreaprobadaAnfitrion = infoInvitacion?.origen === 'ANFITRION';
  const listaDirecciones = Array.isArray(infoInvitacion?.direcciones)
    ? infoInvitacion.direcciones
    : [];
  const usarDirecciones = listaDirecciones.length > 0;
  const listaEmpleados = Array.isArray(infoInvitacion?.empleados) ? infoInvitacion.empleados : [];

  const manejarCambio = (campo, valor) => {
    setFormulario((prev) => ({ ...prev, [campo]: valor }));
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorEnvio('');

    if (
      !formulario.cedula.trim() ||
      !formulario.nombre_completo.trim() ||
      !formulario.telefono.trim() ||
      !formulario.eps.trim() ||
      !formulario.arl.trim() ||
      !formulario.rh.trim() ||
      !formulario.motivo.trim()
    ) {
      setErrorEnvio('Todos los campos marcados con * son obligatorios.');
      return;
    }

    if (!esPreaprobadaAnfitrion) {
      if (usarDirecciones && !formulario.id_direccion) {
        setErrorEnvio('Debes seleccionar la Dirección / Área a la que te diriges.');
        return;
      }
      if (!usarDirecciones && !formulario.cedula_anfitrion.trim()) {
        setErrorEnvio('Debes seleccionar el empleado al que vienes a visitar.');
        return;
      }
    }

    const soloDigitosTel = formulario.telefono.replace(/\D/g, '');
    if (soloDigitosTel.length < 10) {
      setErrorEnvio('Ingresa un número de WhatsApp (celular) válido de al menos 10 dígitos.');
      return;
    }

    setEnviando(true);
    try {
      const resp = await axios.post(
        `${URL_BASE_API}/invitaciones-publicas/${encodeURIComponent(token || '')}/completar`,
        {
          cedula: formulario.cedula.trim(),
          nombre_completo: formulario.nombre_completo.trim(),
          id_rol: Number(formulario.id_rol) === 3 ? 3 : 1,
          telefono: formulario.telefono.trim(),
          eps: formulario.eps.trim(),
          arl: formulario.arl.trim(),
          rh: formulario.rh.trim().toUpperCase(),
          id_direccion: usarDirecciones ? Number(formulario.id_direccion) || '' : '',
          persona_contacto: formulario.persona_contacto.trim(),
          cedula_anfitrion: usarDirecciones ? '' : formulario.cedula_anfitrion.trim(),
          motivo: formulario.motivo.trim(),
          acepto_politicas: true,
        }
      );

      if (resp.data?.estado === 'PENDIENTE_APROBACION') {
        setInfoInvitacion((prev) => ({
          ...prev,
          nombre_anfitrion: resp.data.nombre_anfitrion || prev?.nombre_anfitrion,
          motivo: resp.data.motivo || formulario.motivo.trim(),
        }));
        setPasoActual('esperando');
      } else {
        setQrGenerado(resp.data);
      }
    } catch (err) {
      setErrorEnvio(
        err?.response?.data?.error ||
          'No se pudo completar el registro. Intenta nuevamente.'
      );
    } finally {
      setEnviando(false);
    }
  };

  if (cargandoToken) {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <span className="registro-wizard-emoji" aria-hidden="true">
              ⏳
            </span>
            <h1>Verificando enlace</h1>
            <p>Un momento por favor, estamos validando tu invitación...</p>
          </div>
        </section>
      </div>
    );
  }

  if (errorToken) {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <h1>Enlace no disponible</h1>
            <p>Control de Acceso — Lira Seguridad</p>
          </div>
          <div className="registro-wizard-body">
            <div className="error-banner">{errorToken}</div>
            <p className="stats-subtitle" style={{ marginTop: '0.75rem' }}>
              Si necesitas un nuevo enlace, vuelve al chat de WhatsApp y escribe{' '}
              <strong>Hola</strong>.
            </p>
          </div>
        </section>
      </div>
    );
  }

  if (qrGenerado) {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card registro-wizard-card--wide">
          <div className="registro-wizard-header">
            <h2>¡Tu código QR de ingreso está listo!</h2>
            <p>Control de Acceso — Lira Seguridad</p>
          </div>
          <div className="registro-wizard-body">
            <div className="success-banner" style={{ marginBottom: '1rem' }}>
              {qrGenerado.whatsapp?.enviado
                ? 'También te enviamos este código QR directamente a tu chat de WhatsApp.'
                : 'Guarda o presenta este código QR en el lector de entrada del edificio (ya notificamos a tu anfitrión).'}
            </div>

            <TarjetaPaseQr
              qrBase64={qrGenerado.qr_base64}
              nombreCompleto={qrGenerado.nombre_completo}
              cedula={qrGenerado.cedula}
              rol={qrGenerado.rol_invitado ?? infoInvitacion?.rol_invitado ?? formulario.id_rol}
              anfitrion={infoInvitacion?.nombre_anfitrion || 'Lira Seguridad'}
              motivo={qrGenerado.motivo}
              rh={formulario.rh}
              telefono={formulario.telefono}
              inicioTimestamp={qrGenerado.inicio_timestamp}
              finTimestamp={qrGenerado.fin_timestamp}
            />
          </div>
        </section>
      </div>
    );
  }

  if (pasoActual === 'esperando') {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <span className="registro-wizard-emoji" aria-hidden="true">
              ⏳
            </span>
            <h2>Esperando autorización</h2>
            <p>Tu solicitud fue enviada a {infoInvitacion?.nombre_anfitrion || 'tu anfitrión'}</p>
          </div>
          <div className="registro-rechazo-box">
            <p>
              Apenas <strong>{infoInvitacion?.nombre_anfitrion || 'el anfitrión'}</strong> apruebe
              tu ingreso en WhatsApp, tu código QR aparecerá automáticamente en esta pantalla y
              también te llegará a tu WhatsApp.
            </p>
            <p className="stats-subtitle" style={{ marginBottom: 0 }}>
              No cierres esta ventana si deseas verlo aquí al instante.
            </p>
          </div>
        </section>
      </div>
    );
  }

  if (pasoActual === 'rechazado_anfitrion') {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <h2>Solicitud no autorizada</h2>
            <p>Control de Acceso — Lira Seguridad</p>
          </div>
          <div className="registro-rechazo-box">
            <p>
              Tu solicitud de visita con{' '}
              <strong>{infoInvitacion?.nombre_anfitrion || 'el anfitrión'}</strong> no fue
              autorizada. Si necesitas intentarlo con otra persona, vuelve al chat de WhatsApp y
              escribe <strong>Hola</strong>.
            </p>
          </div>
        </section>
      </div>
    );
  }

  if (pasoActual === 'bienvenida') {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <span className="registro-wizard-emoji" aria-hidden="true">
              👋
            </span>
            <h1>Bienvenido</h1>
            <p>Gracias por visitarnos. Presione continuar para registrar su visita.</p>
          </div>
          <div className="registro-wizard-footer" style={{ borderTop: 'none', paddingTop: '1.5rem' }}>
            <button
              type="button"
              className="registro-btn-primary"
              onClick={() => setPasoActual('politicas')}
            >
              Continuar
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pasoActual === 'politicas') {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <h2>Tratamiento de datos personales</h2>
            <p>Por favor lea y acepte nuestra política antes de continuar</p>
          </div>

          <div className="registro-wizard-body">
            <div className="registro-politica-scroll">
              <p>
                De conformidad con la Ley 1581 de 2012 y el Decreto 1377 de 2013, al presionar{' '}
                <strong>&quot;Acepto&quot;</strong> usted autoriza la recolección, almacenamiento,
                uso y tratamiento de sus datos personales (nombre, documento de identidad, empresa,
                teléfono, ARL, EPS y tipo de sangre) con las siguientes finalidades:
              </p>
              <ul>
                <li>Registrar y controlar el ingreso de visitantes a nuestras instalaciones.</li>
                <li>Contactar a la persona que desea visitar y notificarle de su llegada.</li>
                <li>
                  Cumplir con obligaciones legales en materia de seguridad y salud en el trabajo.
                </li>
                <li>
                  Mantener un registro histórico de visitas para fines administrativos y de
                  seguridad.
                </li>
              </ul>
              <p>
                Sus datos serán tratados de forma confidencial y no serán cedidos a terceros sin su
                autorización, salvo obligación legal. Usted tiene derecho a conocer, actualizar,
                rectificar y suprimir su información personal.
              </p>
            </div>
          </div>

          <div className="registro-wizard-footer">
            <button
              type="button"
              className="registro-btn-outline"
              onClick={() => setPasoActual('rechazado')}
            >
              No acepto
            </button>
            <button
              type="button"
              className="registro-btn-primary"
              onClick={() => setPasoActual('formulario')}
            >
              Acepto
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pasoActual === 'rechazado') {
    return (
      <div className="registro-publico-bg">
        <section className="registro-wizard-card">
          <div className="registro-wizard-header">
            <h2>Proceso no continuado</h2>
            <p>Control de Acceso — Lira Seguridad</p>
          </div>
          <div className="registro-rechazo-box">
            <p>
              No se continuará con el proceso de registro. Para ingresar a nuestras instalaciones es
              necesario aceptar la política de tratamiento de datos personales.
            </p>
            <button
              type="button"
              className="registro-btn-primary"
              onClick={() => setPasoActual('politicas')}
            >
              Volver a leer la política
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="registro-publico-bg">
      <section className="registro-wizard-card registro-wizard-card--wide">
        <div className="registro-wizard-header">
          <h2>Completa tus datos de ingreso</h2>
          <p>
            {esPreaprobadaAnfitrion
              ? `Invitación preaprobada por ${infoInvitacion?.nombre_anfitrion}`
              : 'Completa tus datos, elige a quién visitas y el motivo de tu reunión.'}
          </p>
        </div>

        <div className="registro-wizard-body">
          {errorEnvio && (
            <div className="error-banner" style={{ marginBottom: '1rem' }}>
              {errorEnvio}
            </div>
          )}

          <form onSubmit={manejarEnvio} className="invitacion-form-grid">
            <div className="filter-group">
              <label htmlFor="pub-cedula">Número de Documento (Cédula) *</label>
              <input
                id="pub-cedula"
                type="text"
                placeholder="Ej. 1001234567"
                value={formulario.cedula}
                onChange={(e) => manejarCambio('cedula', e.target.value)}
                required
              />
            </div>

            <div className="filter-group">
              <label htmlFor="pub-nombre">Nombre completo *</label>
              <input
                id="pub-nombre"
                type="text"
                placeholder="Nombres y apellidos completos"
                value={formulario.nombre_completo}
                onChange={(e) => manejarCambio('nombre_completo', e.target.value)}
                required
              />
            </div>

            <div className="filter-group">
              <label htmlFor="pub-rol">Tipo de ingreso *</label>
              <select
                id="pub-rol"
                value={formulario.id_rol}
                onChange={(e) => manejarCambio('id_rol', e.target.value)}
              >
                <option value="1">Visitante</option>
                <option value="3">Proveedor</option>
              </select>
            </div>

            <div className="filter-group">
              <label htmlFor="pub-telefono">Número de WhatsApp (Celular) *</label>
              <input
                id="pub-telefono"
                type="tel"
                placeholder="Ej. 3001234567"
                value={formulario.telefono}
                onChange={(e) => manejarCambio('telefono', e.target.value)}
                required
              />
            </div>

            <div className="filter-group">
              <label htmlFor="pub-eps">EPS *</label>
              <input
                id="pub-eps"
                type="text"
                placeholder="Entidad promotora de salud"
                value={formulario.eps}
                onChange={(e) => manejarCambio('eps', e.target.value)}
                required
              />
            </div>

            <div className="filter-group">
              <label htmlFor="pub-arl">ARL *</label>
              <input
                id="pub-arl"
                type="text"
                placeholder="Aseguradora de riesgos laborales"
                value={formulario.arl}
                onChange={(e) => manejarCambio('arl', e.target.value)}
                required
              />
            </div>

            <div className="filter-group">
              <label htmlFor="pub-rh">Tipo de sangre (RH) *</label>
              <select
                id="pub-rh"
                value={formulario.rh}
                onChange={(e) => manejarCambio('rh', e.target.value)}
                required
              >
                <option value="">Selecciona tu RH</option>
                {OPCIONES_RH.map((tipo) => (
                  <option key={tipo} value={tipo}>
                    {tipo}
                  </option>
                ))}
              </select>
            </div>

            <div className="filter-group">
              <label htmlFor="pub-anfitrion">
                {usarDirecciones || esPreaprobadaAnfitrion
                  ? 'Dirección / Área o Anfitrión *'
                  : '¿A qué empleado visitas? *'}
              </label>
              {esPreaprobadaAnfitrion ? (
                <input
                  id="pub-anfitrion"
                  type="text"
                  value={infoInvitacion?.nombre_anfitrion || ''}
                  disabled
                />
              ) : usarDirecciones ? (
                <select
                  id="pub-anfitrion"
                  value={formulario.id_direccion}
                  onChange={(e) => manejarCambio('id_direccion', e.target.value)}
                  required
                >
                  <option value="">Selecciona una dirección / área</option>
                  {listaDirecciones.map((dir) => (
                    <option key={dir.id_direccion} value={dir.id_direccion}>
                      {dir.nombre_direccion}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  id="pub-anfitrion"
                  value={formulario.cedula_anfitrion}
                  onChange={(e) => manejarCambio('cedula_anfitrion', e.target.value)}
                  required
                >
                  <option value="">Selecciona un empleado</option>
                  {listaEmpleados.map((emp) => (
                    <option key={emp.cedula} value={emp.cedula}>
                      {emp.nombre_completo}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!esPreaprobadaAnfitrion && usarDirecciones && (
              <div className="filter-group invitacion-full">
                <label htmlFor="pub-contacto">Persona con quien tienes reunión (opcional)</label>
                <input
                  id="pub-contacto"
                  type="text"
                  placeholder="Ej. Nombre de la persona dentro del área (si aplica)"
                  value={formulario.persona_contacto}
                  onChange={(e) => manejarCambio('persona_contacto', e.target.value)}
                />
              </div>
            )}

            <div className="filter-group invitacion-full">
              <label htmlFor="pub-motivo">Razón de la reunión / Motivo de la visita *</label>
              <input
                id="pub-motivo"
                type="text"
                placeholder="Ej. Reunión comercial, entrega de equipos, mantenimiento..."
                value={formulario.motivo}
                onChange={(e) => manejarCambio('motivo', e.target.value)}
                required
              />
            </div>

            <div className="invitacion-actions invitacion-full">
              <button
                type="submit"
                className="registro-btn-primary"
                disabled={enviando}
              >
                {enviando
                  ? 'Enviando solicitud...'
                  : esPreaprobadaAnfitrion
                    ? 'Registrarme y Generar Código QR'
                    : 'Enviar solicitud para aprobación'}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
};

export default RegistroVisitantePublico;
