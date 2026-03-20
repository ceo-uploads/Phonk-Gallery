// app.js — Full Player + Explore Plugin Integration

const audio = document.getElementById('audio');
const cover = document.getElementById('cover');
const coverGlow = document.getElementById('coverGlow');
const titleEl = document.getElementById('title');
const artistEl = document.getElementById('artist');
const playBtn = document.getElementById('playBtn');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const progress = document.getElementById('progress');
const currentTimeSpan = document.getElementById('currentTime');
const durationSpan = document.getElementById('durationTime');
const volume = document.getElementById('volume');
const shuffleBtn = document.getElementById('shuffleBtn');
const loopBtn = document.getElementById('loopBtn');
const canvas = document.getElementById('visualizerCanvas');

let tracks = [];
let currentIndex = 0;
let isPlaying = false;
let isShuffle = false;
let isLoop = false;

// WebAudio
let audioCtx = null;
let analyser = null;
let sourceNode = null;
let dataArray = null;
let rafId = null;
let coverViz = null;

// ---------------------- Load Tracks ----------------------
async function loadTracks() {
    try {
        const res = await fetch('tracks.json');
        if (!res.ok) throw new Error('tracks.json not found');
        const raw = await res.json();
        tracks = raw.map(p => typeof p === 'string'
            ? { src: p, title: p.split('/').pop().replace('.mp3', ''), artist: 'Unknown Artist', cover: 'tracks/default.jpg' }
            : { src: p.src, title: p.title || p.src.split('/').pop().replace('.mp3', ''), artist: p.artist || 'Unknown Artist', cover: p.cover || 'tracks/default.jpg' }
        );


        // Check localStorage for previously selected track
        const saved = localStorage.getItem('phonk_current_track');
        if (saved) {
            const savedTrack = JSON.parse(saved);
            let idx = tracks.findIndex(t => t.src === savedTrack.src);
            if (idx === -1) {
                tracks.unshift(savedTrack);
                idx = 0;
            }
            currentIndex = idx;
        } else {
            currentIndex = 0;
        }

        loadTrack(currentIndex);
    } catch (e) {
        console.error('Failed to load tracks', e);
    }
}

// ---------------------- Load Single Track ----------------------
function loadTrack(i) {
    const t = tracks[i];
    if (!t) return;
    currentIndex = i;

    const defaultCover = 'tracks/default.jpg';
    const defaultAudio = 'tracks/default.mp3';

    if (titleEl) titleEl.textContent = t.title || 'Unknown Title';
    if (artistEl) artistEl.textContent = t.artist || 'Unknown Artist';

    if (cover) {
        cover.src = t.cover || defaultCover;
        cover.onerror = () => { cover.src = defaultCover; }; // fallback if image missing
        cover.style.transition = 'transform 0.2s ease, filter 0.2s ease';
        cover.style.filter = 'brightness(1) saturate(1)';
        cover.style.transform = 'scale(1)';
    }

    if (audio) {
        audio.src = t.src || defaultAudio;
        audio.onerror = () => { audio.src = defaultAudio; }; // fallback if audio missing
        audio.crossOrigin = 'anonymous';
    }

    if (progress) progress.value = 0;
    if (currentTimeSpan) currentTimeSpan.textContent = '0:00';
    if (durationSpan) durationSpan.textContent = '0:00';
}

// ---------------------- Play / Pause ----------------------
async function playAudio() {
    if (!audio || !audio.src) return;
    try {
        if (!audioCtx) setupAudioContext();
        await audio.play();
        isPlaying = true;
        if (playBtn) playBtn.textContent = '⏸';
    } catch (e) {
        console.error('Audio play error', e);
        isPlaying = false;
        if (playBtn) playBtn.textContent = '▶️';
    }
}

function pauseAudio() {
    if (!audio) return;
    audio.pause();
    isPlaying = false;
    if (playBtn) playBtn.textContent = '▶️';
}

