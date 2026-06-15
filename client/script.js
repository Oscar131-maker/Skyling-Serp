const API_URL = window.location.origin + "/api";

// State
let historyData = [];
let currentResults = [];

// DOM Elements
const historyListEl = document.getElementById("history-list");
const searchViewEl = document.getElementById("search-view");
const resultsViewEl = document.getElementById("results-view");
const keywordInputEl = document.getElementById("keyword-input");
const resultsListEl = document.getElementById("results-list");

// Init
document.addEventListener("DOMContentLoaded", () => {
    loadHistory();
    // Scan logs after 1 second to set initial red badge if there are server errors
    setTimeout(loadDebugLogs, 1000);

    // Initialize custom selects
    initCustomSelects();

    // Enter key support
    keywordInputEl.addEventListener("keypress", (e) => {
        if (e.key === 'Enter') performSearch();
    });
});

// History Management
async function loadHistory() {
    try {
        const res = await fetch(`${API_URL}/history`);
        historyData = await res.json();
        renderHistory();
    } catch (err) {
        console.error("Error loading history:", err);
    }
}

function renderHistory() {
    historyListEl.innerHTML = "";
    historyData.forEach(item => {
        const div = document.createElement("div");
        div.className = "history-item";
        const glLabel = (item.gl || 'es').toUpperCase();
        div.innerHTML = `
            <div class="history-header">
                <div>
                    <div class="history-title" title="${item.query}">
                        <span class="history-gl-badge">${glLabel}</span>${item.query}
                    </div>
                    <div class="history-date">${item.date}</div>
                </div>
                <button class="history-menu-btn" onclick="toggleMenu(event, '${item.id}')">•••</button>
            </div>
            
            <div id="menu-${item.id}" class="history-menu-dropdown">
                <button class="menu-option" onclick="renameItem('${item.id}')">
                    ✏️ Editar nombre
                  </button>
                <button class="menu-option delete" onclick="deleteItem('${item.id}')">
                    🗑️ Eliminar URL
                  </button>
            </div>
        `;

        // Remove click event on the buttons to prevent triggering item click
        // Only clicking the card body (not buttons) should load the item
        div.addEventListener('click', (e) => {
            if (!e.target.closest('.history-menu-btn') && !e.target.closest('.history-menu-dropdown')) {
                loadHistoryItem(item);
            }
        });

        historyListEl.appendChild(div);
    });
}

function toggleMenu(e, id) {
    e.stopPropagation();
    // Close others
    document.querySelectorAll('.history-menu-dropdown').forEach(el => {
        if (el.id !== `menu-${id}`) el.classList.remove('show');
    });
    const menu = document.getElementById(`menu-${id}`);
    menu.classList.toggle('show');
}

// Close menus when clicking elsewhere
document.addEventListener('click', () => {
    document.querySelectorAll('.history-menu-dropdown').forEach(el => el.classList.remove('show'));
});

async function renameItem(id) {
    const newName = prompt("Nuevo nombre:");
    if (newName) {
        try {
            await fetch(`${API_URL}/history/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: newName })
            });
            loadHistory();
        } catch (err) {
            console.error(err);
        }
    }
}

async function deleteItem(id) {
    if (confirm("¿Estás seguro de eliminar este item?")) {
        try {
            await fetch(`${API_URL}/history/${id}`, { method: 'DELETE' });
            loadHistory();
            const hasResults = Array.isArray(currentResults) ? currentResults.length > 0 : Object.keys(currentResults).length > 0;
            if (hasResults) resetView(); // Reset if we were viewing it
        } catch (err) {
            console.error(err);
        }
    }
}

// Search Type Selector (Single / Bulk)
let currentSearchType = 'single';

function setSearchType(type) {
    currentSearchType = type;
    const btnSingle = document.getElementById("type-single");
    const btnBulk = document.getElementById("type-bulk");
    const groupSingle = document.getElementById("keyword-single-group");
    const groupBulk = document.getElementById("keyword-bulk-group");
    
    if (type === 'single') {
        btnSingle.classList.add("active");
        btnBulk.classList.remove("active");
        groupSingle.classList.remove("hidden");
        groupBulk.classList.add("hidden");
    } else {
        btnSingle.classList.remove("active");
        btnBulk.classList.add("active");
        groupSingle.classList.add("hidden");
        groupBulk.classList.remove("hidden");
    }
}

// Search Logic
async function performSearch() {
    const isBulk = currentSearchType === 'bulk';
    const query = isBulk ? document.getElementById("keyword-bulk-input").value.trim() : keywordInputEl.value.trim();
    if (!query) return;

    const gl = document.getElementById("country-select").value;
    const hl = document.getElementById("lang-select").value;

    // Show loading state
    const originalBtnContent = document.querySelector('.btn-search-submit').innerHTML;
    document.querySelector('.btn-search-submit').innerHTML = '<div class="loading-spinner"></div>';

    try {
        const res = await fetch(`${API_URL}/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: query, gl: gl, hl: hl })
        });

        if (!res.ok) {
            let errMsg = "Search failed";
            try {
                const errData = await res.json();
                errMsg = errData.detail || errMsg;
            } catch(e) {}
            throw new Error(errMsg);
        }

        const data = await res.json();

        // Add to history list locally to update UI immediately
        // (Though technically we re-fetch history to be safe/sync)
        await loadHistory();

        loadHistoryItem(data);
        keywordInputEl.value = "";
        document.getElementById("keyword-bulk-input").value = "";
    } catch (err) {
        alert("Error in search: " + err.message);
        incrementDebugBadge();
        showToast("Error en búsqueda: " + err.message, true);
    } finally {
        document.querySelector('.btn-search-submit').innerHTML = originalBtnContent;
    }
}

