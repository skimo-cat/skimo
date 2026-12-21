// OpenStreetMap data for the 3D view: vector tiles (OpenFreeMap, OpenMapTiles schema) for the map
// drawing, buildings and names; Overpass for ski pistes and lifts (only where there are lifts).
// All coordinates are local metres [x east, z south], given by project(mx, my), with mx/my in Web Mercator 0..1.

import {decodeTile} from './mvt.js';

const TILEJSON = 'https://tiles.openfreemap.org/planet';
const Z = 14;   // the vector tiles' most detailed zoom
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const OVERPASS_WAITS = [0, 3000, 8000];   // it asks to retry with a growing wait when busy
const SKI_CACHE_DAYS = 7;

export const OSM_CREDIT = '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

const mercY = lat => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;
const nameOf = p => p['name:ca'] || p.name || p['name:latin'] || '';

// The vector tiles of the area, decoded. Starts before the local frame is known.
export async function fetchOsm([w, s, e, n]) {
    let {tiles: [url]} = await fetch(TILEJSON).then(r => r.json());
    let k = 2 ** Z, jobs = [];
    for (let y = Math.floor(mercY(n) * k); y <= Math.floor(mercY(s) * k); y++) {
        for (let x = Math.floor((w + 180) / 360 * k); x <= Math.floor((e + 180) / 360 * k); x++) {
            jobs.push(fetch(url.replace('{z}', Z).replace('{x}', x).replace('{y}', y))
                .then(r => r.ok ? r.arrayBuffer() : null)
                .then(buf => buf && {x, y, layers: decodeTile(buf)})
                .catch(() => null));
        }
    }
    return (await Promise.all(jobs)).filter(Boolean);
}

const LANDCOVER = {wood: 'wood', forest: 'wood', grass: 'grass', meadow: 'grass', grassland: 'grass', heath: 'scrub', scrub: 'scrub',
    farmland: 'farmland', wetland: 'wetland', rock: 'rock', bare_rock: 'rock', scree: 'scree', sand: 'scree', ice: 'ice', glacier: 'ice'};
const ROADS = {motorway: 'road', trunk: 'road', primary: 'road', secondary: 'road', tertiary: 'road', minor: 'minor', service: 'minor',
    track: 'track', path: 'path', rail: 'rail', transit: 'rail'};
const HUTS = new Set(['alpine_hut', 'wilderness_hut', 'shelter']);

// Sorted out by what the view draws: fills, lines, buildings, labels; plus whether there are lifts
export function collectOsm(tiles, project) {
    let out = {fills: [], lines: [], buildings: [], labels: [], lifts: 0};
    for (let {x, y, layers} of tiles) {
        let k = 2 ** Z;
        let toLocal = (extent, [gx, gy]) => project((x + gx / extent) / k, (y + gy / extent) / k);
        // Points and buildings also come in the neighbours' tile buffers: only take them in their own tile
        let own = (extent, [gx, gy]) => gx >= 0 && gy >= 0 && gx < extent && gy < extent;
        let add = (list, kind, f, extent, props = {}) => {
            let parts = f.geometry.map(part => part.map(p => toLocal(extent, p)));
            let bbox = [Infinity, Infinity, -Infinity, -Infinity];
            for (let part of parts) for (let [px, pz] of part) {
                bbox[0] = Math.min(bbox[0], px); bbox[1] = Math.min(bbox[1], pz);
                bbox[2] = Math.max(bbox[2], px); bbox[3] = Math.max(bbox[3], pz);
            }
            list.push({kind, parts, bbox, ...props});
        };
        for (let [name, features] of Object.entries(layers)) {
            let extent = features.extent;
            for (let f of features) {
                let p = f.props;
                if (name === 'landcover') {
                    let kind = LANDCOVER[p.subclass] || LANDCOVER[p.class];
                    if (kind) add(out.fills, kind, f, extent);
                } else if (name === 'landuse') {
                    if (['residential', 'suburb', 'quarter', 'neighbourhood', 'commercial', 'industrial', 'retail'].includes(p.class)) add(out.fills, 'built', f, extent);
                } else if (name === 'water') {
                    if (p.brunnel !== 'tunnel') add(out.fills, 'water', f, extent);
                } else if (name === 'waterway') {
                    if (p.brunnel !== 'tunnel') add(out.lines, p.class === 'river' ? 'river' : 'stream', f, extent);
                } else if (name === 'transportation') {
                    if (p.class === 'aerialway') out.lifts++;
                    else if (ROADS[p.class] && p.brunnel !== 'tunnel') add(out.lines, ROADS[p.class], f, extent);
                } else if (name === 'building') {
                    if (!p.hide_3d && f.geometry[0] && own(extent, f.geometry[0][0])) {
                        add(out.buildings, 'building', f, extent, {height: p.render_height || 6, min: p.render_min_height || 0});
                    }
                } else if (f.type === 1 && own(extent, f.geometry[0][0])) {
                    let label = null, n = nameOf(p);
                    if (!n || /^[\d.,\s m]+$/.test(n)) continue;   // no name, or just the height
                    if (name === 'mountain_peak' && (p.class === 'peak' || p.class === 'volcano')) label = {kind: 'peak', ele: p.ele};
                    else if (name === 'mountain_peak' && p.class === 'saddle') label = {kind: 'saddle', ele: p.ele};
                    else if (name === 'water_name' && p.class === 'lake') label = {kind: 'lake'};
                    else if (name === 'poi' && HUTS.has(p.subclass)) label = {kind: 'hut'};
                    else if (name === 'place' && ['city', 'town', 'village', 'hamlet'].includes(p.class)) label = {kind: 'place'};
                    if (label) out.labels.push({...label, name: n, at: toLocal(extent, f.geometry[0][0])});
                }
            }
        }
    }
    // The same name very close by is the same thing (e.g. a lake labelled twice)
    out.labels = out.labels.filter((l, i, all) => !all.slice(0, i).some(o => o.name === l.name && Math.hypot(o.at[0] - l.at[0], o.at[1] - l.at[1]) < 500));
    for (let f of [...out.fills, ...out.lines]) {
        f.path = new Path2D();
        for (let part of f.parts) part.forEach(([px, pz], i) => i ? f.path.lineTo(px, pz) : f.path.moveTo(px, pz));
    }
    return out;
}