// ---------------------- Button Bindings ----------------------
if (playBtn && nextBtn && prevBtn && shuffleBtn && loopBtn && volume) {
    playBtn.onclick = () => isPlaying ? pauseAudio() : playAudio();

    nextBtn.onclick = () => {
        if (isShuffle) currentIndex = Math.floor(Math.random() * tracks.length);
        else currentIndex = (currentIndex + 1) % tracks.length;
        loadTrack(currentIndex);
        playAudio();
    }

    prevBtn.onclick = () => {
        if (isShuffle) currentIndex = Math.floor(Math.random() * tracks.length);
        else currentIndex = (currentIndex - 1 + tracks.length) % tracks.length;
        loadTrack(currentIndex);
        playAudio();
    }

    shuffleBtn.onclick = () => {
        isShuffle = !isShuffle;
        shuffleBtn.classList.toggle('active', isShuffle);
    }

    loopBtn.onclick = () => {
        isLoop = !isLoop;
        loopBtn.classList.toggle('active', isLoop);
        if (audio) audio.loop = isLoop;
    }

    volume.oninput = () => { if (audio) audio.volume = Number(volume.value); };
}

// ---------------------- Progress & Time ----------------------
if (audio) {
    audio.ontimeupdate = () => {
        if (!audio.duration) return;
        if (progress) progress.value = (audio.currentTime / audio.duration) * 100;
        if (currentTimeSpan) currentTimeSpan.textContent = formatTime(audio.currentTime);
        if (durationSpan) durationSpan.textContent = formatTime(audio.duration);
    }
}

if (progress && audio) {
    progress.oninput = () => {
        if (audio.duration) audio.currentTime = (progress.value / 100) * audio.duration;
    }
}

