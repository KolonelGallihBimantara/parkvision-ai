const video = document.getElementById('webcam');
const canvas = document.getElementById('overlay-canvas');
const ctx = canvas.getContext('2d');
const btnCamera = document.getElementById('btn-camera');
const btnLock = document.getElementById('btn-lock');
const btnCalibrate = document.getElementById('btn-calibrate');
const btnHelp = document.getElementById('btn-help');
const btnResetPos = document.getElementById('btn-reset-pos');
const helpPanel = document.getElementById('help-panel');
const calibrationToast = document.getElementById('calibration-toast');
const sensitivitySlider = document.getElementById('sensitivity-slider');
const sensitivityValue = document.getElementById('sensitivity-value');
const aiStatusDot = document.getElementById('ai-status-dot');
const placeholder = document.getElementById('camera-placeholder');

const offscreenCanvas = document.createElement('canvas');
const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });

const STORAGE_KEYS = {
  SLOTS: 'parkvision_slots_v1',
  SENSITIVITY: 'parkvision_sensitivity_v1'
};

const DEFAULT_SLOTS = [
  { id: 'A1', rx: 0.08, ry: 0.15, rw: 0.38, rh: 0.30 },
  { id: 'A2', rx: 0.54, ry: 0.15, rw: 0.38, rh: 0.30 },
  { id: 'A3', rx: 0.08, ry: 0.55, rw: 0.38, rh: 0.30 },
  { id: 'A4', rx: 0.54, ry: 0.55, rw: 0.38, rh: 0.30 }
];

let model = null;
let isLocked = false;
let draggingSlot = null;
let dragOffset = { x: 0, y: 0 };
let toastTimer = null;

// Muat sensitivitas dari localStorage
const savedSensitivity = localStorage.getItem(STORAGE_KEYS.SENSITIVITY);
let sensitivityThreshold = savedSensitivity !== null ? Number(savedSensitivity) : 20;
sensitivitySlider.value = sensitivityThreshold;
sensitivityValue.textContent = `${sensitivityThreshold}%`;

// Muat posisi slot dari localStorage
function loadSlots() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SLOTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === DEFAULT_SLOTS.length) {
        return parsed.map((p, idx) => ({
          id: DEFAULT_SLOTS[idx].id,
          rx: typeof p.rx === 'number' ? p.rx : DEFAULT_SLOTS[idx].rx,
          ry: typeof p.ry === 'number' ? p.ry : DEFAULT_SLOTS[idx].ry,
          rw: typeof p.rw === 'number' ? p.rw : DEFAULT_SLOTS[idx].rw,
          rh: typeof p.rh === 'number' ? p.rh : DEFAULT_SLOTS[idx].rh,
          occupied: false,
          pendingState: false,
          stableCount: 0,
          baseline: null,
          occupiedSince: null
        }));
      }
    }
  } catch (_) {
    // Abaikan error parsing localStorage
  }
  return DEFAULT_SLOTS.map(s => ({
    ...s,
    occupied: false,
    pendingState: false,
    stableCount: 0,
    baseline: null,
    occupiedSince: null
  }));
}

function saveSlotsToStorage() {
  const toSave = slots.map(({ id, rx, ry, rw, rh }) => ({ id, rx, ry, rw, rh }));
  localStorage.setItem(STORAGE_KEYS.SLOTS, JSON.stringify(toSave));
}

let slots = loadSlots();

// 1. Jam Real-Time & Update Timer Durasi Parkir
function formatDuration(ms) {
  if (!ms || ms < 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function updateClock() {
  const now = new Date();
  document.getElementById('realtime-clock').textContent = now.toLocaleTimeString('id-ID', { hour12: false });
  updateSlotTimers();
}
setInterval(updateClock, 1000);
updateClock();

// 2. Muat Model AI COCO-SSD
cocoSsd.load().then(loadedModel => {
  model = loadedModel;
  aiStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block transition-colors';
  aiStatusDot.title = 'Model AI Siap';
}).catch(() => {
  aiStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500 inline-block transition-colors';
  aiStatusDot.title = 'Gagal memuat AI (Cek Internet)';
});

// 3. Akses Kamera Belakang HP
btnCamera.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    video.srcObject = stream;
    placeholder.style.display = 'none';
    btnCamera.textContent = 'Kamera Aktif';
    btnCamera.disabled = true;
    btnCamera.className = 'bg-zinc-200 text-zinc-500 border border-zinc-300 text-xs font-medium py-2 px-3 rounded-lg cursor-default';

    video.onloadedmetadata = () => {
      resizeCanvas();
      detectLoop();
    };
  } catch (err) {
    alert('Tidak dapat mengakses kamera. Pastikan izin kamera aktif dan dibuka melalui HTTPS.');
  }
});

