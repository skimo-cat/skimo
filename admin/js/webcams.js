// On localhost, dev/serve.py proxies the backend (avoids CORS)
const BACKEND = ['localhost', '127.0.0.1'].includes(location.hostname) ? '/__backend/' : 'https://backend.skimo.cat/';
const API = BACKEND + 'api/';
const IMG_BASE = 'https://backend.skimo.cat/';
const STALE_AFTER_S = 6 * 60 * 60;   // same rule as img/fetch.py

let webcams = [];        // from the database
let fetched = {};        // name -> entry of the fetcher's data.json (images + health check)
let editing = null;      // webcam being edited, null when adding

const $ = id => document.getElementById(id);

function api(path, fields) {
    let options = {credentials: 'include'};
    if (fields) {
        options.method = 'POST';
        options.body = new URLSearchParams(fields).toString();
        options.headers = {'Content-Type': 'application/x-www-form-urlencoded'};
    }
    return fetch(API + path, options).then(res => {
        if (!res.ok) throw new Error('Error del servidor (' + res.status + ')');
        return res.json();
    });
}

function pad(n) { return String(n).padStart(2, '0'); }

function formatDayTime(ts) {
    let t = new Date(ts * 1000);
    return pad(t.getDate()) + '/' + pad(t.getMonth() + 1) + (t.getFullYear() !== new Date().getFullYear() ? '/' + t.getFullYear() : '') +
        ' ' + pad(t.getHours()) + ':' + pad(t.getMinutes());
}

function ago(ts) {
    let mins = Math.round((Date.now() / 1000 - ts) / 60);
    if (mins < 60) return 'fa ' + mins + ' min';
    if (mins < 48 * 60) return 'fa ' + Math.round(mins / 60) + ' h';
    return 'fa ' + Math.round(mins / 1440) + ' dies';
}

// {status: ok|ko|off, text}
function statusOf(wc) {
    if (!wc.active) return {status: 'off', text: 'Desactivada'};
    let entry = fetched[wc.name];
    if (!entry || !entry.imgs || entry.imgs.length === 0) return {status: 'ko', text: 'Encara no té cap imatge'};
    let st = entry.status ? entry : null;
    if (!st) {  // data.json written by an older fetch.py: only the age counts
        let last = entry.imgs[entry.imgs.length - 1].timestamp;
        st = (Date.now() / 1000 - last > STALE_AFTER_S) ? {status: 'ko', reason: 'stale', since: last} : {status: 'ok'};
    }
    if (st.status === 'ok') return {status: 'ok', text: 'Funciona'};
    if (st.reason === 'frozen') return {status: 'ko', text: 'Imatge congelada: les últimes ' + st.count + ' són idèntiques'};
    if (st.reason === 'stale') return {status: 'ko', text: 'Sense imatges noves des del ' + formatDayTime(st.since)};
    if (st.reason === 'empty') return {status: 'ko', text: "L'última imatge està buida"};
    return {status: 'ko', text: 'No funciona'};
}

function el(tag, props, children) {
    let e = Object.assign(document.createElement(tag), props || {});
    for (let c of children || []) e.append(c);
    return e;
}

function render() {
    let onlyKo = $('only-ko').checked;
    let q = $('search').value.trim().toLowerCase();
    let order = {ko: 0, ok: 1, off: 2};
    let rows = webcams.map(wc => ({wc, st: statusOf(wc)}));

    let count = s => rows.filter(r => r.st.status === s).length;
    $('summary').innerHTML = '';
    $('summary').append(el('b', {textContent: rows.length}), ' webcams · ',
        el('span', {className: 'dot ok'}), count('ok') + ' funcionen · ',
        el('span', {className: 'dot ko'}), count('ko') + ' no funcionen · ',
        el('span', {className: 'dot off'}), count('off') + ' desactivades');

    rows = rows
        .filter(r => !onlyKo || r.st.status === 'ko')
        .filter(r => !q || (r.wc.original_name + ' ' + r.wc.name + ' ' + r.wc.source_name).toLowerCase().includes(q))
        .sort((a, b) => order[a.st.status] - order[b.st.status] || a.wc.original_name.localeCompare(b.wc.original_name, 'ca'));

    let tbody = $('tbody');
    tbody.innerHTML = '';
    for (let {wc, st} of rows) {
        let entry = fetched[wc.name];
        let last = entry && entry.imgs && entry.imgs.length ? entry.imgs[entry.imgs.length - 1] : null;

        let image = last
            ? el('a', {href: IMG_BASE + last.path, target: '_blank', rel: 'noopener'},
                [el('img', {className: 'thumb', src: IMG_BASE + last.path, loading: 'lazy', alt: ''})])
            : '';
        let lastCell = last ? [formatDayTime(last.timestamp), el('br'), el('small', {textContent: ago(last.timestamp)})] : ['—'];
        let source = wc.source_url
            ? el('a', {href: wc.source_url, target: '_blank', rel: 'noopener', textContent: wc.source_name || new URL(wc.source_url).host})
            : (wc.source_name || '—');

        let active = el('input', {type: 'checkbox', checked: !!wc.active, title: 'Activa'});
        active.addEventListener('change', () => toggleActive(wc, active));
        let edit = el('button', {type: 'button', textContent: 'Edita'});
        edit.addEventListener('click', () => openEditor(wc));

        tbody.append(el('tr', {className: st.status === 'off' ? 'off' : ''}, [
            el('td', {}, [el('span', {className: 'dot ' + st.status}), el('span', {className: st.status === 'ko' ? 'status-ko' : '', textContent: st.text})]),
            el('td', {className: 'hide-sm'}, [image]),
            el('td', {}, [el('b', {textContent: wc.original_name}), el('br'), el('code', {textContent: wc.name}), ' ',
                el('a', {href: 'https://www.openstreetmap.org/?mlat=' + wc.lat + '&mlon=' + wc.lon + '#map=14/' + wc.lat + '/' + wc.lon,
                         target: '_blank', rel: 'noopener', textContent: 'mapa'})]),
            el('td', {className: 'hide-sm'}, lastCell),
            el('td', {className: 'hide-sm'}, [source]),
            el('td', {}, [active]),
            el('td', {}, [edit]),
        ]));
    }
}