function loadHistoryItem(item) {
    currentResults = item.results || (Array.isArray(item.results) ? [] : {});

    // Switch View
    searchViewEl.style.display = 'none';
    resultsViewEl.style.display = 'block';

    renderResults();

    // Highlight active history item
    document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));
}

function resetView() {
    searchViewEl.style.display = 'block';
    resultsViewEl.style.display = 'none';
    currentResults = [];
    document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));
}

// Results Rendering
function renderResults(selectedKeyword = null) {
    resultsListEl.innerHTML = "";
    const tabsContainer = document.getElementById("bulk-tabs-container");

    const isBulk = !Array.isArray(currentResults);

    if (!isBulk) {
        tabsContainer.style.display = "none";
        tabsContainer.innerHTML = "";
        
        currentResults.forEach((res, index) => {
            renderResultCard(res, index);
        });
    } else {
        // It's bulk search!
        tabsContainer.style.display = "flex";
        const keywords = Object.keys(currentResults);

        if (keywords.length === 0) {
            tabsContainer.style.display = "none";
            resultsListEl.innerHTML = "<div class='logs-placeholder'>No se encontraron keywords en esta búsqueda.</div>";
            return;
        }

        // Set default selected tab
        if (!selectedKeyword || !currentResults[selectedKeyword]) {
            selectedKeyword = keywords[0];
        }

        // Render Tabs
        tabsContainer.innerHTML = "";
        keywords.forEach(kw => {
            const btn = document.createElement("button");
            btn.className = `bulk-tab-btn ${kw === selectedKeyword ? 'active' : ''}`;
            btn.textContent = kw;
            btn.addEventListener("click", () => {
                renderResults(kw);
            });
            tabsContainer.appendChild(btn);
        });

        // Render Active Tab Results
        const kwResults = currentResults[selectedKeyword] || [];
        if (kwResults.length === 0) {
            resultsListEl.innerHTML = `<div class='logs-placeholder'>No se encontraron resultados para "${selectedKeyword}".</div>`;
        } else {
            kwResults.forEach((res, index) => {
                renderResultCard(res, index);
            });
        }
    }
}

function renderResultCard(res, index) {
    const card = document.createElement("div");
    card.className = "result-card";

    const position = res.position || (index + 1);

    card.innerHTML = `
        <div class="result-main">
            <div style="font-size: 1.2rem; font-weight: 500; color: #94a3b8; width: 30px;">
                ${position}
            </div>
            <div class="result-content">
                <a href="${res.link}" target="_blank" class="result-title">${res.title}</a>
                <div class="result-link">${res.link}</div>
                <div class="result-snippet">${res.snippet}</div>
            </div>
            <button class="btn-seo" onclick="toggleMeta(this, '${res.link}')">
                Seo Meta 1 click
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M6 9l6 6 6-6"/>
                </svg>
            </button>
        </div>
        <div class="headers-panel">
            <div class="headers-content">Searching headers...</div>
        </div>
    `;

    resultsListEl.appendChild(card);
}

// Scrape Logic
async function toggleMeta(btn, url) {
    const card = btn.closest('.result-card');
    const panel = card.querySelector('.headers-panel');
    const content = card.querySelector('.headers-content');

    const isOpen = panel.classList.contains('open');

    if (isOpen) {
        panel.classList.remove('open');
        btn.querySelector('svg').style.transform = 'rotate(0deg)';
        return;
    }

    // Open
    panel.classList.add('open');
    btn.querySelector('svg').style.transform = 'rotate(180deg)';

    // Check if already loaded
    if (content.getAttribute('data-loaded') === 'true') {
        return;
    }

    content.innerHTML = '<center><div class="loading-spinner"></div> Scraping headers...</center>';

    try {
        const res = await fetch(`${API_URL}/scrape`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: url })
        });

        const data = await res.json();

        if (data.headers && data.headers.length > 0) {
            content.innerHTML = data.headers.map(h => {
                return `<div class="h-tag h-tag-${h.tag}">&lt;${h.tag}&gt; ${h.text}</div>`;
            }).join('');
            content.setAttribute('data-loaded', 'true');
        } else {
            content.innerHTML = "No headings found or blocked by server.";
        }

    } catch (err) {
        content.innerHTML = "Error loading headers: " + err.message;
    }
}

