// Sun and shadows for the 3D view: where the sun is at a given moment, local time of the Pyrenees, and which
// terrain it lights, cast shadows included (worked out on the GPU from the elevation model).
import * as THREE from 'three';

// ---------- Sun position (the formulas of SunCalc, V. Agafonkin; ~0.1° accuracy, plenty for shadows)
const RAD = Math.PI / 180, E = RAD * 23.4397;
export function sunPosition(ms, lat, lon) {
    let d = ms / 864e5 - 0.5 + 2440588 - 2451545;   // days since J2000
    let M = RAD * (357.5291 + 0.98560028 * d);
    let L = M + RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + RAD * 102.9372 + Math.PI;
    let dec = Math.asin(Math.sin(E) * Math.sin(L)), ra = Math.atan2(Math.sin(L) * Math.cos(E), Math.cos(L));
    let H = RAD * (280.16 + 360.9856235 * d) + RAD * lon - ra, phi = RAD * lat;
    let alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / RAD;
    let az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) / RAD + 180;   // from north, clockwise
    if (alt > -1) alt += 1.02 / Math.tan(RAD * (alt + 10.3 / (alt + 5.11))) / 60;   // refraction (Bennett): as seen
    return {azimuth: az % 360, altitude: alt};
}

// ---------- Local time (Spain, Andorra and France share it), whatever the browser's zone
const ZONE = 'Europe/Madrid';
const parts = new Intl.DateTimeFormat('en-GB', {timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'});
function wallClock(ms) {   // {y, m, d, h, min} in the zone
    let p = Object.fromEntries(parts.formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]));
    return {y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute, s: p.second};
}
const offset = ms => { let w = wallClock(ms); return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(ms / 1000) * 1000; };
// The instant of local midnight of a date 'YYYY-MM-DD'
export function localMidnight(date) {
    let [y, m, d] = date.split('-').map(Number), guess = Date.UTC(y, m - 1, d), t = guess - offset(guess);
    return guess - offset(t);
}
export function today() {
    let w = wallClock(Date.now());
    return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
}
export const clock = ms => { let w = wallClock(ms); return `${w.h}:${String(w.min).padStart(2, '0')}`; };

// Sunrise and sunset of a local day (upper edge on the sea horizon, as the almanacs), minutes after midnight;
// null if the sun doesn't rise or set
export function sunTimes(date, lat, lon) {
    let t0 = localMidnight(date), rise = null, set = null, prev = sunPosition(t0, lat, lon).altitude;
    for (let min = 2; min <= 1440; min += 2) {
        let alt = sunPosition(t0 + min * 6e4, lat, lon).altitude;
        if (prev < -0.27 && alt >= -0.27 && rise === null) rise = min;   // the refraction is already in the altitude
        if (prev >= -0.27 && alt < -0.27) set = min;
        prev = alt;
    }
    return {midnight: t0, rise, set};
}

// x east, y up, z south (the 3D view's frame)
export function sunVector(azimuth, altitude) {
    let a = azimuth * RAD, b = altitude * RAD;
    return new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b));
}

