const crypto = require('crypto');
const whatsappApiDefecto = require('./whatsappApi');
const unifiAccessDefecto = require('./unifiAccess');
const eventosRostroDefecto = require('./eventosRostro');

const serviciosUnifiDefecto = {
  obtenerConfiguracionUnifi: unifiAccessDefecto.obtenerConfiguracionUnifi,
  dividirNombreCompleto: unifiAccessDefecto.dividirNombreCompleto,
  crearVisitanteUnifi: unifiAccessDefecto.crearVisitanteUnifi,
  eliminarVisitanteUnifi: unifiAccessDefecto.eliminarVisitanteUnifi,
  generarQrVisitanteUnifi: unifiAccessDefecto.generarQrVisitanteUnifi,
  guardarVisitaConQrEnBd: eventosRostroDefecto.guardarVisitaConQrEnBd,
};

const ESTADOS_ACTIVOS_VISITANTE = [
  'ESPERANDO_FORMULARIO',
  'ESPERANDO_ANFITRION',
  'ELIGIENDO_ANFITRION',
  'ESPERANDO_MOTIVO',
  'PENDIENTE_APROBACION',
  'APROBADA',
];

const MAX_IDS_DEDUP = 500;
const mensajesProcesados = new Set();

const registrarMensajeProcesado = (messageId) => {
  if (!messageId) return true;
  if (mensajesProcesados.has(messageId)) return false;
  mensajesProcesados.add(messageId);
  if (mensajesProcesados.size > MAX_IDS_DEDUP) {
    const primero = mensajesProcesados.values().next().value;
    if (primero) mensajesProcesados.delete(primero);
  }
  return true;
};

const obtenerUrlPublicaApp = () =>
  String(process.env.URL_PUBLICA_APP || 'http://localhost:8080').trim().replace(/\/$/, '');

const obtenerMinutosExpiracionFormulario = () =>
  Math.max(Number(process.env.WHATSAPP_FORM_EXPIRACION_MIN) || 30, 5);

const obtenerHorasExpiracionAnfitrion = () =>
  Math.max(Number(process.env.WHATSAPP_ANFITRION_FORM_EXPIRACION_HORAS) || 24, 1);

const obtenerTelefonoRespaldo = () =>
  whatsappApiDefecto.normalizarTelefonoWhatsapp(process.env.WHATSAPP_TELEFONO_RESPALDO || '');

const obtenerAdminsTelefonos = () =>
  new Set(
    String(process.env.WHATSAPP_ADMINS_TELEFONOS || '')
      .split(',')
      .map((tel) => whatsappApiDefecto.normalizarUltimos10Digitos(tel))
      .filter((tel) => tel.length >= 7)
  );

const resolverTelefonoAnfitrion = (empleado) => {
  const telEmpleado = whatsappApiDefecto.normalizarTelefonoWhatsapp(empleado?.telefono || '');
  if (telEmpleado) return telEmpleado;
  return obtenerTelefonoRespaldo();
};

/**
 * Busca si el teléfono remitente pertenece a un responsable de Dirección activa
 * o a un Empleado registrado (id_rol = 2), comparando los últimos 10 dígitos.
 */
const buscarEmpleadoPorTelefono = async (pool, telefono) => {
  const ult10 = whatsappApiDefecto.normalizarUltimos10Digitos(telefono);
  if (ult10.length < 7) return null;

  try {
    const [filasDir] = await pool.query(
      `SELECT id_direccion, nombre_direccion, responsable_nombre, telefono_aprobacion
       FROM direcciones
       WHERE activa = 1
         AND telefono_aprobacion IS NOT NULL
         AND RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefono_aprobacion, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10) = ?
       LIMIT 1`,
      [ult10]
    );
    if (filasDir.length > 0) {
      const dir = filasDir[0];
      return {
        id_direccion: dir.id_direccion,
        cedula: `DIR-${dir.id_direccion}`,
        nombre_completo: dir.nombre_direccion,
        responsable_nombre: dir.responsable_nombre || dir.nombre_direccion,
        telefono: dir.telefono_aprobacion,
      };
    }
  } catch {
    // Si la tabla direcciones aún no existe en entornos de prueba mock, continuar a personas
  }

  const [filas] = await pool.query(
    `SELECT cedula, nombre_completo, telefono, eps, arl
     FROM personas
     WHERE id_rol = 2
       AND telefono IS NOT NULL
       AND RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefono, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10) = ?
     LIMIT 1`,
    [ult10]
  );

  return filas[0] || null;
};