// --- COMPLETE COUNTRIES & LANGUAGES LISTS ---
const countriesList = [
    { code: "af", name: "Afganistán" },
    { code: "al", name: "Albania" },
    { code: "dz", name: "Argelia" },
    { code: "as", name: "Samoa Americana" },
    { code: "ad", name: "Andorra" },
    { code: "ao", name: "Angola" },
    { code: "ai", name: "Anguila" },
    { code: "aq", name: "Antártida" },
    { code: "ag", name: "Antigua y Barbuda" },
    { code: "ar", name: "Argentina" },
    { code: "am", name: "Armenia" },
    { code: "aw", name: "Aruba" },
    { code: "au", name: "Australia" },
    { code: "at", name: "Austria" },
    { code: "az", name: "Azerbaiyán" },
    { code: "bs", name: "Bahamas" },
    { code: "bh", name: "Bahréin" },
    { code: "bd", name: "Bangladesh" },
    { code: "bb", name: "Barbados" },
    { code: "by", name: "Bielorrusia" },
    { code: "be", name: "Bélgica" },
    { code: "bz", name: "Belice" },
    { code: "bj", name: "Benín" },
    { code: "bm", name: "Bermudas" },
    { code: "bt", name: "Bután" },
    { code: "bo", name: "Bolivia" },
    { code: "ba", name: "Bosnia y Herzegovina" },
    { code: "bw", name: "Botsuana" },
    { code: "br", name: "Brasil" },
    { code: "vg", name: "Islas Vírgenes Británicas" },
    { code: "bn", name: "Brunéi" },
    { code: "bg", name: "Bulgaria" },
    { code: "bf", name: "Burkina Faso" },
    { code: "bi", name: "Burundi" },
    { code: "kh", name: "Camboya" },
    { code: "cm", name: "Camerún" },
    { code: "ca", name: "Canadá" },
    { code: "cv", name: "Cabo Verde" },
    { code: "ky", name: "Islas Caimán" },
    { code: "cf", name: "República Centroafricana" },
    { code: "td", name: "Chad" },
    { code: "cl", name: "Chile" },
    { code: "cn", name: "China" },
    { code: "co", name: "Colombia" },
    { code: "km", name: "Comoras" },
    { code: "cg", name: "Congo" },
    { code: "ck", name: "Islas Cook" },
    { code: "cr", name: "Costa Rica" },
    { code: "hr", name: "Croacia" },
    { code: "cu", name: "Cuba" },
    { code: "cy", name: "Chipre" },
    { code: "cz", name: "Chequia" },
    { code: "dk", name: "Dinamarca" },
    { code: "dj", name: "Yibuti" },
    { code: "dm", name: "Dominica" },
    { code: "do", name: "República Dominicana" },
    { code: "ec", name: "Ecuador" },
    { code: "eg", name: "Egipto" },
    { code: "sv", name: "El Salvador" },
    { code: "gq", name: "Guinea Ecuatorial" },
    { code: "er", name: "Eritrea" },
    { code: "ee", name: "Estonia" },
    { code: "sz", name: "Suazilandia" },
    { code: "et", name: "Etiopía" },
    { code: "fk", name: "Islas Malvinas" },
    { code: "fo", name: "Islas Feroe" },
    { code: "fj", name: "Fiyi" },
    { code: "fi", name: "Finlandia" },
    { code: "fr", name: "Francia" },
    { code: "gf", name: "Guayana Francesa" },
    { code: "pf", name: "Polinesia Francesa" },
    { code: "ga", name: "Gabón" },
    { code: "gm", name: "Gambia" },
    { code: "ge", name: "Georgia" },
    { code: "de", name: "Alemania" },
    { code: "gh", name: "Ghana" },
    { code: "gi", name: "Gibraltar" },
    { code: "gr", name: "Grecia" },
    { code: "gl", name: "Groenlandia" },
    { code: "gd", name: "Granada" },
    { code: "gp", name: "Guadalupe" },
    { code: "gu", name: "Guam" },
    { code: "gt", name: "Guatemala" },
    { code: "gn", name: "Guinea" },
    { code: "gw", name: "Guinea-Bisáu" },
    { code: "gy", name: "Guyana" },
    { code: "ht", name: "Haití" },
    { code: "hn", name: "Honduras" },
    { code: "hk", name: "Hong Kong" },
    { code: "hu", name: "Hungría" },
    { code: "is", name: "Islandia" },
    { code: "in", name: "India" },
    { code: "id", name: "Indonesia" },
    { code: "ir", name: "Irán" },
    { code: "iq", name: "Irak" },
    { code: "ie", name: "Irlanda" },
    { code: "il", name: "Israel" },
    { code: "it", name: "Italia" },
    { code: "jm", name: "Jamaica" },
    { code: "jp", name: "Japón" },
    { code: "jo", name: "Jordania" },
    { code: "kz", name: "Kazajistán" },
    { code: "ke", name: "Kenia" },
    { code: "ki", name: "Kiribati" },
    { code: "kp", name: "Corea del Norte" },
    { code: "kr", name: "Corea del Sur" },
    { code: "kw", name: "Kuwait" },
    { code: "kg", name: "Kirguistán" },
    { code: "la", name: "Laos" },
    { code: "lv", name: "Letonia" },
    { code: "lb", name: "Líbano" },
    { code: "ls", name: "Lesoto" },
    { code: "lr", name: "Liberia" },
    { code: "ly", name: "Libia" },
    { code: "li", name: "Liechtenstein" },
    { code: "lt", name: "Lituania" },
    { code: "lu", name: "Luxemburgo" },
    { code: "mo", name: "Macao" },
    { code: "mg", name: "Madagascar" },
    { code: "mw", name: "Malaui" },
    { code: "my", name: "Malasia" },
    { code: "mv", name: "Maldivas" },
    { code: "ml", name: "Mali" },
    { code: "mt", name: "Malta" },
    { code: "mh", name: "Islas Marshall" },
    { code: "mq", name: "Martinica" },
    { code: "mr", name: "Mauritania" },
    { code: "mu", name: "Mauricio" },
    { code: "yt", name: "Mayotte" },
    { code: "mx", name: "México" },
    { code: "fm", name: "Micronesia" },
    { code: "md", name: "Moldavia" },
    { code: "mc", name: "Mónaco" },
    { code: "mn", name: "Mongolia" },
    { code: "me", name: "Montenegro" },
    { code: "ms", name: "Montserrat" },
    { code: "ma", name: "Marruecos" },
    { code: "mz", name: "Mozambique" },
    { code: "mm", name: "Birmania (Myanmar)" },
    { code: "na", name: "Namibia" },
    { code: "nr", name: "Nauru" },
    { code: "np", name: "Nepal" },
    { code: "nl", name: "Países Bajos" },
    { code: "nc", name: "Nueva Caledonia" },
    { code: "nz", name: "Nueva Zelanda" },
    { code: "ni", name: "Nicaragua" },
    { code: "ne", name: "Níger" },
    { code: "ng", name: "Nigeria" },
    { code: "nu", name: "Niue" },
    { code: "nf", name: "Isla Norfolk" },
    { code: "mp", name: "Islas Marianas del Norte" },
    { code: "no", name: "Noruega" },
    { code: "om", name: "Omán" },
    { code: "pk", name: "Pakistán" },
    { code: "pw", name: "Palaos" },
    { code: "ps", name: "Palestina" },
    { code: "pa", name: "Panamá" },
    { code: "pg", name: "Papúa Nueva Guinea" },
    { code: "py", name: "Paraguay" },
    { code: "pe", name: "Perú" },
    { code: "ph", name: "Filipinas" },
    { code: "pn", name: "Islas Pitcairn" },
    { code: "pl", name: "Polonia" },
    { code: "pt", name: "Portugal" },
    { code: "pr", name: "Puerto Rico" },
    { code: "qa", name: "Catar" },
    { code: "re", name: "Reunión" },
    { code: "ro", name: "Rumania" },
    { code: "ru", name: "Rusia" },
    { code: "rw", name: "Ruanda" },
    { code: "sh", name: "Santa Elena" },
    { code: "kn", name: "San Cristóbal y Nieves" },
    { code: "lc", name: "Santa Lucía" },
    { code: "pm", name: "San Pedro y Miquelón" },
    { code: "vc", name: "San Vicente y las Granadinas" },
    { code: "ws", name: "Samoa" },
    { code: "sm", name: "San Marino" },
    { code: "st", name: "Santo Tomé y Príncipe" },
    { code: "sa", name: "Arabia Saudita" },
    { code: "sn", name: "Senegal" },
    { code: "rs", name: "Serbia" },
    { code: "sc", name: "Seychelles" },
    { code: "sl", name: "Sierra Leona" },
    { code: "sg", name: "Singapur" },
    { code: "sk", name: "Eslovaquia" },
    { code: "si", name: "Eslovenia" },
    { code: "sb", name: "Islas Salomón" },
    { code: "so", name: "Somalia" },
    { code: "za", name: "Sudáfrica" },
    { code: "es", name: "España" },
    { code: "lk", name: "Sri Lanka" },
    { code: "sd", name: "Sudán" },
    { code: "sr", name: "Surinam" },
    { code: "sj", name: "Svalbard y Jan Mayen" },
    { code: "se", name: "Suecia" },
    { code: "ch", name: "Suiza" },
    { code: "sy", name: "Siria" },
    { code: "tw", name: "Taiwán" },
    { code: "tj", name: "Tayikistán" },
    { code: "tz", name: "Tanzania" },
    { code: "th", name: "Tailandia" },
    { code: "tg", name: "Togo" },
    { code: "tk", name: "Tokelau" },
    { code: "to", name: "Tonga" },
    { code: "tt", name: "Trinidad y Tobago" },
    { code: "tn", name: "Túnez" },
    { code: "tr", name: "Turquía" },
    { code: "tm", name: "Turkmenistán" },
    { code: "tc", name: "Islas Turcas y Caicos" },
    { code: "tv", name: "Tuvalu" },
    { code: "vi", name: "Islas Vírgenes de los EE.UU." },
    { code: "ug", name: "Uganda" },
    { code: "ua", name: "Ucrania" },
    { code: "ae", name: "Emiratos Árabes Unidos" },
    { code: "gb", name: "Reino Unido" },
    { code: "us", name: "Estados Unidos" },
    { code: "uy", name: "Uruguay" },
    { code: "uz", name: "Uzbekistán" },
    { code: "vu", name: "Vanuatu" },
    { code: "va", name: "Ciudad del Vaticano" },
    { code: "ve", name: "Venezuela" },
    { code: "vn", name: "Vietnam" },
    { code: "wf", name: "Wallis y Futuna" },
    { code: "eh", name: "Sahara Occidental" },
    { code: "ye", name: "Yemen" },
    { code: "zm", name: "Zambia" },
    { code: "zw", name: "Zimbabue" }
];

