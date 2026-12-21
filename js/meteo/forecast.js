// Météo-France's forecast on the main map, as two layers of the map's picker (map.js' layerControl, js/layer-picker.js):
//   - "Previsió de neu": the new snow from now to the time chosen, per pixel of the map for its own height
//     (painted by worker.js, off this thread);
//   - "Previsió de vent": the wind at that time, as arrows.
// While either is on, a panel at the bottom chooses the time; and a click on the map (or a cim, through map.js'
// onCimSelected) shows there the forecast at that place, hour by hour. Nothing is loaded until one is first turned on.
// The forecast (forecast.json and arome/) is made by dev/meteo/fetch_meteofrance.py.
import {clamp, SNOW_STOPS} from './common.js';

const active = () => map.hasLayer(snowLayer) || map.hasLayer(windLayer);

const BASE = new URL(DEV ? 'dev/meteo/' : 'https://backend.skimo.cat/img/meteo/', location.href);
const NAMES = {snow: 'Previsió de neu', wind: 'Previsió de vent'};
const WIND_GRID = 70;   // px between arrows
const windColour = s => s < 15 ? '#475569' : s < 30 ? '#0f766e' : s < 50 ? '#d97706' : '#b91c1c';
const fmt = (t, opts) => new Date(t * 1000).toLocaleString('ca', {timeZone: 'Europe/Madrid', ...opts});

let models, steps, current = 1, worker, started = null, nextId = 1, panel;
const waiting = new Map(), canvases = new Map();   // id -> who waits for the answer; tile id -> its canvas

// ---------- The forecast, and the worker that paints the snow
function start() {
    started ||= (async () => {
        worker = new Worker(new URL('worker.js', import.meta.url), {type: 'module'});
        worker.onmessage = ({data: msg}) => {
            if (msg.type === 'tile') {
                let tile = canvases.get(msg.id);
                if (tile) {
                    let g = tile.getContext('2d');
                    g.clearRect(0, 0, 256, 256);
                    if (msg.bitmap) { g.imageSmoothingEnabled = true; g.drawImage(msg.bitmap, 0, 0, 256, 256); }
                }
                msg.bitmap?.close();
            }
            let key = msg.id ?? msg.type, them = waiting.get(key);
            if (them) { waiting.delete(key); them.forEach(resolve => resolve(msg)); }
        };
        let forecast = await ask({type: 'init', url: new URL(`forecast.json?t=${Math.floor(Date.now() / 600e3)}`, BASE).href}, 'ready');
        if (forecast.message) throw new Error(forecast.message);
        models = forecast.models;
        steps = timeline();
        if (!steps.length) throw new Error('previsió massa antiga');
        current = Math.min(steps.length, steps.findIndex(s => s.t >= steps[0].t + 24 * 3600) + 1 || steps.length);   // tomorrow, this time
        worker.postMessage({type: 'time', ranges: rangesTo(current)});
        timeBar(forecast);
    })();
    started.catch(err => {
        console.log('forecast:', err.message);
        document.getElementById('forecast-when').textContent = 'No disponible';
    });
    return started;
}
function ask(msg, key) {
    return new Promise(resolve => {
        if (!waiting.has(key)) waiting.set(key, []);
        waiting.get(key).push(resolve);
        worker.postMessage(msg);
    });
}

// The hours from now on: AROME while it lasts, then ARPEGE. Step k (1..) ends at steps[k - 1].
function timeline() {
    let now = Math.floor(Date.now() / 3600e3) * 3600, [hd, arp] = models, out = [];
    let hdEnd = hd.times[hd.H - 1];
    for (let [m, ok] of [[hd, t => t <= hdEnd], [arp, t => t > hdEnd]]) {
        m.times.forEach((t, h) => { if (t > now && ok(t)) out.push({t, m, h}); });
    }
    return out;
}
// Per model, the hours [first, last + 1) from now to step k
const rangesTo = k => models.map(m => {
    let hs = steps.slice(0, k).filter(s => s.m === m);
    return hs.length ? [hs[0].h, hs[hs.length - 1].h + 1] : null;
});
// Wind (km/h towards east, north) of a model hour at a place
function windAt(m, h, lat, lon) {
    let gx = clamp((lon - m.lon0) / m.step, 0, m.nx - 1.001), gy = clamp((lat - m.lat0) / m.step, 0, m.ny - 1.001);
    let i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, c = h * m.n + j * m.nx + i;
    let bl = a => ((a[c] * (1 - fx) + a[c + 1] * fx) * (1 - fy) + (a[c + m.nx] * (1 - fx) + a[c + m.nx + 1] * fx) * fy) / 10;
    return [bl(m.u), bl(m.v)];
}

