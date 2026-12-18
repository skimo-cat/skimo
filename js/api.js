const API_DOMAIN = BACKEND + "api/";

var CURRENT_USERNAME = null;
var SELECTED_CIM = null;
var SELECTED_ROUTE = null;

const catched_dificultats = {}

function getSelectedCim() {
    if (SELECTED_CIM === null) {
        return null;
    }
    return cims.find(c => c.id === SELECTED_CIM) || null;
}

// Form bodies must be URL-encoded: a password or text with '&', '+', '=' or '%'
// would otherwise be truncated or altered on the server.
function formBody(fields) {
    return new URLSearchParams(fields).toString();
}

function setMessage(id, text) {
    document.getElementById(id).textContent = text;
}

// ----- Small UI helpers shared by the scripts -----
function icon(name) {
    return '<svg class="i" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
}

function escapeHTML(text) {
    return String(text).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

// <li> with a link shown as "domain.com  /path…" instead of a long raw URL
function linkItem(url) {
    let host = url, path = "";
    try {
        let u = new URL(url);
        host = u.hostname.replace(/^www\./, "");
        path = decodeURIComponent(u.pathname + u.search).replace(/^\/$/, "");
    } catch (e) {}
    return '<li><a href="' + escapeHTML(url) + '" target="_blank" rel="noopener"><strong>' + escapeHTML(host) +
        '</strong><span class="link-path">' + escapeHTML(path) + '</span>' + icon('external') + '</a></li>';
}


// Modals are native <dialog>s: Esc, focus and the backdrop come for free
function closeAllOverlays() {
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
}

function openDialog(id) {
    closeAllOverlays();
    document.getElementById(id).showModal();
}

function openLoginOverlay(e) {
    if (e) e.preventDefault();
    openDialog('login-overlay');
}

function openRegisterOverlay(e) {
    if (e) e.preventDefault();
    openDialog('register-overlay');
}

function openDificultatOverlay() {
    openDialog('dificultat-overlay');
    let cim = getSelectedCim();
    document.getElementById('dificultat-cim-nom').textContent = cim ? cim.name : "";

    if (CURRENT_USERNAME === null) {
        setMessage('dificultat-error-message', "Has d'iniciar sessió per afegir una dificultat");
        document.getElementById('dificultat-form-button').disabled = true;
        return;
    } else {
        setMessage('dificultat-error-message', "");
        document.getElementById('dificultat-form-button').disabled = false;
    }
}

function handleRegisterForm(e) {
    e.preventDefault();
    let email = document.getElementById('register-email').value;
    let username = document.getElementById('register-username').value;
    let password = document.getElementById('register-password').value;

    setMessage('register-error-message', "");
    document.getElementById('register-error-message').style.color = "red";

    fetch(API_DOMAIN + "/auth/register", 
        {
        method: 'POST',
        body: formBody({email: email, username: username, password: password}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: 'include',
        mode: 'cors',
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    setMessage("register-error-message", data.message);
                    return;
                }
                setMessage('login-error-message', "Registre correcte, ja pots iniciar sessió");
                document.getElementById('login-error-message').style.color = "green";
                openLoginOverlay();
            });
        } else {
            setMessage("register-error-message", "Error del servidor");
        }
    })
    .catch(err => {
        setMessage("register-error-message", "Error del servidor");
    });
}

function handleLoginForm(e) {
    e.preventDefault();
    let username = document.getElementById('login-username').value;
    let password = document.getElementById('login-password').value;

    setMessage('login-error-message', "");
    document.getElementById('login-error-message').style.color = "red";

    fetch(API_DOMAIN + "/auth/login", 
        {
        method: 'POST',
        body: formBody({username: username, password: password}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: 'include',
        mode: 'cors',
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    setMessage("login-error-message", data.message);
                    return;
                }
                getCurrentUsername();
                setMessage('login-error-message', "");
                document.getElementById('login-overlay').close();
            });
        } else {
            setMessage("login-error-message", "Error del servidor");
        }
    })
    .catch(err => {
        setMessage("login-error-message", "Error del servidor");
    });

}

function logoutHandler(e) {
    fetch(API_DOMAIN + "/auth/logout", {
        method: 'GET',
        mode: 'cors',
        credentials: 'include'
    })
    .then(function (response) {
        if (response.ok) {
            CURRENT_USERNAME = null;
            showAccount();
        } else {
            alert("Error del servidor");
        }
    })
    .catch(err => {
        alert("Error del servidor");
    });
}

