import QRCode from 'qrcode';

const qrSvgCache = new Map<string, string>();

export function renderQrSvg(
  payload: string,
  options: {
    sizePx?: number;
    marginModules?: number;
    darkColor?: string;
    lightColor?: string;
    className?: string;
    ariaLabel?: string;
  } = {}
): string {
  const sizePx = options.sizePx ?? 128;
  const margin = options.marginModules ?? 2;
  const darkColor = options.darkColor ?? '#0B3D3B';
  const lightColor = options.lightColor ?? '#FFFFFF';
  const className = options.className ?? 'qr-svg';
  const ariaLabel = options.ariaLabel ?? `Kode QR untuk ${payload}`;

  const cacheKey = `${payload}|${sizePx}|${margin}|${darkColor}|${lightColor}|${className}`;
  const cached = qrSvgCache.get(cacheKey);
  if (cached) return cached;

  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const modules = qr.modules;
  const dim = modules.size;
  const viewBoxDim = dim + margin * 2;

  const paths: string[] = [];
  for (let row = 0; row < dim; row += 1) {
    let runStart = -1;
    for (let col = 0; col <= dim; col += 1) {
      const isDark = col < dim && modules.get(row, col) !== 0;
      if (isDark && runStart === -1) {
        runStart = col;
      } else if (!isDark && runStart !== -1) {
        const len = col - runStart;
        paths.push(`M${runStart + margin} ${row + margin}h${len}v1H${runStart + margin}z`);
        runStart = -1;
      }
    }
  }

  const escapedAria = ariaLabel
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${viewBoxDim} ${viewBoxDim}" shape-rendering="crispEdges" class="${className}" role="img" aria-label="${escapedAria}"><rect width="${viewBoxDim}" height="${viewBoxDim}" fill="${lightColor}" rx="2"/><path d="${paths.join('')}" fill="${darkColor}"/></svg>`;

  if (qrSvgCache.size > 40) {
    qrSvgCache.clear();
  }
  qrSvgCache.set(cacheKey, svg);
  return svg;
}
