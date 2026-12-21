const DIFICULTATS = ['alpina', 'esqui', 'fisica'];

function setDificultatOnCimCard(alpina, esqui, fisica) {
    let values = {alpina: alpina, esqui: esqui, fisica: fisica};
    for (let key of DIFICULTATS) {
        let v = values[key];
        let known = typeof v === 'number' && v > 0;
        let pct = known ? (v / 5) * 100 : 0;
        let fill = document.getElementById('progress-bar-dificultat-' + key);
        fill.style.width = pct + "%";
        fill.style.setProperty('--pct', pct);
        document.getElementById('dif-value-' + key).textContent = known ? v.toLocaleString('ca') : '–';
    }
}

function resetDificultatOnCimCard() {
    setDificultatOnCimCard(null, null, null);
}

function formatNumber(value, unit) {
    if (value === null || value === undefined || value === '' || value === '?' || isNaN(value)) {
        return '–';
    }
    return Number(value).toLocaleString('ca') + ' ' + unit;
}

function setRouteOnCimCard(route) {
    SELECTED_ROUTE = route.id;

    let cim = getSelectedCim();
    if (cim) document.getElementById("cim-card-3d-btn").href = "3d.html?cim=" + cim.id + "&ruta=" + route.id;

    document.querySelectorAll('.route-tab').forEach(tab => {
        tab.setAttribute('aria-selected', tab.dataset.route == route.id ? 'true' : 'false');
    });

    resetDificultatOnCimCard();

    // Route name and description are written by admins and may contain HTML
    let description = (route.description && route.description != 'null') ? route.description : "";
    document.getElementById("cim-card-route-description").innerHTML = description;

    document.getElementById("cim-route-start").textContent = (route.origin && route.origin != 'null') ? route.origin : "–";
    document.getElementById("cim-route-distance").textContent = formatNumber(route.distance, 'km');
    document.getElementById("cim-route-elevation").textContent = formatNumber(route.elevation, 'm');

    let links = route.links || [];
    document.getElementById("card-cim-ressenyes").hidden = links.length === 0;
    document.getElementById("card-cim-route-links").innerHTML = links.map(linkItem).join("");

    setDificultatFromRoute(route.id);
    highlightSelectedTrack();
}

function createCimCard(cim) {
    let routes = cim.routes;

    document.getElementById("card-inner-cim-name").textContent = cim.name;
    document.getElementsByClassName("card-cim-height")[0].textContent = Number(cim.height).toLocaleString('ca');

    document.getElementById("cim-card-3d-btn").href = "3d.html?cim=" + cim.id;

    let comment_btn = document.getElementById("cim-card-comment-btn");
    if (cim.main_url) {
        comment_btn.href = cim.main_url;
        comment_btn.hidden = false;
    } else {
        comment_btn.removeAttribute("href");
        comment_btn.hidden = true;
    }

    renderAvalancheInfo(cim);

    // One route: show its name as a title. Several: one tab per route,
    // coloured like its track on the map.
    let title = document.getElementsByClassName("card-cim-route-title")[0];
    title.textContent = (routes.length === 1 && routes[0].name) ? routes[0].name : "";

    let selector = document.getElementById("route-selector");
    selector.innerHTML = "";
    if (routes.length > 1) {
        routes.forEach((route, i) => {
            let tab = document.createElement("button");
            tab.type = "button";
            tab.className = "route-tab";
            tab.dataset.route = route.id;
            tab.style.setProperty('--route-color', GPX_COLORS[i % GPX_COLORS.length]);
            tab.innerHTML = '<span class="swatch"></span>';
            tab.append(route.name || ("Ruta " + (i + 1)));
            tab.addEventListener("click", () => setRouteOnCimCard(route));
            selector.appendChild(tab);
        });
    }

    setRouteOnCimCard(routes[0]);

    let panel = document.getElementById("cim-info-overlay");
    panel.hidden = false;
    panel.querySelector('.panel-body').scrollTop = 0;
    document.body.classList.add('panel-open');
    setSheet(PHONE.matches ? 'low' : 'full');
}

function closeCimCard() {
    document.getElementById("cim-info-overlay").hidden = true;
    document.body.classList.remove('panel-open', 'sheet-low');
    deselectCim();
}

// Phones: the card is a sheet at the bottom that opens low (the name and the start of the avalanche bulletin), so
// the map stays in view. A tap or a swipe up opens it whole; a swipe down lowers it, and when low, closes it.
const PHONE = matchMedia('(max-width: 759px)');
function setSheet(state) {
    let panel = document.getElementById("cim-info-overlay"), low = state === 'low' && PHONE.matches;
    panel.classList.toggle('low', low);
    document.body.classList.toggle('sheet-low', low && !panel.hidden);
    if (!low) panel.querySelector('.panel-body').scrollTop = 0;
}
(function sheetGestures() {
    let panel = document.getElementById("cim-info-overlay"), body = panel.querySelector('.panel-body');
    let grab = [panel.querySelector('.sheet-grip'), panel.querySelector('.panel-head')], start = null, moved = false;
    let isLow = () => panel.classList.contains('low');
    grab.forEach(el => {
        el.addEventListener('pointerdown', e => {
            if (!PHONE.matches || e.target.closest('button')) return;
            start = e.clientY; moved = false;
            el.setPointerCapture(e.pointerId);
        });
        el.addEventListener('pointermove', e => {
            if (start === null) return;
            let dy = e.clientY - start;
            if (Math.abs(dy) > 8) moved = true;
            panel.style.transform = dy > 0 ? `translateY(${dy}px)` : '';   // follows the finger down
        });
        let end = e => {
            if (start === null) return;
            let dy = e.clientY - start;
            start = null;
            panel.style.transform = '';
            if (!moved) setSheet(isLow() ? 'full' : 'low');   // a tap
            else if (dy < -30) setSheet('full');
            else if (dy > 40) isLow() ? closeCimCard() : setSheet('low');
        };
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', () => { start = null; panel.style.transform = ''; });
    });
    // low, a tap anywhere on it opens it (and does not follow the link or button under the finger)
    body.addEventListener('click', e => {
        if (!isLow()) return;
        e.preventDefault();
        e.stopPropagation();
        setSheet('full');
    }, true);
    PHONE.addEventListener('change', () => setSheet(PHONE.matches ? 'low' : 'full'));
    // what the sheet covers, for panels that sit above it (the forecast's)
    new ResizeObserver(() => document.body.style.setProperty('--sheet-h', panel.offsetHeight + 'px')).observe(panel);
})();

document.getElementById("cim-overlay-close").addEventListener('click', closeCimCard);

document.addEventListener('keydown', function (e) {
    // Esc closes the cim panel when no dialog is open (dialogs handle their own Esc)
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !document.getElementById("cim-info-overlay").hidden) {
        closeCimCard();
    }
});
