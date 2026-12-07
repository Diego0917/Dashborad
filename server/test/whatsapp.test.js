const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  normalizarTelefonoWhatsapp,
  normalizarUltimos10Digitos,
  verificarFirmaMeta,
} = require('../whatsappApi');
const {
  procesarWebhookWhatsapp,
  limpiarCacheMensajesProcesados,
} = require('../flujoWhatsapp');

const crearPayloadMensaje = ({
  from,
  nombre = 'Juan Visitante',
  id,
  type = 'text',
  text,
  interactive,
}) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            contacts: [{ wa_id: from, profile: { name: nombre } }],
            messages: [
              {
                from,
                id,
                timestamp: String(Math.floor(Date.now() / 1000)),
                type,
                ...(text ? { text: { body: text } } : {}),
                ...(interactive ? { interactive } : {}),
              },
            ],
          },
        },
      ],
    },
  ],
});

const crearEntornoMock = () => {
  const enviados = [];
  const clienteMock = {
    whatsappConfigurado: () => true,
    enviarTextoWhatsapp: async (to, text) => enviados.push({ tipo: 'text', to, text }),
    enviarBotonesWhatsapp: async (to, text, buttons) =>
      enviados.push({ tipo: 'buttons', to, text, buttons }),
    enviarImagenQrWhatsapp: async (to, bufferPng, caption) =>
      enviados.push({ tipo: 'image', to, bufferLen: bufferPng.length, caption }),
    marcarMensajeLeidoWhatsapp: async () => null,
  };

  const solicitudes = [];
  let seq = 1;
  const empleados = [
    { cedula: '101', nombre_completo: 'Carlos Pérez', telefono: '3001112222', eps: null, arl: null },
    { cedula: '102', nombre_completo: 'Carlos Gómez', telefono: '3003334444', eps: null, arl: null },
  ];

  const poolMock = {
    query: async (sql, params = []) => {
      const q = sql.replace(/\s+/g, ' ').trim();

      // Lookup de empleado por últimos 10 dígitos
      if (q.includes('FROM personas') && q.includes('RIGHT(REPLACE(')) {
        const ult10 = String(params[0] || '');
        const match = empleados.find(
          (e) => normalizarUltimos10Digitos(e.telefono) === ult10
        );
        return [match ? [match] : []];
      }

      // Sesiones activas de visitante
      if (q.includes("FROM solicitudes_visita_whatsapp WHERE telefono_visitante = ? AND origen = 'VISITANTE'")) {
        const tel = params[0];
        const estados = params.slice(1);
        const activas = solicitudes
          .filter(
            (s) =>
              s.telefono_visitante === tel &&
              s.origen === 'VISITANTE' &&
              estados.includes(s.estado)
          )
          .sort((a, b) => b.id_solicitud - a.id_solicitud);
        return [activas.slice(0, 1)];
      }

      // Lookup por id_solicitud
      if (q.startsWith('SELECT * FROM solicitudes_visita_whatsapp WHERE id_solicitud = ?')) {
        const encontrada = solicitudes.find((s) => s.id_solicitud === Number(params[0]));
        return [encontrada ? [encontrada] : []];
      }

      // INSERT visitante directo con enlace (ESPERANDO_FORMULARIO)
      if (q.includes("'ESPERANDO_FORMULARIO'")) {
        const nueva = {
          id_solicitud: seq++,
          origen: 'VISITANTE',
          rol_invitado: 1,
          telefono_visitante: params[0],
          nombre_whatsapp_visitante: params[1],
          estado: 'ESPERANDO_FORMULARIO',
          token_formulario: params[2],
          cedula_anfitrion: null,
          nombre_anfitrion: null,
          telefono_anfitrion: null,
          motivo: null,
          datos_visitante_json: null,
        };
        solicitudes.push(nueva);
        return [{ insertId: nueva.id_solicitud }];
      }

      // INSERT anfitrión enlace preaprobado instantáneo (APROBADA)
      if (q.includes("VALUES ('ANFITRION', ?, NULL, ?, ?, ?, ?, 'APROBADA'")) {
        const nueva = {
          id_solicitud: seq++,
          origen: 'ANFITRION',
          rol_invitado: Number(params[0]),
          telefono_visitante: null,
          nombre_whatsapp_visitante: null,
          id_direccion: params[1],
          cedula_anfitrion: params[2],
          nombre_anfitrion: params[3],
          telefono_anfitrion: params[4],
          estado: 'APROBADA',
          token_formulario: params[5],
          motivo: null,
          datos_visitante_json: null,
        };
        solicitudes.push(nueva);
        return [{ insertId: nueva.id_solicitud }];
      }

      if (q.startsWith("UPDATE solicitudes_visita_whatsapp SET estado = 'EXPIRADA'")) {
        return [{ affectedRows: 1 }];
      }

      if (q.startsWith("UPDATE solicitudes_visita_whatsapp SET estado = 'RECHAZADA'")) {
        const sol = solicitudes.find((s) => s.id_solicitud === Number(params[0]));
        if (sol) sol.estado = 'RECHAZADA';
        return [{ affectedRows: 1 }];
      }

      return [[]];
    },
  };

  return { enviados, clienteMock, solicitudes, poolMock };
};

