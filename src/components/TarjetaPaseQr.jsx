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

const dividirLineasCanvas = (ctx, texto, maxAncho) => {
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
  return lineas.slice(0, 2);
};

const generarPdfDesdeJpegDataUrl = (jpegDataUrl, anchoPx, altoPx, anchoMm = 100, altoMm = 92) => {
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
  telefono = '',
  inicioTimestamp = null,
  finTimestamp = null,
  simulado = false,
  mostrarDescarga = true,
}) => {
  const [descargando, setDescargando] = useState(false);

  const formatearFechaHora = (fechaDate) => {
    const fecha = fechaDate.toLocaleDateString('es-CO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const hora = fechaDate.toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return `${fecha} · ${hora}`;
  };

  const fechaInicioDate = inicioTimestamp
    ? new Date(Number(inicioTimestamp) * 1000)
    : new Date();
  const textoGenerado = formatearFechaHora(fechaInicioDate);

  const textoVigencia = finTimestamp
    ? formatearFechaHora(new Date(Number(finTimestamp) * 1000))
    : '';

  const etiquetaRol =
    String(rol || '').toLowerCase() === 'proveedor' || Number(rol) === 3
      ? 'PROVEEDOR'
      : 'VISITANTE';

  const textoDocumento = [
    cedula ? `C.C. ${cedula}` : '',
    rh ? `RH ${String(rh).toUpperCase()}` : '',
    telefono ? telefono : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const destinoTexto = anfitrion || 'Lira Seguridad';
  const motivoTexto = motivo || 'Visita autorizada';

  const descargarTarjetaPdf = async () => {
    if (!qrBase64 || descargando) return;
    setDescargando(true);
    try {
      const ancho = 1080;
      const alto = 994;
      const canvas = document.createElement('canvas');
      canvas.width = ancho;
      canvas.height = alto;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, ancho, alto);

      ctx.strokeStyle = '#d1d5db';
      ctx.lineWidth = 3;
      ctx.strokeRect(12, 12, ancho - 24, alto - 24);

      const [imgLogo, imgFoto, imgQr] = await Promise.all([
        cargarImagen(logoLiraLargo).catch(() => null),
        fotoBase64 ? cargarImagen(fotoBase64).catch(() => null) : Promise.resolve(null),
        cargarImagen(qrBase64),
      ]);

      // Fila superior izquierda: Logo Lira largo + Título + Fechas
      const centroIzqX = 375;
      if (imgLogo) {
        const maxLogoW = 600;
        const maxLogoH = 185;
        const escala = Math.min(maxLogoW / imgLogo.width, maxLogoH / imgLogo.height);
        const wLogo = imgLogo.width * escala;
        const hLogo = imgLogo.height * escala;
        ctx.drawImage(imgLogo, centroIzqX - wLogo / 2, 32, wLogo, hLogo);
      }

      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.font = '800 50px "Segoe UI", Arial, sans-serif';
      ctx.fillText(etiquetaRol, centroIzqX, 276);

      ctx.fillStyle = '#1f2937';
      ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText(`Generado: ${textoGenerado}`, centroIzqX, 320);

      if (textoVigencia) {
        ctx.fillStyle = '#4b5563';
        ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
        ctx.fillText(`Válido hasta: ${textoVigencia}`, centroIzqX, 356);
      }

      // Fila superior derecha: Marco de Foto Kiosko
      const fotoW = 268;
      const fotoH = 328;
      const fotoX = ancho - fotoW - 56;
      const fotoY = 44;
      if (imgFoto) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(fotoX, fotoY, fotoW, fotoH);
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
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3;
        ctx.strokeRect(fotoX, fotoY, fotoW, fotoH);
      } else {
        ctx.fillStyle = '#f9fafb';
        ctx.fillRect(fotoX, fotoY, fotoW, fotoH);
        ctx.save();
        ctx.setLineDash([12, 8]);
        ctx.strokeStyle = '#9ca3af';
        ctx.lineWidth = 3;
        ctx.strokeRect(fotoX, fotoY, fotoW, fotoH);
        ctx.restore();

        const cxFoto = fotoX + fotoW / 2;
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(cxFoto, fotoY + 124, 42, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cxFoto, fotoY + 236, 68, Math.PI, 0, false);
        ctx.fill();

        ctx.fillStyle = '#6b7280';
        ctx.textAlign = 'center';
        ctx.font = '700 23px "Segoe UI", Arial, sans-serif';
        ctx.fillText('FOTO KIOSKO', cxFoto, fotoY + 292);
      }

      // Primera línea divisoria
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(52, 412);
      ctx.lineTo(ancho - 52, 412);
      ctx.stroke();

      // Fila media: Información a la izquierda | Código QR a la derecha
      const tamQr = 380;
      const qrX = ancho - tamQr - 46;
      const qrY = 446;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(imgQr, qrX, qrY, tamQr, tamQr);
      ctx.imageSmoothingEnabled = true;

      const filas = [
        { label: 'PARA', valor: destinoTexto.toUpperCase(), bold: true },
        { label: etiquetaRol, valor: String(nombreCompleto || '—').toUpperCase(), bold: true },
        { label: 'DOCUMENTO', valor: textoDocumento || '—', bold: true },
        { label: 'MOTIVO', valor: motivoTexto, bold: false },
      ];

      ctx.textAlign = 'left';
      let yActual = 500;
      const xLabel = 56;
      const xValor = 248;
      const maxAnchoValor = qrX - xValor - 26;

      for (const fila of filas) {
        ctx.fillStyle = '#1f2937';
        ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
        ctx.fillText(fila.label, xLabel, yActual);

        ctx.fillStyle = '#111827';
        ctx.font = fila.bold
          ? '700 25px "Segoe UI", Arial, sans-serif'
          : '500 25px "Segoe UI", Arial, sans-serif';
        const lineas = dividirLineasCanvas(ctx, fila.valor, maxAnchoValor);
        lineas.forEach((linea, idx) => {
          ctx.fillText(linea, xValor, yActual + idx * 32);
        });
        yActual += lineas.length > 1 ? 84 : 62;
      }

      // Segunda línea divisoria
      const yLinea2 = 866;
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(52, yLinea2);
      ctx.lineTo(ancho - 52, yLinea2);
      ctx.stroke();

      // Pie de página
      ctx.textAlign = 'center';
      ctx.fillStyle = '#1f2937';
      ctx.font = 'italic 600 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText(
        'Pase personal e intransferible. Horario hábil: 07:00–12:00 y 14:00–17:00.',
        ancho / 2,
        yLinea2 + 62
      );

      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.96);
      const blobPdf = generarPdfDesdeJpegDataUrl(jpegDataUrl, ancho, alto, 100, 92);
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
        <div className="pase-tarjeta-top">
          <div className="pase-tarjeta-brand">
            <img src={logoLiraLargo} alt="Lira Seguridad" className="pase-tarjeta-logo" />
            <h3 className="pase-tarjeta-titulo">{etiquetaRol}</h3>
            <p className="pase-tarjeta-fecha">Generado: {textoGenerado}</p>
            {textoVigencia && (
              <p className="pase-tarjeta-vigencia">Válido hasta: {textoVigencia}</p>
            )}
          </div>

          <div
            className={`pase-tarjeta-foto-col${fotoBase64 ? ' pase-tarjeta-foto-col--cargada' : ''}`}
          >
            {fotoBase64 ? (
              <img
                src={fotoBase64}
                alt={`Foto de ${nombreCompleto}`}
                className="pase-tarjeta-foto-img"
              />
            ) : (
              <div
                className="pase-tarjeta-foto-placeholder"
                aria-label="Espacio para foto del kiosko"
              >
                <svg
                  width="44"
                  height="44"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#9ca3af"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" />
                </svg>
                <span>Foto Kiosko</span>
              </div>
            )}
          </div>
        </div>

        <hr className="pase-tarjeta-divider" />

        <div className="pase-tarjeta-middle">
          <div className="pase-tarjeta-datos">
            <span className="pase-tarjeta-label">PARA</span>
            <span className="pase-tarjeta-valor">{destinoTexto.toUpperCase()}</span>

            <span className="pase-tarjeta-label">{etiquetaRol}</span>
            <span className="pase-tarjeta-valor">{String(nombreCompleto || '—').toUpperCase()}</span>

            <span className="pase-tarjeta-label">DOCUMENTO</span>
            <span className="pase-tarjeta-valor">{textoDocumento || '—'}</span>

            <span className="pase-tarjeta-label">MOTIVO</span>
            <span className="pase-tarjeta-valor pase-tarjeta-valor--normal">{motivoTexto}</span>
          </div>

          {qrBase64 && (
            <div className="pase-tarjeta-qr-col">
              <img
                src={qrBase64}
                alt={`Código QR de ${nombreCompleto}`}
                className={`pase-tarjeta-qr-img${simulado ? ' pase-tarjeta-qr-img--simulado' : ''}`}
              />
            </div>
          )}
        </div>

        <hr className="pase-tarjeta-divider" />

        <p className="pase-tarjeta-footer">
          Pase personal e intransferible. Horario hábil: 07:00–12:00 y 14:00–17:00.
        </p>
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
