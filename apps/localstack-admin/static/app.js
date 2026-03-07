const { basePath, swaggerUrl, localstackPublicUrl } = window.LOCALSTACK_ADMIN;

const sections = {
  s3: document.getElementById("list-s3"),
  sqs: document.getElementById("list-sqs"),
  sns: document.getElementById("list-sns"),
  dynamodb: document.getElementById("list-dynamodb"),
  lambda: document.getElementById("list-lambda"),
  apigateway: document.getElementById("list-apigateway"),
  iamRoles: document.getElementById("list-iam-roles"),
  iamUsers: document.getElementById("list-iam-users"),
};

const feedback = document.getElementById("feedback");

function apiUrl(path) {
  return `${basePath}${path}`;
}

function setFeedback(message, kind = "success") {
  feedback.hidden = false;
  feedback.textContent = message;
  feedback.classList.toggle("flash-error", kind === "error");
}

function clearFeedback() {
  feedback.hidden = true;
  feedback.textContent = "";
  feedback.classList.remove("flash-error");
}

async function request(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });

  if (response.status === 401) {
    window.location.href = apiUrl("/login");
    return null;
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}`);
  }
  return payload;
}

function formatTimestamp(value) {
  if (!value) return "-";
  if (/^\d+$/.test(value)) {
    return new Date(Number(value) * 1000).toLocaleString("pt-BR");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("pt-BR");
}

function emptyState(message) {
  return `<div class="empty-state">${message}</div>`;
}

function errorState(message) {
  return `<div class="error-state">${message}</div>`;
}

function renderResourceList(container, items, renderItem, emptyMessage, errorMessage) {
  if (errorMessage) {
    container.innerHTML = errorState(errorMessage);
    return;
  }
  if (!items.length) {
    container.innerHTML = emptyState(emptyMessage);
    return;
  }
  container.innerHTML = items.map(renderItem).join("");
}

function updateCount(id, count) {
  document.getElementById(id).textContent = String(count);
}

function renderDashboard(data) {
  document.getElementById("meta-endpoint").textContent = data.meta.endpoint;
  document.getElementById("meta-internal-endpoint").textContent = data.meta.internal_endpoint;
  document.getElementById("meta-version").textContent = data.meta.version || "-";
  document.getElementById("meta-edition").textContent = data.meta.edition || "-";
  document.getElementById("meta-region").textContent = data.meta.region || "-";
  document.getElementById("meta-services-count").textContent = `${data.meta.enabled_services.length} servicos disponiveis`;

  const identity = data.identity.items[0];
  document.getElementById("meta-account").textContent = identity ? identity.account : "-";
  document.getElementById("meta-arn").textContent = identity ? identity.arn : "-";

  const healthMessage = document.getElementById("health-message");
  healthMessage.textContent = data.meta.health_error ? `Falha ao consultar health: ${data.meta.health_error}` : "Health endpoint operacional";

  document.getElementById("services-badges").innerHTML = data.meta.enabled_services.length
    ? data.meta.enabled_services
        .map((service) => `<span class="service-badge">${service.name} <small>${service.status}</small></span>`)
        .join("")
    : emptyState("Nenhum servico marcado como available.");

  renderResourceList(
    sections.s3,
    data.s3.items,
    (bucket) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${bucket.name}</p>
          <p class="resource-copy">Criado em ${formatTimestamp(bucket.created)}</p>
        </div>
        <div class="item-actions">
          <button class="danger-button" data-delete="s3" data-name="${bucket.name}">Excluir</button>
        </div>
      </article>
    `,
    "Nenhum bucket encontrado.",
    data.s3.error,
  );
  updateCount("count-s3", data.s3.items.length);

  renderResourceList(
    sections.sqs,
    data.sqs.items,
    (queue) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${queue.name}</p>
          <p class="resource-copy">${queue.url}</p>
          <span class="inline-stat">${queue.messages} mensagens, ${queue.inflight} em voo</span>
        </div>
        <div class="item-actions">
          <button class="danger-button" data-delete="sqs" data-url="${queue.url}">Excluir</button>
        </div>
      </article>
    `,
    "Nenhuma fila encontrada.",
    data.sqs.error,
  );
  updateCount("count-sqs", data.sqs.items.length);

  renderResourceList(
    sections.sns,
    data.sns.items,
    (topic) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${topic.name}</p>
          <p class="resource-copy">${topic.arn}</p>
        </div>
        <div class="item-actions">
          <button class="danger-button" data-delete="sns" data-arn="${topic.arn}">Excluir</button>
        </div>
      </article>
    `,
    "Nenhum topico encontrado.",
    data.sns.error,
  );
  updateCount("count-sns", data.sns.items.length);

  renderResourceList(
    sections.dynamodb,
    data.dynamodb.items,
    (table) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${table.name}</p>
          <p class="resource-copy">${table.keys.map((key) => `${key.name}:${key.type} (${key.kind})`).join(", ")}</p>
          <span class="inline-stat">${table.item_count} itens, ${table.status}</span>
        </div>
        <div class="item-actions">
          <button class="danger-button" data-delete="dynamodb" data-name="${table.name}">Excluir</button>
        </div>
      </article>
    `,
    "Nenhuma tabela encontrada.",
    data.dynamodb.error,
  );
  updateCount("count-dynamodb", data.dynamodb.items.length);

  renderResourceList(
    sections.lambda,
    data.lambda.items,
    (fn) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${fn.name}</p>
          <p class="resource-copy">${fn.runtime || "-"} · ${fn.handler || "-"}</p>
          <span class="item-meta">${formatTimestamp(fn.last_modified)}</span>
        </div>
      </article>
    `,
    "Nenhuma function encontrada.",
    data.lambda.error,
  );
  updateCount("count-lambda", data.lambda.items.length);

  renderResourceList(
    sections.iamRoles,
    data.iam_roles.items,
    (role) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${role.name}</p>
          <p class="resource-copy">${role.arn}</p>
        </div>
      </article>
    `,
    "Nenhum role encontrado.",
    data.iam_roles.error,
  );

  renderResourceList(
    sections.iamUsers,
    data.iam_users.items,
    (user) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${user.name}</p>
          <p class="resource-copy">${user.arn}</p>
        </div>
      </article>
    `,
    "Nenhum usuario encontrado.",
    data.iam_users.error,
  );
  updateCount("count-iam", data.iam_roles.items.length + data.iam_users.items.length);

  renderResourceList(
    sections.apigateway,
    data.apigateway.items,
    (api) => `
      <article class="resource-item">
        <div>
          <p class="resource-title">${api.name}</p>
          <p class="resource-copy">${api.id}</p>
          <span class="item-meta">${formatTimestamp(api.created)}</span>
        </div>
      </article>
    `,
    "Nenhuma API encontrada.",
    data.apigateway.error,
  );
  updateCount("count-apigateway", data.apigateway.items.length);
}