test('normalizarTelefonoWhatsapp formatea números locales y E.164', () => {
  assert.equal(normalizarTelefonoWhatsapp('300 123-4567', '57'), '573001234567');
  assert.equal(normalizarTelefonoWhatsapp('+57 310 999 8888', '57'), '573109998888');
  assert.equal(normalizarUltimos10Digitos('+57 310 999 8888'), '3109998888');
  assert.equal(normalizarTelefonoWhatsapp('', '57'), '');
});

test('verificarFirmaMeta valida firma HMAC-SHA256 correctamente', () => {
  const raw = Buffer.from('{"entry":[]}', 'utf8');
  const secreto = 'mi_app_secret_test';
  const firmaValida =
    'sha256=' + crypto.createHmac('sha256', secreto).update(raw).digest('hex');

  assert.equal(verificarFirmaMeta(raw, firmaValida, secreto), true);
  assert.equal(verificarFirmaMeta(raw, 'sha256=0000', secreto), false);
  assert.equal(verificarFirmaMeta(raw, undefined, secreto), false);
  assert.equal(verificarFirmaMeta(raw, undefined, ''), true);
});

test('visitante espontáneo recibe enlace inmediato y tras aprobar anfitrión recibe QR PNG', async () => {
  limpiarCacheMensajesProcesados();
  const { enviados, clienteMock, solicitudes, poolMock } = crearEntornoMock();

  // 1) Visitante escribe "Hola" -> recibe enlace inmediato sin preguntas por chat
  await procesarWebhookWhatsapp(
    poolMock,
    crearPayloadMensaje({ from: '573205550000', id: 'wamid.v.1', text: 'Hola' }),
    clienteMock
  );
  assert.equal(solicitudes.length, 1);
  assert.equal(solicitudes[0].origen, 'VISITANTE');
  assert.equal(solicitudes[0].estado, 'ESPERANDO_FORMULARIO');
  assert.match(enviados[enviados.length - 1].text, /\/registro-visita\/[a-f0-9]{48}/);

  // Deduplicación de reintento wamid.v.1
  const totalAntes = enviados.length;
  await procesarWebhookWhatsapp(
    poolMock,
    crearPayloadMensaje({ from: '573205550000', id: 'wamid.v.1', text: 'Hola' }),
    clienteMock
  );
  assert.equal(enviados.length, totalAntes);

  // 2) Simular que el visitante llenó el formulario (anfitrión + motivo + RH) -> PENDIENTE_APROBACION
  solicitudes[0].estado = 'PENDIENTE_APROBACION';
  solicitudes[0].cedula_anfitrion = '101';
  solicitudes[0].nombre_anfitrion = 'Carlos Pérez';
  solicitudes[0].telefono_anfitrion = '573001112222';
  solicitudes[0].motivo = 'Reunión comercial';
  solicitudes[0].datos_visitante_json = JSON.stringify({
    cedula: '1001234567',
    nombre_completo: 'Juan Visitante',
    id_rol: 1,
    telefono: '3205550000',
    eps: 'Sura',
    arl: 'Bolívar',
    rh: 'O+',
    motivo: 'Reunión comercial',
  });

  let guardadoBd = null;
  const serviciosUnifiMock = {
    obtenerConfiguracionUnifi: () => ({ puertasVisitante: ['p1', 'p2'], maxAccesos: 6 }),
    dividirNombreCompleto: (n) => ({ nombres: n.split(' ')[0], apellidos: n.split(' ')[1] || '.' }),
    crearVisitanteUnifi: async () => ({
      visitorId: 'vis-123',
      puertasAsignadas: ['p1', 'p2'],
      inicioTimestamp: Math.floor(Date.now() / 1000),
      finTimestamp: Math.floor(Date.now() / 1000) + 7200,
      simulado: false,
    }),
    eliminarVisitanteUnifi: async () => {},
    generarQrVisitanteUnifi: async () => ({
      bufferPng: Buffer.from([137, 80, 78, 71]),
      base64DataUrl: 'data:image/png;base64,iVBORw==',
    }),
    guardarVisitaConQrEnBd: async (_pool, datos) => {
      guardadoBd = datos;
      return { idRegistro: 42, idQr: 15 };
    },
  };

  // 3) Anfitrión pulsa "✅ Aprobar visita" -> se genera QR y se envía imagen al visitante
  await procesarWebhookWhatsapp(
    poolMock,
    crearPayloadMensaje({
      from: '573001112222',
      nombre: 'Carlos Pérez',
      id: 'wamid.v.2',
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: { id: 'aprobar_1', title: '✅ Aprobar visita' },
      },
    }),
    clienteMock,
    serviciosUnifiMock
  );

  assert.ok(guardadoBd);
  assert.equal(guardadoBd.datosPersona.rh, 'O+');
  assert.equal(guardadoBd.datosPersona.cedula, '1001234567');
  assert.equal(guardadoBd.limiteUsos, 0);
  const msgQr = enviados.find((m) => m.tipo === 'image');
  assert.ok(msgQr);
  assert.equal(msgQr.to, '573205550000');
  assert.match(msgQr.caption, /Válido hasta:/);
  assert.doesNotMatch(msgQr.caption, /accesos/i);
});

