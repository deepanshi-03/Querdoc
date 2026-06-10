// State
let conversationHistory = [];
let isAgentBusy = false;

// DOM Elements
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const uploadStatus = document.getElementById('upload-status');
const uploadFilename = document.getElementById('upload-filename');
const documentList = document.getElementById('document-list');
const emptyDocsState = document.getElementById('empty-docs-state');
const docCountBadge = document.getElementById('doc-count-badge');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const sendBtn = document.getElementById('send-btn');
const clearChatBtn = document.getElementById('clear-chat-btn');
const agentActionText = document.getElementById('agent-action-text');
const statusDot = document.querySelector('.status-dot');
const deleteAllBtn = document.getElementById('delete-all-btn');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const themeIcon = document.getElementById('theme-icon');
const confirmModal = document.getElementById('confirm-modal');
const confirmOkBtn = document.getElementById('confirm-ok-btn');
const confirmCancelBtn = document.getElementById('confirm-cancel-btn');

// ─── Toast ────────────────────────────────────────────────────────────────────

function showToast(message, type = 'info', icon = 'fa-circle-info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i class="fa-solid ${icon}"></i><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
}

// ─── Documents ────────────────────────────────────────────────────────────────

async function loadDocuments() {
    try {
        const res = await fetch('/api/documents');
        const data = await res.json();
        renderDocumentList(data.documents || []);
    } catch {
        // server may not be ready yet
    }
}

function renderDocumentList(docs) {
    docCountBadge.textContent = docs.length;
    if (docs.length === 0) {
        emptyDocsState.classList.remove('hidden');
        documentList.innerHTML = '';
        deleteAllBtn.classList.add('hidden');
        return;
    }
    emptyDocsState.classList.add('hidden');
    deleteAllBtn.classList.remove('hidden');
    documentList.innerHTML = docs.map(name => `
        <li class="document-item">
            <i class="fa-solid fa-file-lines doc-info-icon"></i>
            <span class="doc-name-text" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
            <button class="delete-doc-btn" data-name="${escapeHtml(name)}" title="Remove document">
                <i class="fa-solid fa-xmark"></i>
            </button>
        </li>
    `).join('');

    documentList.querySelectorAll('.delete-doc-btn').forEach(btn => {
        btn.addEventListener('click', () => deleteDocument(btn.dataset.name));
    });
}

async function uploadFile(file) {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['pdf', 'txt', 'md'].includes(ext)) {
        showToast('Unsupported file type. Use PDF, TXT, or MD.', 'error', 'fa-circle-xmark');
        return;
    }

    uploadFilename.textContent = file.name;
    uploadStatus.classList.remove('hidden');

    const formData = new FormData();
    formData.append('file', file);

    try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Upload failed');
        showToast(`"${file.name}" indexed — ${data.chunks_count} chunks`, 'success', 'fa-circle-check');
        await loadDocuments();
    } catch (err) {
        showToast(err.message, 'error', 'fa-circle-xmark');
    } finally {
        uploadStatus.classList.add('hidden');
        fileInput.value = '';
    }
}