const generarYEnviarEnlacePreaprobado = async (
  pool,
  empleado,
  telefonoRemitente,
  clienteWa,
  rolInvitado = 1
) => {
  const tokenFormulario = crypto.randomBytes(24).toString('hex');
  const horasExp = obtenerHorasExpiracionAnfitrion();

  const [resInsert] = await pool.query(
    `INSERT INTO solicitudes_visita_whatsapp (
      origen, rol_invitado, telefono_visitante, id_direccion, cedula_anfitrion, nombre_anfitrion,
      telefono_anfitrion, estado, token_formulario, token_expira_en
    ) VALUES ('ANFITRION', ?, NULL, ?, ?, ?, ?, 'APROBADA', ?, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
    [
      rolInvitado,
      empleado.id_direccion || null,
      empleado.cedula,
      empleado.nombre_completo,
      telefonoRemitente,
      tokenFormulario,
      horasExp,
    ]
  );

  const idSolicitud = resInsert?.insertId || '';
  const urlFormulario = `${obtenerUrlPublicaApp()}/registro-visita/${tokenFormulario}`;
  const primerNombre = String(empleado?.nombre_completo || 'Empleado').trim().split(/\s+/)[0];

  await clienteWa.enviarTextoWhatsapp(
    telefonoRemitente,
    `¡Hola ${primerNombre}! 👋\n` +
      `✅ Enlace preaprobado generado (#${idSolicitud})\n` +
      `⏰ Vigencia: ${horasExp} horas (un solo uso).\n\n` +
      'Reenvía el siguiente mensaje a tu invitado 👇'
  );

  await clienteWa.enviarTextoWhatsapp(
    telefonoRemitente,
    `¡Hola! 👋\n` +
      `${empleado.nombre_completo} te ha invitado a las instalaciones de Lira Seguridad.\n\n` +
      'Completa tus datos en este enlace para generar tu código QR de ingreso:\n' +
      `${urlFormulario}`,
    { previewUrl: true }
  );
};

/**
 * Envía al WhatsApp del anfitrión la solicitud con botones Aprobar / Rechazar
 * una vez que el visitante espontáneo completó el formulario web.
 */
const notificarAnfitrionSolicitudFormulario = async (
  { idSolicitud, nombreAnfitrion, telefonoAnfitrion, datosVisitante, motivo },
  clienteWa = whatsappApiDefecto
) => {
  const etiquetaRol = Number(datosVisitante?.id_rol) === 3 ? 'Proveedor' : 'Visitante';
  const textoAnfitrion =
    `🔔 Nueva solicitud de visita (#${idSolicitud})\n\n` +
    `🏢 Anfitrión: ${nombreAnfitrion}\n` +
    `👤 ${etiquetaRol}: ${datosVisitante?.nombre_completo || 'Visitante'} (C.C. ${datosVisitante?.cedula || '--'})\n` +
    `📱 Celular: ${datosVisitante?.telefono || '--'}\n` +
    `📝 Motivo: ${motivo || 'Visita'}\n\n` +
    '¿Autorizas el ingreso para generar y enviarle su código QR?';

  await clienteWa.enviarBotonesWhatsapp(telefonoAnfitrion, textoAnfitrion, [
    { id: `aprobar_${idSolicitud}`, title: '✅ Aprobar visita' },
    { id: `rechazar_${idSolicitud}`, title: '❌ Rechazar' },
  ]);
};

/**
 * Crea el visitante temporal en UniFi Access, emite el QR PNG, persiste la transacción en MySQL
 * y envía el QR por WhatsApp al visitante + confirmación al anfitrión.
 */
const emitirQrDesdeSolicitud = async (
  pool,
  sol,
  datosVisitante,
  clienteWa = whatsappApiDefecto,
  serviciosUnifi = serviciosUnifiDefecto
) => {
  const configUnifi = serviciosUnifi.obtenerConfiguracionUnifi();
  const puertasSeleccionadas = configUnifi.puertasVisitante || [];
  if (puertasSeleccionadas.length < 2) {
    const err = new Error(
      'No hay suficientes puertas configuradas en el servidor (UNIFI_PUERTAS_VISITANTE) para generar el QR.'
    );
    err.codigoHttp = 500;
    throw err;
  }

  const nombreLimpio = String(datosVisitante.nombre_completo || '').trim();
  const cedulaLimpia = String(datosVisitante.cedula || '').trim();
  const telefonoLimpio = String(datosVisitante.telefono || '').trim();
  const epsLimpia = String(datosVisitante.eps || '').trim();
  const arlLimpia = String(datosVisitante.arl || '').trim();
  const rhLimpio = String(datosVisitante.rh || '').trim().toUpperCase();
  const idRolFinal = Number(datosVisitante.id_rol) === 3 ? 3 : 1;
  const telefonoDestinoVisitante =
    whatsappApiDefecto.normalizarTelefonoWhatsapp(sol.telefono_visitante || '') ||
    whatsappApiDefecto.normalizarTelefonoWhatsapp(telefonoLimpio);

  const { nombres, apellidos } = serviciosUnifi.dividirNombreCompleto(nombreLimpio);
  const duracionVigencia = Math.max(
    Number(process.env.WHATSAPP_QR_VENTANA_SEGUNDOS) || 28800,
    300
  );
  // 0 = accesos ilimitados durante toda la ventana de tiempo (por defecto 8 horas)
  const limiteUsos =
    process.env.WHATSAPP_QR_MAX_USOS !== undefined && process.env.WHATSAPP_QR_MAX_USOS !== ''
      ? Math.max(Number(process.env.WHATSAPP_QR_MAX_USOS) || 0, 0)
      : 0;
  const motivoBase = String(sol.motivo || datosVisitante.motivo || '').trim();
  const motivoRegistro = motivoBase
    ? `${motivoBase} (Anfitrión: ${sol.nombre_anfitrion})`
    : `Visita a ${sol.nombre_anfitrion}`;

  const visitanteUnifi = await serviciosUnifi.crearVisitanteUnifi({
    nombres,
    apellidos,
    motivo: motivoRegistro,
    telefono: telefonoLimpio,
    doorIds: puertasSeleccionadas,
    ventanaSegundos: duracionVigencia,
  });

  let qrGenerado;
  let idRegistro;
  let idQr;
  try {
    qrGenerado = await serviciosUnifi.generarQrVisitanteUnifi(visitanteUnifi.visitorId);
    const guardado = await serviciosUnifi.guardarVisitaConQrEnBd(pool, {
      datosPersona: {
        cedula: cedulaLimpia,
        nombre_completo: nombreLimpio,
        telefono: telefonoLimpio,
        eps: epsLimpia,
        arl: arlLimpia,
        rh: rhLimpio || null,
        id_rol: idRolFinal,
      },
      motivo: motivoRegistro,
      visitanteUnifi,
      limiteUsos,
      qrBase64: qrGenerado.base64DataUrl,
      idSolicitudWhatsapp: sol.id_solicitud,
      telefonoWhatsappVisitante: telefonoDestinoVisitante,
    });
    idRegistro = guardado.idRegistro;
    idQr = guardado.idQr;
  } catch (errorPosteriorAUnifi) {
    await serviciosUnifi.eliminarVisitanteUnifi(visitanteUnifi.visitorId, true).catch(() => {});
    throw errorPosteriorAUnifi;
  }

  let whatsappEnviado = false;
  let motivoWhatsapp = null;
  if (
    typeof clienteWa.whatsappConfigurado === 'function'
      ? clienteWa.whatsappConfigurado()
      : true
  ) {
    if (telefonoDestinoVisitante && !visitanteUnifi.simulado) {
      try {
        const horaFin = new Date(Number(visitanteUnifi.finTimestamp) * 1000).toLocaleTimeString(
          'es-CO',
          { hour: '2-digit', minute: '2-digit' }
        );
        await clienteWa.enviarImagenQrWhatsapp(
          telefonoDestinoVisitante,
          qrGenerado.bufferPng,
          `🎫 Pase de ingreso QR — ${nombreLimpio}\n` +
            `👤 Anfitrión: ${sol.nombre_anfitrion}\n` +
            `⏰ Válido hasta: ${horaFin} (Horario hábil: 7:00 a.m.–12:00 p.m. y 2:00 p.m.–5:00 p.m.)\n` +
            'Presenta este código frente al lector de entrada.'
        );
        whatsappEnviado = true;
      } catch (errWaFoto) {
        const plantillaQr = String(process.env.WHATSAPP_TEMPLATE_QR || '').trim();
        if (
          errWaFoto.codigoMeta === 131047 &&
          plantillaQr &&
          typeof clienteWa.enviarPlantillaWhatsapp === 'function'
        ) {
          try {
            await clienteWa.enviarPlantillaWhatsapp(telefonoDestinoVisitante, plantillaQr, {
              idioma: 'es',
            });
            whatsappEnviado = true;
          } catch (errPlantilla) {
            motivoWhatsapp = 'ventana_24h';
            console.warn(
              '[WhatsApp Bot] No se pudo enviar plantilla de respaldo al visitante:',
              errPlantilla.message
            );
          }
        } else {
          motivoWhatsapp = errWaFoto.codigoMeta === 131047 ? 'ventana_24h' : 'error_envio';
          console.warn(
            '[WhatsApp Bot] No se pudo enviar la imagen del QR al visitante:',
            errWaFoto.message
          );
        }
      }
    }

    if (sol.telefono_anfitrion) {
      const etiquetaRol = idRolFinal === 3 ? 'Proveedor' : 'Visitante';
      await clienteWa
        .enviarTextoWhatsapp(
          sol.telefono_anfitrion,
          `🎫 ${nombreLimpio} (${etiquetaRol}, C.C. ${cedulaLimpia}, Tel. ${telefonoLimpio}) tiene su código QR de ingreso activo.`
        )
        .catch(() => {});
    }
  }

  return {
    id_registro: idRegistro,
    id_qr: idQr,
    origen: sol.origen || 'VISITANTE',
    rol_invitado: idRolFinal,
    cedula: cedulaLimpia,
    nombre_completo: nombreLimpio,
    motivo: motivoBase || 'Visita autorizada',
    inicio_timestamp: visitanteUnifi.inicioTimestamp,
    fin_timestamp: visitanteUnifi.finTimestamp,
    max_usos: limiteUsos,
    qr_base64: qrGenerado.base64DataUrl,
    simulado: Boolean(visitanteUnifi.simulado),
    whatsapp: { enviado: whatsappEnviado, motivo: motivoWhatsapp },
  };
};

const manejarRespuestaInteractiva = async (
  pool,
  { telefonoRemitente, nombreRemitente, replyId },
  clienteWa,
  serviciosUnifi = serviciosUnifiDefecto
) => {
  const data = String(replyId || '').trim();

  // 1) Aprobación o rechazo por parte del anfitrión (tras el visitante llenar el formulario)
  const matchDecision = /^(aprobar|rechazar)_(\d+)$/.exec(data);
  if (matchDecision) {
    const accion = matchDecision[1];
    const idSolicitud = Number(matchDecision[2]);

    const [filas] = await pool.query(
      'SELECT * FROM solicitudes_visita_whatsapp WHERE id_solicitud = ? LIMIT 1',
      [idSolicitud]
    );
    if (filas.length === 0) {
      await clienteWa.enviarTextoWhatsapp(telefonoRemitente, 'No encontré esa solicitud de visita.');
      return;
    }

    const sol = filas[0];
    const ult10Remitente = whatsappApiDefecto.normalizarUltimos10Digitos(telefonoRemitente);
    const ult10Anfitrion = whatsappApiDefecto.normalizarUltimos10Digitos(sol.telefono_anfitrion);
    const ult10Respaldo = whatsappApiDefecto.normalizarUltimos10Digitos(obtenerTelefonoRespaldo());
    const admins = obtenerAdminsTelefonos();

    let autorizado =
      (ult10Remitente && ult10Remitente === ult10Anfitrion) ||
      (ult10Remitente && ult10Respaldo && ult10Remitente === ult10Respaldo) ||
      (ult10Remitente && admins.has(ult10Remitente));

    if (!autorizado && sol.id_direccion && ult10Remitente.length >= 7) {
      try {
        const [filasRespDir] = await pool.query(
          `SELECT p.telefono
           FROM direccion_responsables dr
           INNER JOIN personas p ON dr.cedula = p.cedula
           WHERE dr.id_direccion = ? AND p.telefono IS NOT NULL`,
          [sol.id_direccion]
        );
        const [filasDirTel] = await pool.query(
          'SELECT telefono_aprobacion FROM direcciones WHERE id_direccion = ? LIMIT 1',
          [sol.id_direccion]
        );
        const telefonosDir = [
          ...filasRespDir.map((r) => r.telefono),
          ...(filasDirTel.length > 0 ? [filasDirTel[0].telefono_aprobacion] : []),
        ];
        autorizado = telefonosDir.some(
          (tel) => whatsappApiDefecto.normalizarUltimos10Digitos(tel || '') === ult10Remitente
        );
      } catch {
        // Si la tabla aún no existe en entornos de prueba mock, mantener resultado previo
      }
    }

    if (!autorizado) {
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        `⛔ Solo ${sol.nombre_anfitrion || 'el anfitrión asignado'} puede aprobar o rechazar esta visita.`
      );
      return;
    }

    if (sol.estado !== 'PENDIENTE_APROBACION') {
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        `ℹ️ La solicitud #${idSolicitud} ya fue procesada (${sol.estado}).`
      );
      return;
    }

    if (accion === 'aprobar') {
      let datosVisitante = null;
      try {
        datosVisitante = sol.datos_visitante_json ? JSON.parse(sol.datos_visitante_json) : null;
      } catch {
        datosVisitante = null;
      }

      if (datosVisitante && datosVisitante.cedula && datosVisitante.nombre_completo) {
        try {
          await emitirQrDesdeSolicitud(
            pool,
            { ...sol, telefono_anfitrion: telefonoRemitente || sol.telefono_anfitrion },
            datosVisitante,
            clienteWa,
            serviciosUnifi
          );
        } catch (errorEmision) {
          console.error('[WhatsApp Bot] Error emitiendo QR tras aprobación:', errorEmision.message);
          await clienteWa.enviarTextoWhatsapp(
            telefonoRemitente,
            `⚠️ Se intentó aprobar la visita #${idSolicitud}, pero ocurrió un error al generar el QR en UniFi: ${errorEmision.message}`
          );
        }
        return;
      }

      // Respaldo de compatibilidad si existiera una solicitud previa sin datos_visitante_json
      const tokenFormulario = sol.token_formulario || crypto.randomBytes(24).toString('hex');
      const minutosExp = obtenerMinutosExpiracionFormulario();
      await pool.query(
        `UPDATE solicitudes_visita_whatsapp
         SET estado = 'APROBADA',
             token_formulario = ?,
             token_expira_en = DATE_ADD(NOW(), INTERVAL ? MINUTE)
         WHERE id_solicitud = ?`,
        [tokenFormulario, minutosExp, idSolicitud]
      );
      const urlFormulario = `${obtenerUrlPublicaApp()}/registro-visita/${tokenFormulario}`;
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        `✅ Visita #${idSolicitud} aprobada (${nombreRemitente || sol.nombre_anfitrion}).`
      );
      await clienteWa.enviarTextoWhatsapp(
        sol.telefono_visitante,
        `✅ ¡Tu visita con ${sol.nombre_anfitrion} fue aprobada!\nCompleta tus datos aquí:\n${urlFormulario}`,
        { previewUrl: true }
      );
      return;
    }

    // Rechazar
    await pool.query(
      "UPDATE solicitudes_visita_whatsapp SET estado = 'RECHAZADA' WHERE id_solicitud = ?",
      [idSolicitud]
    );
    await clienteWa.enviarTextoWhatsapp(
      telefonoRemitente,
      `❌ Visita #${idSolicitud} rechazada.\n` +
        `👤 Visitante: ${sol.nombre_whatsapp_visitante || 'Visitante'}`
    );
    if (sol.telefono_visitante) {
      await clienteWa.enviarTextoWhatsapp(
        sol.telefono_visitante,
        `❌ Tu solicitud de visita con ${sol.nombre_anfitrion} no fue autorizada.\n` +
          'Si necesitas intentarlo con otra persona, escribe "Hola".'
      );
    }
    return;
  }

  // 2) Compatibilidad con botones previos de invitación -> genera enlace preaprobado al instante
  if (data === 'invitar_visitante' || data === 'invitar_proveedor') {
    const empleado = await buscarEmpleadoPorTelefono(pool, telefonoRemitente);
    if (!empleado) {
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        'Esta opción es exclusiva para empleados registrados. Escribe "Hola" para solicitar una visita.'
      );
      return;
    }

    const rolInvitado = data === 'invitar_proveedor' ? 3 : 1;
    await generarYEnviarEnlacePreaprobado(pool, empleado, telefonoRemitente, clienteWa, rolInvitado);
  }
};