// ---------------------- Format Time ----------------------
function formatTime(sec) {
    if (!isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// ---------------------- Cover Visualizer ----------------------
class CoverVisualizer {
    constructor(analyser, coverEl, glowEl) {
        this.analyser = analyser;
        this.cover = coverEl;
        this.glow = glowEl;

        this.analyser.fftSize = 2048;
        this.data = new Uint8Array(this.analyser.frequencyBinCount);

        this.bassHistory = [];
        this.lastBeat = 0;
        this.scale = 1;
        this.hue = 0;

        this.beatHoldTime = 150;       // hold time in ms
        this.beatDecay = 0.7;          // quick decay
        this.minBeatThreshold = 1.1;   // sensitivity
        this.kickMultiplier = 5;       // max scale on kick
        this.baseScale = 1;
        this.expBoost = 1.8;           // exponential boost for strong hits

        if (this.cover) this.cover.style.transformOrigin = 'center center';
    }

    start() {
        const loop = () => {
            requestAnimationFrame(loop);

            // Get frequency data
            this.analyser.getByteFrequencyData(this.data);

            // True bass range (40-120Hz)
            const bass = this.getBass(40, 120);

            // History for average
            this.bassHistory.push(bass);
            if (this.bassHistory.length > 40) this.bassHistory.shift();
            const avg = this.bassHistory.reduce((a, b) => a + b, 0) / this.bassHistory.length;

            const now = performance.now();
            // Detect real beat
            const isBeat = bass > avg * this.minBeatThreshold && (now - this.lastBeat > this.beatHoldTime);
            if (isBeat) this.lastBeat = now;

            // Mega blow scaling
            let blow = this.baseScale + (bass - avg) / 40;
            if (isBeat) blow = this.baseScale + Math.pow((bass - avg) / 40, this.expBoost);



            // Clamp max scale
            const targetScale = Math.min(this.baseScale * 2 + this.kickMultiplier * 2, blow);

            // Smooth & decay
            this.scale += (targetScale - this.scale) * 0.5;
            this.scale *= this.beatDecay;

            // Glow & hue
            this.hue = (this.hue + 0.7) % 360;
            const glow = 0.3 + ((bass - avg) / 60);

            // Apply visual effects
            if (this.cover) {
                this.cover.style.transform = `scale(${this.scale})`;
                this.cover.style.filter = `brightness(${1.5 + (bass - avg) / 120}) saturate(${1.5 + (bass - avg) / 100})`;
            }
            if (this.glow) {
                this.glow.style.boxShadow = `
          0 0 ${80 + (bass - avg) * 5}px ${25 + (bass - avg) * 5}px
          hsla(${this.hue},90%,60%,${glow})
        `;
            }
        };
        loop();
    }

    getBass(minFreq = 40, maxFreq = 120) {
        const nyquist = 44100 * 2;
        const start = Math.floor((minFreq / nyquist) * this.data.length);
        const end = Math.floor((maxFreq / nyquist) * this.data.length);
        let sum = 0;
        for (let i = start; i < end; i++) sum += this.data[i];
        return sum / (end - start);
    }
}


// ---------------------- Visualizer ----------------------
function startVisualizer() {
    if (!canvas || !analyser) return;
    cancelAnimationFrame(rafId);
    const ctx = canvas.getContext('2d');
    const DPR = window.devicePixelRatio || 1;

    function resize() {
        const rect = canvas.getBoundingClientRect();
        canvas.width = Math.floor(rect.width * DPR);
        canvas.height = Math.floor(rect.height * DPR);
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    const barCount = 80;
    analyser.smoothingTimeConstant = 0.7;

    function draw() {
        rafId = requestAnimationFrame(draw);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        let arr = new Array(barCount).fill(0);
        if (dataArray) {
            analyser.getByteFrequencyData(dataArray);
            const bucket = Math.floor(dataArray.length / barCount);
            arr = arr.map((_, i) => {
                let sum = 0;
                for (let j = 0; j < bucket; j++) sum += dataArray[i * bucket + j] || 0;
                return sum / bucket;
            });
        }

        const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
        const glowStr = Math.min(1, avg / 140);
        const hue = (Date.now() / 60) % 360;

        if (coverGlow) coverGlow.style.boxShadow = `0 0 ${60 + glowStr * 120}px ${15 + glowStr * 35}px hsla(${hue},85%,60%,${0.25 + glowStr * 0.35})`;
        if (cover) {
            cover.style.filter = `brightness(${1 + glowStr * 0.1}) saturate(${1 + glowStr * 0.25})`;
            cover.style.transform = `scale(${1 + glowStr * 0.02})`;
        }

        document.body.style.background = `
      radial-gradient(900px at 10% 20%, hsla(${(hue + 60) % 360},100%,65%,0.06),transparent),
      radial-gradient(700px at 90% 80%, hsla(${(hue + 180) % 360},100%,65%,0.05),transparent),
      var(--bg)
    `;

        const w = canvas.width / DPR;
        const h = canvas.height / DPR;
        const barW = Math.max(2, (w / barCount) * 0.8);
        let x = (w - (barCount * (barW + 2))) / 2;

        for (let i = 0; i < barCount; i++) {
            const v = arr[i] / 255;
            const barH = Math.max(2, v * h * 0.9);
            const hueOff = (hue + i * 4) % 360;
            const grad = ctx.createLinearGradient(0, h - barH, 0, h);
            grad.addColorStop(0, `hsla(${hueOff},90%,65%,0.9)`);
            grad.addColorStop(1, `hsla(${(hueOff + 60) % 360},90%,45%,0.25)`);

            ctx.fillStyle = grad;
            ctx.shadowBlur = 20 * (v + 0.1);
            ctx.shadowColor = `hsla(${hueOff},90%,70%,${0.9 * (v + 0.05)})`;
            ctx.fillRect(x, h - barH, barW, barH);
            x += barW + 2;
        }

        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,255,255,${0.008 + glowStr * 0.014})`;
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'source-over';
    }

    draw();
}

// ---------------------- Ambient Plugin (Smart Background & Cover Glow) ----------------------
function startAmbientPlugin() {
    if (!canvas || !analyser) return;
    cancelAnimationFrame(rafId);

    const ctx = canvas.getContext('2d');
    const DPR = window.devicePixelRatio || 1;
    const barCount = 64;
    const smoothFactor = 0.15; // smoother transitions
    let avgEnergy = 0;

    function resize() {
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * DPR;
        canvas.height = rect.height * DPR;
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    function draw() {
        rafId = requestAnimationFrame(draw);
        if (!dataArray) return;
        analyser.getByteFrequencyData(dataArray);

        // Compute average spectral energy
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const energy = sum / dataArray.length;
        avgEnergy += (energy - avgEnergy) * smoothFactor; // smooth blend

        // Convert to normalized intensity
        const norm = Math.min(1, avgEnergy / 180);
        const hue = (performance.now() / 60) % 360;
        const brightness = 1 + norm * 0.25;
        const sat = 1.2 + norm * 0.5;

        // Update cover glow & scale
        if (cover) {
            cover.style.transform = `scale(${1 + norm * 0.02})`;
            cover.style.filter = `brightness(${brightness}) saturate(${sat})`;
        }
        if (coverGlow) {
            coverGlow.style.boxShadow = `
                0 0 ${80 + norm * 150}px ${25 + norm * 60}px
                hsla(${hue},90%,60%,${0.25 + norm * 0.35})
            `;
        }

        // Ambient background gradient
        const hue2 = (hue + 120) % 360;
        document.body.style.background = `
            radial-gradient(800px at 20% 30%, hsla(${hue},90%,65%,0.06), transparent),
            radial-gradient(700px at 80% 70%, hsla(${hue2},90%,55%,0.05), transparent),
            var(--bg)
        `;

        // Simple low-cost bar visualizer (optional aesthetic)
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const w = canvas.width / DPR;
        const h = canvas.height / DPR;
        const barW = w / barCount;
        const bucket = Math.floor(dataArray.length / barCount);

        for (let i = 0; i < barCount; i++) {
            let sumBar = 0;
            for (let j = 0; j < bucket; j++) sumBar += dataArray[i * bucket + j];
            const v = sumBar / (bucket * 255);
            const barH = v * h * 0.9;
            const hueOff = (hue + i * 3) % 360;
            ctx.fillStyle = `hsla(${hueOff},90%,60%,${0.5 + v * 0.5})`;
            ctx.fillRect(i * barW, h - barH, barW * 0.8, barH);
        }
    }

    draw();
}


// ---------------------- AudioContext ----------------------
function setupAudioContext() {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        dataArray = new Uint8Array(analyser.frequencyBinCount);

        if (!sourceNode && audio) {
            sourceNode = audioCtx.createMediaElementSource(audio);
            sourceNode.connect(analyser);
            analyser.connect(audioCtx.destination);
        }

        if (canvas) startVisualizer();
        if (canvas) startAmbientPlugin();

        if (cover && coverGlow) {
            coverViz = new CoverVisualizer(analyser, cover, coverGlow);
            coverViz.start();
        }
    } catch (e) { console.error('WebAudio setup failed', e); }
}

// Resume context on user gesture
document.addEventListener('click', () => {
    if (!audioCtx && audio && audio.src) setupAudioContext();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { e.preventDefault(); isPlaying ? pauseAudio() : playAudio(); }
    if (e.code === 'ArrowRight' && nextBtn) nextBtn.click();
    if (e.code === 'ArrowLeft' && prevBtn) prevBtn.click();
});

// ---------------------- Storage Listener (Songs ↔ Index) ----------------------
window.addEventListener('storage', (e) => {
    if (e.key === 'phonk_play_state' && e.newValue) {
        const data = JSON.parse(e.newValue);
        const track = data.item;
        if (!track) return;

        let idx = tracks.findIndex(t => t.src === track.src);
        if (idx === -1) { tracks.unshift(track); idx = 0; }
        currentIndex = idx;
        loadTrack(currentIndex);
        playAudio();
    }
});

// ---------------------- Explore Plugin for Songs Page ----------------------
(async function ExplorePlugin() {
    if (!window.location.pathname.includes('songs.html')) return;

    const $id = id => document.getElementById(id);
    const searchInput = $id('searchInput');
    const sortSelect = $id('sortSelect');
    const songListEl = $id('songList');
    const paginationEl = $id('pagination');
    if (!songListEl || !searchInput || !sortSelect || !paginationEl) return;

    let allTracks = [];
    try {
        const res = await fetch('tracks.json');
        allTracks = (await res.json()).map(p => typeof p === 'string'
            ? { src: p, title: p.split('/').pop().replace('.mp3', ''), artist: 'Unknown Artist', cover: 'tracks/default.jpg' }
            : { src: p.src, title: p.title || p.src.split('/').pop().replace('.mp3', ''), artist: p.artist || 'Unknown Artist', cover: p.cover || 'tracks/default.jpg' });
    } catch (err) { console.error('Failed to load tracks.json', err); }

    let filtered = [...allTracks];
    let page = 1;
    const PER_PAGE = 15;

    function renderPage() {
        const start = (page - 1) * PER_PAGE;
        const items = filtered.slice(start, start + PER_PAGE);
        songListEl.innerHTML = '';
        items.forEach(item => {
            const div = document.createElement('div');
            div.className = 'song-item';
            div.innerHTML = `<img src="${item.cover}"><div class="info"><h3>${item.title}</h3><p>${item.artist}</p></div><button class="play-btn">▶</button>`;
            div.querySelector('.play-btn').onclick = e => { e.stopPropagation(); triggerMainPlayer(item); };
            div.onclick = () => triggerMainPlayer(item);
            songListEl.appendChild(div);
        });

        const totalPages = Math.ceil(filtered.length / PER_PAGE);
        renderPagination(totalPages);

    }

    function renderPagination(totalPages) {
        paginationEl.innerHTML = "";

        const addBtn = (label, pageNum, isActive = false, disabled = false) => {
            const btn = document.createElement("button");
            btn.textContent = label;
            if (isActive) btn.classList.add("active");
            if (disabled) btn.classList.add("disabled");

            btn.onclick = () => {
                if (disabled) return;
                page = pageNum;
                renderPage();
            };

            paginationEl.appendChild(btn);
        };

        // FIRST & PREVIOUS
        addBtn("«", 1, false, page === 1);
        addBtn("‹", page - 1, false, page === 1);

        // SMART NUMBERED BUTTONS
        let pagesToShow = [];

        if (totalPages <= 7) {
            pagesToShow = [...Array(totalPages).keys()].map(i => i + 1);
        } else {
            pagesToShow = [
                1,
                ...(page > 3 ? ["…"] : []),
                ...(page <= 3
                    ? [2, 3, 4]
                    : page >= totalPages - 2
                        ? [totalPages - 3, totalPages - 2, totalPages - 1]
                        : [page - 1, page, page + 1]),
                ...(page < totalPages - 2 ? ["…"] : []),
                totalPages
            ];
        }

        pagesToShow.forEach(p => {
            if (p === "…") {
                const dot = document.createElement("span");
                dot.className = "ellipsis";
                dot.textContent = "…";
                paginationEl.appendChild(dot);
            } else {
                addBtn(p, p, p === page);
            }
        });

        // NEXT & LAST
        addBtn("›", page + 1, false, page === totalPages);
        addBtn("»", totalPages, false, page === totalPages);
    }


    searchInput.oninput = () => {
        const q = searchInput.value.toLowerCase();
        filtered = allTracks.filter(t => t.title.toLowerCase().includes(q));
        page = 1; renderPage();
    };

    sortSelect.onchange = () => {
        const v = sortSelect.value;
        if (v === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title));
        else if (v === 'artist') filtered.sort((a, b) => a.artist.localeCompare(b.artist));
        else if (v === 'random') filtered.sort(() => Math.random() - 0.5);
        renderPage();
    };

    renderPage();

    function triggerMainPlayer(item) {
        localStorage.setItem('phonk_current_track', JSON.stringify(item));
        localStorage.setItem('phonk_play_state', JSON.stringify({ time: Date.now(), item }));
        if (!window.location.pathname.includes('index.html')) {
            window.location.href = 'index.html';
        }
    }

})();

// ---------------------- Initialize ----------------------
loadTracks();
