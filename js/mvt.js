// Minimal Mapbox Vector Tile decoder (spec 2.1): only what the 3D view needs, no dependencies.
// decodeTile(arrayBuffer) -> {layerName: [{type, props, geometry}]}
//   type: 1 point, 2 line, 3 polygon
//   geometry: array of rings/lines/points, each an array of [x, y] in tile units (0..extent)
//   each layer array also has .extent

function reader(bytes) {
    let pos = 0;
    let r = {
        get end() { return pos >= bytes.length; },
        varint() {
            let v = 0, shift = 0, b;
            do {
                b = bytes[pos++];
                v += (b & 0x7f) * 2 ** shift;   // no bitwise: values may exceed 32 bits
                shift += 7;
            } while (b & 0x80);
            return v;
        },
        bytes() { let n = r.varint(); let out = bytes.subarray(pos, pos + n); pos += n; return out; },
        string() { return new TextDecoder().decode(r.bytes()); },
        packed() { let sub = reader(r.bytes()), out = []; while (!sub.end) out.push(sub.varint()); return out; },
        skip(wire) {
            if (wire === 0) r.varint();
            else if (wire === 1) pos += 8;
            else if (wire === 2) pos += r.varint();
            else if (wire === 5) pos += 4;
        },
        float() { let v = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getFloat32(0, true); pos += 4; return v; },
        double() { let v = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getFloat64(0, true); pos += 8; return v; },
    };
    return r;
}

const zigzag = n => (n % 2 ? -(n + 1) / 2 : n / 2);

function value(bytes) {
    let r = reader(bytes), v = null;
    while (!r.end) {
        let key = r.varint(), field = key >> 3, wire = key & 7;
        if (field === 1) v = r.string();
        else if (field === 2) v = r.float();
        else if (field === 3) v = r.double();
        else if (field === 4 || field === 5) v = r.varint();
        else if (field === 6) v = zigzag(r.varint());
        else if (field === 7) v = !!r.varint();
        else r.skip(wire);
    }
    return v;
}

function geometry(cmds) {
    let parts = [], part = null, x = 0, y = 0;
    for (let i = 0; i < cmds.length;) {
        let cmd = cmds[i] & 7, count = cmds[i] >> 3;
        i++;
        if (cmd === 7) { if (part && part.length) part.push(part[0]); continue; }   // ClosePath
        for (let k = 0; k < count; k++) {
            x += zigzag(cmds[i++]);
            y += zigzag(cmds[i++]);
            if (cmd === 1) { part = []; parts.push(part); }   // MoveTo starts a new part
            part.push([x, y]);
        }
    }
    return parts;
}

export function decodeTile(buffer) {
    let r = reader(new Uint8Array(buffer)), layers = {};
    while (!r.end) {
        let key = r.varint();
        if (key >> 3 !== 3) { r.skip(key & 7); continue; }
        let l = reader(r.bytes()), name = '', keys = [], values = [], raw = [], extent = 4096;
        while (!l.end) {
            let k = l.varint(), field = k >> 3;
            if (field === 1) name = l.string();
            else if (field === 2) raw.push(l.bytes());
            else if (field === 3) keys.push(l.string());
            else if (field === 4) values.push(value(l.bytes()));
            else if (field === 5) extent = l.varint();
            else l.skip(k & 7);
        }
        let features = raw.map(bytes => {
            let f = reader(bytes), props = {}, type = 0, geom = [];
            while (!f.end) {
                let k = f.varint(), field = k >> 3;
                if (field === 2) { let tags = f.packed(); for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]]; }
                else if (field === 3) type = f.varint();
                else if (field === 4) geom = f.packed();
                else f.skip(k & 7);
            }
            return {type, props, geometry: geometry(geom)};
        });
        features.extent = extent;
        layers[name] = features;
    }
    return layers;
}
