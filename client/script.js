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
            if (currentResults.length > 0) resetView(); // Reset if we were viewing it
        } catch (err) {
            console.error(err);
        }
    }
}

// Search Logic
async function performSearch() {
    const query = keywordInputEl.value.trim();
    if (!query) return;

    const gl = document.getElementById("country-select").value;
    const hl = document.getElementById("lang-select").value;

    // Show loading state
    const originalBtnContent = document.querySelector('.search-btn').innerHTML;
    document.querySelector('.search-btn').innerHTML = '<div class="loading-spinner"></div>';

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
    } catch (err) {
        alert("Error in search: " + err.message);
        incrementDebugBadge();
        showToast("Error en búsqueda: " + err.message, true);
    } finally {
        document.querySelector('.search-btn').innerHTML = originalBtnContent;
    }
}

function loadHistoryItem(item) {
    currentResults = item.results || [];

    // Switch View
    searchViewEl.style.display = 'none';
    resultsViewEl.style.display = 'block';

    renderResults();

    // Highlight active history item
    document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));
    // Ideally we match by ID but we might reconstruct list, so simple check
    // If not found (e.g. just searched), it might be first one
}

function resetView() {
    searchViewEl.style.display = 'block';
    resultsViewEl.style.display = 'none';
    currentResults = [];
    document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));
}

// Results Rendering
function renderResults() {
    resultsListEl.innerHTML = "";

    currentResults.forEach((res, index) => {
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
    });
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