const languagesList = [
    { code: "af", name: "Afrikáans" },
    { code: "sq", name: "Albanés" },
    { code: "am", name: "Amhárico" },
    { code: "ar", name: "Árabe" },
    { code: "hy", name: "Armenio" },
    { code: "az", name: "Azerbaiyano" },
    { code: "eu", name: "Euskera (Vasco)" },
    { code: "be", name: "Bielorruso" },
    { code: "bn", name: "Bengalí" },
    { code: "bs", name: "Bosnio" },
    { code: "bg", name: "Búlgaro" },
    { code: "my", name: "Birmano" },
    { code: "ca", name: "Catalán" },
    { code: "ny", name: "Chichewa" },
    { code: "zh-cn", name: "Chino (Simplificado)" },
    { code: "zh-tw", name: "Chino (Tradicional)" },
    { code: "co", name: "Corso" },
    { code: "hr", name: "Croata" },
    { code: "cs", name: "Checo" },
    { code: "da", name: "Danés" },
    { code: "nl", name: "Neerlandés (Holandés)" },
    { code: "en", name: "Inglés" },
    { code: "eo", name: "Esperanto" },
    { code: "et", name: "Estonio" },
    { code: "fi", name: "Finlandés" },
    { code: "fr", name: "Francés" },
    { code: "gl", name: "Gallego" },
    { code: "ka", name: "Georgiano" },
    { code: "de", name: "Alemán" },
    { code: "el", name: "Griego" },
    { code: "gu", name: "Guyaratí" },
    { code: "ht", name: "Criollo Haitiano" },
    { code: "ha", name: "Hausa" },
    { code: "iw", name: "Hebreo" },
    { code: "hi", name: "Hindi" },
    { code: "hu", name: "Húngaro" },
    { code: "is", name: "Islandés" },
    { code: "ig", name: "Igbo" },
    { code: "id", name: "Indonesio" },
    { code: "ga", name: "Irlandés" },
    { code: "it", name: "Italiano" },
    { code: "ja", name: "Japonés" },
    { code: "jw", name: "Javanés" },
    { code: "kn", name: "Canarés" },
    { code: "kk", name: "Kazajo" },
    { code: "km", name: "Jemer" },
    { code: "ko", name: "Coreano" },
    { code: "ku", name: "Kurdo" },
    { code: "ky", name: "Kirguís" },
    { code: "lo", name: "Laosiano" },
    { code: "la", name: "Latín" },
    { code: "lv", name: "Letón" },
    { code: "lt", name: "Lituano" },
    { code: "lb", name: "Luxemburgués" },
    { code: "mk", name: "Macedonio" },
    { code: "mg", name: "Malgache" },
    { code: "ms", name: "Malayo" },
    { code: "ml", name: "Malayalam" },
    { code: "mt", name: "Maltés" },
    { code: "mi", name: "Maorí" },
    { code: "mr", name: "Maratí" },
    { code: "mn", name: "Mongol" },
    { code: "ne", name: "Nepalí" },
    { code: "no", name: "Noruego" },
    { code: "ps", name: "Pashto" },
    { code: "fa", name: "Persa" },
    { code: "pl", name: "Polaco" },
    { code: "pt", name: "Portugués" },
    { code: "pa", name: "Panyabí" },
    { code: "ro", name: "Rumano" },
    { code: "ru", name: "Ruso" },
    { code: "sm", name: "Samoano" },
    { code: "gd", name: "Gaélico Escocés" },
    { code: "sr", name: "Serbio" },
    { code: "st", name: "Sesoto" },
    { code: "sn", name: "Shona" },
    { code: "sd", name: "Sindhi" },
    { code: "si", name: "Cingalés" },
    { code: "sk", name: "Eslovaco" },
    { code: "sl", name: "Esloveno" },
    { code: "so", name: "Somalí" },
    { code: "es", name: "Español" },
    { code: "es-419", name: "Español (Latinoamérica)" },
    { code: "su", name: "Sundanés" },
    { code: "sw", name: "Suajili" },
    { code: "sv", name: "Sueco" },
    { code: "tg", name: "Tayiko" },
    { code: "ta", name: "Tamil" },
    { code: "te", name: "Telugu" },
    { code: "th", name: "Tailandés" },
    { code: "tr", name: "Turco" },
    { code: "uk", name: "Ucraniano" },
    { code: "ur", name: "Urdu" },
    { code: "uz", name: "Uzbeko" },
    { code: "vi", name: "Vietnamita" },
    { code: "cy", name: "Galés" },
    { code: "xh", name: "Xhosa" },
    { code: "yi", name: "Yidis" },
    { code: "yo", name: "Yoruba" },
    { code: "zu", name: "Zulú" }
];

