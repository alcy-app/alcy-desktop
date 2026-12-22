// Runs inside the page, before the app: answers the Tauri IPC with a fictional
// workspace, so captures need neither the native backend nor any network.
// Everything here is invented; `.example` hosts never resolve.
export function installDemoBackend({ language, theme, appVersion }) {
  const text = (ptBr, en) => (language === 'pt-BR' ? ptBr : en)
  const rootPath = '/home/demo/Alcy/loja-aurora'
  const inherit = { type: 'inherit' }
  const json = (value) => JSON.stringify(value, null, 2)
  const at = Date.UTC(2026, 11, 22, 13, 30)

  let nextRequest = 0
  const request = (name, method, path, body, extra = {}) => ({
    id: `request-${(nextRequest += 1)}`,
    name,
    protocol: 'rest',
    endpoint: `{{baseUrl}}${path}`,
    method,
    body: body ? json(body) : '',
    restBody: body ? { type: 'raw', content: json(body), rawLanguage: 'json' } : { type: 'none' },
    variables: '',
    headers: [{ name: 'Accept', value: 'application/json', enabled: true }],
    authentication: inherit,
    preRequestScript: '',
    postResponseScript: '',
    ...extra,
  })
  const folder = (id, name, requests) => ({ id, name, folders: [], requests, authentication: inherit })

  const collections = [
    {
      id: 'collection-store',
      name: text('Loja Aurora', 'Aurora Store'),
      authentication: { type: 'none' },
      labels: [{ name: text('Produção', 'Production'), color: 'green' }],
      requests: [],
      folders: [
        folder('folder-orders', text('Pedidos', 'Orders'), [
          request(text('Listar pedidos', 'List orders'), 'get', '/orders?status=paid'),
          request(text('Criar pedido', 'Create order'), 'post', '/orders', {
            customerId: 'cus_4821',
            items: [{ sku: 'AUR-1020', quantity: 2 }],
            coupon: 'AURORA10',
          }),
          request(text('Atualizar entrega', 'Update delivery'), 'patch', '/orders/8841/delivery', { status: 'shipped', carrier: 'Aurora Express' }),
          request(text('Cancelar pedido', 'Cancel order'), 'delete', '/orders/8841'),
        ]),
        folder('folder-catalog', text('Catálogo', 'Catalog'), [
          request(text('Buscar produtos', 'Search products'), 'get', '/products?query=lamp'),
          request(text('Detalhes do produto', 'Product details'), 'get', '/products/AUR-1020'),
          request(text('Atualizar estoque', 'Update stock'), 'put', '/products/AUR-1020/stock', { available: 42 }),
        ]),
      ],
    },
    {
      id: 'collection-payments',
      name: text('Pagamentos', 'Payments'),
      authentication: { type: 'none' },
      labels: [{ name: 'Sandbox', color: 'orange' }],
      folders: [],
      requests: [
        request(text('Autorizar cartão', 'Authorize card'), 'post', '/payments', { orderId: 8841, amount: 259.8 }),
        request(text('Consultar pagamento', 'Get payment'), 'get', '/payments/pay_7730'),
        request(text('Estornar pagamento', 'Refund payment'), 'post', '/payments/pay_7730/refund', { reason: 'customer_request' }),
      ],
    },
  ]
  const variables = (host) => [
    { name: 'baseUrl', value: `https://${host}`, sensitive: false },
    { name: 'storeId', value: 'aurora', sensitive: false },
  ]
  const environments = {
    activeEnvironmentId: 'environment-staging',
    environments: [
      { id: 'environment-local', name: 'Local', variables: variables('localhost:3000') },
      { id: 'environment-staging', name: text('Homologação', 'Staging'), variables: variables('staging.aurora.example') },
      { id: 'environment-production', name: text('Produção', 'Production'), variables: variables('api.aurora.example') },
    ],
  }

  const orders = {
    page: 1,
    total: 128,
    orders: [
      { id: 8841, customer: 'Marina Duarte', status: 'paid', total: 259.8, items: 2 },
      { id: 8840, customer: 'Theo Nakamura', status: 'paid', total: 89.9, items: 1 },
      { id: 8837, customer: 'Lia Fontes', status: 'paid', total: 412.35, items: 5 },
    ],
  }
  const headers = [
    { name: 'content-type', value: 'application/json; charset=utf-8' },
    { name: 'cache-control', value: 'no-store' },
  ]
  const response = {
    statusCode: 200,
    durationMs: 184,
    waitingMs: 131,
    sizeBytes: 1843,
    body: { kind: 'inline', body: json(orders) },
    bodyEncoding: 'text',
    headers,
    requestHeaders: [{ name: 'accept', value: 'application/json' }],
    cookies: [],
    connection: { remoteAddress: '192.0.2.10:443', httpVersion: 'HTTP/2', tlsCertificatePresent: true, certificateVerificationDisabled: false },
    finalUrl: null,
    environmentChanges: [],
    scopedChanges: [],
    scriptLogs: [],
    scriptError: null,
    testResults: [],
  }

  const calls = [
    ['GET', '/', 200, 'text/html', 18_400, 0, [4, 12, 34, 18, 1, 86, 22]],
    ['GET', '/assets/app.css', 200, 'text/css', 42_100, 190, [2, 0, 0, 0, 1, 38, 24]],
    ['GET', '/assets/app.js', 200, 'text/javascript', 318_000, 194, [3, 0, 0, 0, 1, 52, 148]],
    ['POST', '/api/session', 201, 'application/json', 640, 420, [1, 8, 30, 16, 2, 164, 4]],
    ['GET', '/api/orders?status=paid', 200, 'application/json', 18_430, 640, [1, 0, 0, 0, 1, 231, 19]],
    ['GET', '/api/products?query=lamp', 200, 'application/json', 26_900, 652, [1, 0, 0, 0, 1, 118, 31]],
    ['GET', '/api/recommendations', 404, 'application/json', 212, 910, [1, 0, 0, 0, 1, 44, 2]],
    ['PUT', '/api/cart/items/AUR-1020', 200, 'application/json', 1_204, 1_020, [1, 0, 0, 0, 2, 97, 3]],
    ['POST', '/api/payments', 502, 'application/json', 148, 1_190, [1, 0, 0, 0, 3, 612, 2]],
  ]
  const harArchive = {
    fileName: 'checkout.har',
    creator: 'Browser',
    omittedEntries: 0,
    entries: calls.map(([method, path, status, mimeType, sizeBytes, startMs, [blocked, dns, connect, ssl, send, wait, receive]]) => ({
      startedDateTime: new Date(at + startMs).toISOString(),
      timeMs: blocked + dns + connect + send + wait + receive,
      method,
      url: `https://aurora.example${path}`,
      httpVersion: 'HTTP/2',
      requestHeaders: [{ name: 'accept', value: '*/*' }],
      requestBody: { text: '', encoding: 'text', mimeType: '', sizeBytes: 0, truncated: false },
      status,
      statusText: '',
      responseHeaders: [{ name: 'content-type', value: mimeType }],
      cookies: [],
      responseBody: { text: '{}', encoding: 'text', mimeType, sizeBytes, truncated: false },
      serverIpAddress: '192.0.2.10',
      timings: { blocked, dns, connect, ssl, send, wait, receive },
      error: null,
    })),
  }

  const workspace = { id: 'workspace-demo', name: text('Loja Aurora', 'Aurora Store'), rootPath }
  const mcpStatus = { enabled: true, port: 7420, running: true, error: null, url: 'http://127.0.0.1:7420/mcp' }
  const answers = {
    list_recent_workspaces: [{ rootPath, name: workspace.name, linked: false }],
    open_workspace: workspace,
    list_collections: collections,
    list_environments: environments,
    load_tab_session: {
      version: 1,
      activeTabId: 'tab-1',
      tabs: collections[0].folders[0].requests.slice(0, 2).map(({ id, name }, index) => ({ id: `tab-${index + 1}`, requestId: id, name, draft: null, fixed: false })),
    },
    list_flows: { flows: [], folders: [] },
    list_history: [],
    list_value_monitors: [],
    list_mock_servers: { servers: [{ id: 'mock-payments', name: text('Pagamentos (mock)', 'Payments (mock)'), port: 4010, running: false, routesCount: 3 }] },
    list_agent_sessions: [],
    list_session_cookies: [],
    list_request_sends: [],
    list_custom_ca_certificates: [],
    get_workspace_file_stamps: [],
    get_local_version_status: [],
    get_workspace_script_trust: 'trusted',
    get_general_settings: { requestTimeoutSeconds: 30, responseSizeLimitMb: 50, historyRetentionDays: 30, saveHistoryResponses: false, k6ImportLimitKb: 512 },
    get_security_settings: { syncSensitiveValues: false, allowBodyFilesOutsideWorkspace: false },
    get_tls_settings: { verifyCertificates: true },
    get_proxy_settings: { mode: 'disabled', pacUrl: null, error: null },
    get_update_settings: { currentVersion: '0.0.0', checkOnStartup: false, includePrereleases: false, source: null },
    get_agent_settings: { providers: [], activeProviderId: null },
    get_git_identity: { system: { name: 'Demo', email: 'demo@aurora.example' }, overrides: { name: null, email: null }, effective: { name: 'Demo', email: 'demo@aurora.example' } },
    get_mcp_server_status: mcpStatus,
    attach_mcp_bridge: mcpStatus,
    activate_usage_events: { available: false, enabled: false },
    get_usage_events_status: { available: false, enabled: false },
    execute_rest_request: response,
    pick_paths: ['/home/demo/checkout.har'],
    read_har_archive: harArchive,
    'plugin:window|is_maximized': false,
  }

  let nextCallback = 0
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback: () => (nextCallback += 1),
    unregisterCallback() {},
    convertFileSrc: (path) => path,
    async invoke(command) {
      return structuredClone(answers[command] ?? null)
    },
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }

  const preferences = {
    'alcy:language': language,
    'alcy:theme': theme,
    'alcy:release-notes:seen-version': appVersion,
    'alcy:panel:console': '380',
    'alcy:panel:console-floating-rect': JSON.stringify({ left: 300, top: 150, width: 640, height: 380 }),
  }
  for (const [key, value] of Object.entries(preferences)) window.localStorage.setItem(key, value)
}