function handleDificultatForm(e) {
    e.preventDefault();

    let alpina = document.getElementById('dificultat-alpina-select').value;
    let esqui = document.getElementById('dificultat-esqui-select').value;
    let fisica = document.getElementById('dificultat-fisica-select').value;
    //let cim_id = SELECTED_CIM;
    let route_id = SELECTED_ROUTE;

    fetch(API_DOMAIN + "/rutes/" + route_id + "/dificultat/add",
        {
        method: 'POST',
        body: formBody({dificultat_alpina: alpina, dificultat_esqui: esqui, dificultat_fisica: fisica}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: 'include',
        mode: 'cors',
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    setMessage("dificultat-error-message", data.message);
                    return;
                }
                setMessage('dificultat-error-message', "");
                document.getElementById('dificultat-overlay').close();
                catched_dificultats[route_id] = undefined;
                setDificultatFromRoute(route_id);
            });
        } else {
            setMessage("dificultat-error-message", "Error del servidor");
        }
    })
    .catch(err => {
        setMessage("dificultat-error-message", "Error del servidor");
    });
}

function getCurrentUsername() {
 	fetch(API_DOMAIN + "/auth/user/current",
        {
        method: 'GET',
        mode: 'cors',
        credentials: 'include'
        }
    )
    .then(function (response) {
        CURRENT_USERNAME = null;
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    console.log("Error: " + data.message);
                    return;
                }
                CURRENT_USERNAME = data.user.username;
                showAccount();
            });
        } else {
            console.log("Error del servidor");
        }
    })
	.catch(err => {
        CURRENT_USERNAME = null;
        console.log("Fetch error" + err.message);
    });
}

function roundDificultat(value) {
    return (value === null || value === undefined) ? "?" : Math.round(value * 10) / 10;
}

// Top bar: login button, or the user's name and a logout button
function showAccount() {
    let logged = CURRENT_USERNAME !== null;
    document.getElementById('login-button').hidden = logged;
    document.getElementById('user-box').hidden = !logged;
    // Username is user-controlled: text only, never HTML
    document.getElementById('user-name').textContent = logged ? CURRENT_USERNAME : "";
}

function setDificultatFromRoute(route_id) {
    if (catched_dificultats[route_id] !== undefined) {
        setDificultatOnCimCard(catched_dificultats[route_id].dificultat_alpina,
                               catched_dificultats[route_id].dificultat_esqui,
                               catched_dificultats[route_id].dificultat_fisica);
        return;
    }

    fetch(API_DOMAIN + "/rutes/" + route_id + "/dificultat")
    .then(response => response.ok ? response.json() : Promise.reject(new Error("HTTP " + response.status)))
    .then(function (data) {
        if (data.status != "ok") {
            console.log("Error carregant la dificultat: " + data.message);
            return;
        }
        catched_dificultats[route_id] = {
            dificultat_alpina: roundDificultat(data.dificultat.dificultat_alpina),
            dificultat_esqui: roundDificultat(data.dificultat.dificultat_esqui),
            dificultat_fisica: roundDificultat(data.dificultat.dificultat_fisica)
        }
        // The user may have switched to another route while this request was in flight
        if (route_id !== SELECTED_ROUTE) {
            return;
        }
        setDificultatOnCimCard(catched_dificultats[route_id].dificultat_alpina,
                               catched_dificultats[route_id].dificultat_esqui,
                               catched_dificultats[route_id].dificultat_fisica);
    })
    .catch(err => {
        console.log("Error carregant la dificultat: " + err.message);
    });
}

// Handlers
document.getElementById('login-button').addEventListener('click', openLoginOverlay);
document.getElementById('register-button').addEventListener('click', openRegisterOverlay);
document.getElementById('register-to-login').addEventListener('click', openLoginOverlay);
document.getElementById('logout-button').addEventListener('click', logoutHandler);
document.getElementById('login-form').addEventListener('submit', handleLoginForm);
document.getElementById('register-form').addEventListener('submit', handleRegisterForm);
document.getElementById('cim-card-dificultat-rate-btn').addEventListener('click', openDificultatOverlay);
document.getElementById('dificultat-form').addEventListener('submit', handleDificultatForm);

// Any [data-close] button closes its dialog; so does a click on the backdrop
document.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) {
        e.target.closest('dialog').close();
    } else if (e.target.tagName === 'DIALOG') {
        e.target.close();
    }
});

getCurrentUsername();
