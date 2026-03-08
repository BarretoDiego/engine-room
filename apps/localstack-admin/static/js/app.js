/**
 * LocalStack Admin Console - Main Application JavaScript
 */

const { basePath, swaggerUrl, localstackPublicUrl } = window.LOCALSTACK_ADMIN || {};

// ============================================
// Utility Functions
// ============================================

function apiUrl(path) {
  return `${basePath || ''}${path}`;
}

function formatTimestamp(value) {
  if (!value) return '-';
  if (/^\d+$/.test(value)) {
    return new Date(Number(value) * 1000).toLocaleString('pt-BR');
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR');
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('pt-BR');
}

function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatJson(value, indent = 2) {
  try {
    if (typeof value === 'string') {
      value = JSON.parse(value);
    }
    return JSON.stringify(value, null, indent);
  } catch (e) {
    return value;
  }
}

function syntaxHighlightJson(json) {
  if (typeof json !== 'string') {
    json = JSON.stringify(json, null, 2);
  }
  return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, (match) => {
    let cls = 'json-number';
    if (/^"/.test(match)) {
      if (/:$/.test(match)) {
        cls = 'json-key';
      } else {
        cls = 'json-string';
      }
    } else if (/true|false/.test(match)) {
      cls = 'json-boolean';
    } else if (/null/.test(match)) {
      cls = 'json-null';
    }
    return `<span class="${cls}">${escapeHtml(match)}</span>`;
  });
}

// ============================================
// Toast Notifications
// ============================================

const toastContainer = document.getElementById('toast-container');

function showToast(message, type = 'success', duration = 5000) {
  const toast = document.createElement('div');
  toast.className = `toast ${type === 'error' ? 'toast-error' : 'toast-success'}`;

  const icon = type === 'error'
    ? '<svg class="w-5 h-5 text-danger flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>'
    : '<svg class="w-5 h-5 text-brand flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>';

  toast.innerHTML = `
    ${icon}
    <span class="flex-1">${escapeHtml(message)}</span>
    <button class="btn-ghost btn-icon" onclick="this.parentElement.remove()">
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
      </svg>
    </button>
  `;

  toastContainer.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => toast.remove(), duration);
  }
}

// ============================================
// Flash Messages
// ============================================

const flashEl = document.getElementById('flash');

function showFlash(message, type = 'success') {
  if (!flashEl) return;
  flashEl.textContent = message;
  flashEl.classList.remove('hidden', 'flash-error');
  if (type === 'error') {
    flashEl.classList.add('flash-error');
  }
}

function clearFlash() {
  if (!flashEl) return;
  flashEl.classList.add('hidden');
  flashEl.textContent = '';
}

// ============================================
// Modal Dialog
// ============================================

const modalContainer = document.getElementById('modal-container');

function showModal(options) {
  const { title, content, size = 'md', footer = null, onClose = null } = options;

  const sizeClasses = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    full: 'max-w-6xl',
  };

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal ${sizeClasses[size] || sizeClasses.md}">
      <div class="modal-header">
        <h2 class="panel-title">${escapeHtml(title)}</h2>
        <button class="btn-ghost btn-icon modal-close">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
          </svg>
        </button>
      </div>
      <div class="modal-body">${content}</div>
      ${footer ? `<div class="modal-footer">${footer}</div>` : ''}
    </div>
  `;

  const closeBtn = modal.querySelector('.modal-close');
  const closeModal = () => {
    modal.remove();
    if (onClose) onClose();
  };

  closeBtn.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  modalContainer.appendChild(modal);
  return modal;
}

function showConfirm(options) {
  const { title, message, confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false } = options;

  return new Promise((resolve) => {
    const footer = `
      <button class="btn-ghost modal-cancel">${escapeHtml(cancelText)}</button>
      <button class="${danger ? 'btn-danger' : 'btn-primary'} modal-confirm">${escapeHtml(confirmText)}</button>
    `;

    const modal = showModal({
      title,
      content: `<p class="text-muted">${escapeHtml(message)}</p>`,
      footer,
      onClose: () => resolve(false),
    });

    modal.querySelector('.modal-cancel').addEventListener('click', () => {
      modal.remove();
      resolve(false);
    });

    modal.querySelector('.modal-confirm').addEventListener('click', () => {
      modal.remove();
      resolve(true);
    });
  });
}

// ============================================
// API Request Helper
// ============================================

async function request(path, options = {}) {
  const defaultHeaders = { 'Content-Type': 'application/json' };

  const response = await fetch(apiUrl(path), {
    headers: { ...defaultHeaders, ...(options.headers || {}) },
    ...options,
  });

  if (response.status === 401) {
    window.location.href = apiUrl('/login');
    return null;
  }

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}`);
  }

  return payload;
}

// ============================================
// Loading States
// ============================================

function showLoading(element) {
  element.innerHTML = `
    <div class="flex items-center justify-center py-8">
      <div class="spinner"></div>
      <span class="ml-3 text-muted">Carregando...</span>
    </div>
  `;
}

function showEmpty(element, message = 'Nenhum item encontrado') {
  element.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function showError(element, message = 'Erro ao carregar dados') {
  element.innerHTML = `<div class="error-state">${escapeHtml(message)}</div>`;
}

// ============================================
// Tabs Component
// ============================================

function initTabs(container) {
  const tabs = container.querySelectorAll('[data-tab]');
  const panels = container.querySelectorAll('[data-tab-panel]');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const targetId = tab.dataset.tab;

      tabs.forEach((t) => t.classList.remove('tab-active'));
      tab.classList.add('tab-active');

      panels.forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.tabPanel !== targetId);
      });
    });
  });
}

// ============================================
// Resource List Renderer
// ============================================