function fieldsOf(wc) {
    return {
        name: wc.name, original_name: wc.original_name, lat: wc.lat, lon: wc.lon, url: wc.url,
        source_name: wc.source_name, source_url: wc.source_url, related: wc.related.join(','), active: wc.active ? '1' : '0'
    };
}

function toggleActive(wc, checkbox) {
    if (!checkbox.checked && !confirm('Desactivar «' + wc.original_name + "»? Deixarà de capturar-se i desapareixerà del mapa (amb les seves imatges) a la propera captura.")) {
        checkbox.checked = true;
        return;
    }
    api('admin/webcams/save', Object.assign(fieldsOf(wc), {id: wc.id, active: checkbox.checked ? '1' : '0'}))
        .then(res => {
            if (res.status !== 'ok') throw new Error(res.message);
            wc.active = checkbox.checked ? 1 : 0;
            render();
        })
        .catch(err => { alert(err.message); checkbox.checked = !!wc.active; });
}

function openEditor(wc) {
    editing = wc;
    let form = $('edit-form');
    form.reset();
    $('form-error').textContent = '';
    $('edit-title').textContent = wc ? 'Edita «' + wc.original_name + '»' : 'Nova webcam';
    $('edit-delete').hidden = !wc;
    form.elements.name.readOnly = !!wc;
    let values = wc ? fieldsOf(wc) : {active: '1'};
    for (let key of ['name', 'original_name', 'lat', 'lon', 'url', 'source_name', 'source_url', 'related']) {
        form.elements[key].value = values[key] !== undefined ? values[key] : '';
    }
    form.elements.related.value = form.elements.related.value.split(',').filter(Boolean).join(', ');
    form.elements.active.checked = values.active === '1';
    $('edit-dialog').showModal();
}

$('edit-form').addEventListener('submit', function (e) {
    e.preventDefault();
    let form = e.target;
    let fields = {};
    for (let key of ['name', 'original_name', 'lat', 'lon', 'url', 'source_name', 'source_url', 'related']) {
        fields[key] = form.elements[key].value.trim();
    }
    // "www.example.com" is what people type: add the https:// the server requires
    for (let key of ['url', 'source_url']) {
        if (fields[key] && !/^https?:\/\//i.test(fields[key])) fields[key] = 'https://' + fields[key];
    }
    fields.active = form.elements.active.checked ? '1' : '0';
    if (editing) fields.id = editing.id;
    api('admin/webcams/save', fields)
        .then(res => {
            if (res.status !== 'ok') throw new Error(res.message);
            $('edit-dialog').close();
            load();
        })
        .catch(err => { $('form-error').textContent = err.message; });
});

$('edit-cancel').addEventListener('click', () => $('edit-dialog').close());

$('edit-delete').addEventListener('click', function () {
    if (!editing || !confirm('Eliminar «' + editing.original_name + '» definitivament? Si només vols treure-la del mapa, desactiva-la.')) return;
    api('admin/webcams/' + editing.id + '/delete', {})
        .then(res => {
            if (res.status !== 'ok') throw new Error(res.message);
            $('edit-dialog').close();
            load();
        })
        .catch(err => { $('form-error').textContent = err.message; });
});

$('add-button').addEventListener('click', () => openEditor(null));
$('only-ko').addEventListener('change', render);
$('search').addEventListener('input', render);

function load() {
    return Promise.all([
        api('admin/webcams'),
        fetch(BACKEND + 'img/data.json', {cache: 'no-store'}).then(res => res.json()).catch(() => []),
    ]).then(([res, data]) => {
        if (res.status !== 'ok') {
            $('denied').hidden = false;
            $('add-button').hidden = true;
            return;
        }
        webcams = res.webcams;
        fetched = {};
        for (let entry of data) fetched[entry.name] = entry;
        $('table').hidden = false;
        $('note').hidden = false;
        render();
    }).catch(err => alert(err.message));
}

load();