function resizeCanvas() {
  canvas.width = video.clientWidth;
  canvas.height = video.clientHeight;
}
window.addEventListener('resize', resizeCanvas);

// 4. Tombol Kunci / Edit Posisi Slot, Bantuan & Reset Posisi
btnLock.addEventListener('click', () => {
  isLocked = !isLocked;
  btnLock.textContent = isLocked ? 'Slot Terkunci' : 'Kunci Slot';
  btnLock.className = isLocked
    ? 'bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium py-2 px-3 rounded-lg transition'
    : 'bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 text-xs font-medium py-2 px-3 rounded-lg transition';
  canvas.classList.toggle('locked', isLocked);
});

btnHelp.addEventListener('click', () => {
  helpPanel.classList.toggle('hidden');
});

btnResetPos.addEventListener('click', () => {
  slots.forEach((slot, idx) => {
    slot.rx = DEFAULT_SLOTS[idx].rx;
    slot.ry = DEFAULT_SLOTS[idx].ry;
    slot.rw = DEFAULT_SLOTS[idx].rw;
    slot.rh = DEFAULT_SLOTS[idx].rh;
    slot.baseline = null;
  });
  saveSlotsToStorage();
  showCalibrationToast('Posisi slot dikembalikan ke default.');
});

sensitivitySlider.addEventListener('input', (e) => {
  sensitivityThreshold = Number(e.target.value);
  sensitivityValue.textContent = `${sensitivityThreshold}%`;
  localStorage.setItem(STORAGE_KEYS.SENSITIVITY, String(sensitivityThreshold));
});

// 5. Transformasi Koordinat Video (object-cover) & Kalibrasi Kosong
function getVideoCoverTransform() {
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const renderW = video.videoWidth * scale;
  const renderH = video.videoHeight * scale;
  const offsetX = (canvas.width - renderW) / 2;
  const offsetY = (canvas.height - renderH) / 2;
  return { scale, offsetX, offsetY };
}

function getSlotVideoRect(slot) {
  const { scale, offsetX, offsetY } = getVideoCoverTransform();
  // Ambil area tengah 70% dari kotak slot agar tidak terpengaruh garis tepi
  const marginX = slot.rw * 0.15;
  const marginY = slot.rh * 0.15;
  const cx = (slot.rx + marginX) * canvas.width;
  const cy = (slot.ry + marginY) * canvas.height;
  const cw = (slot.rw * 0.70) * canvas.width;
  const ch = (slot.rh * 0.70) * canvas.height;

  const vx = Math.max(0, Math.floor((cx - offsetX) / scale));
  const vy = Math.max(0, Math.floor((cy - offsetY) / scale));
  const vw = Math.max(1, Math.min(video.videoWidth - vx, Math.floor(cw / scale)));
  const vh = Math.max(1, Math.min(video.videoHeight - vy, Math.floor(ch / scale)));
  return { vx, vy, vw, vh };
}

function showCalibrationToast(message) {
  calibrationToast.textContent = message;
  calibrationToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    calibrationToast.classList.add('hidden');
  }, 3000);
}

btnCalibrate.addEventListener('click', () => {
  if (video.readyState !== 4 || !video.videoWidth) {
    alert('Nyalakan kamera terlebih dahulu sebelum melakukan kalibrasi.');
    return;
  }

  offscreenCanvas.width = video.videoWidth;
  offscreenCanvas.height = video.videoHeight;
  offscreenCtx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);

  slots.forEach(slot => {
    const { vx, vy, vw, vh } = getSlotVideoRect(slot);
    const imgData = offscreenCtx.getImageData(vx, vy, vw, vh);
    slot.baseline = {
      data: new Uint8ClampedArray(imgData.data),
      width: vw,
      height: vh
    };
  });

  showCalibrationToast('Kalibrasi berhasil! Referensi slot kosong disimpan.');
});

