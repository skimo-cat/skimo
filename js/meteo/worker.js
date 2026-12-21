// The map's per-pixel work, off the page's thread: reads the forecast, works out the new snow and paints the map's
// tiles (256 px), returned as bitmaps.
// The forecast: forecast.json, with AROME averaged to 0.04° over the whole area, then ARPEGE; and, zoomed in,
// AROME at its own 0.01° from arome/<row>-<column>.json, squares of 0.25° read as the map needs them.
//
// Messages in: {type: 'init', url} · {type: 'time', ranges: [[first hour, last hour + 1] | null per model]}
//   · {type: 'paint', id, coords, scale: 1 | 4 (one pixel out of 4 x 4: quick, while the time moves)}
//   · {type: 'cancel', id} · {type: 'point', id, lat, lon, height | null}
// Messages out: {type: 'ready', made, run, models} | {type: 'ready', message} (failed) · {type: 'tile', id, bitmap | null}
//   · {type: 'point', id, height, rows: [{t, kind, precip, temp, snow, rain, speed, from}]} (the forecast at a place)
import {DEM_TILE} from '../3d-data.js';
import {LAPSE, SNOW_RATIO, snowFraction, clamp, tileLat, tileLon, SNOW_STOPS} from './common.js';

const BAND = 100, BANDS = 46;      // snow worked out for heights every 100 m, 0 to 4500 m
const DETAIL_ZOOM = 11;            // from this zoom, AROME at 0.01°
const SQUARES_KEPT = 16;

// models: [AROME overview, ARPEGE]; each "source" (those, or a square of AROME) has kind 0 (AROME) or 1 (ARPEGE),
// whose hours are ranges[kind]; its snow for those hours is worked out when first needed (version)
let models = null, detail = null, base = null, made = 0, early = null, ranges = [], version = 0;

// ---------- Forecast
function prepare(m, kind) {
    let n = m.nx * m.ny, H = m.times.length, size = n * BANDS;
    // cum[h * size + c * BANDS + b]: cm of snow at cell c, height band b, in the model's hours before h
    let cum = new Float32Array((H + 1) * size);
    for (let h = 0; h < H; h++) {
        let p = m.precip[h], t = m.temp[h], from = h * size, to = (h + 1) * size;
        for (let c = 0; c < n; c++) {
            let mm = p[c] / 10, tc = t[c] / 10, zc = m.elev[c], k = c * BANDS;
            for (let b = 0; b < BANDS; b++) {
                let s = mm > 0 ? mm * SNOW_RATIO * snowFraction(tc - LAPSE * (b * BAND - zc)) : 0;
                cum[to + k + b] = cum[from + k + b] + s;
            }
        }
    }
    let flat = a => { let out = new Int16Array(H * n); a.forEach((row, h) => out.set(row, h * n)); return out; };
    return {name: m.name, kind, lat0: m.lat0, lon0: m.lon0, step: m.step, nx: m.nx, ny: m.ny, n, H, times: m.times, cum, u: flat(m.u), v: flat(m.v),
        precip: flat(m.precip), temp: flat(m.temp), elev: Float32Array.from(m.elev),
        maxGx: m.nx - 1, maxGy: m.ny - 1};   // the last grid position it covers (squares: short of the next square's)
}

