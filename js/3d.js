// 3D view of a cim and its routes: 3d.html?cim=<id>[&ruta=<id>]
//
// The area around the cim (true scale) from the best open sources: high-resolution elevation
// (Mapterhorn, which merges the national lidar models), a map drawn from OpenStreetMap, and the
// national orthophotos (ICGC in Catalonia, then IGN France / IGN Spain). The terrain is cut in
// pieces of about 1 km: the whole area has one image, and the pieces close to the camera get
// their own sharper one. Names, 3D buildings and ski pistes/lifts come from OpenStreetMap.
// The scene is only redrawn while something moves.
// "Sol i ombres": the real sun of a day and time, with the shadows the terrain casts (3d-sun.js).

import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {Line2} from 'three/addons/lines/Line2.js';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {LineGeometry} from 'three/addons/lines/LineGeometry.js';
import {fetchOsm, collectOsm, drawMap, loadSki, OSM_CREDIT} from './3d-osm.js';
import {DEM_CREDIT, MERC, ORTHOS, WINTER, lonToX, latToY, intersects, inside, loadImage, parseGpx, areaAround, loadHeights, orthophoto} from './3d-data.js';
import {sunPosition, sunTimes, sunVector, terrainShadows, today, clock} from './3d-sun.js';

const API = BACKEND + 'api/';
const ROUTE_COLORS = ['#2563eb', '#dc2626', '#9333ea', '#ea580c', '#0d9488'];  // same as the main map
const SMALL = window.innerWidth < 600;

const MAX_GRID = SMALL ? 768 : 1024;      // mesh vertices per side, at most
const BASE_SIZE = SMALL ? 2048 : 4096;    // pixels per side of the whole-area image
const PIECE_M = 1000;                     // size of the terrain pieces
const DETAIL_BUDGET = SMALL ? 12 : 40;    // close-up images kept, in megapixels (a 1024 px one is 1)
const TILES_KEPT = 24;                    // decoded drawing tiles kept for the next pieces (~1 MB each)

// Winter drawings, one per cim, made by dev/paint.html. index.json says which cims have one, where it lies, its sizes
// and whether there's ski data. <id>/overview.webp is the whole drawing, small; <id>/<level>/<x>-<y>.webp are tiles of
// level 0 (full size), 1 (half)...; <id>/ski.json are the pistes and lifts (saved, so the view doesn't need Overpass).
// (served by our server, img/3d/ next to the webcam images; each drawing's files carry its version, ?v=, so the
// Cloudflare cache never mixes two generations)
const PAINT_URL = DEV ? 'dev/paint-out/' : 'https://backend.skimo.cat/img/3d/';
const paintFile = (info, path) => `${PAINT_URL}${cimId}/${path}?v=${info.v || 0}`;

const PISTES = {   // piste:difficulty -> colour, name, plural (European colours)
    novice: ['#2e9e4f', 'verda', 'verdes'], easy: ['#1f6fd1', 'blava', 'blaves'], intermediate: ['#d7261e', 'vermella', 'vermelles'],
    advanced: ['#111111', 'negra', 'negres'], expert: ['#111111', 'negra', 'negres'], freeride: ['#e8890c', 'de freeride', 'de freeride'],
    '': ['#7a7a7a', 'sense classificar', 'sense classificar'],
};
const LIFTS = {chair_lift: ['telecadira', 'telecadires'], gondola: ['telecabina', 'telecabines'], cable_car: ['telefèric', 'telefèrics'],
    mixed_lift: ['telemix', 'telemixos'], drag_lift: ['telesquí', 'telesquís'], 't-bar': ['telesquí', 'telesquís'], 'j-bar': ['telesquí', 'telesquís'],
    platter: ['telesquí', 'telesquís'], rope_tow: ['corda', 'cordes'], magic_carpet: ['cinta', 'cintes']};
const OTHER_LIFT = ['remuntador', 'remuntadors'];

const clamp = THREE.MathUtils.clamp;

const params = new URLSearchParams(location.search);
const cimId = Number(params.get('cim'));
let selectedRoute = Number(params.get('ruta')) || null;
let showSelection = () => {};   // set once the routes are drawn

function routeLabel(route, i) {
    return route.name || (route.origin && route.origin !== 'null' ? 'Des de ' + route.origin : 'Ruta ' + (i + 1));
}

function routeStats(route) {
    let parts = [];
    if (route.distance) parts.push(Number(route.distance).toLocaleString('ca') + ' km');
    if (route.elevation) parts.push(Number(route.elevation).toLocaleString('ca') + ' m+');
    return parts.join(' · ');
}

function showError(text) {
    document.getElementById('cim-name').textContent = 'No es pot mostrar';
    let sub = document.getElementById('cim-sub');
    sub.textContent = text;
    sub.className = 'sub error';
}