// ---------- Snow: tiles painted by the worker, twice: quick (a pixel out of 4 x 4, smoothed out), then in detail
const paintMessage = (tile, scale) => ({type: 'paint', id: tile.paintId, coords: {x: tile.coords.x, y: tile.coords.y, z: tile.coords.z}, scale});
const SnowLayer = L.GridLayer.extend({
    createTile(coords, done) {
        let tile = document.createElement('canvas');
        tile.width = tile.height = 256;
        tile.paintId = `snow:${nextId++}`;
        tile.coords = coords;
        start().then(() => {
            canvases.set(tile.paintId, tile);
            ask(paintMessage(tile, 4), tile.paintId).then(() => done(null, tile));
            worker.postMessage(paintMessage(tile, 1));
        }, err => done(err, tile));
        return tile;
    },
    _getTiledPixelBounds(center) {   // and a ring of tiles around the screen, painted ahead for panning
        let b = L.GridLayer.prototype._getTiledPixelBounds.call(this, center);
        return L.bounds(b.min.subtract([256, 256]), b.max.add([256, 256]));
    },
    repaint(scale) {   // the tiles nearest the middle of the screen first
        if (!this._map || !worker) return;
        let centre = this._map.project(this._map.getCenter()).divideBy(256);
        Object.values(this._tiles).map(t => t.el)
            .sort((a, b) => centre.distanceTo([a.coords.x + 0.5, a.coords.y + 0.5]) - centre.distanceTo([b.coords.x + 0.5, b.coords.y + 0.5]))
            .forEach(tile => worker.postMessage(paintMessage(tile, scale)));
    },
});
const snowLayer = new SnowLayer({updateWhenZooming: false, keepBuffer: 1, opacity: 0.85, zIndex: 5,
    attribution: 'Previsió: <a href="https://meteo.data.gouv.fr/" target="_blank">Météo-France</a>'});
snowLayer.on('tileunload', ({tile}) => {
    canvases.delete(tile.paintId);
    waiting.delete(tile.paintId);
    worker?.postMessage({type: 'cancel', id: tile.paintId});
});