// --- Map drawing. Sizes in metres (so the base map and the close-up pieces agree), never thinner than minPx.
const STYLE = {
    background: '#eef0df',
    fills: {   // in drawing order
        farmland: '#ece8cc', grass: '#e2ebc3', scrub: '#d3e0b0', wetland: '#dde9dc', wood: '#a9cb90',
        scree: '#e6e3dc', rock: '#d9d5cd', ice: '#f3f8fc', built: '#e6ddd2', water: '#a6cdec',
    },
    lines: {   // [colour, width m, min px, dash m, casing colour]
        stream: ['#73a9d8', 1.5, 0.7], river: ['#6aa3d6', 5, 1.4],
        rail: ['#777', 2, 1, [10, 6]],
        path: ['#b23a2a', 1.4, 1, [7, 4]], track: ['#9a6a3a', 2.5, 1, [10, 4]],
        minor: ['#ffffff', 5, 1.6, null, '#9b9488'], road: ['#fbe29a', 8, 2.2, null, '#a08a55'],
    },
};

function pattern(ctx, kind) {
    // Small textures, in metres: trees in forests, stones in scree and rock
    let size = 64, c = new OffscreenCanvas(size, size), g = c.getContext('2d');
    let rand = (i => () => (i = (i * 16807) % 2147483647) / 2147483647)(kind.length * 7919);
    if (kind === 'wood') {
        for (let i = 0; i < 9; i++) {
            let x = rand() * size, y = rand() * size, r = 5 + rand() * 4;
            g.fillStyle = 'rgba(60, 110, 55, .55)';
            g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
            g.fillStyle = 'rgba(255, 255, 255, .25)';
            g.beginPath(); g.arc(x - r * .3, y - r * .3, r * .45, 0, 7); g.fill();
        }
    } else {
        g.fillStyle = kind === 'rock' ? 'rgba(90, 85, 80, .35)' : 'rgba(110, 105, 95, .3)';
        for (let i = 0; i < (kind === 'rock' ? 26 : 40); i++) {
            g.beginPath(); g.arc(rand() * size, rand() * size, kind === 'rock' ? 1.6 + rand() * 1.5 : 1 + rand(), 0, 7); g.fill();
        }
    }
    let p = ctx.createPattern(c, 'repeat');
    p.setTransform(new DOMMatrix().scale(kind === 'wood' ? 0.35 : 0.25));   // 64 px tile = 22 m of forest, 16 m of scree
    return p;
}