// Selection is visual only: the camera never moves on its own
function selectRoute(id) {
    selectedRoute = id;
    document.querySelectorAll('#routes button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.id) === id)));
    showSelection();
}

// Ground: the whole-area image, or this piece's close-up when it has one. The map gets the relief
// shading and contour lines (20 m, every 100 m stronger), drawn per pixel so they stay sharp.
// Colours are sRGB and written as they are.
const terrainVertex = /* glsl */`
    varying vec3 vNormal;
    varying vec2 vUv;
    varying float vDist;
    varying float vHeight;
    void main() {
        vNormal = normal;
        vUv = uv;
        vHeight = position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
    }`;
const terrainFragment = /* glsl */`
    uniform sampler2D uBase;
    uniform sampler2D uDetail;
    uniform float uHasBase;
    uniform float uHasDetail;
    uniform vec4 uDetailRect;   // this piece in the whole-area uv: min, size
    uniform float uMap;
    uniform vec4 uBaseRect;     // whole-area uv -> base image uv: scale, offset
    uniform float uRelight;     // how much of our sun to add (photos have their own light)
    uniform vec3 uSun;
    uniform float uSunMode;     // the real sun: its shadows, and how much daylight there is (uDay: 0 night, 1 day)
    uniform float uDay;
    uniform sampler2D uShadow;
    uniform vec2 uShadowSize;
    uniform vec3 uHaze;
    uniform vec2 uFog;
    varying vec3 vNormal;
    varying vec2 vUv;
    varying float vDist;
    varying float vHeight;

    float contour(float h, float every, float fw, float width) {
        float d = abs(fract(h / every + 0.5) - 0.5) * every / max(fw, 1e-4);   // distance in pixels
        return 1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, d);
    }

    void main() {
        vec3 n = normalize(vNormal);
        float sun = max(dot(n, uSun), 0.0);
        float light = 0.0;   // the real sun: shade, and darker when the sun is low or down
        if (uSunMode > 0.5) {
            float lit = texture2D(uShadow, (vUv * (uShadowSize - 1.0) + 0.5) / uShadowSize).r;
            // direct sunlight several times the sky's diffuse light: sunlit snow much brighter than shade
            light = mix(0.1, 0.3, uDay) + sun * lit * uDay;
        }
        vec3 col = vec3(0.93, 0.94, 0.95);
        if (uHasDetail > 0.5) col = texture2D(uDetail, (vUv - uDetailRect.xy) / uDetailRect.zw).rgb;
        else if (uHasBase > 0.5) col = texture2D(uBase, vUv * uBaseRect.xy + uBaseRect.zw).rgb;
        if (uMap > 0.5 || uHasBase < 0.5) {
            col *= uSunMode > 0.5 ? min(light * 1.15, 1.3) : 0.52 + 0.6 * sun;
            float fw = fwidth(vHeight);   // metres of height per pixel
            float minor = contour(vHeight, 20.0, fw, 0.8) * (1.0 - smoothstep(1.5, 4.0, fw)) * 0.3;
            float major = contour(vHeight, 100.0, fw, 1.3) * (1.0 - smoothstep(8.0, 20.0, fw)) * 0.5;
            col = mix(col, vec3(0.55, 0.36, 0.2), max(minor, major));
        } else {
            col *= uSunMode > 0.5 ? min(light / 0.75, 1.25) : mix(1.0, 0.85 + 0.3 * sun, uRelight);   // photos have a light of their own
        }
        col = mix(col, uHaze, smoothstep(uFog.x, uFog.y, vDist) * 0.35);
        gl_FragColor = vec4(min(col, 1.0), 1.0);
    }`;

function sunDirection(azimuth, altitude) {   // x east, y up, z south
    let a = azimuth * Math.PI / 180, b = altitude * Math.PI / 180;
    return new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b));
}

// Earth-coloured walls round the edges, so the area reads as a solid block
function skirt(positions, nx, ny, baseY) {
    let ring = [];
    for (let i = 0; i < nx; i++) ring.push(i);
    for (let j = 1; j < ny; j++) ring.push(j * nx + nx - 1);
    for (let i = nx - 2; i >= 0; i--) ring.push((ny - 1) * nx + i);
    for (let j = ny - 2; j >= 0; j--) ring.push(j * nx);
    let pos = [], col = [];
    let top = new THREE.Color('#8a7660'), bottom = new THREE.Color('#4d4036');
    for (let k = 0; k < ring.length - 1; k++) {
        let a = ring[k] * 3, b = ring[k + 1] * 3;
        let ta = [positions[a], positions[a + 1], positions[a + 2]], tb = [positions[b], positions[b + 1], positions[b + 2]];
        let ba = [ta[0], baseY, ta[2]], bb = [tb[0], baseY, tb[2]];
        pos.push(...ta, ...ba, ...tb, ...tb, ...ba, ...bb);
        for (let c of [top, bottom, top, top, bottom, bottom]) col.push(c.r, c.g, c.b);
    }
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.DoubleSide}));
}

// OSM buildings as blocks: walls from the lowest ground under them, slate roofs.
// A tile feature may hold many houses (a multipolygon): each outer ring, with the holes after it, stands on its own ground.
function buildingsMesh(buildings, heightAt, inArea) {
    let pos = [], col = [];
    let wall = new THREE.Color('#e4dccd'), roof = new THREE.Color('#6d6a66');
    let area = r => r.reduce((s, [x, z], i) => { let [x2, z2] = r[(i + 1) % r.length]; return s + x * z2 - x2 * z; }, 0);
    for (let b of buildings) {
        let houses = [];   // [outer, ...holes]
        for (let r of b.parts.map(r => r.slice(0, -1)).filter(r => r.length > 2)) {
            if (area(r) > 0 || !houses.length) houses.push([r]);   // outer: positive area (MVT winding)
            else houses[houses.length - 1].push(r);
        }
        for (let [outer, ...holes] of houses) {
            if (!inArea(outer[0])) continue;
            let ground = outer.map(([x, z]) => heightAt(x, z));
            if (Math.max(...ground) - Math.min(...ground) > 20) continue;   // not a house: a ruin or a big enclosure on a slope
            let base = Math.min(...ground) - 1, top = Math.max(...ground) + b.height - b.min;
            for (let r of [outer, ...holes]) for (let i = 0; i < r.length; i++) {
                let [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
                pos.push(ax, base, az, bx, base, bz, bx, top, bz, ax, base, az, bx, top, bz, ax, top, az);
                for (let k = 0; k < 6; k++) col.push(wall.r, wall.g, wall.b);
            }
            let contour = outer.map(([x, z]) => new THREE.Vector2(x, z)), holeVecs = holes.map(h => h.map(([x, z]) => new THREE.Vector2(x, z)));
            let all = [...contour, ...holeVecs.flat()];
            for (let tri of THREE.ShapeUtils.triangulateShape(contour, holeVecs)) {
                for (let i of tri) { pos.push(all[i].x, top, all[i].y); col.push(roof.r, roof.g, roof.b); }
            }
        }
    }
    if (!pos.length) return null;
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geometry.computeVertexNormals();   // not indexed: flat faces
    return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide}));
}

