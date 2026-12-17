function renderTapIndicator(targetXPercent: number, targetYPercent: number, label: string): string {
  return `
    <div
      class="ios-tap-hotspot"
      data-loop-anim="true"
      aria-label="Animasi ketuk tombol ${label}"
      style="transform: translate3d(${targetXPercent}%, ${targetYPercent}%, 0);"
    >
      <span class="ios-tap-ripple" data-loop-anim="true"></span>
      <span class="ios-tap-dot" data-loop-anim="true"></span>
    </div>
  `;
}

export function renderIphoneMockup(
  step: number,
  ip: string,
  port: number,
  step4Done: boolean,
  lastFilename?: string
): string {
  const baseUrl = `http://${ip}:${port}`;

  let bodyHtml = '';
  let hotspotHtml = '';

  if (step === 1) {
    bodyHtml = `
      <div class="ios-header">
        <span>Wi-Fi</span>
        <span style="color:#007AFF;font-weight:600;">Connected</span>
      </div>
      <div class="ios-card">
        <div class="ios-toggle-row">
          <span>Wi-Fi</span>
          <div class="ios-switch"></div>
        </div>
        <div class="ios-field-row" style="margin-top:8px;">
          <span>Jaringan</span>
          <span class="ios-pill-val">WiFi Sama dgn PC</span>
        </div>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;margin-bottom:6px;">Pairing QR Pindahin</div>
        <div class="ios-field-row">
          <span>Alamat</span>
          <span class="ios-pill-val tabular-nums">${baseUrl}</span>
        </div>
        <div class="ios-field-row">
          <span>Autentikasi</span>
          <span class="ios-pill-val">Scan QR (Tanpa PIN)</span>
        </div>
      </div>
      <div class="ios-card" style="font-size:11px;color:#4B5563;">
        Settings &gt; Privacy &gt; Local Network &gt; Shortcuts: ON
      </div>
    `;
    hotspotHtml = renderTapIndicator(76, 26, 'Wi-Fi Toggle');
  } else if (step === 2) {
    bodyHtml = `
      <div class="ios-header">
        <span>Shortcuts</span>
        <span style="color:#007AFF;">+ Done</span>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;font-size:13px;">Kirim ke PC</div>
        <div class="ios-toggle-row" style="margin-top:8px;padding-top:8px;border-top:1px solid #F3F4F6;">
          <span>Show in Share Sheet</span>
          <div class="ios-switch"></div>
        </div>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">1. Scan QR or Barcode</div>
        <div style="font-size:11px;color:#6B7280;">Hasil scan disimpan otomatis</div>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">2. Repeat with Each</div>
        <div class="ios-field-row">
          <span>Item in</span>
          <span class="ios-pill-val">Shortcut Input</span>
        </div>
      </div>
    `;
    hotspotHtml = renderTapIndicator(78, 32, 'Show in Share Sheet');
  } else if (step === 3) {
    bodyHtml = `
      <div class="ios-header">
        <span>Kirim ke PC</span>
        <span style="color:#007AFF;">POST</span>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">Get Contents of URL</div>
        <div class="ios-field-row">
          <span>URL</span>
          <span class="ios-pill-val">[QR/Bar Code]/upload</span>
        </div>
        <div class="ios-field-row">
          <span>Method</span>
          <span class="ios-pill-val">POST</span>
        </div>
        <div class="ios-field-row">
          <span>Request Body</span>
          <span class="ios-pill-val">Form</span>
        </div>
        <div class="ios-field-row">
          <span>File · key "file"</span>
          <span class="ios-pill-val">Repeat Item</span>
        </div>
      </div>
      <div class="ios-action-block" style="opacity:0.78;">
        <div class="ios-action-title">End Repeat</div>
      </div>
      <div class="ios-card" style="font-size:11px;color:#4B5563;">
        Tidak perlu isi Headers atau PIN — cukup variabel hasil Scan QR.
      </div>
    `;
    hotspotHtml = renderTapIndicator(74, 54, 'Request Body Form');
  } else if (step === 4) {
    bodyHtml = `
      <div class="ios-header">
        <span>Photos</span>
        <span style="color:#007AFF;">Share</span>
      </div>
      <div class="ios-card" style="background:linear-gradient(135deg,#0B3D3B,#14B8A6);color:#FFFFFF;padding:14px 12px;text-align:center;">
        <div style="font-size:11px;opacity:0.88;">1 Foto Dipilih</div>
        <div style="font-weight:700;font-size:14px;margin-top:4px;">Share → Kirim ke PC</div>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;margin-bottom:8px;">Scan QR di Layar PC</div>
        <div class="ios-blue-btn" style="background:${step4Done ? '#0F766E' : '#007AFF'};">
          ${step4Done ? `Terkirim: ${lastFilename || 'Foto'}` : 'Arahkan Kamera ke QR'}
        </div>
      </div>
      <div class="ios-card" style="font-size:11px;color:#4B5563;">
        Pilih <strong>Always Allow</strong> saat iOS meminta izin kamera &amp; kirim ke ${ip}.
      </div>
    `;
    hotspotHtml = step4Done ? '' : renderTapIndicator(50, 56, 'Arahkan Kamera ke QR');
  } else if (step === 5) {
    bodyHtml = `
      <div class="ios-header">
        <span>Shortcuts</span>
        <span style="color:#007AFF;">GET</span>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;font-size:13px;">Ambil dari PC</div>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">1. Scan QR or Barcode</div>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">2. Get Contents of URL</div>
        <div class="ios-field-row">
          <span>URL</span>
          <span class="ios-pill-val">[QR/Bar Code]/download</span>
        </div>
        <div class="ios-field-row">
          <span>Method</span>
          <span class="ios-pill-val">GET</span>
        </div>
      </div>
      <div class="ios-action-block">
        <div class="ios-action-title">3. Save File</div>
        <div class="ios-toggle-row">
          <span>Ask Where to Save</span>
          <div class="ios-switch"></div>
        </div>
      </div>
    `;
    hotspotHtml = renderTapIndicator(78, 84, 'Ask Where to Save');
  } else if (step === 6) {
    bodyHtml = `
      <div class="ios-header">
        <span>Ambil dari PC</span>
        <span style="color:#007AFF;">Run</span>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;margin-bottom:4px;">1. Scan QR → Ambil File</div>
        <div style="font-size:11px;color:#6B7280;">Mengunduh file terbaru dari folder Keluar PC...</div>
      </div>
      <div class="ios-card" style="border:1px solid #007AFF;">
        <div style="font-weight:700;font-size:12px;color:#007AFF;">2. Pilih Lokasi Simpan</div>
        <div class="ios-field-row" style="margin-top:8px;">
          <span>On My iPhone</span>
          <span class="ios-pill-val">Downloads</span>
        </div>
        <div class="ios-blue-btn" style="margin-top:10px;">Save</div>
      </div>
    `;
    hotspotHtml = renderTapIndicator(50, 74, 'Save');
  } else {
    bodyHtml = `
      <div class="ios-header">
        <span>Home Screen</span>
        <span style="color:#007AFF;">Ready</span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px;">
        <div class="ios-card" style="background:linear-gradient(135deg,#0B3D3B,#115E59);color:#FFFFFF;text-align:center;padding:14px 8px;">
          <div style="font-size:16px;font-weight:700;color:#5EEAD4;">↑</div>
          <div style="font-size:11px;font-weight:700;margin-top:4px;">Kirim ke PC</div>
        </div>
        <div class="ios-card" style="background:linear-gradient(135deg,#115E59,#14B8A6);color:#FFFFFF;text-align:center;padding:14px 8px;">
          <div style="font-size:16px;font-weight:700;color:#FFFFFF;">↓</div>
          <div style="font-size:11px;font-weight:700;margin-top:4px;">Ambil dari PC</div>
        </div>
      </div>
      <div class="ios-card">
        <div style="font-weight:700;margin-bottom:4px;">Add to Home Screen</div>
        <div style="font-size:11px;color:#4B5563;">Cukup ketuk shortcut lalu scan QR di PC — tanpa ketik IP atau PIN.</div>
      </div>
    `;
    hotspotHtml = renderTapIndicator(29, 36, 'Shortcut Home Screen');
  }

  return `
    <div class="iphone-stage">
      <div class="iphone-frame" aria-label="Mockup layar iPhone langkah ${step}">
        <div class="iphone-screen">
          <div class="iphone-island"></div>
          <div class="iphone-status-bar">
            <span class="tabular-nums">09:41</span>
            <span>Wi-Fi</span>
          </div>
          ${bodyHtml}
          ${hotspotHtml}
        </div>
      </div>
    </div>
  `;
}