// --- CUSTOM SEARCHABLE DROPDOWNS CODE ---
function initCustomSelects() {
    renderCustomOptions("country", countriesList, "es");
    renderCustomOptions("lang", languagesList, "es");
    
    // Close custom selects on click outside
    document.addEventListener("click", (e) => {
        if (!e.target.closest(".custom-select-wrapper")) {
            closeAllCustomSelects();
        }
    });
}

function renderCustomOptions(type, list, defaultValue) {
    const listEl = document.getElementById(`${type}-options-list`);
    const hiddenInput = document.getElementById(`${type}-select`);
    const displayValue = document.getElementById(`${type}-display-value`);
    
    listEl.innerHTML = "";
    
    // Find default item
    const defaultItem = list.find(item => item.code === defaultValue) || list[0];
    hiddenInput.value = defaultItem.code;
    displayValue.textContent = `${defaultItem.name} (${defaultItem.code})`;
    
    list.forEach(item => {
        const optionEl = document.createElement("div");
        optionEl.className = `custom-option ${item.code === defaultValue ? 'selected' : ''}`;
        optionEl.setAttribute("data-code", item.code);
        optionEl.innerHTML = `
            <span>${item.name}</span>
            <span class="custom-option-code">${item.code}</span>
        `;
        optionEl.addEventListener("click", () => {
            selectCustomOption(type, item.code, `${item.name} (${item.code})`);
        });
        listEl.appendChild(optionEl);
    });
}

