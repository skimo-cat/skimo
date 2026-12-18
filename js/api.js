const API_DOMAIN = "https://backend.skimo.cat/api/";

var CURRENT_USERNAME = null;
var SELECTED_CIM = null;
var SELECTED_ROUTE = null;

const overlays_ids = [
    'login-overlay',
    'register-overlay',
    'dificultat-overlay',
    'wc-overlay'
]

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


function closeAllOverlays() {
    for (let i=0; i<overlays_ids.length; i++) {
        document.getElementById(overlays_ids[i]).style.visibility='hidden';
    }
}

function openLoginOverlay(e) {
    closeAllOverlays();
    document.getElementById('login-overlay').style.visibility='visible';
    document.getElementById('register-overlay').style.visibility='hidden';
}

function openRegisterOverlay(e) {
    closeAllOverlays();
    document.getElementById('register-overlay').style.visibility='visible';
    document.getElementById('login-overlay').style.visibility='hidden';
}

function openDificultatOverlay(id_ruta) {
    closeAllOverlays();
    document.getElementById('dificultat-overlay').style.visibility='visible';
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
                document.getElementById('login-overlay').style.visibility='hidden';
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
            document.getElementById('login-register-text').innerHTML = '<a id="login-button">Inicia Sessió</a> / <a id="register-button">Registra\'t</a>';
            document.getElementById('login-button').addEventListener('click', openLoginOverlay);
            document.getElementById('register-button').addEventListener('click', openRegisterOverlay);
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

    if (e.submitter.value !== "Enviar") {
        document.getElementById('dificultat-overlay').style.visibility='hidden';
        setMessage('dificultat-error-message', "");
        return;
    }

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
                document.getElementById('dificultat-overlay').style.visibility='hidden';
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
                // Username is user-controlled: never inject it as HTML
                let container = document.getElementById('login-register-text');
                container.textContent = "Hola, " + CURRENT_USERNAME;
                let logout_button = document.createElement('a');
                logout_button.id = 'logout-button';
                logout_button.textContent = 'Desconnectar-se';
                logout_button.addEventListener('click', logoutHandler);
                container.appendChild(logout_button);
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
document.getElementById('login-overlay-close').addEventListener('click', closeAllOverlays);
document.getElementById('register-overlay-close').addEventListener('click', closeAllOverlays);
document.getElementById('dificultat-overlay-close').addEventListener('click', closeAllOverlays);
document.getElementById('wc-overlay-close').addEventListener('click', closeAllOverlays);
document.getElementById('register-button').addEventListener('click', openRegisterOverlay);
document.getElementById('login-form').addEventListener('submit', handleLoginForm);
document.getElementById('register-form').addEventListener('submit', handleRegisterForm);
document.getElementById('cim-card-dificultat-rate-btn').addEventListener('click', openDificultatOverlay);
document.getElementById('dificultat-form').addEventListener('submit', handleDificultatForm);
getCurrentUsername();