async function load() {
    if (!cimId) {
        showError('Tria un cim al mapa i obre la vista 3D des de la seva fitxa.');
        return;
    }
    let data = await fetch(API + 'cims/all').then(r => r.json());
    let cim = data.cims && data.cims.find(c => c.id === cimId);
    if (!cim) {
        showError('Aquest cim no existeix.');
        return;
    }
    document.title = cim.name + ' en 3D · skimo.cat';
    document.getElementById('cim-name').textContent = cim.name;
    document.getElementById('cim-sub').textContent = Number(cim.height).toLocaleString('ca') + ' m';

    let routes = cim.routes;
    if (!routes.some(r => r.id === selectedRoute)) selectedRoute = routes.length ? routes[0].id : null;

    // Route list, coloured as on the main map
    let list = document.getElementById('routes');
    routes.forEach((route, i) => {
        route.color = ROUTE_COLORS[i % ROUTE_COLORS.length];
        let button = document.createElement('button');
        button.type = 'button';
        button.dataset.id = route.id;
        button.style.setProperty('--c', route.color);
        let swatch = document.createElement('span');
        swatch.className = 'swatch';
        let stats = document.createElement('small');
        stats.textContent = routeStats(route);
        button.append(swatch, routeLabel(route, i), stats);
        button.addEventListener('click', () => selectRoute(route.id));
        let li = document.createElement('li');
        li.append(button);
        list.append(li);
    });
    selectRoute(selectedRoute);

    // Tracks first: they decide the area to load
    let tracks = (await Promise.all(routes.filter(r => r.gpx).map(route =>
        fetch(route.gpx)
            .then(r => r.ok ? r.text() : Promise.reject(new Error(r.status)))
            .then(text => ({route, lines: parseGpx(text)}))
            .catch(err => { console.log('GPX ' + route.gpx + ': ' + err.message); return null; })
    ))).filter(t => t && t.lines.length);

    let area = areaAround(cim, tracks);
    let osmTiles = fetchOsm(area).catch(err => { console.log('OSM: ' + err.message); return []; });
    // The zoom whose pixels are the mesh's vertices: a finer one would be downloaded only to skip most of it
    // (the drawings carry the fine relief in their shading)
    let dem = await loadHeights(area, MAX_GRID);

    // --- Local frame in metres: x east, z south, y up; the summit at x = z = 0.
    // DEM pixel (i, j) holds the height of its centre.
    let W = dem.world;
    let metresPerPx = 2 * Math.PI * 6378137 * Math.cos(cim.lat * Math.PI / 180) / W;
    let toPx = (lon, lat) => [lonToX(lon, W) - dem.x0 - 0.5, latToY(lat, W) - dem.y0 - 0.5];
    let [sumI, sumJ] = toPx(cim.lon, cim.lat);
    let project = (mx, my) => [(mx * W - dem.x0 - 0.5 - sumI) * metresPerPx, (my * W - dem.y0 - 0.5 - sumJ) * metresPerPx];
    let heightAtPx = (i, j) => {
        i = clamp(i, 0, dem.width - 1.001);
        j = clamp(j, 0, dem.height - 1.001);
        let i0 = Math.floor(i), j0 = Math.floor(j), fi = i - i0, fj = j - j0, k = j0 * dem.width + i0;
        return (dem.h[k] * (1 - fi) + dem.h[k + 1] * fi) * (1 - fj) + (dem.h[k + dem.width] * (1 - fi) + dem.h[k + dem.width + 1] * fi) * fj;
    };
    let heightAt = (x, z) => heightAtPx(x / metresPerPx + sumI, z / metresPerPx + sumJ);

    // --- Terrain grid: positions, normals from the heights, uv of the whole area
    let step = Math.ceil(Math.max(dem.width, dem.height) / MAX_GRID);
    let nx = Math.floor((dem.width - 1) / step) + 1, ny = Math.floor((dem.height - 1) / step) + 1;
    let positions = new Float32Array(nx * ny * 3), normals = new Float32Array(nx * ny * 3), uvs = new Float32Array(nx * ny * 2);
    let gridH = (i, j) => dem.h[clamp(j, 0, ny - 1) * step * dem.width + clamp(i, 0, nx - 1) * step];
    let cell = step * metresPerPx, minH = Infinity;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        let v = j * nx + i, h = gridH(i, j);
        minH = Math.min(minH, h);
        positions.set([(i * step - sumI) * metresPerPx, h, (j * step - sumJ) * metresPerPx], v * 3);
        let n = new THREE.Vector3(gridH(i - 1, j) - gridH(i + 1, j), 2 * cell, gridH(i, j - 1) - gridH(i, j + 1)).normalize();
        normals.set([n.x, n.y, n.z], v * 3);
        uvs.set([i / (nx - 1), 1 - j / (ny - 1)], v * 2);
    }
    let sizeX = (nx - 1) * cell, sizeZ = (ny - 1) * cell, size = Math.max(sizeX, sizeZ);
    let minX = -sumI * metresPerPx, minZ = -sumJ * metresPerPx;
    // [x0, y0, x1, y1] EPSG:3857 and [x0, z0, x1, z1] local of the grid between vertices (i0, j0) and (i1, j1)
    let mercRect = (i0, j0, i1, j1) => [
        ((dem.x0 + 0.5 + i0 * step) / W - 0.5) * 2 * MERC, (0.5 - (dem.y0 + 0.5 + j1 * step) / W) * 2 * MERC,
        ((dem.x0 + 0.5 + i1 * step) / W - 0.5) * 2 * MERC, (0.5 - (dem.y0 + 0.5 + j0 * step) / W) * 2 * MERC];
    let localRect = (i0, j0, i1, j1) => [minX + i0 * cell, minZ + j0 * cell, minX + i1 * cell, minZ + j1 * cell];

    let shared = {
        uBase: {value: null},
        uHasBase: {value: 0},
        uMap: {value: 1},
        uBaseRect: {value: new THREE.Vector4(1, 1, 0, 0)},
        uRelight: {value: 1},
        uSun: {value: sunDirection(225, 45)},
        uSunMode: {value: 0},
        uDay: {value: 1},
        uShadow: {value: null},
        uShadowSize: {value: new THREE.Vector2(1, 1)},
        uHaze: {value: new THREE.Color('#e4ebf1')},
        uFog: {value: new THREE.Vector2()},   // haze only beyond the point looked at
    };
    let scene = new THREE.Scene();

    // Pieces of about PIECE_M, sharing their edge vertices
    let pieces = [];
    let cx = Math.max(1, Math.round(sizeX / PIECE_M)), cz = Math.max(1, Math.round(sizeZ / PIECE_M));
    for (let pj = 0; pj < cz; pj++) for (let pi = 0; pi < cx; pi++) {
        let i0 = Math.floor(pi * (nx - 1) / cx), i1 = Math.floor((pi + 1) * (nx - 1) / cx);
        let j0 = Math.floor(pj * (ny - 1) / cz), j1 = Math.floor((pj + 1) * (ny - 1) / cz);
        let w = i1 - i0 + 1, h = j1 - j0 + 1;
        let pos = new Float32Array(w * h * 3), nor = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
            let src = (j0 + j) * nx + i0 + i, dst = j * w + i;
            pos.set(positions.subarray(src * 3, src * 3 + 3), dst * 3);
            nor.set(normals.subarray(src * 3, src * 3 + 3), dst * 3);
            uv.set(uvs.subarray(src * 2, src * 2 + 2), dst * 2);
        }
        let index = new (w * h < 65536 ? Uint16Array : Uint32Array)((w - 1) * (h - 1) * 6);   // 16 bits when it fits: half the memory
        for (let j = 0, k = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++, k += 6) {
            let a = j * w + i, b = a + w;
            index.set([a, b, a + 1, a + 1, b, b + 1], k);
        }
        let geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.computeBoundingBox();
        let u0 = i0 / (nx - 1), u1 = i1 / (nx - 1), v0 = 1 - j1 / (ny - 1), v1 = 1 - j0 / (ny - 1);
        let material = new THREE.ShaderMaterial({
            uniforms: {...shared, uDetail: {value: null}, uHasDetail: {value: 0}, uDetailRect: {value: new THREE.Vector4(u0, v0, u1 - u0, v1 - v0)}},
            vertexShader: terrainVertex, fragmentShader: terrainFragment,
            polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4,   // lines always win over the ground
        });
        let mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);
        pieces.push({id: pieces.length, mesh, material, box: geometry.boundingBox, merc: mercRect(i0, j0, i1, j1), local: localRect(i0, j0, i1, j1),
                     metres: Math.max(i1 - i0, j1 - j0) * cell});
    }
    scene.add(skirt(positions, nx, ny, minH - 150));
    let skyLight = new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.4);
    scene.add(skyLight);
    let sunLight = new THREE.DirectionalLight(0xffffff, 1.6);
    sunLight.position.copy(shared.uSun.value);
    scene.add(sunLight);

    // --- Renderer, camera, controls
    let container = document.getElementById('map');
    let renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.append(renderer.domElement);
    let camera = new THREE.PerspectiveCamera(40, 1, 20, size * 8);
    let controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.screenSpacePanning = false;    // pan along the ground
    controls.zoomToCursor = true;
    controls.maxPolarAngle = THREE.MathUtils.degToRad(80);
    controls.minDistance = 150;
    controls.maxDistance = size * 2.2;
    let maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    let dirty = true;
    let redraw = () => { dirty = true; };
    controls.addEventListener('change', redraw);

    function resize() {
        let w = container.clientWidth, h = container.clientHeight;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        // Centre the view in the part the info box doesn't cover
        if (w >= 600) camera.setViewOffset(w, h, -170, 0, w, h);
        else camera.clearViewOffset();
        camera.updateProjectionMatrix();
        redraw();
    }
    window.addEventListener('resize', resize);
    resize();

    // Draped lines: densified and lifted a few metres, so they don't sink into ridges
    let drape = (line, lift = 6) => {
        let pts = [], prev = null;
        for (let p of line) {
            if (prev) {
                let n = Math.ceil(Math.hypot(p[0] - prev[0], p[1] - prev[1]) / 12);
                for (let k = 1; k < n; k++) pts.push([prev[0] + (p[0] - prev[0]) * k / n, prev[1] + (p[1] - prev[1]) * k / n]);
            }
            pts.push(p);
            prev = p;
        }
        return pts.map(([x, z]) => new THREE.Vector3(x, heightAt(x, z) + lift, z));
    };
    let flat = points => points.flatMap(v => [v.x, v.y, v.z]);

    // --- Routes
    let routeObjects = tracks.map(({route, lines}) => {
        let group = new THREE.Group();
        let points3d = [];
        for (let line of lines) {
            let pts = drape(line.map(([lon, lat]) => { let [i, j] = toPx(lon, lat); return [(i - sumI) * metresPerPx, (j - sumJ) * metresPerPx]; }));
            points3d.push(...pts, null);   // null: end of a line, for picking
            let lineGeometry = new LineGeometry();
            lineGeometry.setPositions(flat(pts));
            // The casing doesn't write depth: the coloured line, at the same depth, always draws over it
            group.add(new Line2(lineGeometry, new LineMaterial({color: 0xffffff, linewidth: 6, depthWrite: false})),
                      new Line2(lineGeometry, new LineMaterial({color: route.color, linewidth: 3.5})));
        }
        scene.add(group);
        return {route, group, points3d};
    });

    showSelection = () => {
        for (let {route, group} of routeObjects) {
            let sel = route.id === selectedRoute;
            group.children.forEach((line, k) => {
                let casing = k % 2 === 0;
                line.material.linewidth = casing ? (sel ? 9 : 6) : (sel ? 6 : 3.5);
                line.renderOrder = (sel ? 5 : 3) + (casing ? 0 : 1);
            });
        }
        redraw();
    };
    showSelection();

    // --- Picking: a click (not a drag) near a route selects it; near a piste or lift, tells what it is
    let pickables = [];   // {points3d, onPick}, first ones win
    for (let o of routeObjects) pickables.push({points3d: o.points3d, onPick: () => selectRoute(o.route.id)});
    function toScreen(v) {
        let p = v.clone().project(camera);
        if (p.z > 1) return null;
        let r = renderer.domElement.getBoundingClientRect();
        return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height];
    }
    function pick(x, y) {
        for (let tolerance of [8, 14]) {   // a close hit on anything before a loose one
            for (let item of pickables) {
                if (item.hidden && item.hidden()) continue;
                let a = null;
                for (let v of item.points3d) {
                    let b = v && toScreen(v);
                    if (a && b) {
                        let dx = b[0] - a[0], dy = b[1] - a[1];
                        let t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
                        if (Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < tolerance) return item;
                    }
                    a = b;
                }
            }
        }
        return null;
    }
    let tooltip = document.createElement('div');
    tooltip.className = 'tooltip';
    tooltip.hidden = true;
    container.append(tooltip);
    let down = null;
    renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; tooltip.hidden = true; });
    renderer.domElement.addEventListener('pointerup', e => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
        let item = pick(e.clientX, e.clientY);
        if (item) item.onPick(e.clientX, e.clientY);
    });
    let showTooltip = (html, x, y) => {
        tooltip.innerHTML = html;
        tooltip.hidden = false;
        let r = container.getBoundingClientRect();
        tooltip.style.transform = `translate(${x - r.left}px, ${y - r.top}px) translate(-50%, calc(-100% - 10px))`;
    };

    // --- Labels: the cim, and from OSM peaks, colls, lakes, huts and villages. Hidden behind
    // the terrain and where they would overlap a more important one.
    let labels = [];
    function addLabel(kind, text, x, z, priority, extra = '') {
        let el = document.createElement('div');
        el.className = 'lbl ' + kind;
        let span = document.createElement('span');
        span.textContent = text;
        el.append(span);
        if (extra) { let small = document.createElement('small'); small.textContent = extra; el.append(small); }
        container.append(el);
        let label = {el, at: new THREE.Vector3(x, heightAt(x, z) + 4, z), priority, w: 0, h: 0, kind};
        labels.push(label);
        labels.sort((a, b) => b.priority - a.priority);
        return label;
    }
    let summitLabel = addLabel('summit', cim.name, 0, 0, 1e6, Number(cim.height).toLocaleString('ca') + ' m');
    summitLabel.el.prepend(Object.assign(document.createElement('img'), {src: 'svg/pic.svg', width: 28, height: 36, alt: ''}));
    let occluded = (from, to) => {
        for (let t = 0.05; t < 0.97; t += 0.04) {
            let x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, z = from.z + (to.z - from.z) * t;
            if (heightAt(x, z) > y + 8) return true;
        }
        return false;
    };
    function placeLabels() {
        let placed = [], cw = container.clientWidth, ch = container.clientHeight;
        for (let l of labels) {
            if (!l.w) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
            let p = l.at.clone().project(camera);
            let x = (p.x + 1) / 2 * cw, y = (1 - p.y) / 2 * ch;
            let box = [x - l.w / 2, y - l.h, x + l.w / 2, y];
            let show = p.z < 1 && x > -50 && x < cw + 50 && y > 0 && y < ch + 50 &&
                (l === summitLabel || (!occluded(camera.position, l.at) && !placed.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])));
            l.el.hidden = !show;
            if (!show) continue;
            placed.push([box[0] - 4, box[1] - 2, box[2] + 4, box[3] + 2]);
            l.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
        }
    }

    // --- Initial view only: from beyond the start of the selected route, looking at the summit, all tracks in view
    let main = routeObjects.find(o => o.route.id === selectedRoute) || routeObjects[0];
    let dir = main ? new THREE.Vector2(main.points3d[0].x, main.points3d[0].z) : new THREE.Vector2(0, 1);
    if (dir.length() < 1) dir.set(0, 1);
    dir.normalize();
    let reach = 1500;
    for (let {points3d} of routeObjects) for (let v of points3d) if (v) reach = Math.max(reach, Math.hypot(v.x, v.z));
    let tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect);
    let distance = Math.min(reach * 1.05 / tanHalf, controls.maxDistance);
    let polar = THREE.MathUtils.degToRad(52);
    let summitY = heightAt(0, 0);
    controls.target.set(0, summitY - 300, 0);
    camera.position.set(dir.x * distance * Math.sin(polar), controls.target.y + distance * Math.cos(polar), dir.y * distance * Math.sin(polar));
    controls.update();

    // --- Keep the camera over the area and above the ground
    controls.addEventListener('change', () => {
        let t = controls.target;
        let tx = clamp(t.x, minX, minX + sizeX), tz = clamp(t.z, minZ, minZ + sizeZ);
        if (tx !== t.x || tz !== t.z) {
            camera.position.x += tx - t.x;
            camera.position.z += tz - t.z;
            t.x = tx;
            t.z = tz;
        }
        let ground = heightAt(clamp(camera.position.x, minX, minX + sizeX), clamp(camera.position.z, minZ, minZ + sizeZ));
        if (camera.position.y < ground + 40) camera.position.y = ground + 40;
    });

    // --- Sun and shadows of a day and a time (local time of the Pyrenees). The shadows are worked out again on
    // the GPU when the time or the day changes: a quick, coarser pass while the slider moves, the full one when it stops.
    // The mountains around the area cast shadows too: their elevation, coarser, is loaded the first time.
    let sunOn = document.getElementById('sun-on'), sunControls = document.getElementById('sun-controls');
    let dateInput = document.getElementById('sun-date'), timeInput = document.getElementById('sun-time');
    let shadows = null, surroundings = null, day = null, sunFrame = 0;
    let dark = new THREE.DataTexture(new Uint8Array(4), 1, 1);   // at night: nothing lit
    dark.needsUpdate = true;
    let skies = {day: ['#86b4e3', '#e4ebf1'], night: ['#0d1626', '#2a3448']};
    let compass = az => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(az / 45) % 8];
    function setDay(date) {
        day = sunTimes(date, cim.lat, cim.lon);
        // the slider: from half an hour before sunrise to half an hour after sunset
        timeInput.min = day.rise === null ? 0 : Math.max(0, Math.floor((day.rise - 30) / 5) * 5);
        timeInput.max = day.set === null ? 1435 : Math.min(1435, Math.ceil((day.set + 30) / 5) * 5);
    }
    function loadSurroundings() {
        let kmLat = 1 / 111.2, kmLon = 1 / (111.2 * Math.cos(cim.lat * Math.PI / 180)), m = 15;
        surroundings ||= loadHeights([area[0] - m * kmLon, area[1] - m * kmLat, area[2] + m * kmLon, area[3] + m * kmLat], 512).then(far => {
            let k = far.world / W;   // (x, z) local metres -> its pixels
            shadows.setSurroundings(far.h, far.width, far.height, [k / metresPerPx, (sumI + dem.x0 + 0.5) * k - far.x0 - 0.5,
                                                                   k / metresPerPx, (sumJ + dem.y0 + 0.5) * k - far.y0 - 0.5]);
            if (sunOn.checked) updateSun(false);
        }).catch(err => console.log('surroundings: ' + err.message));
    }
    function updateSun(fast) {
        let t = day.midnight + Number(timeInput.value) * 6e4;
        let {azimuth, altitude} = sunPosition(t, cim.lat, cim.lon);
        let dir = sunVector(azimuth, Math.max(altitude, 0.5));
        let daylight = THREE.MathUtils.smoothstep(altitude, -7, 4);
        shared.uSun.value.copy(dir);
        shared.uDay.value = daylight;
        sunLight.position.copy(dir);
        sunLight.intensity = 1.6 * THREE.MathUtils.smoothstep(altitude, -0.5, 4);
        skyLight.intensity = 0.4 + daylight;
        if (altitude > 0) {
            let target = shadows.render(dir, fast);
            shared.uShadow.value = target.texture;
            shared.uShadowSize.value.set(target.width, target.height);
        } else {
            shared.uShadow.value = dark;
            shared.uShadowSize.value.set(1, 1);
        }
        let [top, bottom] = [0, 1].map(k => new THREE.Color(skies.night[k]).lerp(new THREE.Color(skies.day[k]), daylight));
        container.style.background = `linear-gradient(#${top.getHexString()}, #${bottom.getHexString()} 70%)`;
        shared.uHaze.value.copy(bottom);
        document.getElementById('sun-clock').textContent = clock(t);
        let info = altitude > 0 ? `Sol a ${Math.round(altitude)}° (${compass(azimuth)})` : "Sol sota l'horitzó";
        if (altitude > 0 && !fast) info += shadows.litAt(sumI / step, sumJ / step) > 0.5 ? ' · cim al sol' : " · cim a l'ombra";
        let times = [day.rise !== null && 'Surt ' + clock(day.midnight + day.rise * 6e4), day.set !== null && 'es pon ' + clock(day.midnight + day.set * 6e4)].filter(Boolean);
        document.getElementById('sun-info').textContent = [info, times.join(', ')].filter(Boolean).join(' · ');
        redraw();
    }
    function sunMode(on) {
        sunControls.hidden = !on;
        shared.uSunMode.value = on ? 1 : 0;
        if (on) {
            shadows ||= terrainShadows(renderer, Float32Array.from({length: nx * ny}, (_, v) => positions[v * 3 + 1]), nx, ny, {minX, minZ, cell});
            updateSun(false);
            loadSurroundings();
        } else {
            shared.uSun.value.copy(sunDirection(225, 45));
            sunLight.position.copy(shared.uSun.value);
            sunLight.intensity = 1.6;
            skyLight.intensity = 1.4;
            shared.uHaze.value.set('#e4ebf1');
            container.style.background = '';
            redraw();
        }
    }
    // Today, now; if the sun is down now, midday
    dateInput.value = today();
    setDay(dateInput.value);
    let now = Math.round((Date.now() - day.midnight) / 6e4 / 5) * 5;
    timeInput.value = now >= Number(timeInput.min) && now <= Number(timeInput.max) ? now : Math.round((day.rise + day.set) / 10) * 5;
    sunOn.addEventListener('change', () => sunMode(sunOn.checked));
    timeInput.addEventListener('input', () => {   // at most once a frame
        if (!sunFrame) sunFrame = requestAnimationFrame(() => { sunFrame = 0; updateSun(true); });
    });
    timeInput.addEventListener('change', () => updateSun(false));
    dateInput.addEventListener('change', () => {
        if (!dateInput.value) return;
        let minutes = Number(timeInput.value);
        setDay(dateInput.value);
        timeInput.value = Math.min(Math.max(minutes, Number(timeInput.min)), Number(timeInput.max));
        updateSun(false);
    });

    let lodTimer = null;
    renderer.setAnimationLoop(() => {
        controls.update();
        if (!dirty) return;
        dirty = false;
        let d = camera.position.distanceTo(controls.target);
        shared.uFog.value.set(d, d * 3);
        renderer.render(scene, camera);
        placeLabels();
        clearTimeout(lodTimer);
        lodTimer = setTimeout(updateDetail, 150);   // once the camera rests
    });

    // --- Imagery. Modes: 'map' (drawn from OSM), 'ortho', 'winter'. Each has a whole-area image;
    // map and ortho also get close-ups on the pieces near the camera.
    let osm = null;
    let modes = {
        paint: {base: null, credits: [], detail: true, rect: new THREE.Vector4(1, 1, 0, 0), relight: 0.2, info: null},
        map: {base: null, credits: [OSM_CREDIT], detail: true},
        ortho: {base: null, credits: [], detail: true, sources: null},
        winter: {base: null, credits: [WINTER.credit], detail: false},
    };
    let current = 'map';
    let status = document.getElementById('imagery-status');
    let creditsEl = document.getElementById('credits');
    creditsEl.addEventListener('click', e => { if (!e.target.closest('a')) creditsEl.classList.toggle('open'); });   // phones: one line, tap for all
    let texture = image => {
        let t = new THREE.Texture(image);
        t.anisotropy = maxAnisotropy;
        t.needsUpdate = true;
        return t;
    };
    let baseSize = Math.min(BASE_SIZE, renderer.capabilities.maxTextureSize);
    let fit = (metresPerPixel, max) => {   // image size for that resolution, at most max on the longer side
        let k = Math.min(1 / metresPerPixel, max / size);
        return [Math.round(sizeX * k), Math.round(sizeZ * k)];
    };
    function show() {
        let mode = modes[current];
        shared.uMap.value = current === 'map' ? 1 : 0;
        shared.uBaseRect.value = mode.rect || identityRect;
        shared.uRelight.value = mode.relight ?? 1;
        shared.uHasBase.value = mode.base ? 1 : 0;
        shared.uBase.value = mode.base;
        creditsEl.innerHTML = [DEM_CREDIT, ...(current === 'map' ? [] : [OSM_CREDIT]), ...mode.credits].join(' · ');
        updateDetail();
        redraw();
    }
    let setBase = (kind, image) => {
        if (modes[kind].base) modes[kind].base.dispose();
        modes[kind].base = texture(image);
        if (kind === current) show();
    };
    // OSM data, once: what the map draws, and names, buildings and lifts for every mode
    let osmJob = null;
    function loadOsm() {
        return osmJob ||= osmTiles.then(tiles => { osm = collectOsm(tiles, project); addOsmExtras(); });
    }
    let identityRect = new THREE.Vector4(1, 1, 0, 0);
    let loaders = {
        async paint() {
            let info = await paintInfo;
            if (!info) throw new Error('no drawing for this cim');
            // The drawing covers its own rectangle (EPSG:3857): map our whole-area uv into it
            let [mx0, my0, mx1, my1] = mercRect(0, 0, nx - 1, ny - 1), [px0, py0, px1, py1] = info.bbox;
            modes.paint.rect.set((mx1 - mx0) / (px1 - px0), (my1 - my0) / (py1 - py0), (mx0 - px0) / (px1 - px0), (my0 - py0) / (py1 - py0));
            modes.paint.credits = ['Dibuix: skimo.cat (' + ['Mapterhorn', 'OpenStreetMap', ...info.credits.map(c => c.replace(/<[^>]+>/g, ''))].join(', ') + ')'];
            modes.paint.info = info;
            setBase('paint', await loadImage(paintFile(info, 'overview.webp')));
        },
        async map() {
            await loadOsm();
            let [w, h] = fit(0.1, baseSize);
            let canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            drawMap(canvas, osm, localRect(0, 0, nx - 1, ny - 1));
            setBase('map', canvas);
        },
        async ortho() {
            // A quick small one, which also finds out which sources are needed; then the sharp one
            let bbox = mercRect(0, 0, nx - 1, ny - 1);
            let [w, h] = fit(0.5, 1024);
            let quick = await orthophoto(bbox, w, h, ORTHOS.filter(src => !src.bounds || intersects(area, src.bounds)));
            modes.ortho.sources = quick.used;
            modes.ortho.credits = quick.used.map(src => src.credit);
            setBase('ortho', quick.canvas);
            [w, h] = fit(0.5, baseSize);
            setBase('ortho', (await orthophoto(bbox, w, h, quick.used, true)).canvas);
        },
        async winter() {
            let [w, h] = fit(WINTER.metresPerPixel, 2048);
            setBase('winter', await loadImage(WINTER.url(mercRect(0, 0, nx - 1, ny - 1).join(','), w, h)));
        },
    };
    let loading = {};
    function setImagery(kind) {
        current = kind;
        show();
        if (loading[kind]) return;
        status.hidden = false;
        status.textContent = {paint: 'Carregant el dibuix…', map: 'Carregant el mapa…'}[kind] || 'Baixant la foto…';
        loading[kind] = loaders[kind]()
            .then(() => { if (current === kind) status.hidden = true; })
            .catch(err => { status.textContent = "No s'ha pogut carregar"; loading[kind] = null; console.log(err.message); });
    }

    // Close-ups: the pieces in view whose whole-area image is coarser than the screen get their
    // own, 1024 px (~1 m/px) or, very close, 2048 px. Kept in a small cache, the least recently used go.
    let details = new Map();   // `${mode}:${piece}:${size}` -> {texture, units, used}
    let queue = [], working = 0;
    let frustum = new THREE.Frustum(), matrix = new THREE.Matrix4();
    // The drawing's pixels covering a piece at a level ([x0, y0, x1, y1], y down), and the ground metres per pixel there
    function paintRect(piece, level) {
        let {bbox: [bx0, by0, bx1, by1], levels, overview} = modes.paint.info, [lw, lh] = levels[level] || overview;
        let [mx0, my0, mx1, my1] = piece.merc;
        let r = [(mx0 - bx0) / (bx1 - bx0) * lw, (by1 - my1) / (by1 - by0) * lh, (mx1 - bx0) / (bx1 - bx0) * lw, (by1 - my0) / (by1 - by0) * lh];
        return {rect: r, mpp: (piece.local[2] - piece.local[0]) / (r[2] - r[0]), mp: (r[2] - r[0]) * (r[3] - r[1]) / 1048576};
    }
    // What a piece seen at mpp metres per screen pixel needs: {size, units} (size: a key), or null if the whole-area image is enough
    function need(piece, mpp, baseMpp) {
        if (current === 'paint') {
            let levels = modes.paint.info.levels;
            if (paintRect(piece, levels.length).mpp <= mpp / 0.9) return null;   // the overview is sharp enough
            for (let l = levels.length - 1; l >= 0; l--) {   // the coarsest level as sharp as the screen, else the full one
                let r = paintRect(piece, l);
                if (r.mpp <= mpp / 0.9 || l === 0) return {size: 'L' + l, units: r.mp};
            }
        }
        if (mpp > baseMpp * 0.9) return null;
        let s = mpp < piece.metres / 1024 * 0.9 ? 2048 : 1024;
        return {size: s, units: (s / 1024) ** 2};
    }
    function updateDetail() {
        let mode = modes[current];
        let baseMpp = mode.base ? size / mode.base.image.width : Infinity;
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        let screen = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / renderer.domElement.height;
        let wanted = [];
        for (let piece of pieces) {
            piece.want = 0;
            if (!mode.detail || !mode.base || !frustum.intersectsBox(piece.box)) continue;
            let mpp = Math.max(piece.box.distanceToPoint(camera.position), 1) * screen;   // metres per screen pixel there
            let n = need(piece, mpp, baseMpp);
            if (n) wanted.push({piece, mpp, ...n});
        }
        wanted.sort((a, b) => a.mpp - b.mpp);
        let units = 0;
        for (let w of wanted) {
            units += w.units;
            if (units > DETAIL_BUDGET * 0.75) break;
            w.piece.want = w.size;
        }
        queue = [];
        for (let piece of pieces) {
            let ready = null;
            if (piece.want) {
                let key = s => `${current}:${piece.id}:${s}`;
                if (!details.has(key(piece.want))) queue.push({piece, size: piece.want, mode: current});
                // the size wanted if it's there, else another one meanwhile
                ready = details.get(key(piece.want));
                if (!ready || !ready.texture) {
                    ready = null;
                    for (let [k, d] of details) if (d.texture && k.startsWith(`${current}:${piece.id}:`)) { ready = d; break; }
                }
                if (ready) ready.used = performance.now();
            }
            piece.material.uniforms.uDetail.value = ready ? ready.texture : null;
            piece.material.uniforms.uHasDetail.value = ready ? 1 : 0;
        }
        queue.sort((a, b) => a.piece.box.distanceToPoint(camera.position) - b.piece.box.distanceToPoint(camera.position));
        work();
        redraw();
    }
    function work() {
        while (working < (current === 'map' ? 1 : 4) && queue.length) {
            let job = queue.shift(), key = `${job.mode}:${job.piece.id}:${job.size}`;
            if (details.has(key)) continue;
            details.set(key, {pending: true});
            working++;
            makeDetail(job)
                .then(image => {
                    details.set(key, {texture: texture(image), units: image.width * image.height / 1048576, used: performance.now()});
                    evict();
                    if (job.mode === current) updateDetail();
                })
                .catch(err => { details.delete(key); console.log(err.message); })
                .finally(() => { working--; setTimeout(work, 0); });
        }
    }
    async function makeDetail({piece, size: s, mode}) {
        let [x0, z0, x1, z1] = piece.local;
        let w = Math.round(s * (x1 - x0) / piece.metres), h = Math.round(s * (z1 - z0) / piece.metres);
        if (mode === 'map') {
            await new Promise(r => setTimeout(r, 0));   // one per task: no long freezes
            let canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            drawMap(canvas, osm, piece.local);
            return canvas;
        }
        if (mode === 'paint') return paintDetail(piece, Number(s.slice(1)));
        return (await orthophoto(piece.merc, w, h, modes.ortho.sources)).canvas;
    }
    // A piece's image from the drawing's tiles at a level: the whole pixels under it, then cut to the piece exactly
    let tiles = new Map();   // url -> promise of an ImageBitmap (decoded off the main thread), least recently used first
    function tile(url) {
        let job = tiles.get(url);
        tiles.delete(url);
        job ||= fetch(url).then(r => r.ok ? r.blob() : Promise.reject(new Error('no es pot baixar ' + url))).then(b => createImageBitmap(b));
        tiles.set(url, job);
        job.catch(() => tiles.delete(url));
        for (let [u, old] of tiles) {
            if (tiles.size <= TILES_KEPT) break;
            tiles.delete(u);
            old.then(bitmap => bitmap.close(), () => {});
        }
        return job;
    }
    async function paintDetail(piece, level) {
        let {tile: T, levels} = modes.paint.info, [x0, y0, x1, y1] = paintRect(piece, level).rect, [lw, lh] = levels[level];
        let ix0 = Math.floor(x0), iy0 = Math.floor(y0), ix1 = Math.ceil(x1), iy1 = Math.ceil(y1);
        let whole = document.createElement('canvas');
        whole.width = ix1 - ix0;
        whole.height = iy1 - iy0;
        let g = whole.getContext('2d'), jobs = [];
        // (only tiles that exist: at the area's edges a piece may reach beyond the drawing)
        for (let ty = Math.max(0, Math.floor(iy0 / T)); ty * T < Math.min(iy1, lh); ty++) for (let tx = Math.max(0, Math.floor(ix0 / T)); tx * T < Math.min(ix1, lw); tx++) {
            jobs.push(tile(paintFile(modes.paint.info, `${level}/${tx}-${ty}.webp`)).then(bitmap => g.drawImage(bitmap, tx * T - ix0, ty * T - iy0), () => {}));
        }
        await Promise.all(jobs);
        let canvas = document.createElement('canvas');
        canvas.width = Math.round(x1 - x0);
        canvas.height = Math.round(y1 - y0);
        canvas.getContext('2d').drawImage(whole, x0 - ix0, y0 - iy0, x1 - x0, y1 - y0, 0, 0, canvas.width, canvas.height);
        return canvas;
    }
    function evict() {
        let entries = [...details.entries()].filter(([, d]) => d.texture);
        let units = entries.reduce((s, [, d]) => s + d.units, 0);
        entries.sort((a, b) => a[1].used - b[1].used);
        for (let [key, d] of entries) {
            if (units <= DETAIL_BUDGET) break;
            if (pieces.some(p => p.material.uniforms.uDetail.value === d.texture)) continue;   // on screen
            d.texture.dispose();
            details.delete(key);
            units -= d.units;
        }
    }

    if (!inside(area, WINTER.bounds)) {
        let input = document.querySelector('input[value=winter]');
        input.disabled = true;
        input.parentElement.title = "No hi ha imatge d'hivern de tota aquesta zona";
    }
    document.querySelectorAll('input[name=imagery]').forEach(input =>
        input.addEventListener('change', () => setImagery(input.value)));
    // The drawing, if this cim has one, is the default; else the map
    let paintInfo = fetch(PAINT_URL + 'index.json').then(r => r.ok ? r.json() : {}).then(all => all[cimId] || null).catch(() => null);
    let paintInput = document.querySelector('input[value=paint]');
    if (await paintInfo) paintInput.checked = true;
    else paintInput.parentElement.hidden = true;
    setImagery(document.querySelector('input[name=imagery]:checked').value);
    if (current !== 'map') loadOsm().catch(err => console.log(err.message));   // names and buildings, without drawing the map

    // --- From OSM once loaded: names, 3D buildings, and pistes/lifts where there are lifts
    let extrasDone = false;
    function addOsmExtras() {
        if (extrasDone) return;
        extrasDone = true;
        let inArea = ([x, z]) => x > minX && x < minX + sizeX && z > minZ && z < minZ + sizeZ;
        let priorities = {peak: 3000, saddle: 2000, lake: 1500, hut: 1200, place: 1000};
        for (let l of osm.labels) {
            if (!inArea(l.at) || (l.kind === 'peak' && Math.hypot(l.at[0], l.at[1]) < 150)) continue;   // the cim already has its label
            let extra = l.ele && l.kind === 'peak' ? Number(l.ele).toLocaleString('ca') : '';
            addLabel(l.kind, l.name, l.at[0], l.at[1], priorities[l.kind] + (l.ele || 0) / 10, extra);
        }
        let buildings = buildingsMesh(osm.buildings, heightAt, inArea);
        if (buildings) scene.add(buildings);
        redraw();
        // Ski: saved with the drawing if there is one (no need to ask Overpass), else asked now if the map has lifts
        let skiJob = paintInfo.then(info => info && info.ski ? fetch(paintFile(info, 'ski.json')).then(r => r.json()) : null)
            .then(saved => saved || osm.lifts ? loadSki(area, project, saved) : null);
        skiJob.then(ski => ski && addSki(ski)).catch(err => console.log('ski: ' + err.message));
    }

    function addSki(ski) {
        let group = new THREE.Group();
        let byDifficulty = {};
        for (let p of ski.pistes) {
            let key = PISTES[p.difficulty] ? p.difficulty : '';
            let colour = PISTES[key][0];
            let pts = drape(p.line, 4);
            (byDifficulty[colour] ||= []).push(pts);
            let name = PISTES[key][1];
            pickables.push({points3d: pts,
                onPick: (x, y) => showTooltip(`<b>${escapeHtml(p.name || 'Pista')}</b> · pista ${name}`, x, y)});
        }
        for (let [colour, lines] of Object.entries(byDifficulty)) {
            let geometry = new LineSegmentsGeometry();
            geometry.setPositions(lines.flatMap(pts => pts.slice(1).flatMap((v, i) => [pts[i].x, pts[i].y, pts[i].z, v.x, v.y, v.z])));
            let line = new LineSegments2(geometry, new LineMaterial({color: colour, linewidth: 2.5}));
            line.renderOrder = 2;
            group.add(line);
        }
        // Lifts: straight cables some metres above the ground between their stations and pylons
        let cables = [];
        for (let l of ski.lifts) {
            let pts = l.line.map(([x, z]) => new THREE.Vector3(x, heightAt(x, z) + 12, z));
            cables.push(pts);
            let [type] = LIFTS[l.type] || OTHER_LIFT;
            pickables.push({points3d: pts,
                onPick: (x, y) => showTooltip(l.name ? `<b>${escapeHtml(l.name)}</b> · ${type}` : `<b>${type[0].toUpperCase() + type.slice(1)}</b>`, x, y)});
        }
        if (cables.length) {
            let geometry = new LineSegmentsGeometry();
            geometry.setPositions(cables.flatMap(pts => pts.slice(1).flatMap((v, i) => [pts[i].x, pts[i].y, pts[i].z, v.x, v.y, v.z])));
            // Dashed, so they don't read as black pistes
            let line = new LineSegments2(geometry, new LineMaterial({color: '#222222', linewidth: 2, dashed: true, dashSize: 25, gapSize: 15}));
            line.computeLineDistances();
            line.renderOrder = 2;
            group.add(line);
        }
        scene.add(group);
        redraw();
    }

    if (DEV) window.view3d = {scene, renderer, camera, controls, routeObjects, toScreen, redraw, heightAt, metresPerPx, modes, details, pieces, labels, get osm() { return osm; },
                              get shadows() { return shadows; }};   // for tests
}

function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

// Back to the map: if we came from it, go back in history, so it is as it was (place, open cim); else open it
document.getElementById('back').addEventListener('click', event => {
    let from = document.referrer && new URL(document.referrer);
    if (from && from.origin === location.origin && !from.pathname.endsWith('3d.html') && history.length > 1) {
        event.preventDefault();
        history.back();
    }
});

load().catch(err => showError("Error carregant les dades: " + err.message));