// ---------- Wind: arrows on a grid fixed to the map, drawn when it stops moving or the time changes
const WindLayer = L.Layer.extend({
    options: {attribution: 'Previsió: <a href="https://meteo.data.gouv.fr/" target="_blank">Météo-France</a>'},
    onAdd(map) {
        if (!map.getPane('forecastWind')) {
            let pane = map.createPane('forecastWind');
            pane.style.zIndex = 450;
            pane.style.pointerEvents = 'none';
        }
        this._canvas = L.DomUtil.create('canvas', 'forecast-wind', map.getPane('forecastWind'));
        map.on('moveend resize', this.redraw, this);
        map.on('zoomstart', this._hide, this);
        start().then(() => this.redraw(), () => {});
    },
    onRemove(map) {
        this._canvas.remove();
        map.off('moveend resize', this.redraw, this);
        map.off('zoomstart', this._hide, this);
    },
    _hide() { this._canvas.style.visibility = 'hidden'; },
    redraw() {
        let map = this._map, canvas = this._canvas;
        if (!map || !steps) return;
        let size = map.getSize(), ratio = window.devicePixelRatio || 1, ctx = canvas.getContext('2d');
        if (canvas.width !== size.x * ratio || canvas.height !== size.y * ratio) {
            canvas.width = size.x * ratio;
            canvas.height = size.y * ratio;
            canvas.style.width = size.x + 'px';
            canvas.style.height = size.y + 'px';
        }
        L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));   // in a pane of the map: it moves with it
        canvas.style.visibility = '';
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, size.x, size.y);
        let s = steps[current - 1], m0 = models[0];
        let west = m0.lon0, east = m0.lon0 + (m0.nx - 1) * m0.step, south = m0.lat0, north = m0.lat0 + (m0.ny - 1) * m0.step;
        let o = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());   // the screen's corner, in world pixels
        let offX = ((-o.x % WIND_GRID) + WIND_GRID) % WIND_GRID, offY = ((-o.y % WIND_GRID) + WIND_GRID) % WIND_GRID;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.font = '600 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        for (let y = offY + WIND_GRID / 2; y < size.y; y += WIND_GRID) for (let x = offX + WIND_GRID / 2; x < size.x; x += WIND_GRID) {
            let ll = map.containerPointToLatLng([x, y]);
            if (ll.lng < west || ll.lng > east || ll.lat < south || ll.lat > north) continue;
            let [u, v] = windAt(s.m, s.h, ll.lat, ll.lng), speed = Math.hypot(u, v);
            if (speed < 2) continue;
            let len = 10 + Math.min(speed, 70) / 70 * 22, dx = u / speed, dy = -v / speed, head = 4 + Math.min(speed, 70) / 70 * 3;
            let x0 = x - dx * len / 2, y0 = y - dy * len / 2, x1 = x + dx * len / 2, y1 = y + dy * len / 2;
            let path = new Path2D();
            path.moveTo(x0, y0); path.lineTo(x1, y1);
            path.moveTo(x1 - dx * head - dy * head * 0.7, y1 - dy * head + dx * head * 0.7);
            path.lineTo(x1, y1);
            path.lineTo(x1 - dx * head + dy * head * 0.7, y1 - dy * head - dx * head * 0.7);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'; ctx.lineWidth = 4.5; ctx.stroke(path);
            ctx.strokeStyle = windColour(speed); ctx.lineWidth = 2; ctx.stroke(path);
            if (speed >= 30) {
                let label = Math.round(speed), tx = x0 - dx * 8, ty = y0 - dy * 8 + 3;
                ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(label, tx, ty);
                ctx.fillStyle = windColour(speed); ctx.fillText(label, tx, ty);
            }
        }
    },
});
const windLayer = new WindLayer();