// 6. Drag Kotak Slot (Mendukung Sentuhan HP & Mouse)
function getPointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function handleStart(e) {
  if (isLocked) return;
  const pos = getPointerPos(e);
  for (let i = slots.length - 1; i >= 0; i--) {
    const s = slots[i];
    const sx = s.rx * canvas.width, sy = s.ry * canvas.height;
    const sw = s.rw * canvas.width, sh = s.rh * canvas.height;
    if (pos.x >= sx && pos.x <= sx + sw && pos.y >= sy && pos.y <= sy + sh) {
      draggingSlot = s;
      dragOffset = { x: pos.x - sx, y: pos.y - sy };
      break;
    }
  }
}

function handleMove(e) {
  if (!draggingSlot || isLocked) return;
  e.preventDefault();
  const pos = getPointerPos(e);
  draggingSlot.rx = Math.max(0, Math.min(1 - draggingSlot.rw, (pos.x - dragOffset.x) / canvas.width));
  draggingSlot.ry = Math.max(0, Math.min(1 - draggingSlot.rh, (pos.y - dragOffset.y) / canvas.height));
}

function handleEnd() {
  if (draggingSlot) {
    saveSlotsToStorage();
    draggingSlot = null;
  }
}

canvas.addEventListener('mousedown', handleStart);
canvas.addEventListener('mousemove', handleMove);
window.addEventListener('mouseup', handleEnd);
canvas.addEventListener('touchstart', handleStart, { passive: false });
canvas.addEventListener('touchmove', handleMove, { passive: false });
window.addEventListener('touchend', handleEnd);

// 7. Loop Deteksi Real-Time (Hibrida: COCO-SSD + Kalibrasi Background)
const targetClasses = ['car', 'truck', 'bus', 'motorcycle', 'toy', 'skateboard'];
const PIXEL_INTENSITY_DIFF_THRESHOLD = 28;
const DEBOUNCE_FRAMES = 5;

function isSlotChangedFromBaseline(slot) {
  if (!slot.baseline) return false;
  const { vx, vy, vw, vh } = getSlotVideoRect(slot);
  if (vw !== slot.baseline.width || vh !== slot.baseline.height) return false;

  const currentData = offscreenCtx.getImageData(vx, vy, vw, vh).data;
  const baseData = slot.baseline.data;
  const totalPixels = vw * vh;
  let changedPixels = 0;

  for (let i = 0; i < currentData.length; i += 4) {
    const diffR = Math.abs(currentData[i] - baseData[i]);
    const diffG = Math.abs(currentData[i + 1] - baseData[i + 1]);
    const diffB = Math.abs(currentData[i + 2] - baseData[i + 2]);
    const avgDiff = (diffR + diffG + diffB) / 3;
    if (avgDiff > PIXEL_INTENSITY_DIFF_THRESHOLD) {
      changedPixels++;
    }
  }

  const changedPercent = (changedPixels / totalPixels) * 100;
  return changedPercent > sensitivityThreshold;
}

async function detectLoop() {
  if (video.readyState === 4) {
    resizeCanvas();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Salin frame video asli ke offscreen canvas untuk analisis piksel
    if (offscreenCanvas.width !== video.videoWidth || offscreenCanvas.height !== video.videoHeight) {
      offscreenCanvas.width = video.videoWidth;
      offscreenCanvas.height = video.videoHeight;
    }
    offscreenCtx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);

    const { scale, offsetX, offsetY } = getVideoCoverTransform();
    let vehicleCenters = [];

    if (model) {
      const predictions = await model.detect(video, 10, 0.15);
      predictions.forEach(pred => {
        if (targetClasses.includes(pred.class)) {
          const [x, y, w, h] = pred.bbox;
          const bx = x * scale + offsetX;
          const by = y * scale + offsetY;
          const bw = w * scale;
          const bh = h * scale;

          // Gambar bounding box kendaraan tipis
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx, by, bw, bh);

          vehicleCenters.push({ cx: bx + bw / 2, cy: by + bh / 2 });
        }
      });
    }

    // Cek setiap slot parkir
    slots.forEach(slot => {
      const sx = slot.rx * canvas.width, sy = slot.ry * canvas.height;
      const sw = slot.rw * canvas.width, sh = slot.rh * canvas.height;

      const isAiOccupied = vehicleCenters.some(
        c => c.cx >= sx && c.cx <= sx + sw && c.cy >= sy && c.cy <= sy + sh
      );
      const isBgOccupied = isSlotChangedFromBaseline(slot);
      const rawOccupied = isAiOccupied || isBgOccupied;

      // Stabilisasi status (anti-flicker / debounce 5 frame berturut-turut)
      if (rawOccupied !== slot.occupied) {
        if (rawOccupied === slot.pendingState) {
          slot.stableCount++;
        } else {
          slot.pendingState = rawOccupied;
          slot.stableCount = 1;
        }

        if (slot.stableCount >= DEBOUNCE_FRAMES) {
          slot.occupied = rawOccupied;
          slot.stableCount = 0;

          if (slot.occupied) {
            slot.occupiedSince = Date.now();
            addLog(slot.id, true, null);
          } else {
            const durationMs = slot.occupiedSince ? Date.now() - slot.occupiedSince : 0;
            slot.occupiedSince = null;
            addLog(slot.id, false, durationMs);
          }
          updateDashboard();
        }
      } else {
        slot.pendingState = slot.occupied;
        slot.stableCount = 0;
      }

      // Gambar kotak slot (Merah = Terisi, Hijau = Kosong)
      ctx.fillStyle = slot.occupied ? 'rgba(244, 63, 94, 0.22)' : 'rgba(16, 185, 129, 0.16)';
      ctx.strokeStyle = slot.occupied ? '#f43f5e' : '#10b981';
      ctx.lineWidth = 2;
      ctx.fillRect(sx, sy, sw, sh);
      ctx.strokeRect(sx, sy, sw, sh);

      // Label pill ringkas di pojok kiri atas ("A1", "A2", dst.)
      const pillW = 28;
      const pillH = 18;
      ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
      ctx.beginPath();
      ctx.roundRect(sx + 5, sy + 5, pillW, pillH, 4);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 11px sans-serif';
      ctx.fillText(slot.id, sx + 11, sy + 18);
    });
  }
  requestAnimationFrame(detectLoop);
}

