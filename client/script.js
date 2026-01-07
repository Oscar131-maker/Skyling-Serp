const API_URL = "http://localhost:8000/api";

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
        div.innerHTML = `
            <div class="history-header">
                <div>
                    <div class="history-title" title="${item.query}">${item.query}</div>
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

    // Show loading state
    const originalBtnContent = document.querySelector('.search-btn').innerHTML;
    document.querySelector('.search-btn').innerHTML = '<div class="loading-spinner"></div>';

    try {
        const res = await fetch(`${API_URL}/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: query })
        });

        if (!res.ok) throw new Error("Search failed");

        const data = await res.json();

        // Add to history list locally to update UI immediately
        // (Though technically we re-fetch history to be safe/sync)
        await loadHistory();

        loadHistoryItem(data);
        keywordInputEl.value = "";
    } catch (err) {
        alert("Error in search: " + err.message);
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
