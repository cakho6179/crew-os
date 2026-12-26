export interface OpenApiEndpointDef {
  method: "get" | "post" | "patch" | "put" | "delete";
  path: string;
  tag: string;
  summary: string;
  statusCodes?: number[];
  publicAccess?: boolean;
  adminOnly?: boolean;
}

export interface OpenApiSpecInput {
  title: string;
  version: string;
  description: string;
  serverUrl: string;
  endpoints: OpenApiEndpointDef[];
}

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string }>;
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http";
        scheme: "bearer";
      };
    };
  };
  paths: Record<string, Record<string, unknown>>;
}

export function buildOpenApiSpec(input: OpenApiSpecInput): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const ep of input.endpoints) {
    const bucket = (paths[ep.path] ??= {});
    const responses: Record<string, { description: string }> = {};
    const codes = ep.statusCodes ?? [200];
    for (const code of codes) {
      const label =
        code === 200
          ? "OK"
          : code === 201
            ? "Created"
            : code === 400
              ? "Bad Request"
              : code === 401
                ? "Unauthorized"
                : code === 403
                  ? "Forbidden"
                  : code === 404
                    ? "Not Found"
                    : code === 409
                      ? "Conflict"
                      : code === 413
                        ? "Payload Too Large"
                        : code === 429
                          ? "Too Many Requests"
                          : code === 503
                            ? "Service Unavailable"
                            : "Response";
      responses[String(code)] = { description: label };
    }
    const op: Record<string, unknown> = {
      tags: [ep.tag],
      summary: ep.adminOnly ? `[Admin] ${ep.summary}` : ep.summary,
      responses,
    };
    if (!ep.publicAccess) {
      op.security = [{ bearerAuth: [] }];
    }
    bucket[ep.method] = op;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: input.title,
      version: input.version,
      description: input.description,
    },
    servers: [{ url: input.serverUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
        },
      },
    },
    paths,
  };
}

