// Data loaders shared by the 3D view and the drawing generator (dev/paint.html): the area of a cim,
// elevation (Mapterhorn), orthophotos (ICGC, IGN France, IGN Spain), all in Web Mercator.

const AREA_MARGIN_KM = 2;       // around the routes
const AREA_MIN_RADIUS_KM = 3;   // around the summit, for cims without routes
const AREA_MAX_KM = 24;         // a very long route doesn't make the area huge
const CHUNK = 2048;             // big photos are asked in pieces: servers draw them much faster in parallel

// Elevation: Mapterhorn terrarium tiles, 512 px, CORS open
export const DEM_TILE = (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`;
export const DEM_CREDIT = 'Relleu: <a href="https://mapterhorn.com/attribution/" target="_blank">Mapterhorn</a>';
export const MERC = 20037508.342789244;

// Orthophotos, tried in order: each one only fills what the previous left empty. WMS draws where it
// has no data in BGCOLOR (magenta); IGN France ignores it and leaves white.
export const WMS = (base, layer) => (bbox, w, h) => `${base}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=` +
    `&CRS=EPSG:3857&BBOX=${bbox}&WIDTH=${w}&HEIGHT=${h}&FORMAT=image/jpeg&BGCOLOR=0xFF00FF`;
export const ORTHOS = [
    {url: WMS('https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms', 'ortofoto_color_vigent'),
     bounds: [0.1, 40.4, 3.4, 42.9], credit: 'Ortofoto <a href="https://www.icgc.cat/" target="_blank">ICGC</a>'},
    {url: WMS('https://data.geopf.fr/wms-r', 'ORTHOIMAGERY.ORTHOPHOTOS'), whiteIsEmpty: true,
     bounds: [-5.2, 42.3, 9.6, 51.1], credit: '© <a href="https://geoservices.ign.fr/" target="_blank">IGN France</a>'},
    {url: WMS('https://www.ign.es/wms-inspire/pnoa-ma', 'OI.OrthoimageCoverage'),
     bounds: [-9.5, 35.9, 4.4, 43.9], credit: 'PNOA © <a href="https://www.ign.es/" target="_blank">IGN</a>'},
    {url: (bbox, w, h) => 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export' +
            `?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${w},${h}&format=jpg&f=image`,
     credit: '© Esri, Maxar'},
];
// Winter: ICGC Sentinel-2 mosaic 2019-2020, 10 m/px (no close-ups: it has no more detail); it ends at longitude 0
export const WINTER = {
    url: WMS('https://geoserveis.icgc.cat/icgc_sentinel2/wms/service', 'sen2rgb_mosaic_hivern_2019_2020'),
    bounds: [-0.0109, 40.3155, 3.5029, 43.069], metresPerPixel: 5,
    credit: 'Sentinel-2 hivern 2019-2020, <a href="https://www.icgc.cat/" target="_blank">ICGC</a>',
};

// Web Mercator, in pixels of a world `world` pixels wide
export const lonToX = (lon, world) => (lon + 180) / 360 * world;
export const latToY = (lat, world) => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2 * world;
export const intersects = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
export const inside = (a, b) => b[0] <= a[0] && b[1] <= a[1] && a[2] <= b[2] && a[3] <= b[3];

export function loadImage(url) {
    return new Promise((resolve, reject) => {
        let img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('no es pot baixar ' + new URL(url).host));
        img.src = url;
    });
}

export function parseGpx(text) {
    let doc = new DOMParser().parseFromString(text, 'application/xml');
    let lines = [];
    for (let seg of [...doc.getElementsByTagName('trkseg'), ...doc.getElementsByTagName('rte')]) {
        let pts = [...seg.getElementsByTagName(seg.tagName === 'rte' ? 'rtept' : 'trkpt')]
            .map(p => [Number(p.getAttribute('lon')), Number(p.getAttribute('lat'))]);
        if (pts.length > 1) lines.push(pts);
    }
    return lines;
}

// [west, south, east, north] of the summit and all the tracks, plus a margin
export function areaAround(cim, tracks) {
    let kmLat = 1 / 111.2, kmLon = 1 / (111.2 * Math.cos(cim.lat * Math.PI / 180));
    let [w, s, e, n] = [cim.lon, cim.lat, cim.lon, cim.lat];
    for (let t of tracks) for (let line of t.lines) for (let [lon, lat] of line) {
        w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat);
    }
    w = Math.min(w - AREA_MARGIN_KM * kmLon, cim.lon - AREA_MIN_RADIUS_KM * kmLon);
    s = Math.min(s - AREA_MARGIN_KM * kmLat, cim.lat - AREA_MIN_RADIUS_KM * kmLat);
    e = Math.max(e + AREA_MARGIN_KM * kmLon, cim.lon + AREA_MIN_RADIUS_KM * kmLon);
    n = Math.max(n + AREA_MARGIN_KM * kmLat, cim.lat + AREA_MIN_RADIUS_KM * kmLat);
    let half = AREA_MAX_KM / 2;
    return [Math.max(w, cim.lon - half * kmLon), Math.max(s, cim.lat - half * kmLat),
            Math.min(e, cim.lon + half * kmLon), Math.min(n, cim.lat + half * kmLat)];
}

// Heights (metres) of the area from the few terrain tiles that cover it, at the finest zoom
// that still gives at most maxSize pixels per side
export async function loadHeights([w, s, e, n], maxSize) {
    let z = 15, fits = world => Math.max(lonToX(e, world) - lonToX(w, world), latToY(s, world) - latToY(n, world)) <= maxSize;
    while (z > 10 && !fits(512 * 2 ** z)) z--;   // (10 at least: then maybe bigger than maxSize)
    let world = 512 * 2 ** z;
    let x0 = Math.floor(lonToX(w, world)), x1 = Math.ceil(lonToX(e, world));
    let y0 = Math.floor(latToY(n, world)), y1 = Math.ceil(latToY(s, world));
    let width = x1 - x0, height = y1 - y0;
    let canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    let ctx = canvas.getContext('2d', {willReadFrequently: true});
    let jobs = [];
    for (let ty = Math.floor(y0 / 512); ty <= Math.floor((y1 - 1) / 512); ty++) {
        for (let tx = Math.floor(x0 / 512); tx <= Math.floor((x1 - 1) / 512); tx++) {
            jobs.push(loadImage(DEM_TILE(z, tx, ty)).then(img => ctx.drawImage(img, tx * 512 - x0, ty * 512 - y0)));
        }
    }
    await Promise.all(jobs);
    let rgba = ctx.getImageData(0, 0, width, height).data;
    let h = new Float32Array(width * height);
    for (let i = 0; i < h.length; i++) h[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
    let cell = 2 * Math.PI * 6378137 * Math.cos((s + n) / 2 * Math.PI / 180) / world;
    let fixed = despike(h, width, height, cell);
    return {world, x0, y0, width, height, h, fixed};
}

// The elevation models have a few glitches: needles and thin walls 100-200 m above the ground around them.
// Points far above the average of the ~100 m around are replaced by the average of the good points nearby.
// Real summits and pinnacles stay: a cone, even a steep one, is not that far above its surroundings' average.
function despike(h, w, height, cell) {
    let r = Math.max(2, Math.round(50 / cell)), n = w * height;
    let mean = boxBlur(h, w, height, r), bad = new Float32Array(n), count = 0;
    for (let i = 0; i < n; i++) if (h[i] - mean[i] > 75) { bad[i] = 1; count++; }
    if (!count) return 0;
    bad = boxBlur(bad, w, height, 2);   // with a margin: the glitches' slopes
    let good = new Float32Array(n), weighted = new Float32Array(n);
    for (let i = 0; i < n; i++) { good[i] = bad[i] > 0 ? 0 : 1; weighted[i] = good[i] * h[i]; }
    let sumGood = boxBlur(good, w, height, r), sumH = boxBlur(weighted, w, height, r);
    for (let i = 0; i < n; i++) if (!good[i] && sumGood[i] > 0.02) h[i] = sumH[i] / sumGood[i];
    return count;
}

// Average over a (2r+1)^2 box, edges clamped: separable, sliding window
export function boxBlur(src, w, h, r) {
    let tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        let sum = 0, row = y * w;
        for (let x = -r; x <= r; x++) sum += src[row + Math.min(Math.max(x, 0), w - 1)];
        for (let x = 0; x < w; x++) {
            tmp[row + x] = sum / (2 * r + 1);
            sum += src[row + Math.min(x + r + 1, w - 1)] - src[row + Math.max(x - r, 0)];
        }
    }
    for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let y = -r; y <= r; y++) sum += tmp[Math.min(Math.max(y, 0), h - 1) * w + x];
        for (let y = 0; y < h; y++) {
            out[y * w + x] = sum / (2 * r + 1);
            sum += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
        }
    }
    return out;
}

// One source's image of bbox ([x0, y0, x1, y1] EPSG:3857) drawn on ctx, w x h, asked in pieces
export async function drawSource(src, bbox, w, h, ctx) {
    let n = Math.ceil(Math.max(w, h) / CHUNK);
    let jobs = [];
    for (let cy = 0; cy < n; cy++) for (let cx = 0; cx < n; cx++) {
        let px0 = Math.round(w * cx / n), px1 = Math.round(w * (cx + 1) / n);
        let py0 = Math.round(h * cy / n), py1 = Math.round(h * (cy + 1) / n);
        let sub = [bbox[0] + (bbox[2] - bbox[0]) * px0 / w, bbox[3] - (bbox[3] - bbox[1]) * py1 / h,
                   bbox[0] + (bbox[2] - bbox[0]) * px1 / w, bbox[3] - (bbox[3] - bbox[1]) * py0 / h];
        jobs.push(loadImage(src.url(sub.join(','), px1 - px0, py1 - py0)).then(img => ctx.drawImage(img, px0, py0, px1 - px0, py1 - py0)));
    }
    await Promise.all(jobs);
}

// One image made from the orthophotos (see ORTHOS): each source fills what the previous ones left
// empty, and is only downloaded while something is still empty (or all at once, with `parallel`,
// when they are known to be needed). Returns the canvas and the sources used.
export async function orthophoto(bbox, w, h, candidates, parallel = false) {
    let canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    let ctx = canvas.getContext('2d', {willReadFrequently: true});
    let out = new ImageData(w, h), empty = new Uint8Array(w * h).fill(1), left = w * h, used = [];
    let drawn = parallel && candidates.map(src => {   // all at once, each on its own canvas
        let c = new OffscreenCanvas(w, h);
        return drawSource(src, bbox, w, h, c.getContext('2d')).then(() => c, err => { console.log(err.message); return null; });
    });
    for (let [k, src] of candidates.entries()) {
        if (left < w * h * 0.002) break;   // a few border pixels don't justify another download
        let data;
        if (drawn) {
            let c = await drawn[k];
            if (!c) continue;
            data = c.getContext('2d').getImageData(0, 0, w, h).data;
        } else {
            try {
                ctx.clearRect(0, 0, w, h);
                await drawSource(src, bbox, w, h, ctx);
            } catch (err) {
                console.log(err.message);
                continue;
            }
            data = ctx.getImageData(0, 0, w, h).data;
        }
        // No data where the source is magenta (or white, for IGN France), and 2 px around it:
        // JPEG blurs that edge. Those 2 px are kept anyway, in case no later source has them.
        let none = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) {
            let r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
            none[i] = (r - g > 60 && b - g > 60) || (src.whiteIsEmpty && r > 250 && g > 250 && b > 250) ? 2 : 0;
        }
        for (let pass = 0; pass < 2; pass++) {
            for (let i = 0; i < w * h; i++) {
                if (none[i] !== 0) continue;
                let x = i % w;
                if ((x > 0 && none[i - 1] > 1) || (x < w - 1 && none[i + 1] > 1) || (i >= w && none[i - w] > 1) || (i + w < w * h && none[i + w] > 1)) none[i] = 1;
            }
            for (let i = 0; i < w * h; i++) if (none[i] === 1) none[i] = 3;   // grows next pass too
        }
        let filled = 0;
        for (let i = 0; i < w * h; i++) {
            if (!empty[i] || none[i] === 2) continue;
            if (none[i] === 3 && out.data[i * 4 + 3]) continue;   // keep what an earlier source gave
            out.data.set([data[i * 4], data[i * 4 + 1], data[i * 4 + 2], 255], i * 4);
            if (none[i] !== 3) { empty[i] = 0; left--; }
            filled++;
        }
        if (filled) used.push(src);
    }
    if (!used.length) throw new Error("no s'ha pogut baixar cap ortofoto");
    for (let i = 0; i < w * h; i++) if (!out.data[i * 4 + 3]) out.data.set([200, 200, 200, 255], i * 4);   // nobody has it
    ctx.putImageData(out, 0, 0);
    return {canvas, used};
}