// ---------- Cast shadows: for each point of the terrain grid, from its height towards the sun, is there ground
// above the ray? Steps grow with the distance; beyond the area, a coarser elevation model of the surroundings
// (the far mountains), if given. Soft edge: the sun's disc is half a degree wide. 1 = lit, 0 = in shadow.
const shadowVertex = /* glsl */`void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const shadowFragment = /* glsl */`
    uniform sampler2D uH;      // heights of the terrain grid, row 0 the northern one
    uniform vec2 uHSize;
    uniform vec4 uArea;        // x, z of the grid's first point, metres between points, -
    uniform sampler2D uC;      // the surroundings, coarser
    uniform vec2 uCSize;
    uniform vec4 uCMap;        // its pixel of (x, z): x * a + b, z * c + d
    uniform float uHasC;
    uniform vec2 uOut;         // size of this shadow image
    uniform vec3 uSun;
    uniform float uMaxH;
    float bil(sampler2D t, vec2 size, vec2 p) {   // bilinear between pixel centres (float textures aren't filtered everywhere)
        p = clamp(p, vec2(0.0), size - 1.001);
        vec2 b = floor(p), f = p - b;
        float a = texture2D(t, (b + 0.5) / size).r, c = texture2D(t, (b + vec2(1.5, 0.5)) / size).r;
        float d = texture2D(t, (b + vec2(0.5, 1.5)) / size).r, e = texture2D(t, (b + 1.5) / size).r;
        return mix(mix(a, c, f.x), mix(d, e, f.x), f.y);
    }
    // ground height at (x, z), or -1e9 where no model covers it
    float ground(vec2 xz) {
        vec2 g = (xz - uArea.xy) / uArea.z;
        if (g.x >= 0.0 && g.y >= 0.0 && g.x <= uHSize.x - 1.0 && g.y <= uHSize.y - 1.0) return bil(uH, uHSize, g);
        if (uHasC > 0.5) {
            vec2 c = vec2(xz.x * uCMap.x + uCMap.y, xz.y * uCMap.z + uCMap.w);
            if (c.x >= 0.0 && c.y >= 0.0 && c.x <= uCSize.x - 1.0 && c.y <= uCSize.y - 1.0) return bil(uC, uCSize, c);
        }
        return -1e9;
    }
    void main() {
        vec2 g = vec2((gl_FragCoord.x - 0.5) / (uOut.x - 1.0), 1.0 - (gl_FragCoord.y - 0.5) / (uOut.y - 1.0)) * (uHSize - 1.0);
        vec2 p = uArea.xy + g * uArea.z, dir = normalize(uSun.xz);
        float rise = uSun.y / length(uSun.xz), h0 = bil(uH, uHSize, g) + 1.5, lit = 1.0, t = uArea.z * 0.7;
        for (int s = 0; s < 260; s++) {
            float ray = h0 + t * rise;
            if (ray > uMaxH) break;
            float h = ground(p + dir * t);
            if (h < -1e8) break;
            lit = min(lit, clamp((ray - h) / (t * 0.0093) + 0.5, 0.0, 1.0));
            if (lit <= 0.0) break;
            t += max(uArea.z * 0.7, t * 0.03);
        }
        gl_FragColor = vec4(vec3(lit), 1.0);
    }`;

// heights: Float32Array nx * ny, row 0 north; area: {minX, minZ, cell}
export function terrainShadows(renderer, heights, nx, ny, area) {
    let maxH = heights.reduce((a, b) => Math.max(a, b), -Infinity);
    let floatTexture = (data, w, h) => {
        let t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.FloatType);
        t.minFilter = t.magFilter = THREE.NearestFilter;
        t.needsUpdate = true;
        return t;
    };
    let uniforms = {
        uH: {value: floatTexture(heights, nx, ny)}, uHSize: {value: new THREE.Vector2(nx, ny)},
        uArea: {value: new THREE.Vector4(area.minX, area.minZ, area.cell, 0)},
        uC: {value: null}, uCSize: {value: new THREE.Vector2(1, 1)}, uCMap: {value: new THREE.Vector4()}, uHasC: {value: 0},
        uOut: {value: new THREE.Vector2()}, uSun: {value: new THREE.Vector3(0, 1, 0)}, uMaxH: {value: maxH},
    };
    let scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    let quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({uniforms, vertexShader: shadowVertex, fragmentShader: shadowFragment}));
    quad.frustumCulled = false;
    scene.add(quad);
    // Two sizes: the grid's own, and a quarter of it, quick, while the time slides
    let target = (w, h) => new THREE.WebGLRenderTarget(w, h, {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false});
    let full = target(nx, ny), quick = target(Math.ceil(nx / 2), Math.ceil(ny / 2));
    return {
        // the far mountains: heights (row 0 north) w x h, and the map from (x, z) to its pixels
        setSurroundings(data, w, h, map) {
            uniforms.uC.value = floatTexture(data, w, h);
            uniforms.uCSize.value.set(w, h);
            uniforms.uCMap.value.set(...map);
            uniforms.uHasC.value = 1;
            uniforms.uMaxH.value = Math.max(maxH, data.reduce((a, b) => Math.max(a, b), -Infinity));
        },
        // Draws the shadows for the sun at `sun` (unit vector, above the horizon); returns the render target
        render(sun, fast = false) {
            let t = fast ? quick : full;
            uniforms.uOut.value.set(t.width, t.height);
            uniforms.uSun.value.copy(sun);
            let before = renderer.getRenderTarget();
            renderer.setRenderTarget(t);
            renderer.render(scene, camera);
            renderer.setRenderTarget(before);
            return t;
        },
        // lit (0..1) at grid point (i, j) of the last full render
        litAt(i, j) {
            let px = new Uint8Array(4), s = Math.round(i * (full.width - 1) / (nx - 1)), r = Math.round((ny - 1 - j) * (full.height - 1) / (ny - 1));
            renderer.readRenderTargetPixels(full, s, r, 1, 1, px);
            return px[0] / 255;
        },
    };
}