function toggleCustomSelect(event, type) {
    event.stopPropagation();
    const wrapper = document.getElementById(`${type}-select-wrapper`);
    const isOpen = wrapper.classList.contains("open");
    
    closeAllCustomSelects();
    
    if (!isOpen) {
        wrapper.classList.add("open");
        // Focus the search input inside the dropdown
        const searchInput = document.getElementById(`${type}-search-input`);
        searchInput.value = "";
        filterCustomOptions(type); // Reset filter
        setTimeout(() => searchInput.focus(), 50);
    }
}

function closeAllCustomSelects() {
    document.querySelectorAll(".custom-select-wrapper").forEach(wrapper => {
        wrapper.classList.remove("open");
    });
}

function selectCustomOption(type, code, displayText) {
    const hiddenInput = document.getElementById(`${type}-select`);
    const displayValue = document.getElementById(`${type}-display-value`);
    const optionsList = document.getElementById(`${type}-options-list`);
    
    hiddenInput.value = code;
    displayValue.textContent = displayText;
    
    // Update selected class in option elements
    optionsList.querySelectorAll(".custom-option").forEach(opt => {
        if (opt.getAttribute("data-code") === code) {
            opt.classList.add("selected");
        } else {
            opt.classList.remove("selected");
        }
    });
    
    closeAllCustomSelects();
}

function filterCustomOptions(type) {
    const searchVal = document.getElementById(`${type}-search-input`).value.toLowerCase().trim();
    const optionsList = document.getElementById(`${type}-options-list`);
    
    optionsList.querySelectorAll(".custom-option").forEach(opt => {
        const text = opt.textContent.toLowerCase();
        if (text.includes(searchVal)) {
            opt.style.display = "flex";
        } else {
            opt.style.display = "none";
        }
    });
}

// --- DIAGNOSTICS & LOGGING CORE LOGIC ---
let debugPanelOpen = false;
let autoRefreshInterval = null;
let allLogs = [];
let debugBadgeCount = 0;