async function refreshDashboard() {
  clearFeedback();
  const data = await request("/api/dashboard");
  if (data) renderDashboard(data);
}

async function createResource(kind, payload) {
  const routes = {
    s3: "/api/s3/buckets",
    sqs: "/api/sqs/queues",
    sns: "/api/sns/topics",
    dynamodb: "/api/dynamodb/tables",
  };
  await request(routes[kind], { method: "POST", body: JSON.stringify(payload) });
  setFeedback(`Recurso criado em ${kind.toUpperCase()}.`);
  await refreshDashboard();
}

async function deleteResource(kind, value) {
  const routes = {
    s3: { path: `/api/s3/buckets/${encodeURIComponent(value.name)}`, method: "DELETE" },
    sqs: { path: "/api/sqs/queues", method: "DELETE", body: { url: value.url } },
    sns: { path: "/api/sns/topics", method: "DELETE", body: { arn: value.arn } },
    dynamodb: { path: `/api/dynamodb/tables/${encodeURIComponent(value.name)}`, method: "DELETE" },
  };
  const route = routes[kind];
  await request(route.path, {
    method: route.method,
    body: route.body ? JSON.stringify(route.body) : undefined,
  });
  setFeedback(`Recurso removido de ${kind.toUpperCase()}.`);
  await refreshDashboard();
}

document.getElementById("refresh-dashboard").addEventListener("click", async () => {
  try {
    await refreshDashboard();
  } catch (error) {
    setFeedback(error.message, "error");
  }
});

document.querySelectorAll("form[data-create]").forEach((form) => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const kind = form.dataset.create;
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    try {
      await createResource(kind, payload);
      form.reset();
      if (kind === "dynamodb") {
        form.elements.partition_key.value = "id";
        form.elements.partition_type.value = "S";
      }
    } catch (error) {
      setFeedback(error.message, "error");
    }
  });
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete]");
  if (!button) return;

  const kind = button.dataset.delete;
  const value = {
    name: button.dataset.name,
    url: button.dataset.url,
    arn: button.dataset.arn,
  };

  if (!window.confirm(`Excluir recurso de ${kind.toUpperCase()}?`)) {
    return;
  }

  try {
    await deleteResource(kind, value);
  } catch (error) {
    setFeedback(error.message, "error");
  }
});

window.addEventListener("load", async () => {
  try {
    await refreshDashboard();
  } catch (error) {
    setFeedback(error.message, "error");
  }
});