function setTime(newRanges) {
    ranges = newRanges;
    version++;
}
// cm of new snow per cell and band in the hours shown; null if none of this source's hours are
function accOf(m) {
    if (m.accV !== version) {
        let r = ranges[m.kind];
        m.accV = version;
        m.acc = null;
        if (r) {
            let size = m.n * BANDS, a = r[0] * size, b = r[1] * size;
            m.acc = new Float32Array(size);
            for (let k = 0; k < size; k++) m.acc[k] = m.cum[b + k] - m.cum[a + k];
        }
    }
    return m.acc;
}
// ---------- AROME at 0.01°, by squares
const squares = new Map();
function square(name) {
    let job = squares.get(name);
    if (job) { squares.delete(name); squares.set(name, job); return job; }
    // ?v: this run's square, never a cached older one
    job = fetch(new URL(`arome/${name}.json?v=${made}`, base)).then(r => r.ok ? r.json() : Promise.reject(new Error(r.status))).then(raw => {
        let m = prepare(raw, 0), per = detail.cells;
        // squares overlap by a cell: each covers up to the next one's first cell, but not it
        if (raw.nx === per + 1) m.maxGx = raw.nx - 1 - 1e-9;
        if (raw.ny === per + 1) m.maxGy = raw.ny - 1 - 1e-9;
        return m;
    });
    squares.set(name, job);
    for (let k of squares.keys()) { if (squares.size <= SQUARES_KEPT) break; squares.delete(k); }
    return job;
}
// The sources a map tile reads: AROME's squares under it (zoomed in) or its overview, and ARPEGE
async function sourcesFor({x, y, z}) {
    if (!detail || z < DETAIL_ZOOM) return models;
    let w = tileLon(x, z), e = tileLon(x + 1, z), north = tileLat(y, z), south = tileLat(y + 1, z), d = detail, names = new Set(d.names), wanted = [];
    for (let j = Math.floor((south - d.lat0) / d.size); j <= Math.floor((north - d.lat0) / d.size); j++)
        for (let i = Math.floor((w - d.lon0) / d.size); i <= Math.floor((e - d.lon0) / d.size); i++)
            if (names.has(`${j}-${i}`)) wanted.push(square(`${j}-${i}`));
    return [...await Promise.all(wanted), models[1]];
}
// ---------- A place's forecast, hour by hour, for its height: AROME (at 0.01° if there is a square there) and ARPEGE
async function point(lat, lon, height) {
    if (height == null) {   // the map's (zoom 12: ~30 m)
        let z = 12, n = 512 * 2 ** z, X = (lon + 180) / 360 * n, Y = (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2 * n;
        let t = await demTile(z, Math.floor(X / 512), Math.floor(Y / 512));
        height = t ? Math.round(t[Math.floor(Y % 512) * 512 + Math.floor(X % 512)]) : 0;
    }
    let arome = models[0];
    if (detail) {
        let name = `${Math.floor((lat - detail.lat0) / detail.size)}-${Math.floor((lon - detail.lon0) / detail.size)}`;
        if (detail.names.includes(name)) arome = await square(name);
    }
    let rows = [];
    for (let m of [arome, models[1]]) {
        let gx = (lon - m.lon0) / m.step, gy = (lat - m.lat0) / m.step;
        if (gx < 0 || gy < 0 || gx > m.nx - 1 || gy > m.ny - 1) continue;
        gx = Math.min(gx, m.nx - 1.001); gy = Math.min(gy, m.ny - 1.001);
        let i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, c = j * m.nx + i;
        let at = (a, k) => (a[k + c] * (1 - fx) + a[k + c + 1] * fx) * (1 - fy) + (a[k + c + m.nx] * (1 - fx) + a[k + c + m.nx + 1] * fx) * fy;
        let ground = at(m.elev, 0);
        for (let h = 0; h < m.H; h++) {
            let k = h * m.n, precip = at(m.precip, k) / 10, temp = at(m.temp, k) / 10 - LAPSE * (height - ground);
            let u = at(m.u, k) / 10, v = at(m.v, k) / 10, f = snowFraction(temp);
            rows.push({t: m.times[h], kind: m.kind, precip, temp, snow: precip * SNOW_RATIO * f, rain: precip * (1 - f),
                speed: Math.hypot(u, v), from: (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360});
        }
    }
    return {height, rows};
}

// ---------- Elevation (Mapterhorn, 512 px terrarium tiles), cached
const demTiles = new Map();
function demTile(z, x, y) {
    let key = `${z}/${x}/${y}`, job = demTiles.get(key);
    if (job) { demTiles.delete(key); demTiles.set(key, job); return job; }   // most recently used last
    job = fetch(DEM_TILE(z, x, y)).then(r => r.ok ? r.blob() : null).then(b => b && createImageBitmap(b)).then(bmp => {
        if (!bmp) return null;
        let g = new OffscreenCanvas(512, 512).getContext('2d', {willReadFrequently: true});
        g.drawImage(bmp, 0, 0);
        let d = g.getImageData(0, 0, 512, 512).data, h = new Float32Array(512 * 512);
        for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
        return h;
    }).catch(() => null);
    demTiles.set(key, job);
    for (let k of demTiles.keys()) { if (demTiles.size <= 60) break; demTiles.delete(k); }
    return job;
}
// Heights on a map tile's pixel grid (256 px at zoom z)
async function demFor({x, y, z}) {
    let zd = clamp(z - 1, 0, 12), r = 2 ** (zd - z + 1), W = 256;
    let X0 = (x * 256 + 0.5) * r - 0.5, Y0 = (y * 256 + 0.5) * r - 0.5, X1 = X0 + (W - 1) * r + 1, Y1 = Y0 + (W - 1) * r + 1;
    let tx0 = Math.floor(X0 / 512), ty0 = Math.floor(Y0 / 512), cols = Math.floor(X1 / 512) - tx0 + 1, rows = Math.floor(Y1 / 512) - ty0 + 1, n = 2 ** zd;
    let tiles = await Promise.all([...Array(cols * rows).keys()].map(k => {
        let tx = tx0 + k % cols, ty = ty0 + Math.floor(k / cols);
        return tx >= 0 && ty >= 0 && tx < n && ty < n ? demTile(zd, tx, ty) : null;
    }));
    let px = (X, Y) => {
        let tx = Math.floor(X / 512), ty = Math.floor(Y / 512), t = tiles[(ty - ty0) * cols + tx - tx0];
        return t ? t[(Y - ty * 512) * 512 + X - tx * 512] : 0;
    };
    let h = new Float32Array(W * W);
    if (r === 1) {   // X0, Y0 whole: the elevation's pixels are the map's
        for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) h[j * W + i] = px(X0 + i, Y0 + j);
        return h;
    }
    for (let j = 0; j < W; j++) {
        let Y = Y0 + j * r, iy = Math.floor(Y), fy = Y - iy;
        for (let i = 0; i < W; i++) {
            let X = X0 + i * r, ix = Math.floor(X), fx = X - ix;
            h[j * W + i] = (px(ix, iy) * (1 - fx) + px(ix + 1, iy) * fx) * (1 - fy) + (px(ix, iy + 1) * (1 - fx) + px(ix + 1, iy + 1) * fx) * fy;
        }
    }
    return h;
}

// ---------- What doesn't change with the time, per map tile: where each column and row reads each model's grid,
// and each pixel's height band
const tileData = new Map();
function dataFor(coords) {
    let key = `${coords.z}/${coords.x}/${coords.y}`, job = tileData.get(key);
    if (job) { tileData.delete(key); tileData.set(key, job); return job; }
    job = (async () => {
        let h = await demFor(coords), band = new Float32Array(65536);   // height / BAND
        for (let p = 0; p < 65536; p++) band[p] = clamp(h[p] / BAND, 0, BANDS - 1.001);
        let look = (await sourcesFor(coords)).map(m => {
            let col = new Int32Array(256), fx = new Float32Array(256), row = new Int32Array(256), fy = new Float32Array(256);
            for (let q = 0; q < 256; q++) {
                let gx = (tileLon(coords.x + (q + 0.5) / 256, coords.z) - m.lon0) / m.step;
                let gy = (tileLat(coords.y + (q + 0.5) / 256, coords.z) - m.lat0) / m.step;
                if (gx < 0 || gx > m.maxGx) col[q] = -1;
                else { gx = Math.min(gx, m.nx - 1.001); col[q] = gx | 0; fx[q] = gx - col[q]; }
                if (gy < 0 || gy > m.maxGy) row[q] = -1;
                else { gy = Math.min(gy, m.ny - 1.001); row[q] = gy | 0; fy[q] = gy - row[q]; }
            }
            return {m, col, fx, row, fy, nx: m.nx};
        });
        return {band, look};
    })();
    tileData.set(key, job);
    for (let k of tileData.keys()) { if (tileData.size <= 80) break; tileData.delete(k); }
    return job;
}

function inArea({x, y, z}) {
    let m = models[0], w = tileLon(x, z), e = tileLon(x + 1, z), north = tileLat(y, z), south = tileLat(y + 1, z);
    return e > m.lon0 && w < m.lon0 + (m.nx - 1) * m.step && north > m.lat0 && south < m.lat0 + (m.ny - 1) * m.step;
}

// A per-cell, per-band field at a pixel: bilinear between cells, linear between bands
function sample(field, L, px, py, bz) {
    let i = L.col[px], j = L.row[py];
    if (i < 0 || j < 0) return 0;
    let b = bz | 0, fb = bz - b, fx = L.fx[px], fy = L.fy[py], r = L.nx * BANDS, k = (j * L.nx + i) * BANDS + b;
    let a = field[k] + (field[k + 1] - field[k]) * fb, c = field[k + BANDS] + (field[k + BANDS + 1] - field[k + BANDS]) * fb;
    let d = field[k + r] + (field[k + r + 1] - field[k + r]) * fb, e = field[k + r + BANDS] + (field[k + r + BANDS + 1] - field[k + r + BANDS]) * fb;
    return (a + (c - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
}

// ---------- Painting
function ramp(stops, max, step) {
    let lut = [];
    for (let v = 0; v <= max + 1e-9; v += step) {
        let k = stops.findIndex(s => s[0] >= v);
        if (k === -1) lut.push(stops[stops.length - 1][1]);
        else if (k === 0) lut.push(stops[0][1]);
        else {
            let [a, ca] = stops[k - 1], [b, cb] = stops[k], t = (v - a) / (b - a);
            lut.push(ca.map((x, i) => Math.round(x + (cb[i] - x) * t)));
        }
    }
    // as one 32-bit word per colour, in the canvas' byte order (little endian: ABGR)
    return Uint32Array.from(lut, ([r, g, b, a]) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0);
}
const SNOW_LUT = ramp(SNOW_STOPS, 150, 0.25);

function paintSnow(data, s) {
    let S = 256 / s, out = new Uint32Array(S * S), fields = data.look.map(L => [accOf(L.m), L]).filter(f => f[0]), any = false;
    for (let y = 0, o = 0; y < S; y++) for (let x = 0; x < S; x++, o++) {
        let px = x * s + (s >> 1), py = y * s + (s >> 1), p = py * 256 + px;
        let cm = 0, bz = data.band[p];
        for (let f = 0; f < fields.length; f++) cm += sample(fields[f][0], fields[f][1], px, py, bz);
        if (cm < 0.5) continue;
        out[o] = SNOW_LUT[Math.min(SNOW_LUT.length - 1, Math.round(cm * 4))];
        any = true;
    }
    return any && out;
}

// ---------- Queue: tiles are painted one at a time, those whose heights are ready first, so that new messages
// (another time, tiles gone) are seen between two tiles. A tile asked again before it's painted is painted once.
const queue = new Map();
let pumping = false;
function pump() {
    if (pumping) return;
    pumping = true;
    setTimeout(() => {
        pumping = false;
        let id, r;
        for (let [k, q] of queue) if (q.data && q.quick) { id = k; r = q; break; }
        if (!r) for (let [k, q] of queue) if (q.data && q.fine) { id = k; r = q; break; }
        if (r) {
            let scale = r.quick ? 4 : 1, S = 256 / scale;
            if (scale === 1) r.fine = false;
            r.quick = false;   // a detailed picture does for the quick one
            if (!r.fine) queue.delete(id);
            let pixels = paintSnow(r.data, scale);
            if (!pixels) postMessage({type: 'tile', id, bitmap: null, scale});
            else {
                let bitmap = new OffscreenCanvas(S, S);
                bitmap.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), S, S), 0, 0);
                let image = bitmap.transferToImageBitmap();
                postMessage({type: 'tile', id, bitmap: image, scale}, [image]);
            }
            pump();
        }
    }, 0);
}

