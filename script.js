const video = document.getElementById('webcam');
const canvas = document.getElementById('overlay-canvas');
const ctx = canvas.getContext('2d');
const btnCamera = document.getElementById('btn-camera');
const btnLock = document.getElementById('btn-lock');
const modelStatus = document.getElementById('model-status');
const placeholder = document.getElementById('camera-placeholder');

let model = null;
let isLocked = false;
let draggingSlot = null;
let dragOffset = { x: 0, y: 0 };

// Posisi awal 4 slot parkir dalam rasio (0.0 - 1.0) agar responsif di semua ukuran layar
let slots = [
  { id: 'Slot A1', rx: 0.08, ry: 0.15, rw: 0.38, rh: 0.30, occupied: false },
  { id: 'Slot A2', rx: 0.54, ry: 0.15, rw: 0.38, rh: 0.30, occupied: false },
  { id: 'Slot A3', rx: 0.08, ry: 0.55, rw: 0.38, rh: 0.30, occupied: false },
  { id: 'Slot A4', rx: 0.54, ry: 0.55, rw: 0.38, rh: 0.30, occupied: false }
];

// 1. Jam & Tanggal Real-Time
function updateClock() {
  const now = new Date();
  document.getElementById('realtime-clock').textContent = now.toLocaleTimeString('id-ID', { hour12: false });
  document.getElementById('realtime-date').textContent = now.toLocaleDateString('id-ID', {
    weekday: 'long', day: 'numeric', month: 'short', year: 'numeric'
  });
}
setInterval(updateClock, 1000);
updateClock();

// 2. Inisialisasi Grafik Donat (Chart.js)
const chartCtx = document.getElementById('occupancy-chart').getContext('2d');
const occupancyChart = new Chart(chartCtx, {
  type: 'doughnut',
  data: {
    labels: ['Kosong', 'Terisi'],
    datasets: [{
      data: [4, 0],
      backgroundColor: ['#10b981', '#f43f5e'],
      borderWidth: 0
    }]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '65%',
    plugins: { legend: { display: false } }
  }
});

// 3. Muat Model AI COCO-SSD
cocoSsd.load().then(loadedModel => {
  model = loadedModel;
  modelStatus.textContent = 'Model AI Siap';
  modelStatus.className = 'text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800';
}).catch(() => {
  modelStatus.textContent = 'Gagal memuat AI (Cek Internet)';
  modelStatus.className = 'text-xs font-medium px-2.5 py-1 rounded-full bg-rose-100 text-rose-800';
});

// 4. Akses Kamera Belakang HP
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
    btnCamera.classList.replace('bg-emerald-600', 'bg-slate-400');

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

// 5. Tombol Kunci / Edit Posisi Slot
btnLock.addEventListener('click', () => {
  isLocked = !isLocked;
  btnLock.textContent = isLocked ? 'Edit Slot: Terkunci' : 'Edit Slot: Aktif';
  btnLock.classList.toggle('bg-emerald-700', isLocked);
  canvas.classList.toggle('locked', isLocked);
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
  draggingSlot = null;
}

canvas.addEventListener('mousedown', handleStart);
canvas.addEventListener('mousemove', handleMove);
window.addEventListener('mouseup', handleEnd);
canvas.addEventListener('touchstart', handleStart, { passive: false });
canvas.addEventListener('touchmove', handleMove, { passive: false });
window.addEventListener('touchend', handleEnd);

// 7. Loop Deteksi Real-Time
const targetClasses = ['car', 'truck', 'bus', 'motorcycle'];

async function detectLoop() {
  if (video.readyState === 4) {
    resizeCanvas();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    let vehicleCenters = [];

    if (model) {
      const predictions = await model.detect(video, 10, 0.35);
      predictions.forEach(pred => {
        if (targetClasses.includes(pred.class)) {
          const [x, y, w, h] = pred.bbox;
          const scaleX = canvas.width / video.videoWidth;
          const scaleY = canvas.height / video.videoHeight;

          const bx = x * scaleX, by = y * scaleY;
          const bw = w * scaleX, bh = h * scaleY;

          // Gambar bounding box kendaraan
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.fillStyle = '#38bdf8';
          ctx.font = '11px sans-serif';
          ctx.fillText(`${pred.class} ${Math.round(pred.score * 100)}%`, bx, by > 12 ? by - 4 : by + 12);

          vehicleCenters.push({ cx: bx + bw / 2, cy: by + bh / 2 });
        }
      });
    }

    // Cek setiap slot parkir
    slots.forEach(slot => {
      const sx = slot.rx * canvas.width, sy = slot.ry * canvas.height;
      const sw = slot.rw * canvas.width, sh = slot.rh * canvas.height;

      const isOccupiedNow = vehicleCenters.some(
        c => c.cx >= sx && c.cx <= sx + sw && c.cy >= sy && c.cy <= sy + sh
      );

      if (slot.occupied !== isOccupiedNow) {
        slot.occupied = isOccupiedNow;
        addLog(slot.id, isOccupiedNow);
      }

      // Gambar kotak slot (Merah = Terisi, Hijau = Kosong)
      ctx.fillStyle = slot.occupied ? 'rgba(244, 63, 94, 0.35)' : 'rgba(16, 185, 129, 0.30)';
      ctx.strokeStyle = slot.occupied ? '#f43f5e' : '#10b981';
      ctx.lineWidth = 2.5;
      ctx.fillRect(sx, sy, sw, sh);
      ctx.strokeRect(sx, sy, sw, sh);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`${slot.id} (${slot.occupied ? 'Terisi' : 'Kosong'})`, sx + 6, sy + 18);
    });

    updateDashboard();
  }
  requestAnimationFrame(detectLoop);
}

// 8. Update Dashboard & Log Riwayat
function updateDashboard() {
  const occupiedCount = slots.filter(s => s.occupied).length;
  const emptyCount = slots.length - occupiedCount;
  const rate = Math.round((occupiedCount / slots.length) * 100);

  document.getElementById('count-empty').textContent = emptyCount;
  document.getElementById('count-occupied').textContent = occupiedCount;
  document.getElementById('occupancy-rate').textContent = `${rate}%`;

  occupancyChart.data.datasets[0].data = [emptyCount, occupiedCount];
  occupancyChart.update('none');

  const badgesContainer = document.getElementById('slot-badges');
  badgesContainer.innerHTML = slots.map(s => `
    <div class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-center ${
      s.occupied ? 'bg-rose-100 text-rose-800 border border-rose-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
    }">
      ${s.id}: ${s.occupied ? 'Terisi' : 'Kosong'}
    </div>
  `).join('');
}

const logList = document.getElementById('activity-log');
let firstLog = true;

function addLog(slotName, isOccupied) {
  if (firstLog) {
    logList.innerHTML = '';
    firstLog = false;
  }
  const timeStr = new Date().toLocaleTimeString('id-ID', { hour12: false });
  const li = document.createElement('li');
  li.className = 'py-1.5 flex justify-between items-center';
  li.innerHTML = `
    <span><b>${slotName}</b> berubah menjadi <span class="${isOccupied ? 'text-rose-600 font-semibold' : 'text-emerald-600 font-semibold'}">${isOccupied ? 'Terisi' : 'Kosong'}</span></span>
    <span class="font-mono text-slate-400">${timeStr}</span>
  `;
  logList.prepend(li);
}

document.getElementById('btn-clear-log').addEventListener('click', () => {
  logList.innerHTML = '<li class="text-slate-400 py-1">Riwayat dibersihkan...</li>';
  firstLog = true;
});

updateDashboard();