// ---------- The time panel
function makePanel() {
    panel = document.createElement('div');
    panel.id = 'forecast-panel';
    panel.className = 'forecast-panel';
    panel.hidden = true;
    let stops = SNOW_STOPS.slice(1, 8).map(([, c]) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(c[3], 90) / 255})`);
    panel.innerHTML = `
      <section id="forecast-point" class="forecast-point" hidden>
        <div class="radar-head">
          <strong><span id="forecast-point-name"></span> <small id="forecast-point-height"></small></strong>
          <button id="forecast-point-close" class="icon-btn icon-btn-sm" type="button" aria-label="Tanca"><svg class="i"><use href="#i-close"/></svg></button>
        </div>
        <p id="forecast-point-sum" class="forecast-about"></p>
        <div id="forecast-chart"></div>
      </section>
      <div class="radar-head">
        <strong>Previsió Météo-France</strong>
        <span id="forecast-when" class="radar-time">Carregant…</span>
      </div>
      <div class="forecast-legend" id="forecast-snow-legend">
        <span class="forecast-label">Neu nova</span>
        <span class="forecast-ramp" style="background: linear-gradient(90deg, ${stops.join(', ')})"></span>
        <span class="forecast-ticks"><span>1</span><span>5</span><span>10</span><span>20</span><span>30</span><span>50</span><span>80+ cm</span></span>
      </div>
      <div class="forecast-legend" id="forecast-wind-legend">
        <span class="forecast-label">Vent</span>
        <span class="forecast-winds"><b style="color:#475569">&lt;15</b><b style="color:#0f766e">15–30</b><b style="color:#d97706">30–50</b><b style="color:#b91c1c">50+ km/h</b></span>
      </div>
      <div class="forecast-row">
        <button id="forecast-play" class="icon-btn" type="button" aria-label="Reprodueix"><svg class="i"><use href="#i-play"/></svg></button>
        <div class="forecast-track">
          <div id="forecast-models"></div>
          <input id="forecast-range" type="range" min="1" max="1" value="1" aria-label="Hora de la previsió">
          <div id="forecast-days" class="forecast-days"></div>
        </div>
      </div>
      <p id="forecast-about" class="forecast-about"></p>`;
    document.body.appendChild(panel);
}
function updatePanel() {
    let snow = map.hasLayer(snowLayer), wind = map.hasLayer(windLayer);
    panel.hidden = !snow && !wind;
    document.getElementById('forecast-snow-legend').hidden = !snow;
    document.getElementById('forecast-wind-legend').hidden = !wind;
    if (panel.hidden) { stopPlaying(); closePoint(); }
}
function timeBar(forecast) {
    let slider = document.getElementById('forecast-range'), n = steps.length;
    slider.max = n;
    slider.addEventListener('input', () => setTime(Number(slider.value)));
    let pos = i => (i / (n - 1) * 100).toFixed(2) + '%', lastHd = steps.findLastIndex(s => s.m === models[0]);
    document.getElementById('forecast-models').innerHTML =
        `<i class="forecast-model arome" style="left:0;width:${pos(lastHd)}"></i><i class="forecast-model arpege" style="left:${pos(lastHd)};right:0"></i>`;
    let edge = i => i / (n - 1) > 0.93 ? ' class="end"' : i / (n - 1) < 0.07 ? ' class="start"' : '';
    document.getElementById('forecast-days').innerHTML = steps.map((s, i) =>
        fmt(s.t, {hour: 'numeric', hour12: false}) === '12' ? `<span${edge(i)} style="left:${pos(i)}">${fmt(s.t, {weekday: 'short', day: 'numeric'})}</span>` : '').join('');
    let run = forecast.run?.arome ? Date.parse(forecast.run.arome) / 1000 : forecast.made;
    document.getElementById('forecast-about').innerHTML = `<i class="forecast-model arome"></i>AROME 1,3 km <i class="forecast-model arpege"></i>ARPEGE 10 km · ` +
        `passada de ${fmt(run, {weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'})}`;
    document.getElementById('forecast-play').addEventListener('click', () => playing ? stopPlaying() : play());
    setTime(current);
}
let playing = null;
function play() {
    playing = setInterval(() => setTime(current % steps.length + 1), 700);
    document.querySelector('#forecast-play use').setAttribute('href', '#i-pause');
}
function stopPlaying() {
    if (!playing) return;
    clearInterval(playing);
    playing = null;
    document.querySelector('#forecast-play use').setAttribute('href', '#i-play');
}

let repaintQueued = false, detailTimer = null;
function setTime(k) {
    current = k;
    let s = steps[k - 1], hours = Math.round((s.t - Date.now() / 1000) / 3600);
    document.getElementById('forecast-when').textContent = `${fmt(s.t, {weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'})} (+${hours} h)`;
    document.getElementById('forecast-range').value = k;
    worker.postMessage({type: 'time', ranges: rangesTo(k)});
    // quick and coarse at once; in detail when the time stops changing for a moment
    clearTimeout(detailTimer);
    detailTimer = setTimeout(() => snowLayer.repaint(1), 250);
    if (!repaintQueued) {
        repaintQueued = true;
        requestAnimationFrame(() => {
            repaintQueued = false;
            snowLayer.repaint(4);
            windLayer.redraw();
            markChart();
        });
    }
}

// ---------- A place's forecast, in the panel
let pointMarker = null, pointRows = null, markChart = () => {};
async function showPoint(lat, lon, name, height) {
    await start();
    document.getElementById('forecast-point').hidden = false;
    panel.classList.add('with-point');
    document.getElementById('forecast-point-name').textContent = name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
    document.getElementById('forecast-point-height').textContent = '';
    document.getElementById('forecast-point-sum').textContent = 'Carregant…';
    pointMarker?.remove();
    pointMarker = L.circleMarker([lat, lon], {radius: 6, color: '#fff', weight: 2, fillColor: '#e11d48', fillOpacity: 1, interactive: false}).addTo(map);
    let id = `point:${nextId++}`, answer = await ask({type: 'point', id, lat, lon, height: height ?? null}, id);
    document.getElementById('forecast-point-height').textContent = `${Math.round(answer.height).toLocaleString('ca')} m`;
    // as the map: AROME while it lasts, then ARPEGE; from now on
    let now = Math.floor(Date.now() / 3600e3) * 3600, hdEnd = models[0].times[models[0].H - 1];
    pointRows = answer.rows.filter(r => r.t > now && (r.kind === 0 ? r.t <= hdEnd : r.t > hdEnd)).sort((a, b) => a.t - b.t);
    drawChart(pointRows);
}
function closePoint() {
    panel.classList.remove('with-point');
    document.getElementById('forecast-point').hidden = true;
    pointMarker?.remove();
    pointMarker = pointRows = null;
}
function drawChart(rows) {
    if (!rows.length) { document.getElementById('forecast-point-sum').textContent = 'Sense previsió per aquí'; document.getElementById('forecast-chart').innerHTML = ''; return; }
    let W = Math.max(260, Math.round(document.getElementById('forecast-chart').clientWidth || 440)), x0 = 34, x1 = W - 30, n = rows.length, X = i => x0 + (i + 0.5) / n * (x1 - x0), bw = Math.max(1, (x1 - x0) / n - 0.5);
    let total = 0, cum = rows.map(r => (total += r.snow)), rain = rows.reduce((s, r) => s + r.rain, 0), maxWind = Math.max(...rows.map(r => r.speed));
    let maxHour = Math.max(1, ...rows.map(r => r.snow + r.rain)), maxCum = Math.max(5, total), svg = [];
    rows.forEach((r, i) => {   // days
        let hour = Number(fmt(r.t, {hour: 'numeric', hour12: false})), x = X(i) - (x1 - x0) / n / 2;
        if (hour === 0) svg.push(`<line x1="${x}" x2="${x}" y1="4" y2="176" stroke="#e5e5e2"/>`);
        if (hour === 12) svg.push(`<text x="${X(i)}" y="186" text-anchor="middle">${fmt(r.t, {weekday: 'short', day: 'numeric'})}</text>`);
    });
    let firstArp = rows.findIndex(r => r.kind === 1), split = (firstArp < 0 ? n : firstArp) / n * (x1 - x0);
    svg.push(`<rect x="${x0}" y="172" width="${split}" height="3" fill="#2f6fe0"/><rect x="${x0 + split}" y="172" width="${x1 - x0 - split}" height="3" fill="#9aa7bd"/>`);
    // snow (blue) and rain (grey) per hour; the new snow so far (line, right scale)
    let top = 6, bottom = 78, yH = v => bottom - v / maxHour * (bottom - top), yC = v => bottom - v / maxCum * (bottom - top);
    rows.forEach((r, i) => {
        if (r.rain > 0.05) svg.push(`<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${yH(r.rain + r.snow).toFixed(1)}" width="${bw.toFixed(1)}" height="${(bottom - yH(r.rain)).toFixed(1)}" fill="#b8c0cc"/>`);
        if (r.snow > 0.05) svg.push(`<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${yH(r.snow).toFixed(1)}" width="${bw.toFixed(1)}" height="${(bottom - yH(r.snow)).toFixed(1)}" fill="#60a5fa"/>`);
    });
    svg.push(`<polyline fill="none" stroke="#1e3a8a" stroke-width="2" points="${cum.map((c, i) => `${X(i).toFixed(1)},${yC(c).toFixed(1)}`).join(' ')}"/>`);
    svg.push(`<text x="${x1 + 3}" y="${yC(maxCum) + 8}">${Math.round(maxCum)} cm</text><text x="${x1 + 3}" y="${bottom}">0</text>`);
    svg.push(`<text x="${x0 - 3}" y="${top + 8}" text-anchor="end">${maxHour.toFixed(1)}</text><text x="${x0 - 3}" y="${bottom}" text-anchor="end">0</text>`);
    // temperature, with 0 °C
    let temps = rows.map(r => r.temp), tMin = Math.min(-5, ...temps), tMax = Math.max(5, ...temps), yT = v => 132 - (v - tMin) / (tMax - tMin) * 40;
    svg.push(`<line x1="${x0}" x2="${x1}" y1="${yT(0)}" y2="${yT(0)}" stroke="#93c5fd" stroke-dasharray="3 3"/><text x="${x0 - 3}" y="${yT(0) + 3}" text-anchor="end">0°</text>`);
    svg.push(`<polyline fill="none" stroke="#dc2626" stroke-width="1.6" points="${temps.map((t, i) => `${X(i).toFixed(1)},${yT(t).toFixed(1)}`).join(' ')}"/>`);
    let iMax = temps.indexOf(Math.max(...temps)), iMin = temps.indexOf(Math.min(...temps));
    svg.push(`<text x="${X(iMax)}" y="${yT(temps[iMax]) - 3}" text-anchor="middle" fill="#dc2626">${Math.round(temps[iMax])}°</text>`);
    svg.push(`<text x="${X(iMin)}" y="${yT(temps[iMin]) + 11}" text-anchor="middle" fill="#2563eb">${Math.round(temps[iMin])}°</text>`);
    // wind: where it blows to, every 3 h, coloured by speed; its speed every 6 h
    rows.forEach((r, i) => {
        if (i % 3) return;
        svg.push(`<g transform="translate(${X(i).toFixed(1)},152) rotate(${((r.from + 180) % 360).toFixed(0)})"><path d="M0,-6 L3.5,3 L0,1 L-3.5,3 Z" fill="${windColour(r.speed)}"/></g>`);
        if (i % (((x1 - x0) / n * 6 < 22) ? 12 : 6) === 0) svg.push(`<text x="${X(i)}" y="167" text-anchor="middle">${Math.round(r.speed)}</text>`);
    });
    svg.push(`<text x="${x0 - 3}" y="155" text-anchor="end">km/h</text>`);
    svg.push(`<line id="forecast-chart-now" y1="4" y2="176" stroke="#e11d48" stroke-width="1.2"/>`);
    document.getElementById('forecast-chart').innerHTML = `<svg viewBox="0 0 ${W} 190" width="${W}" height="190">${svg.join('')}</svg>`;
    document.getElementById('forecast-point-sum').textContent = `Fins ${fmt(rows[n - 1].t, {weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'})}: ` +
        `${Math.round(total)} cm de neu nova` + (rain >= 1 ? `, ${Math.round(rain)} mm de pluja` : '') + ` · vent fins a ${Math.round(maxWind)} km/h`;
    markChart = () => {   // the map's time on the chart
        let line = document.getElementById('forecast-chart-now');
        if (!line || !pointRows) return;
        let i = pointRows.findIndex(r => r.t >= steps[current - 1].t);
        line.setAttribute('transform', `translate(${i < 0 ? x1 : X(i)},0)`);
    };
    markChart();
}

// ---------- In the layer control
makePanel();
for (let layer of [snowLayer, windLayer]) {
    layer.on('add', () => { start(); updatePanel(); });
    layer.on('remove', updatePanel);
}
let resized = null;
window.addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => pointRows && drawChart(pointRows), 150); });
map.on('click', e => { if (active()) showPoint(e.latlng.lat, e.latlng.lng); });
window.onCimSelected = cim => { if (active()) showPoint(cim.lat, cim.lon, cim.name, cim.height); };   // called by map.js
document.getElementById('forecast-point-close').addEventListener('click', closePoint);
layerControl.addOverlay(snowLayer, NAMES.snow, {label: 'Neu nova', short: 'Neu', icon: 'i-snow', group: 'forecast', paint: true});
layerControl.addOverlay(windLayer, NAMES.wind, {label: 'Vent', icon: 'i-wind', group: 'forecast'});
if (DEV) window.forecast = {snowLayer, windLayer, setTime, get steps() { return steps; }, get current() { return current; }, pending: () => waiting.size};   // for tests