onmessage = async ({data: msg}) => {
    if (msg.type === 'init') {
        try {
            let forecast = await fetch(msg.url).then(r => r.ok ? r.json() : Promise.reject(new Error('no hi ha previsió (forecast.json)')));
            base = msg.url;
            made = forecast.made;
            detail = forecast.detail || null;
            models = forecast.models.map((m, kind) => prepare(m, kind));
            if (early) setTime(early.ranges);
            postMessage({type: 'ready', made: forecast.made, run: forecast.run, models: models.map(({cum, precip, temp, elev, ...m}) => ({...m, u: m.u.slice(), v: m.v.slice()}))});
        } catch (err) {
            postMessage({type: 'ready', message: err.message});   // the page waits for 'ready'
        }
    } else if (msg.type === 'point') {
        postMessage({type: 'point', id: msg.id, ...await point(msg.lat, msg.lon, msg.height)});
    } else if (msg.type === 'time') {
        if (models) setTime(msg.ranges); else early = msg;   // before the forecast is read
    } else if (msg.type === 'paint') {
        if (!models || !inArea(msg.coords)) { postMessage({type: 'tile', id: msg.id, bitmap: null}); return; }
        let r = queue.get(msg.id) || {};
        queue.delete(msg.id);
        queue.set(msg.id, r);   // last asked, last painted: the page asks in the order it wants
        r.coords = msg.coords;
        if (msg.scale === 4) r.quick = true; else r.fine = true;
        if (!r.data) dataFor(msg.coords).then(d => { r.data = d; pump(); }, () => { queue.delete(msg.id); postMessage({type: 'tile', id: msg.id, bitmap: null}); });
        else pump();
    } else if (msg.type === 'cancel') {
        queue.delete(msg.id);
    }
};
