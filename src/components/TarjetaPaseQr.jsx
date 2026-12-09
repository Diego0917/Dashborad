import { useState } from 'react';
import logoLiraLargo from '../assets/Logo-lira-largo.png';
import './TarjetaPaseQr.css';

const cargarImagen = (src) =>
  new Promise((resolver, rechazar) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolver(img);
    img.onerror = rechazar;
    img.src = src;
  });

const dividirLineasCanvas = (ctx, texto, maxAncho, maxLineas = 2) => {
  const palabras = String(texto || '').split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return ['—'];
  const lineas = [];
  let actual = palabras[0];
  for (let i = 1; i < palabras.length; i += 1) {
    const prueba = `${actual} ${palabras[i]}`;
    if (ctx.measureText(prueba).width <= maxAncho) {
      actual = prueba;
    } else {
      lineas.push(actual);
      actual = palabras[i];
    }
  }
  lineas.push(actual);
  return lineas.slice(0, maxLineas);
};

const dibujarRectRedondeado = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
};

const generarPdfDesdeJpegDataUrl = (jpegDataUrl, anchoPx, altoPx, anchoMm = 80, altoMm = 108) => {
  const base64 = jpegDataUrl.split(',')[1] || '';
  const binStr = atob(base64);
  const jpegBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    jpegBytes[i] = binStr.charCodeAt(i);
  }

  const encoder = new TextEncoder();
  const ptPorMm = 72 / 25.4;
  const wPt = (anchoMm * ptPorMm).toFixed(2);
  const hPt = (altoMm * ptPorMm).toFixed(2);

  const partes = [];
  const offsets = [0];
  let longitudTotal = 0;

  const agregarBytes = (bytes) => {
    partes.push(bytes);
    longitudTotal += bytes.length;
  };
  const agregarTexto = (texto) => agregarBytes(encoder.encode(texto));

  agregarTexto('%PDF-1.4\n');
  agregarBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets.push(longitudTotal);
  agregarTexto('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(longitudTotal);
  agregarTexto('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets.push(longitudTotal);
  agregarTexto(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(longitudTotal);
  agregarTexto(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${anchoPx} /Height ${altoPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  agregarBytes(jpegBytes);
  agregarTexto('\nendstream\nendobj\n');

  const contenido = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q`;
  offsets.push(longitudTotal);
  agregarTexto(
    `5 0 obj\n<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream\nendobj\n`
  );

  const inicioXref = longitudTotal;
  agregarTexto(`xref\n0 ${offsets.length}\n`);
  agregarTexto('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    agregarTexto(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  agregarTexto(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF`
  );

  return new Blob(partes, { type: 'application/pdf' });
};

const TarjetaPaseQr = ({
  qrBase64,
  fotoBase64 = '',
  nombreCompleto = '',
  cedula = '',
  rol = 'Visitante',
  anfitrion = 'Lira Seguridad',
  motivo = '',
  rh = '',
  inicioTimestamp = null,
  finTimestamp = null,
  simulado = false,
  mostrarDescarga = true,
}) => {
  const [descargando, setDescargando] = useState(false);

  const formatearFechaPase = (fechaDate) => {
    const mes = fechaDate
      .toLocaleDateString('es-CO', { month: 'short' })
      .replace('.', '');
    const dia = fechaDate.getDate();
    const hora = fechaDate.toLocaleTimeString('es-CO', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${mes} ${dia}, ${hora}`;
  };

  const fechaInicioDate = inicioTimestamp
    ? new Date(Number(inicioTimestamp) * 1000)
    : new Date();
  const textoLlegada = formatearFechaPase(fechaInicioDate);

  const textoVencimiento = finTimestamp
    ? formatearFechaPase(new Date(Number(finTimestamp) * 1000))
    : '—';

  const etiquetaRol =
    String(rol || '').toLowerCase() === 'proveedor' || Number(rol) === 3
      ? 'PROVEEDOR'
      : 'VISITANTE';

  const textoDocumento = [
    cedula ? `C.C. ${cedula}` : '',
    rh ? `RH ${String(rh).toUpperCase()}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const destinoTexto = anfitrion || 'Lira Seguridad';
  const motivoTexto = motivo || 'Visita autorizada';

  const descargarTarjetaPdf = async () => {
    if (!qrBase64 || descargando) return;
    setDescargando(true);
    try {
      const ancho = 860;
      const alto = 1380;
      const canvas = document.createElement('canvas');
      canvas.width = ancho;
      canvas.height = alto;
      const ctx = canvas.getContext('2d');

      // Fondo azul corporativo estilo pase
      ctx.fillStyle = '#0057cc';
      ctx.fillRect(0, 0, ancho, alto);

      const [imgLogo, imgFoto, imgQr] = await Promise.all([
        cargarImagen(logoLiraLargo).catch(() => null),
        fotoBase64 ? cargarImagen(fotoBase64).catch(() => null) : Promise.resolve(null),
        cargarImagen(qrBase64),
      ]);

      const padX = 56;

      // Encabezado: Rol a la izquierda | Logo de Lira en la esquina superior derecha
      ctx.save();
      dibujarRectRedondeado(ctx, padX, 46, 178, 46, 23);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = '700 21px "Segoe UI", Arial, sans-serif';
      ctx.fillText(etiquetaRol, padX + 89, 77);

      const badgeW = 264;
      const badgeH = 74;
      const badgeX = ancho - padX - badgeW;
      const badgeY = 34;
      if (imgLogo) {
        ctx.save();
        dibujarRectRedondeado(ctx, badgeX, badgeY, badgeW, badgeH, 16);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();

        const maxLogoW = badgeW - 28;
        const maxLogoH = badgeH - 16;
        const escala = Math.min(maxLogoW / imgLogo.width, maxLogoH / imgLogo.height);
        const wLogo = imgLogo.width * escala;
        const hLogo = imgLogo.height * escala;
        ctx.drawImage(
          imgLogo,
          badgeX + (badgeW - wLogo) / 2,
          badgeY + (badgeH - hLogo) / 2,
          wLogo,
          hLogo
        );
      }

      // Marco de Foto grande y centrado arriba del Nombre
      const fotoW = 250;
      const fotoH = 296;
      const fotoX = (ancho - fotoW) / 2;
      const fotoY = 132;
      if (imgFoto) {
        ctx.save();
        dibujarRectRedondeado(ctx, fotoX, fotoY, fotoW, fotoH, 24);
        ctx.clip();
        const escalaFoto = Math.max(fotoW / imgFoto.width, fotoH / imgFoto.height);
        const wDib = imgFoto.width * escalaFoto;
        const hDib = imgFoto.height * escalaFoto;
        ctx.drawImage(
          imgFoto,
          fotoX + (fotoW - wDib) / 2,
          fotoY + (fotoH - hDib) / 2,
          wDib,
          hDib
        );
        ctx.restore();
        ctx.save();
        dibujarRectRedondeado(ctx, fotoX, fotoY, fotoW, fotoH, 24);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        dibujarRectRedondeado(ctx, fotoX, fotoY, fotoW, fotoH, 24);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
        ctx.fill();
        ctx.setLineDash([12, 8]);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.restore();

        const cxFoto = fotoX + fotoW / 2;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.74)';
        ctx.beginPath();
        ctx.arc(cxFoto, fotoY + 86, 34, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cxFoto, fotoY + 176, 54, Math.PI, 0, false);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.textAlign = 'center';
        ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
        ctx.fillText('La foto se tomará', cxFoto, fotoY + 236);
        ctx.fillText('al llegar al', cxFoto, fotoY + 260);
        ctx.fillText('establecimiento', cxFoto, fotoY + 284);
      }

      // Bloque Nombre (debajo de la foto)
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.74)';
      ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText('Nombre', padX, 474);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 50px "Segoe UI", Arial, sans-serif';
      const lineasNombre = dividirLineasCanvas(ctx, nombreCompleto || 'Invitado', ancho - padX * 2, 2);
      lineasNombre.forEach((linea, idx) => {
        ctx.fillText(linea, padX, 534 + idx * 58);
      });

      const yFechas = lineasNombre.length > 1 ? 644 : 604;
      const col2X = ancho / 2 + 12;

      // Fila de fechas: LLEGADA A | VENCIMIENTO
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
      ctx.fillText('LLEGADA A', padX, yFechas);
      ctx.fillText('VENCIMIENTO', col2X, yFechas);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 31px "Segoe UI", Arial, sans-serif';
      ctx.fillText(textoLlegada, padX, yFechas + 42);
      ctx.fillText(textoVencimiento, col2X, yFechas + 42);

      // Fila: PERSONA / ÁREA A VISITAR
      const yDestino = yFechas + 104;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
      ctx.fillText('PERSONA / ÁREA A VISITAR', padX, yDestino);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 32px "Segoe UI", Arial, sans-serif';
      const lineasDestino = dividirLineasCanvas(ctx, destinoTexto, ancho - padX * 2, 1);
      ctx.fillText(lineasDestino[0], padX, yDestino + 42);

      // Fila: DOCUMENTO | MOTIVO
      const yExtra = yDestino + 96;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
      ctx.fillText('DOCUMENTO', padX, yExtra);
      ctx.fillText('MOTIVO', col2X, yExtra);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 25px "Segoe UI", Arial, sans-serif';
      ctx.fillText(textoDocumento || '—', padX, yExtra + 36);
      const lineasMotivo = dividirLineasCanvas(ctx, motivoTexto, ancho - col2X - padX, 1);
      ctx.fillText(lineasMotivo[0], col2X, yExtra + 36);

      // Contenedor blanco redondeado con el código QR grande y centrado
      const qrBoxTam = 456;
      const qrBoxX = (ancho - qrBoxTam) / 2;
      const qrBoxY = yExtra + 70;
      ctx.save();
      dibujarRectRedondeado(ctx, qrBoxX, qrBoxY, qrBoxTam, qrBoxTam, 28);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();

      const tamQr = 420;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        imgQr,
        qrBoxX + (qrBoxTam - tamQr) / 2,
        qrBoxY + (qrBoxTam - tamQr) / 2,
        tamQr,
        tamQr
      );
      ctx.imageSmoothingEnabled = true;

      // Pie discreto con horario hábil
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.font = '500 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText(
        'Horario hábil: 07:00–12:00 y 14:00–17:00',
        ancho / 2,
        alto - 28
      );

      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.96);
      const blobPdf = generarPdfDesdeJpegDataUrl(jpegDataUrl, ancho, alto, 80, 128);
      const urlPdf = URL.createObjectURL(blobPdf);
      const enlace = document.createElement('a');
      enlace.href = urlPdf;
      enlace.download = `pase_${etiquetaRol.toLowerCase()}_${cedula || 'lira'}.pdf`;
      document.body.appendChild(enlace);
      enlace.click();
      document.body.removeChild(enlace);
      setTimeout(() => URL.revokeObjectURL(urlPdf), 2000);
    } catch {
      window.print();
    } finally {
      setDescargando(false);
    }
  };

  return (
    <div className="pase-tarjeta-wrapper">
      <div className="pase-tarjeta">
        {/* Encabezado: Rol a la izquierda | Logo de la empresa en la esquina superior derecha */}
        <div className="pase-tarjeta-header">
          <span className="pase-tarjeta-rol-pill">{etiquetaRol}</span>
          <div className="pase-tarjeta-logo-badge">
            <img src={logoLiraLargo} alt="Lira Seguridad" className="pase-tarjeta-logo" />
          </div>
        </div>

        {/* Marco de Foto grande y centrado arriba del Nombre */}
        <div className="pase-tarjeta-foto-row">
          <div
            className={`pase-tarjeta-foto-box${fotoBase64 ? ' pase-tarjeta-foto-box--cargada' : ''}`}
            aria-label="Espacio para foto del visitante"
          >
            {fotoBase64 ? (
              <img
                src={fotoBase64}
                alt={`Foto de ${nombreCompleto}`}
                className="pase-tarjeta-foto-img"
              />
            ) : (
              <>
                <svg
                  width="48"
                  height="48"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.8)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" />
                </svg>
                <span className="pase-tarjeta-foto-label">
                  La foto se tomará al llegar al establecimiento
                </span>
              </>
            )}
          </div>
        </div>

        <div className="pase-tarjeta-bloque">
          <span className="pase-tarjeta-etiqueta pase-tarjeta-etiqueta--normal">Nombre</span>
          <h3 className="pase-tarjeta-nombre">{nombreCompleto || 'Invitado'}</h3>
        </div>

        <div className="pase-tarjeta-grid-2">
          <div>
            <span className="pase-tarjeta-etiqueta">LLEGADA A</span>
            <p className="pase-tarjeta-valor">{textoLlegada}</p>
          </div>
          <div>
            <span className="pase-tarjeta-etiqueta">VENCIMIENTO</span>
            <p className="pase-tarjeta-valor">{textoVencimiento}</p>
          </div>
        </div>

        <div className="pase-tarjeta-bloque">
          <span className="pase-tarjeta-etiqueta">PERSONA / ÁREA A VISITAR</span>
          <p className="pase-tarjeta-valor pase-tarjeta-valor--grande">{destinoTexto}</p>
        </div>

        <div className="pase-tarjeta-grid-2">
          <div>
            <span className="pase-tarjeta-etiqueta">DOCUMENTO</span>
            <p className="pase-tarjeta-valor">{textoDocumento || '—'}</p>
          </div>
          <div>
            <span className="pase-tarjeta-etiqueta">MOTIVO</span>
            <p className="pase-tarjeta-valor">{motivoTexto}</p>
          </div>
        </div>

        {qrBase64 && (
          <div className="pase-tarjeta-qr-card">
            <img
              src={qrBase64}
              alt={`Código QR de ${nombreCompleto}`}
              className={`pase-tarjeta-qr-img${simulado ? ' pase-tarjeta-qr-img--simulado' : ''}`}
            />
          </div>
        )}

        <p className="pase-tarjeta-footer">Horario hábil: 07:00–12:00 y 14:00–17:00</p>
      </div>

      {mostrarDescarga && qrBase64 && !simulado && (
        <div className="pase-tarjeta-acciones">
          <button
            type="button"
            className="download-qr-button"
            onClick={descargarTarjetaPdf}
            disabled={descargando}
          >
            {descargando ? 'Generando PDF...' : 'Descargar Tarjeta QR (PDF)'}
          </button>
        </div>
      )}
    </div>
  );
};

export default TarjetaPaseQr;