async function deleteDocument(name) {
    try {
        const res = await fetch(`/api/documents/${encodeURIComponent(name)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete document');
        showToast(`"${name}" removed.`, 'info', 'fa-trash-can');
        await loadDocuments();
    } catch (err) {
        showToast(err.message, 'error', 'fa-circle-xmark');
    }
}

function deleteAllDocuments() {
    confirmModal.classList.remove('hidden');
}

async function confirmDeleteAll() {
    confirmModal.classList.add('hidden');
    try {
        const res = await fetch('/api/documents', { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete all documents');
        showToast('All documents removed.', 'info', 'fa-trash-can');
        await loadDocuments();
    } catch (err) {
        showToast(err.message, 'error', 'fa-circle-xmark');
    }
}

deleteAllBtn.addEventListener('click', deleteAllDocuments);
confirmOkBtn.addEventListener('click', confirmDeleteAll);
confirmCancelBtn.addEventListener('click', () => confirmModal.classList.add('hidden'));

// ─── Drag & Drop ──────────────────────────────────────────────────────────────

dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));

dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) uploadFile(file);
});

fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) uploadFile(fileInput.files[0]);
});

// ─── Chat ─────────────────────────────────────────────────────────────────────

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatMessage(text) {
    return escapeHtml(text)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\(Source:\s*([^)]+)\)/g, '<span class="citation"><i class="fa-solid fa-file-lines"></i> $1</span>')
        .replace(/\n/g, '<br>');
}

function appendMessage(role, content) {
    const welcomeBox = chatMessages.querySelector('.welcome-box');
    if (welcomeBox) welcomeBox.remove();

    const row = document.createElement('div');
    row.className = `message-row ${role}`;

    if (role === 'assistant') {
        row.innerHTML = `
            <div class="message-avatar-box">
                <i class="fa-solid fa-robot" style="font-size:0.85rem;"></i>
            </div>
            <div class="message-bubble">${formatMessage(content)}</div>`;
    } else {
        row.innerHTML = `<div class="message-bubble">${escapeHtml(content).replace(/\n/g, '<br>')}</div>`;
    }

    chatMessages.appendChild(row);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showThinkingBubble() {
    const welcomeBox = chatMessages.querySelector('.welcome-box');
    if (welcomeBox) welcomeBox.remove();

    const row = document.createElement('div');
    row.className = 'message-row assistant';
    row.id = 'thinking-row';
    row.innerHTML = `
        <div class="message-avatar-box">
            <i class="fa-solid fa-robot" style="font-size:0.85rem;"></i>
        </div>
        <div class="thinking-bubble">
            <span class="thinking-text">Agent is reasoning</span>
            <div class="pulse-dots">
                <div class="dot"></div><div class="dot"></div><div class="dot"></div>
            </div>
        </div>`;
    chatMessages.appendChild(row);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function removeThinkingBubble() {
    const el = document.getElementById('thinking-row');
    if (el) el.remove();
}

function updateSendBtn() {
    sendBtn.disabled = chatInput.value.trim() === '' || isAgentBusy;
}

async function sendMessage() {
    const text = chatInput.value.trim();
    if (!text || isAgentBusy) return;

    isAgentBusy = true;
    sendBtn.disabled = true;
    chatInput.value = '';
    chatInput.style.height = 'auto';

    appendMessage('user', text);
    conversationHistory.push({ role: 'user', content: text });

    statusDot.className = 'status-dot busy';
    agentActionText.textContent = 'Searching documents...';
    showThinkingBubble();

    try {
        const res = await fetch('/api/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: text,
                history: conversationHistory.slice(0, -1)
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Query failed');

        removeThinkingBubble();
        appendMessage('assistant', data.answer);
        conversationHistory.push({ role: 'assistant', content: data.answer });
        agentActionText.textContent = data.tool_called ? 'Used document search' : 'Ready to answer from context';
    } catch (err) {
        removeThinkingBubble();
        appendMessage('assistant', `Sorry, an error occurred: ${err.message}`);
        conversationHistory.pop();
        agentActionText.textContent = 'Error occurred';
    } finally {
        isAgentBusy = false;
        statusDot.className = 'status-dot online';
        updateSendBtn();
    }
}

chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
    updateSendBtn();
});

chatInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!sendBtn.disabled) sendMessage();
    }
});

sendBtn.addEventListener('click', sendMessage);

clearChatBtn.addEventListener('click', () => {
    conversationHistory = [];
    chatMessages.innerHTML = `
        <div class="welcome-box">
            <div class="welcome-icon"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
            <h3 class="welcome-title">Welcome to Querdoc</h3>
            <p class="welcome-desc">Upload your reference reports, contracts, manuals, or documents, and our intelligent AI agent will parse, index, and answer any complex queries using semantic vector search.</p>
        </div>`;
    agentActionText.textContent = 'Ready to answer from context';
});

// ─── Theme ────────────────────────────────────────────────────────────────────

function applyTheme(mode) {
    if (mode === 'light') {
        document.body.classList.add('light-mode');
        themeIcon.className = 'fa-solid fa-sun';
    } else {
        document.body.classList.remove('light-mode');
        themeIcon.className = 'fa-solid fa-moon';
    }
    localStorage.setItem('querdoc-theme', mode);
}

themeToggleBtn.addEventListener('click', () => {
    applyTheme(document.body.classList.contains('light-mode') ? 'dark' : 'light');
});

// ─── Init ─────────────────────────────────────────────────────────────────────
const savedTheme = localStorage.getItem('querdoc-theme');
if (savedTheme) applyTheme(savedTheme);
loadDocuments();