export function renderApiDocsHtml(spec: OpenApiDocument): string {
  const safeJson = JSON.stringify(spec).replace(/<\//g, "<\\/");
  const safeTitle = spec.info.title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — API Docs</title>
  <style>
    :root { color-scheme: light; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; }
    body { margin: 0; background: #f4f5f7; color: #16181d; }
    header { background: #16181d; color: #f8fafc; padding: 24px 32px; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
    header h1 { margin: 0; font-size: 22px; }
    header p { margin: 4px 0 0; color: #cbd5e1; font-size: 13px; }
    header a { color: #93c5fd; font-size: 13px; text-decoration: none; border: 1px solid #334155; padding: 6px 12px; border-radius: 6px; }
    main { max-width: 1080px; margin: 24px auto; padding: 0 20px 48px; }
    .meta { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
    .chip { background: #ffffff; border: 1px solid #d7dbe2; border-radius: 999px; padding: 4px 12px; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .controls { display: flex; gap: 10px; margin-bottom: 18px; flex-wrap: wrap; }
    .controls input, .controls select { padding: 8px 12px; border: 1px solid #c7cdd8; border-radius: 6px; font-size: 14px; background: #fff; }
    .controls input { flex: 1; min-width: 240px; }
    .group { margin-bottom: 24px; background: #fff; border: 1px solid #d7dbe2; border-radius: 10px; overflow: hidden; }
    .group h2 { margin: 0; padding: 12px 16px; background: #f8fafc; border-bottom: 1px solid #d7dbe2; font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; }
    .row { display: grid; grid-template-columns: 78px minmax(220px, 1fr) 1.3fr auto; gap: 12px; padding: 12px 16px; border-bottom: 1px solid #eef1f5; align-items: center; }
    .row:last-child { border-bottom: 0; }
    .method { display: inline-block; text-align: center; padding: 3px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; }
    .m-get { background: #dbeafe; color: #1d4ed8; }
    .m-post { background: #dcfce7; color: #15803d; }
    .m-patch { background: #fef3c7; color: #b45309; }
    .m-put { background: #e0e7ff; color: #4338ca; }
    .m-delete { background: #fee2e2; color: #b91c1c; }
    .path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; word-break: break-all; }
    .summary { font-size: 13px; color: #334155; }
    .codes { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #64748b; white-space: nowrap; }
    @media (max-width: 720px) { .row { grid-template-columns: 72px 1fr; } .codes { grid-column: 1 / -1; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 id="api-title">${safeTitle}</h1>
      <p id="api-desc"></p>
    </div>
    <a href="/api/openapi.json" target="_blank" rel="noreferrer">Raw OpenAPI 3.1 JSON</a>
  </header>
  <main>
    <div class="meta" id="api-meta"></div>
    <div class="controls">
      <input id="filter-input" type="search" placeholder="Filter by path, tag, or summary..." aria-label="Filter endpoints" />
      <select id="method-select" aria-label="Filter by HTTP method">
        <option value="all">All Methods</option>
        <option value="get">GET</option>
        <option value="post">POST</option>
        <option value="patch">PATCH</option>
        <option value="put">PUT</option>
        <option value="delete">DELETE</option>
      </select>
    </div>
    <div id="endpoint-groups"></div>
  </main>
  <script type="application/json" id="openapi-data">${safeJson}</script>
  <script>
    (function () {
      var dataEl = document.getElementById("openapi-data");
      var spec = JSON.parse(dataEl.textContent || "{}");
      document.getElementById("api-title").textContent = spec.info.title + " v" + spec.info.version;
      document.getElementById("api-desc").textContent = spec.info.description;

      var items = [];
      var paths = spec.paths || {};
      Object.keys(paths).forEach(function (path) {
        var methods = paths[path];
        Object.keys(methods).forEach(function (method) {
          var op = methods[method];
          items.push({
            method: method,
            path: path,
            tag: (op.tags && op.tags[0]) || "General",
            summary: op.summary || "",
            codes: Object.keys(op.responses || {}).join(", ")
          });
        });
      });

      var meta = document.getElementById("api-meta");
      [
        "OpenAPI " + spec.openapi,
        items.length + " endpoints",
        "Server: " + (spec.servers && spec.servers[0] ? spec.servers[0].url : ""),
        "Auth: Bearer Token (optional open mode)"
      ].forEach(function (label) {
        var span = document.createElement("span");
        span.className = "chip";
        span.textContent = label;
        meta.appendChild(span);
      });

      var groupsEl = document.getElementById("endpoint-groups");
      var filterInput = document.getElementById("filter-input");
      var methodSelect = document.getElementById("method-select");

      function render() {
        while (groupsEl.firstChild) {
          groupsEl.removeChild(groupsEl.firstChild);
        }
        var q = (filterInput.value || "").trim().toLowerCase();
        var m = methodSelect.value;
        var grouped = {};
        items.forEach(function (ep) {
          if (m !== "all" && ep.method !== m) return;
          if (q && (ep.path + " " + ep.tag + " " + ep.summary).toLowerCase().indexOf(q) === -1) return;
          if (!grouped[ep.tag]) grouped[ep.tag] = [];
          grouped[ep.tag].push(ep);
        });

        var tags = Object.keys(grouped).sort();
        if (tags.length === 0) {
          var empty = document.createElement("p");
          empty.textContent = "No matching endpoints.";
          groupsEl.appendChild(empty);
          return;
        }
        tags.forEach(function (tag) {
          var section = document.createElement("section");
          section.className = "group";
          var h2 = document.createElement("h2");
          h2.textContent = tag + " (" + grouped[tag].length + ")";
          section.appendChild(h2);

          grouped[tag].forEach(function (ep) {
            var row = document.createElement("div");
            row.className = "row";

            var badge = document.createElement("span");
            badge.className = "method m-" + ep.method;
            badge.textContent = ep.method.toUpperCase();

            var pathEl = document.createElement("code");
            pathEl.className = "path";
            pathEl.textContent = ep.path;

            var summaryEl = document.createElement("span");
            summaryEl.className = "summary";
            summaryEl.textContent = ep.summary;

            var codesEl = document.createElement("span");
            codesEl.className = "codes";
            codesEl.textContent = ep.codes;

            row.appendChild(badge);
            row.appendChild(pathEl);
            row.appendChild(summaryEl);
            row.appendChild(codesEl);
            section.appendChild(row);
          });
          groupsEl.appendChild(section);
        });
      }

      filterInput.addEventListener("input", render);
      methodSelect.addEventListener("change", render);
      render();
    })();
  </script>
</body>
</html>`;
}