const manejarMensajeTexto = async (
  pool,
  { telefonoRemitente, nombreRemitente, texto },
  clienteWa
) => {
  const textoLimpio = String(texto || '').trim();
  const nombrePerfil = nombreRemitente || 'Visitante';

  // 1) Cancelar / reiniciar solicitud activa del visitante
  if (/^\/?(cancelar|reiniciar)\b/i.test(textoLimpio)) {
    await pool.query(
      `UPDATE solicitudes_visita_whatsapp
       SET estado = 'EXPIRADA'
       WHERE telefono_visitante = ? AND origen = 'VISITANTE' AND estado IN (?, ?, ?, ?, ?, ?)`,
      [telefonoRemitente, ...ESTADOS_ACTIVOS_VISITANTE]
    );
    await clienteWa.enviarTextoWhatsapp(
      telefonoRemitente,
      'Solicitud cancelada. Cuando quieras iniciar de nuevo escribe "Hola".'
    );
    return;
  }

  // 2) Enrutamiento dual: verificar si el remitente es Empleado registrado (id_rol = 2)
  // Atajo: si un empleado escribe "visitante" o "/visitante", se trata como visitante externo para pruebas
  const forzarModoVisitante = /^\/?visitante$/i.test(textoLimpio);
  const empleado = forzarModoVisitante
    ? null
    : await buscarEmpleadoPorTelefono(pool, telefonoRemitente);
  if (empleado) {
    await generarYEnviarEnlacePreaprobado(pool, empleado, telefonoRemitente, clienteWa, 1);
    return;
  }

  // 3) Flujo Visitante Espontáneo: 1 solo paso en WhatsApp -> envía el enlace directo al formulario
  const [activasVisitante] = await pool.query(
    `SELECT *
     FROM solicitudes_visita_whatsapp
     WHERE telefono_visitante = ?
       AND origen = 'VISITANTE'
       AND estado IN (?, ?, ?, ?, ?, ?)
     ORDER BY id_solicitud DESC
     LIMIT 1`,
    [telefonoRemitente, ...ESTADOS_ACTIVOS_VISITANTE]
  );

  const esReinicio = /^\/?(start|hola|inicio|buenas|buenos\s+dias|buenas\s+tardes|buenas\s+noches|visita|visitante)$/i.test(
    textoLimpio
  );

  if (activasVisitante.length > 0 && !esReinicio) {
    const sol = activasVisitante[0];
    if (sol.estado === 'PENDIENTE_APROBACION') {
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        `⏳ Tu solicitud aún está esperando la aprobación de ${sol.nombre_anfitrion}. ` +
          'Te enviaremos tu código QR apenas responda (escribe "cancelar" para iniciar otra solicitud).'
      );
      return;
    }
    if (sol.estado === 'ESPERANDO_FORMULARIO' && sol.token_formulario) {
      const urlFormulario = `${obtenerUrlPublicaApp()}/registro-visita/${sol.token_formulario}`;
      await clienteWa.enviarTextoWhatsapp(
        telefonoRemitente,
        `Aquí tienes tu enlace de registro vigente:\n${urlFormulario}`,
        { previewUrl: true }
      );
      return;
    }
  }

  if (activasVisitante.length > 0) {
    await pool.query(
      "UPDATE solicitudes_visita_whatsapp SET estado = 'EXPIRADA' WHERE id_solicitud = ?",
      [activasVisitante[0].id_solicitud]
    );
  }

  const tokenFormulario = crypto.randomBytes(24).toString('hex');
  const minutosExp = obtenerMinutosExpiracionFormulario();

  await pool.query(
    `INSERT INTO solicitudes_visita_whatsapp (
      origen, rol_invitado, telefono_visitante, nombre_whatsapp_visitante,
      estado, token_formulario, token_expira_en
    ) VALUES ('VISITANTE', 1, ?, ?, 'ESPERANDO_FORMULARIO', ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [telefonoRemitente, nombrePerfil, tokenFormulario, minutosExp]
  );

  const urlFormulario = `${obtenerUrlPublicaApp()}/registro-visita/${tokenFormulario}`;
  await clienteWa.enviarTextoWhatsapp(
    telefonoRemitente,
    `¡Hola ${nombrePerfil}! 👋 Bienvenido al sistema de ingreso de Lira Seguridad.\n\n` +
      `Completa tus datos, selecciona a quién visitas y el motivo en el siguiente enlace (válido por ${minutosExp} minutos):\n\n` +
      `${urlFormulario}`,
    { previewUrl: true }
  );
};

/**
 * Procesa el payload completo recibido en POST /api/whatsapp/webhook desde Meta Cloud API.
 */
const procesarWebhookWhatsapp = async (
  pool,
  payload,
  clienteWa = whatsappApiDefecto,
  serviciosUnifi = serviciosUnifiDefecto
) => {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.entry)) {
    return;
  }

  for (const entrada of payload.entry) {
    const cambios = Array.isArray(entrada?.changes) ? entrada.changes : [];
    for (const cambio of cambios) {
      const valor = cambio?.value;
      if (!valor || !Array.isArray(valor.messages)) continue;

      const contactos = Array.isArray(valor.contacts) ? valor.contacts : [];
      const nombresPorWaId = new Map();
      for (const c of contactos) {
        if (c?.wa_id) {
          nombresPorWaId.set(String(c.wa_id), String(c?.profile?.name || '').trim());
        }
      }

      for (const mensaje of valor.messages) {
        const messageId = mensaje?.id ? String(mensaje.id) : '';
        if (messageId && !registrarMensajeProcesado(messageId)) {
          continue;
        }

        const telefonoRemitente = whatsappApiDefecto.normalizarTelefonoWhatsapp(mensaje?.from || '');
        if (!telefonoRemitente) continue;

        const nombreRemitente = nombresPorWaId.get(String(mensaje.from)) || 'Visitante';

        if (messageId && typeof clienteWa.marcarMensajeLeidoWhatsapp === 'function') {
          clienteWa.marcarMensajeLeidoWhatsapp(messageId).catch(() => {});
        }

        try {
          if (mensaje.type === 'interactive') {
            const replyId =
              mensaje.interactive?.button_reply?.id ||
              mensaje.interactive?.list_reply?.id ||
              '';
            if (replyId) {
              await manejarRespuestaInteractiva(
                pool,
                { telefonoRemitente, nombreRemitente, replyId },
                clienteWa,
                serviciosUnifi
              );
            }
          } else if (mensaje.type === 'text') {
            const texto = String(mensaje.text?.body || '').trim();
            if (texto) {
              await manejarMensajeTexto(
                pool,
                { telefonoRemitente, nombreRemitente, texto },
                clienteWa
              );
            }
          } else if (mensaje.type === 'button') {
            const replyId = String(mensaje.button?.payload || '').trim();
            if (replyId) {
              await manejarRespuestaInteractiva(
                pool,
                { telefonoRemitente, nombreRemitente, replyId },
                clienteWa,
                serviciosUnifi
              );
            }
          }
        } catch (errorMensaje) {
          console.error(
            `[WhatsApp Bot] Error procesando mensaje ${messageId || 'sin-id'}:`,
            errorMensaje.message
          );
        }
      }
    }
  }
};

const limpiarCacheMensajesProcesados = () => {
  mensajesProcesados.clear();
};

module.exports = {
  procesarWebhookWhatsapp,
  limpiarCacheMensajesProcesados,
  buscarEmpleadoPorTelefono,
  resolverTelefonoAnfitrion,
  notificarAnfitrionSolicitudFormulario,
  emitirQrDesdeSolicitud,
};