test('empleado anfitrión recibe enlace preaprobado directo sin preguntar Visitante/Proveedor', async () => {
  limpiarCacheMensajesProcesados();
  const { enviados, clienteMock, solicitudes, poolMock } = crearEntornoMock();

  // Empleado escribe "Hola" -> enlace APROBADA inmediato sin botones redundantes
  await procesarWebhookWhatsapp(
    poolMock,
    crearPayloadMensaje({
      from: '573001112222',
      nombre: 'Carlos Pérez',
      id: 'wamid.emp.1',
      text: 'Hola',
    }),
    clienteMock
  );

  assert.equal(solicitudes.length, 1);
  assert.equal(solicitudes[0].origen, 'ANFITRION');
  assert.equal(solicitudes[0].estado, 'APROBADA');
  assert.ok(solicitudes[0].token_formulario && solicitudes[0].token_formulario.length === 48);
  const msgReenviable = enviados[enviados.length - 1];
  assert.equal(msgReenviable.tipo, 'text');
  assert.equal(msgReenviable.to, '573001112222');
  assert.match(msgReenviable.text, /\/registro-visita\/[a-f0-9]{48}/);
});

test('empleado que escribe "visitante" recibe enlace de visitante externo (ESPERANDO_FORMULARIO)', async () => {
  limpiarCacheMensajesProcesados();
  const { enviados, clienteMock, solicitudes, poolMock } = crearEntornoMock();

  await procesarWebhookWhatsapp(
    poolMock,
    crearPayloadMensaje({
      from: '573001112222',
      nombre: 'Carlos Pérez',
      id: 'wamid.emp.vis.1',
      text: 'visitante',
    }),
    clienteMock
  );

  assert.equal(solicitudes.length, 1);
  assert.equal(solicitudes[0].origen, 'VISITANTE');
  assert.equal(solicitudes[0].estado, 'ESPERANDO_FORMULARIO');
  assert.match(enviados[enviados.length - 1].text, /\/registro-visita\/[a-f0-9]{48}/);
});