// 8. Update Dashboard, Denah 2D & Timer Durasi
function updateDashboard() {
  const occupiedCount = slots.filter(s => s.occupied).length;
  const emptyCount = slots.length - occupiedCount;
  const rate = Math.round((occupiedCount / slots.length) * 100);

  document.getElementById('count-empty').textContent = emptyCount;
  document.getElementById('count-occupied').textContent = occupiedCount;
  document.getElementById('occupancy-rate').textContent = `${rate}%`;

  const badgesContainer = document.getElementById('slot-badges');
  badgesContainer.innerHTML = slots.map(s => {
    const durationStr = s.occupied && s.occupiedSince ? formatDuration(Date.now() - s.occupiedSince) : '00:00';
    return `
      <div class="p-3 rounded-lg border transition-colors ${
        s.occupied
          ? 'bg-rose-50/70 border-rose-200'
          : 'bg-emerald-50/60 border-emerald-200'
      }">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-zinc-900">${s.id}</span>
          <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full ${
            s.occupied
              ? 'bg-rose-100 text-rose-700'
              : 'bg-emerald-100 text-emerald-700'
          }">
            ${s.occupied ? 'Terisi' : 'Kosong'}
          </span>
        </div>
        <div class="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
          <span>Durasi</span>
          <span id="timer-${s.id}" class="font-mono font-semibold text-zinc-800 tabular-nums">${durationStr}</span>
        </div>
      </div>
    `;
  }).join('');
}

function updateSlotTimers() {
  slots.forEach(s => {
    const el = document.getElementById(`timer-${s.id}`);
    if (el) {
      el.textContent = s.occupied && s.occupiedSince ? formatDuration(Date.now() - s.occupiedSince) : '00:00';
    }
  });
}

const logList = document.getElementById('activity-log');
let firstLog = true;

function addLog(slotName, isOccupied, durationMs) {
  if (firstLog) {
    logList.innerHTML = '';
    firstLog = false;
  }
  const timeStr = new Date().toLocaleTimeString('id-ID', { hour12: false });
  const durationNote = !isOccupied && durationMs ? ` <span class="text-zinc-400">(${formatDuration(durationMs)})</span>` : '';
  const li = document.createElement('li');
  li.className = 'py-1.5 flex justify-between items-center gap-2';
  li.innerHTML = `
    <span class="text-zinc-700">
      <b class="text-zinc-900">${slotName}</b>
      <span class="${isOccupied ? 'text-rose-600 font-medium' : 'text-emerald-600 font-medium'}">
        ${isOccupied ? 'Masuk' : 'Keluar'}
      </span>${durationNote}
    </span>
    <span class="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">${timeStr}</span>
  `;
  logList.prepend(li);
}

document.getElementById('btn-clear-log').addEventListener('click', () => {
  logList.innerHTML = '<li class="text-zinc-400 py-1.5">Riwayat dibersihkan...</li>';
  firstLog = true;
});

updateDashboard();