function toggleDebugPanel() {
    const panel = document.getElementById("debug-panel");
    debugPanelOpen = !debugPanelOpen;
    
    if (debugPanelOpen) {
        panel.classList.add("open");
        loadDebugLogs();
        checkSystemDiagnostics();
        clearDebugBadge();
    } else {
        panel.classList.remove("open");
    }
}

function switchDebugTab(tabName) {
    // Deactivate all tabs & content
    document.querySelectorAll(".debug-tab-btn").forEach(btn => btn.classList.remove("active"));
    document.querySelectorAll(".debug-tab-content").forEach(content => content.classList.remove("active"));
    
    // Activate current tab & content
    document.getElementById(`tab-btn-${tabName}`).classList.add("active");
    document.getElementById(`tab-content-${tabName}`).classList.add("active");
    
    // Special operations depending on tab
    if (tabName === "logs") {
        loadDebugLogs();
    } else if (tabName === "serper") {
        checkSerperConfigStatus();
    } else if (tabName === "system") {
        checkSystemDiagnostics();
    }
}

// Log Loading and Rendering
async function loadDebugLogs() {
    const container = document.getElementById("logs-container");
    try {
        const res = await fetch(`${API_URL}/logs`);
        if (!res.ok) throw new Error("Could not fetch server logs");
        allLogs = await res.json();
        
        // Scan for new errors to update badge if panel is closed
        if (!debugPanelOpen) {
            const errorCount = allLogs.filter(log => log.level === "ERROR" || log.level === "WARNING").length;
            if (errorCount > 0) {
                updateDebugBadge(errorCount);
            }
        }
        
        renderLogsList(allLogs);
    } catch (err) {
        container.innerHTML = `<div class="logs-placeholder" style="color: #f43f5e;">Error al conectar: ${err.message}</div>`;
    }
}

function renderLogsList(logs) {
    const container = document.getElementById("logs-container");
    if (logs.length === 0) {
        container.innerHTML = '<div class="logs-placeholder">No hay registros disponibles.</div>';
        return;
    }
    
    container.innerHTML = logs.map(log => {
        const date = new Date(log.timestamp);
        const timeStr = date.toTimeString().split(' ')[0] + '.' + String(date.getMilliseconds()).padStart(3, '0');
        const levelClass = `log-level-${log.level.toLowerCase()}`;
        
        return `
            <div class="log-item">
                <div class="log-meta">
                    <span class="log-time">[${timeStr}]</span>
                    <span class="log-level ${levelClass}">${log.level}</span>
                    <span class="log-src">${log.name}:${log.lineno}</span>
                </div>
                <div class="log-msg">${escapeHtml(log.message)}</div>
            </div>
        `;
    }).join("");
    
    // Auto scroll to bottom
    container.scrollTop = container.scrollHeight;
}

function filterLogs() {
    const query = document.getElementById("log-search").value.toLowerCase();
    const level = document.getElementById("log-level-filter").value;
    
    const filtered = allLogs.filter(log => {
        const matchesSearch = log.message.toLowerCase().includes(query) || log.name.toLowerCase().includes(query);
        const matchesLevel = (level === "ALL") || (log.level === level);
        return matchesSearch && matchesLevel;
    });
    
    renderLogsList(filtered);
}

function clearDebugLogsConsole() {
    allLogs = [];
    renderLogsList([]);
}

function toggleAutoRefresh(checkbox) {
    if (checkbox.checked) {
        autoRefreshInterval = setInterval(loadDebugLogs, 3000);
        showToast("Auto-actualización de logs activada");
    } else {
        if (autoRefreshInterval) {
            clearInterval(autoRefreshInterval);
            autoRefreshInterval = null;
        }
        showToast("Auto-actualización desactivada");
    }
}

// Serper diagnostics test
async function checkSerperConfigStatus() {
    try {
        const res = await fetch(`${API_URL}/diagnostics`);
        if (!res.ok) throw new Error();
        const data = await res.json();
        
        const configuredEl = document.getElementById("diag-serper-configured");
        const previewEl = document.getElementById("diag-serper-preview");
        
        if (data.serper.configured) {
            configuredEl.textContent = "CONFIGURADA";
            configuredEl.className = "value-badge";
            previewEl.textContent = data.serper.key_preview;
        } else {
            configuredEl.textContent = "SIN CONFIGURAR";
            configuredEl.className = "value-badge error";
            previewEl.textContent = "Ninguna llave API configurada en .env";
        }
    } catch (e) {
        showToast("Error al obtener diagnóstico de Serper", true);
    }
}