function renderResourceList(container, items, renderItem, emptyMessage, errorMessage) {
  if (errorMessage) {
    showError(container, errorMessage);
    return;
  }
  if (!items || !items.length) {
    showEmpty(container, emptyMessage);
    return;
  }
  container.innerHTML = items.map(renderItem).join('');
}

function updateCount(elementId, count) {
  const el = document.getElementById(elementId);
  if (el) el.textContent = String(count);
}

// ============================================
// Form Helpers
// ============================================

function getFormData(form) {
  const formData = new FormData(form);
  const data = {};
  formData.forEach((value, key) => {
    data[key] = value;
  });
  return data;
}

function resetForm(form, defaults = {}) {
  form.reset();
  Object.entries(defaults).forEach(([key, value]) => {
    const field = form.elements[key];
    if (field) field.value = value;
  });
}

// ============================================
// Table Component
// ============================================

function renderTable(options) {
  const { columns, data, emptyMessage = 'Nenhum item encontrado', actions = null } = options;

  if (!data || data.length === 0) {
    return `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
  }

  let headerHtml = '<thead><tr>';
  columns.forEach((col) => {
    headerHtml += `<th>${escapeHtml(col.label)}</th>`;
  });
  if (actions) headerHtml += '<th></th>';
  headerHtml += '</tr></thead>';

  let bodyHtml = '<tbody>';
  data.forEach((row, index) => {
    bodyHtml += '<tr>';
    columns.forEach((col) => {
      const value = col.render ? col.render(row[col.key], row, index) : row[col.key];
      bodyHtml += `<td>${value ?? '-'}</td>`;
    });
    if (actions) {
      bodyHtml += `<td>${actions(row, index)}</td>`;
    }
    bodyHtml += '</tr>';
  });
  bodyHtml += '</tbody>';

  return `<table class="table">${headerHtml}${bodyHtml}</table>`;
}

// ============================================
// JSON Editor Component
// ============================================

function createJsonEditor(name, value = {}, placeholder = '{}') {
  const jsonString = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return `
    <textarea
      name="${name}"
      class="textarea font-mono text-sm"
      rows="10"
      placeholder="${placeholder}"
    >${escapeHtml(jsonString)}</textarea>
  `;
}

function parseJsonInput(value, defaultValue = {}) {
  try {
    return value ? JSON.parse(value) : defaultValue;
  } catch (e) {
    throw new Error('JSON invalido');
  }
}

// ============================================
// Delete Confirmation Handler
// ============================================

async function handleDelete(options) {
  const { resourceType, resourceName, endpoint, method = 'DELETE', body = null } = options;

  const confirmed = await showConfirm({
    title: `Excluir ${resourceType}`,
    message: `Tem certeza que deseja excluir "${resourceName}"?`,
    confirmText: 'Excluir',
    cancelText: 'Cancelar',
    danger: true,
  });

  if (!confirmed) return false;

  try {
    const requestOptions = { method };
    if (body) {
      requestOptions.body = JSON.stringify(body);
    }
    await request(endpoint, requestOptions);
    showToast(`${resourceType} excluido com sucesso`);
    return true;
  } catch (error) {
    showToast(error.message, 'error');
    return false;
  }
}

// ============================================
// Auto Refresh Component
// ============================================

class AutoRefresh {
  constructor(callback, interval = 30000) {
    this.callback = callback;
    this.interval = interval;
    this.timer = null;
    this.enabled = false;
  }

  start() {
    if (this.enabled) return;
    this.enabled = true;
    this.timer = setInterval(this.callback, this.interval);
  }

  stop() {
    if (!this.enabled) return;
    this.enabled = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  toggle() {
    if (this.enabled) {
      this.stop();
    } else {
      this.start();
    }
    return this.enabled;
  }
}

// ============================================
// Search/Filter Component
// ============================================

function createSearchInput(placeholder = 'Buscar...', onChange = null) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input';
  input.placeholder = placeholder;

  let debounceTimer;
  input.addEventListener('input', (e) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (onChange) onChange(e.target.value);
    }, 300);
  });

  return input;
}

// ============================================
// Export utilities for use in other modules
// ============================================

window.LocalStackAdmin = {
  // Utilities
  apiUrl,
  formatTimestamp,
  formatDate,
  formatBytes,
  escapeHtml,
  formatJson,
  syntaxHighlightJson,

  // UI Components
  showToast,
  showFlash,
  clearFlash,
  showModal,
  showConfirm,
  showLoading,
  showEmpty,
  showError,

  // API
  request,

  // Components
  initTabs,
  renderResourceList,
  updateCount,
  renderTable,
  createJsonEditor,
  parseJsonInput,

  // Forms
  getFormData,
  resetForm,

  // Actions
  handleDelete,

  // Classes
  AutoRefresh,
  createSearchInput,
};

// ============================================
// Initialize on page load
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  // Initialize tabs on the page
  document.querySelectorAll('[data-tabs]').forEach(initTabs);

  // Handle delete buttons
  document.addEventListener('click', async (e) => {
    const deleteBtn = e.target.closest('[data-delete]');
    if (!deleteBtn) return;

    e.preventDefault();

    const resourceType = deleteBtn.dataset.delete;
    const resourceName = deleteBtn.dataset.name || deleteBtn.dataset.arn || deleteBtn.dataset.url;
    const endpoint = deleteBtn.dataset.endpoint;
    const method = deleteBtn.dataset.method || 'DELETE';
    const body = deleteBtn.dataset.body ? JSON.parse(deleteBtn.dataset.body) : null;

    const deleted = await handleDelete({
      resourceType,
      resourceName,
      endpoint,
      method,
      body,
    });

    if (deleted && deleteBtn.dataset.refresh !== 'false') {
      location.reload();
    }
  });
});