// Draws the area [x0, z0, x1, z1] (local metres) on a w x h canvas
export function drawMap(canvas, osm, [x0, z0, x1, z1]) {
    let ctx = canvas.getContext('2d');
    let k = canvas.width / (x1 - x0);
    let visible = f => f.bbox[0] < x1 && f.bbox[2] > x0 && f.bbox[1] < z1 && f.bbox[3] > z0;
    ctx.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    ctx.fillStyle = STYLE.background;
    ctx.fillRect(x0, z0, x1 - x0, z1 - z0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    let patterns = {};
    for (let [kind, colour] of Object.entries(STYLE.fills)) {
        for (let f of osm.fills) {
            if (f.kind !== kind || !visible(f)) continue;
            ctx.fillStyle = colour;
            ctx.fill(f.path, 'evenodd');
            if (kind === 'wood' || kind === 'scree' || kind === 'rock') {
                ctx.fillStyle = patterns[kind] ||= pattern(ctx, kind);
                ctx.fill(f.path, 'evenodd');
            }
            if (kind === 'water' || kind === 'ice') {
                ctx.strokeStyle = kind === 'water' ? '#6aa3d6' : '#9cc3e0';
                ctx.lineWidth = Math.max(1.5, 0.8 / k);
                ctx.stroke(f.path);
            }
        }
    }
    for (let [kind, [colour, width, minPx, dash, casing]] of Object.entries(STYLE.lines)) {
        let lineWidth = Math.max(width, minPx / k);
        for (let f of osm.lines) {
            if (f.kind !== kind || !visible(f)) continue;
            if (casing) {
                ctx.setLineDash([]);
                ctx.strokeStyle = casing;
                ctx.lineWidth = lineWidth + Math.max(2, 1.2 / k);
                ctx.stroke(f.path);
            }
            ctx.setLineDash(dash || []);
            ctx.strokeStyle = colour;
            ctx.lineWidth = lineWidth;
            ctx.stroke(f.path);
        }
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#b5a99b';
    for (let b of osm.buildings) {
        if (!visible(b)) continue;
        ctx.beginPath();
        for (let part of b.parts) part.forEach(([px, pz], i) => i ? ctx.lineTo(px, pz) : ctx.moveTo(px, pz));
        ctx.fill('evenodd');
    }
}

// --- Ski pistes and lifts (Overpass), cached in the browser for a few days. Throws if Overpass
// doesn't answer.
// Pistes, lifts and resort names in a lon/lat box, from Overpass, coordinates as [lon, lat]
export async function fetchSki([w, s, e, n], waits = OVERPASS_WAITS) {
    let bbox = `(${s},${w},${n},${e})`;
    let query = `[out:json][timeout:25];(way["piste:type"="downhill"]${bbox};way["aerialway"]${bbox};);out tags geom;` +
                `nwr["landuse"="winter_sports"]${bbox};out tags center;`;
    for (let wait of waits) {
        await new Promise(r => setTimeout(r, wait));
        try {
            let r = await fetch(OVERPASS, {method: 'POST', body: 'data=' + encodeURIComponent(query),
                headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(40000)});
            if (!r.ok) continue;
            let json = await r.json(), data = {pistes: [], lifts: [], resorts: []};
            for (let el of json.elements) {
                let t = el.tags || {}, line = el.geometry && el.geometry.map(g => [+g.lon.toFixed(6), +g.lat.toFixed(6)]);
                if (t.landuse === 'winter_sports') { if (nameOf(t)) data.resorts.push(nameOf(t)); }
                else if (t.aerialway && line && !['goods', 'zip_line', 'pylon', 'station'].includes(t.aerialway)) data.lifts.push({name: nameOf(t), type: t.aerialway, line});
                else if (t['piste:type'] === 'downhill' && line && t.area !== 'yes') data.pistes.push({name: nameOf(t) || t['piste:name'] || t.ref || '', difficulty: t['piste:difficulty'] || '', line});
            }
            data.resorts = [...new Set(data.resorts)];
            return data;
        } catch { /* try again */ }
    }
    throw new Error("el servidor d'OpenStreetMap (Overpass) no respon");
}

// The same, cached for some days, in the viewer's local frame (project: Web Mercator 0..1 -> local)
export async function loadSki(area, project, saved = null) {
    let key = 'skimo-ski:' + area.map(v => v.toFixed(3)).join(',');
    let data = saved;
    if (!data) {
        try {
            let cached = JSON.parse(localStorage.getItem(key));
            if (cached && Date.now() - cached.time < SKI_CACHE_DAYS * 864e5) data = cached.data;
        } catch { /* no cache */ }
    }
    if (!data) {
        data = await fetchSki(area);
        try { localStorage.setItem(key, JSON.stringify({time: Date.now(), data})); } catch { /* full */ }
    }
    let toLocal = ([lon, lat]) => project((lon + 180) / 360, mercY(lat));
    return {
        resorts: data.resorts,
        pistes: data.pistes.map(p => ({...p, line: p.line.map(toLocal)})),
        lifts: data.lifts.map(l => ({...l, line: l.line.map(toLocal)})),
    };
}