async function runSerperDiagnosticTest() {
    const inputVal = document.getElementById("test-query-input").value.trim();
    if (!inputVal) return;
    
    const btn = document.querySelector(".btn-run-test");
    const indicator = document.getElementById("test-status-badge");
    const rawViewer = document.getElementById("test-raw-response");
    
    btn.disabled = true;
    btn.textContent = "Probando...";
    indicator.textContent = "EJECUTANDO...";
    indicator.className = "status-indicator";
    rawViewer.textContent = "Conectando con google.serper.dev a través del servidor backend...";
    
    try {
        const res = await fetch(`${API_URL}/diagnostics/test-serper`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: inputVal })
        });
        
        if (!res.ok) {
            throw new Error(`Error HTTP: ${res.status}`);
        }
        
        const data = await res.json();
        
        if (data.success) {
            indicator.textContent = `200 OK`;
            indicator.className = "status-indicator status-success";
            rawViewer.textContent = JSON.stringify(data, null, 2);
            showToast("Prueba de Serper completada con éxito!");
        } else {
            const errCode = data.status_code || "FAIL";
            indicator.textContent = `STATUS ${errCode}`;
            indicator.className = "status-indicator status-error";
            rawViewer.textContent = JSON.stringify(data, null, 2);
            showToast("La prueba de Serper ha fallado. Verifica los logs.", true);
            incrementDebugBadge();
        }
    } catch (err) {
        indicator.textContent = "ERROR";
        indicator.className = "status-indicator status-error";
        rawViewer.textContent = `Excepción local en el cliente o error de red:\n\n${err.message}`;
        showToast("Error de conexión al ejecutar el test", true);
    } finally {
        btn.disabled = false;
        btn.textContent = "Probar API";
    }
}

// System Diagnostics Check
async function checkSystemDiagnostics() {
    const dbStatusEl = document.getElementById("sys-db-status");
    const dbTypeEl = document.getElementById("sys-db-type");
    const backendStatusEl = document.getElementById("sys-backend-status");
    const timeEl = document.getElementById("sys-server-time");
    
    dbStatusEl.textContent = "VERIFICANDO...";
    dbStatusEl.className = "status-value status-checking";
    backendStatusEl.textContent = "VERIFICANDO...";
    backendStatusEl.className = "status-value status-checking";
    
    try {
        const res = await fetch(`${API_URL}/diagnostics`);
        if (!res.ok) throw new Error("Fallo de red");
        const data = await res.json();
        
        // Update database info
        if (data.database.connected) {
            dbStatusEl.textContent = "CONECTADA";
            dbStatusEl.className = "status-value status-ok";
        } else {
            dbStatusEl.textContent = "DESCONECTADA";
            dbStatusEl.className = "status-value status-failed";
            incrementDebugBadge();
        }
        dbTypeEl.textContent = `SQLAlchemy / ${data.database.url_type.toUpperCase()}`;
        
        // Update backend status
        backendStatusEl.textContent = "ONLINE";
        backendStatusEl.className = "status-value status-ok";
        
        // Update server time
        const srvTime = new Date(data.environment.timestamp);
        timeEl.textContent = srvTime.toLocaleTimeString() + " (" + srvTime.toLocaleDateString() + ")";
        document.getElementById("sys-server-timezone").textContent = "Hora del Servidor";
        
    } catch (err) {
        dbStatusEl.textContent = "DESCONOCIDO";
        dbStatusEl.className = "status-value status-failed";
        dbTypeEl.textContent = "Error de conexión";
        
        backendStatusEl.textContent = "OFFLINE";
        backendStatusEl.className = "status-value status-failed";
        
        timeEl.textContent = "Indisponible";
        showToast("No se pudo conectar con el servidor para diagnóstico", true);
        incrementDebugBadge();
    }
}

// Clipboard copying
function copyTestResponse() {
    const text = document.getElementById("test-raw-response").textContent;
    navigator.clipboard.writeText(text).then(() => {
        showToast("Copiado al portapapeles!");
    }).catch(err => {
        showToast("Error al copiar", true);
    });
}

// Badge management
function incrementDebugBadge() {
    debugBadgeCount++;
    const badge = document.getElementById("debug-badge");
    badge.textContent = debugBadgeCount;
    badge.classList.remove("hidden");
}

function updateDebugBadge(count) {
    debugBadgeCount = count;
    const badge = document.getElementById("debug-badge");
    if (count > 0) {
        badge.textContent = count;
        badge.classList.remove("hidden");
    } else {
        badge.classList.add("hidden");
    }
}

function clearDebugBadge() {
    debugBadgeCount = 0;
    const badge = document.getElementById("debug-badge");
    badge.classList.add("hidden");
}

// Toast utility
function showToast(message, isError = false) {
    let container = document.querySelector(".toast-container");
    if (!container) {
        container = document.createElement("div");
        container.className = "toast-container";
        document.body.appendChild(container);
    }
    
    const toast = document.createElement("div");
    toast.className = `diag-toast ${isError ? 'toast-error' : ''}`;
    toast.textContent = message;
    
    container.appendChild(toast);
    
    // Trigger transition
    setTimeout(() => toast.classList.add("show"), 10);
    
    // Auto-destruct
    setTimeout(() => {
        toast.classList.remove("show");
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}

// HTML Escaper helper
function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, function(m) { return map[m]; });
}
