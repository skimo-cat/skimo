// On localhost, dev/serve.py proxies the backend (avoids CORS)
const BACKEND = ['localhost', '127.0.0.1'].includes(location.hostname) ? '/__backend/' : 'https://backend.skimo.cat/';
const API_DOMAIN = BACKEND + "api/"

function formBody(fields) {
    return new URLSearchParams(fields).toString();
}

function changeUsername(id) {
    let newUsername = prompt("Nou nom d'usuari");
    if (newUsername == null) {
        return;
    }

    fetch(API_DOMAIN + "/admin/users/" + id + "/username/edit", 
        {
        method: 'POST',
        body: formBody({username: newUsername}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: 'include',
        mode: 'cors',
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    alert(data.message);
                    return;
                }
                getUsers();
            });
        } else {
            alert("Error del servidor");
        }
    })
    .catch(err => {
        alert("Error del servidor");
    });
}

function changeEmail(id) {
    let newEmail = prompt("Nou email");
    if (newEmail == null) {
        return;
    }

    fetch(API_DOMAIN + "/admin/users/" + id + "/email/edit", 
        {
        method: 'POST',
        body: formBody({email: newEmail}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        mode: 'cors',
        credentials: 'include'
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    alert(data.message);
                    return;
                }
                getUsers();
            });
        } else {
            alert("Error del servidor");
        }
    })
    .catch(err => {
        alert("Error del servidor");
    });
}

function changeAdmin(id, username, admin) {
    if (admin === 0) {
        admin = 1;
    } else {
        admin = 0;
    }

    if (confirm("Vols canviar el valor admin de l'usuari " + username + " per " + admin + "?")) {
        fetch(API_DOMAIN + "/admin/users/" + id + "/admin/" + admin,
        {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        })
        .then(function (response) {
            if (response.ok) {
                response.json().then(function (data) {
                    if (data.status != "ok") {
                        alert(data.message);
                        return;
                    }
                    getUsers();
                });
            } else {
                alert("Error del servidor");
            }
        })
        .catch(err => {
            alert("Error del servidor");
        });
    }
}

function changeBan(id, username, ban) {
    if (ban === 0) {
        ban = 1;
    } else {
        ban = 0;
    }

    if (confirm("Vols canviar el valor ban de l'usuari " + username + " per " + ban + "?")) {
        fetch(API_DOMAIN + "/admin/users/" + id + "/banned/" + ban,
        {
            method: 'POST',
            mode: 'cors',
            credentials: 'include',
        })
        .then(function (response) {
            if (response.ok) {
                response.json().then(function (data) {
                    if (data.status != "ok") {
                        alert(data.message);
                        return;
                    }
                    getUsers();
                });
            } else {
                alert("Error del servidor");
            }
        })
        .catch(err => {
            alert("Error del servidor");
        });
    }
}

function setPassword(id) {
    let newPassword = prompt("Nova contrasenya");
    if (newPassword == null) {
        return;
    }

    fetch(API_DOMAIN + "/admin/users/" + id + "/password/edit",
        {
        method: 'POST',
        body: formBody({password: newPassword}),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        mode: 'cors',
        credentials: 'include'
        })
    .then(function (response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    alert(data.message);
                    return;
                }
                alert("Contrasenya canviada correctament");
            });
        } else {
            alert("Error del servidor");
        }
    })
    .catch(err => {
        alert("Error del servidor");
    });
}

function deleteUser(id) {
    if (confirm("Vols eliminar l'usuari amb id " + id + "?")) {
        fetch(API_DOMAIN + "/admin/users/" + id + "/delete", {
            method: 'POST',
            mode: 'cors',
            credentials: 'include',
        })
        .then(function (response) {
            if (response.ok) {
                response.json().then(function (data) {
                    if (data.status != "ok") {
                        alert(data.message);
                        return;
                    }
                    getUsers();
                });
            } else {
                alert("Error del servidor");
            }
        })
        .catch(err => {
            alert("Error del servidor");
        });
    }
}

function getUsers() {
    let tbody = document.getElementById("users-table-body");
    tbody.innerHTML = "";
    fetch(API_DOMAIN + '/admin/users', {
        method: 'GET',
        mode: 'cors',
        credentials: 'include',
    })
    .then(function(response) {
        if (response.ok) {
            response.json().then(function (data) {
                if (data.status != "ok") {
                    document.getElementById("main-container").textContent = data.message;
                    document.getElementById("main-container").style.color = "red";
                    return;
                }
                let users = data.users;
                // Usernames and emails are chosen by users: only ever insert them as text,
                // and bind handlers with closures instead of building onclick strings.
                function cell(text, onclick) {
                    let td = document.createElement("td");
                    td.textContent = text;
                    if (onclick) td.addEventListener("click", onclick);
                    return td;
                }
                for (let i = 0; i < users.length; i++) {
                    let user = users[i];
                    let tr = document.createElement("tr");
                    tr.appendChild(cell(user.id));
                    tr.appendChild(cell(user.username, () => changeUsername(user.id)));
                    tr.appendChild(cell(user.email, () => changeEmail(user.id)));
                    tr.appendChild(cell(user.admin !== 0 ? "Si" : "No", () => changeAdmin(user.id, user.username, user.admin)));
                    tr.appendChild(cell(user.banned !== 0 ? "Si" : "No", () => changeBan(user.id, user.username, user.banned)));

                    let td6 = document.createElement("td");
                    let buttonSetPassword = document.createElement("button");
                    buttonSetPassword.textContent = "Canviar contrasenya";
                    buttonSetPassword.addEventListener("click", () => setPassword(user.id));
                    let button = document.createElement("button");
                    button.textContent = "Eliminar";
                    button.addEventListener("click", () => deleteUser(user.id));
                    td6.appendChild(buttonSetPassword);
                    td6.appendChild(button);
                    tr.appendChild(td6);

                    tr.appendChild(cell(user.comments));
                    tr.appendChild(cell(user.dificultats));
                    tbody.appendChild(tr);
                }
            });
        } else {
            document.getElementById("main-container").innerHTML = "Error del servidor";
            document.getElementById("main-container").style.color = "red";
        }

    })
    .catch(function(error) {
        document.getElementById("main-container").innerHTML = "Error del servidor";
        document.getElementById("main-container").style.color = "red";
    });
}

document.getElementById("acces-denied").style.display = "none";
getUsers();