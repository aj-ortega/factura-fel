import './style.css'
import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'

type Item = {
  cantidad: number; descripcion: string; precio: number; tipo: 'B' | 'S'; descuento: number
  origen: 'orden' | 'whatsapp'; fecha_agregado: string
}
type Payload = {
  nit_receptor: string; nombre_receptor: string; direccion_receptor: string
  municipio_receptor: string; departamento_receptor: string; items: Item[]
}
type Invoice = {
  id: string; status: string; payload: Payload; created_at: string; updated_at: string
  expires_at: string; authorization?: string; serie?: string; numero?: string
  certified_at?: string; last_error?: string
}
type Settings = {
  nit_emisor: string; establecimiento: number; sandbox: boolean; credentials_configured: boolean
}
type CatalogItem = { id: number; descripcion: string; precio: number; updated_at: string }
type Recipient = { nit: string; nombre: string; direccion: string; municipio: string }

const app = document.querySelector<HTMLDivElement>('#app')!
let invoices: Invoice[] = []
let catalogItems: CatalogItem[] = []
let recipients: Recipient[] = []
let settings: Settings = { nit_emisor: '', establecimiento: 1, sandbox: false, credentials_configured: false }
let activeView = 'dashboard'
let filter = 'all'
let search = ''
let editing: { id?: string; payload: Payload } | null = null

const icons: Record<string, string> = {
  home: '<path d="M3 10.8 12 3l9 7.8"/><path d="M5 9.5V21h14V9.5M9 21v-7h6v7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 13h6M9 17h6"/>',
  archive: '<path d="M3 6h18M5 6v14h14V6M4 2h16v4M9 11h6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  alert: '<path d="M12 3 2 21h20L12 3z"/><path d="M12 9v5M12 18h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  box: '<path d="m21 8-9-5-9 5 9 5 9-5z"/><path d="m3 8 9 5 9-5v8l-9 5-9-5V8z"/><path d="M12 13v8"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
  receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
}
const icon = (name: string, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]!))
const money = (n: number) => new Intl.NumberFormat('es-GT', { style: 'currency', currency: 'GTQ' }).format(n)
const date = (s?: string) => s ? new Intl.DateTimeFormat('es-GT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s)) : '—'
const total = (p: Payload) => p.items.reduce((sum, i) => sum + Math.max(0, i.cantidad * i.precio - i.descuento), 0)
const daysLeft = (s: string) => Math.max(0, Math.ceil((new Date(s).getTime() - Date.now()) / 86400000))
const today = () => new Date().toLocaleDateString('en-CA')
const statusMeta: Record<string, [string, string]> = {
  draft: ['Borrador', 'amber'], archived: ['Archivado', 'gray'], sending: ['Enviando', 'blue'],
  issued: ['Emitida', 'green'], cancelled: ['Anulada', 'red'], uncertain: ['Revisar en SAT', 'red'],
}

function emptyPayload(): Payload {
  return {
    nit_receptor: 'CF', nombre_receptor: 'CONSUMIDOR FINAL', direccion_receptor: 'Ciudad de Guatemala',
    municipio_receptor: 'GUATEMALA', departamento_receptor: 'GUATEMALA',
    items: [{ cantidad: 1, descripcion: '', precio: 0, tipo: 'S', descuento: 0, origen: 'orden', fecha_agregado: today() }],
  }
}

async function load() {
  try {
    ;[settings, invoices, catalogItems, recipients] = await Promise.all([
      invoke<Settings>('get_settings'), invoke<Invoice[]>('list_invoices'),
      invoke<CatalogItem[]>('list_catalog_items'), invoke<Recipient[]>('list_recipients'),
    ])
    render()
    if (!settings.credentials_configured || !settings.nit_emisor) openSettings(true)
  } catch (error) { toast(String(error), 'error') }
}

function shell(content: string) {
  app.innerHTML = `
    <aside class="sidebar">
      <div class="brand"><div class="brand-mark">F</div><div><strong>FacturaFEL</strong><span>Facturación electrónica</span></div></div>
      <nav>
        <button data-view="dashboard" class="${activeView === 'dashboard' ? 'active' : ''}">${icon('home')}<span>Resumen</span></button>
        <button data-view="new" class="${activeView === 'new' ? 'active' : ''}">${icon('plus')}<span>Nueva factura</span></button>
        <button data-view="invoices" class="${activeView === 'invoices' ? 'active' : ''}">${icon('file')}<span>Facturas</span><b>${invoices.filter(i => i.status === 'issued').length || ''}</b></button>
        <button data-view="drafts" class="${activeView === 'drafts' ? 'active' : ''}">${icon('archive')}<span>Borradores</span><b>${invoices.filter(i => ['draft', 'archived'].includes(i.status)).length || ''}</b></button>
        <button data-view="catalog" class="${activeView === 'catalog' ? 'active' : ''}">${icon('box')}<span>Listado de objetos</span><b>${catalogItems.length || ''}</b></button>
      </nav>
      <div class="sidebar-bottom">
        <div class="connection"><i class="${settings.credentials_configured ? 'online' : ''}"></i><div><strong>${settings.sandbox ? 'Modo sandbox' : 'FelCore conectado'}</strong><span>${settings.nit_emisor ? `NIT ${esc(settings.nit_emisor)}` : 'Sin configurar'}</span></div></div>
        <button class="settings-btn" id="open-settings">${icon('settings')}Configuración</button>
      </div>
    </aside>
    <main>${content}</main>
    <div id="modal-root"></div><div id="toast-root"></div>`

  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => btn.onclick = () => {
    const view = btn.dataset.view!
    if (view === 'new') { editing = { payload: emptyPayload() }; activeView = 'new' }
    else { editing = null; activeView = view }
    render()
  })
  document.querySelector<HTMLButtonElement>('#open-settings')!.onclick = () => openSettings(false)
}

function pageHeader(kicker: string, title: string, subtitle: string, action = '') {
  return `<header class="topbar"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${subtitle}</p></div>${action}</header>`
}

function render() {
  if (activeView === 'new' && editing) return renderEditor()
  if (['invoices', 'drafts'].includes(activeView)) return renderList()
  if (activeView === 'catalog') return renderCatalog()
  renderDashboard()
}

function renderDashboard() {
  const drafts = invoices.filter(i => i.status === 'draft')
  const issued = invoices.filter(i => i.status === 'issued')
  const month = new Date().getMonth()
  const monthIssued = issued.filter(i => new Date(i.certified_at || i.updated_at).getMonth() === month)
  const expiring = drafts.filter(i => daysLeft(i.expires_at) <= 7)
  shell(`
    ${pageHeader('Panel de control', 'Buenos días', 'Este es el estado de tu facturación local.', `<button class="btn primary" id="quick-new">${icon('plus')} Nueva factura</button>`)}
    <section class="content">
      ${settings.sandbox ? `<div class="sandbox-banner">${icon('alert')}<div><strong>Estás trabajando en sandbox</strong><span>Los documentos emitidos no tienen validez fiscal.</span></div></div>` : ''}
      <div class="stat-grid">
        <article class="stat"><div class="stat-icon amber">${icon('archive')}</div><div><span>Borradores activos</span><strong>${drafts.length}</strong><small>${expiring.length ? `${expiring.length} vence pronto` : 'Sin vencimientos próximos'}</small></div></article>
        <article class="stat"><div class="stat-icon green">${icon('file')}</div><div><span>Emitidas este mes</span><strong>${monthIssued.length}</strong><small>${money(monthIssued.reduce((s, i) => s + total(i.payload), 0))} facturado</small></div></article>
        <article class="stat"><div class="stat-icon blue">${icon('home')}</div><div><span>Total documentos</span><strong>${invoices.length}</strong><small>Guardados en este equipo</small></div></article>
      </div>
      <div class="section-head"><div><h2>Actividad reciente</h2><p>Tus últimos documentos y borradores</p></div><button class="link-btn" id="see-all">Ver todos ${icon('chevron')}</button></div>
      ${invoiceTable(invoices.slice(0, 6))}
      <div class="notice"><div class="notice-icon">${icon('archive')}</div><div><strong>Tus borradores están seguros</strong><p>Se guardan únicamente en este equipo. Después de 30 días se archivan, pero nunca se eliminan automáticamente.</p></div></div>
    </section>`)
  document.querySelector<HTMLButtonElement>('#quick-new')!.onclick = newInvoice
  document.querySelector<HTMLButtonElement>('#see-all')!.onclick = () => { activeView = 'invoices'; render() }
  bindRows()
}

function invoiceTable(rows: Invoice[]) {
  if (!rows.length) return `<div class="empty"><div>${icon('file')}</div><h3>Todavía no hay facturas</h3><p>Crea un borrador para comenzar.</p><button class="btn primary" id="empty-new">Crear factura</button></div>`
  return `<div class="table-card"><table><thead><tr><th>Documento</th><th>Cliente</th><th>Fecha</th><th>Estado</th><th class="right">Total</th><th></th></tr></thead>
    <tbody>${rows.map(i => {
      const [label, color] = statusMeta[i.status] || [i.status, 'gray']
      const doc = i.authorization ? `${esc(i.serie)}-${esc(i.numero)}` : `BOR-${i.id.slice(0, 6).toUpperCase()}`
      return `<tr data-id="${i.id}"><td><strong>${doc}</strong><span>${i.authorization ? 'Factura FEL' : `Vence en ${daysLeft(i.expires_at)} días`}</span></td>
        <td><strong>${esc(i.payload.nombre_receptor || 'Sin nombre')}</strong><span>${esc(i.payload.nit_receptor)}</span></td>
        <td>${date(i.updated_at)}</td><td><span class="badge ${color}"><i></i>${label}</span></td>
        <td class="right amount">${money(total(i.payload))}</td><td><button class="icon-btn row-more">${icon('chevron')}</button></td></tr>`
    }).join('')}</tbody></table></div>`
}

function bindRows() {
  document.querySelector<HTMLButtonElement>('#empty-new')?.addEventListener('click', newInvoice)
  document.querySelectorAll<HTMLTableRowElement>('tr[data-id]').forEach(row => row.onclick = () => openInvoice(row.dataset.id!))
}

function renderList() {
  const isDrafts = activeView === 'drafts'
  let rows = invoices.filter(i => isDrafts ? ['draft', 'archived'].includes(i.status) : true)
  if (filter !== 'all') rows = rows.filter(i => i.status === filter)
  if (search) rows = rows.filter(i => JSON.stringify(i).toLowerCase().includes(search.toLowerCase()))
  shell(`
    ${pageHeader(isDrafts ? 'Trabajo pendiente' : 'Documentos', isDrafts ? 'Borradores' : 'Facturas', isDrafts ? 'Prepara hoy y emite cuando estés listo.' : 'Consulta todos tus documentos locales.', `<button class="btn primary" id="list-new">${icon('plus')} Nueva factura</button>`)}
    <section class="content">
      <div class="toolbar"><div class="search">${icon('search')}<input id="search" placeholder="Buscar por cliente, NIT o número..." value="${esc(search)}"></div>
        <div class="filters">
          <button data-filter="all" class="${filter === 'all' ? 'active' : ''}">Todos</button>
          <button data-filter="draft" class="${filter === 'draft' ? 'active' : ''}">Borradores</button>
          <button data-filter="issued" class="${filter === 'issued' ? 'active' : ''}">Emitidas</button>
          <button data-filter="cancelled" class="${filter === 'cancelled' ? 'active' : ''}">Anuladas</button>
        </div></div>
      <div class="list-summary"><strong>${rows.length} documento${rows.length === 1 ? '' : 's'}</strong><span>${money(rows.reduce((s, i) => s + total(i.payload), 0))} en total</span></div>
      ${invoiceTable(rows)}
    </section>`)
  document.querySelector<HTMLButtonElement>('#list-new')!.onclick = newInvoice
  document.querySelector<HTMLInputElement>('#search')!.oninput = e => { search = (e.target as HTMLInputElement).value; renderList() }
  document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach(b => b.onclick = () => { filter = b.dataset.filter!; renderList() })
  bindRows()
}

function newInvoice() { editing = { payload: emptyPayload() }; activeView = 'new'; render() }

function renderCatalog() {
  shell(`
    ${pageHeader('Catálogo local', 'Listado de objetos', 'Guarda descripciones y precios que utilizas con frecuencia.',
      `<button class="btn primary" id="new-catalog-item">${icon('plus')} Agregar objeto</button>`)}
    <section class="content">
      <div class="catalog-help">${icon('box')}<div><strong>Factura más rápido</strong><span>Al escribir una descripción en una factura aparecerán sugerencias de este listado. Puedes elegir una y seguir agregando texto.</span></div></div>
      ${catalogItems.length ? `<div class="table-card"><table><thead><tr><th>Descripción</th><th class="right">Precio</th><th class="catalog-actions">Acciones</th></tr></thead>
        <tbody>${catalogItems.map(item => `<tr class="catalog-row" data-catalog-id="${item.id}">
          <td><strong>${esc(item.descripcion)}</strong></td><td class="right amount">${money(item.precio)}</td>
          <td class="catalog-actions"><button class="icon-btn edit-catalog" title="Editar">${icon('edit')}</button><button class="icon-btn delete-catalog" title="Eliminar">${icon('trash')}</button></td>
        </tr>`).join('')}</tbody></table></div>` :
        `<div class="empty"><div>${icon('box')}</div><h3>Tu listado está vacío</h3><p>Agrega los objetos que facturas repetidamente.</p><button class="btn primary" id="empty-catalog">Agregar el primero</button></div>`}
    </section>`)
  document.querySelector<HTMLButtonElement>('#new-catalog-item')!.onclick = () => openCatalogForm()
  document.querySelector<HTMLButtonElement>('#empty-catalog')?.addEventListener('click', () => openCatalogForm())
  document.querySelectorAll<HTMLTableRowElement>('[data-catalog-id]').forEach(row => {
    const item = catalogItems.find(i => i.id === Number(row.dataset.catalogId))!
    row.querySelector<HTMLButtonElement>('.edit-catalog')!.onclick = event => { event.stopPropagation(); openCatalogForm(item) }
    row.querySelector<HTMLButtonElement>('.delete-catalog')!.onclick = event => { event.stopPropagation(); confirmDeleteCatalog(item) }
    row.onclick = () => openCatalogForm(item)
  })
}

function openCatalogForm(item?: CatalogItem) {
  openModal(`<div class="settings-modal-head"><div><span class="eyebrow">Objeto frecuente</span><h2>${item ? 'Editar objeto' : 'Agregar objeto'}</h2><p>La descripción y el precio aparecerán como sugerencia al facturar.</p></div><button class="icon-btn" data-close>${icon('close')}</button></div>
    <div class="settings-form">
      <label class="full">Descripción<input id="catalog-description" maxlength="255" value="${esc(item?.descripcion || '')}" placeholder="Ej. Listones en V, amarillo con rojo"></label>
      <label>Precio en quetzales<input id="catalog-price" type="number" min="0" step="0.01" value="${item?.precio ?? ''}" placeholder="4.50"></label>
    </div>
    <div class="modal-actions"><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="save-catalog">Guardar objeto</button></div>`, 'wide')
  document.querySelector<HTMLButtonElement>('#save-catalog')!.onclick = async () => {
    const input = { id: item?.id || null, descripcion: value('catalog-description'), precio: Number(value('catalog-price')) }
    if (!input.descripcion.trim() || !Number.isFinite(input.precio) || input.precio < 0) return toast('Ingresa una descripción y un precio válido.', 'error')
    setBusy('save-catalog', true, 'Guardando...')
    try {
      await invoke('save_catalog_item', { input })
      catalogItems = await invoke('list_catalog_items'); closeModal(); renderCatalog()
      toast(item ? 'Objeto actualizado.' : 'Objeto agregado.', 'success')
    } catch (error) { toast(message(error), 'error'); setBusy('save-catalog', false, 'Guardar objeto') }
  }
}

function confirmDeleteCatalog(item: CatalogItem) {
  openModal(`<div class="confirm-icon danger">${icon('trash')}</div><h2>Eliminar objeto</h2><p>Se eliminará “${esc(item.descripcion)}” del autocompletado.</p>
    <div class="modal-actions"><button class="btn secondary" data-close>Conservar</button><button class="btn danger" id="delete-catalog-confirm">Eliminar</button></div>`)
  document.querySelector<HTMLButtonElement>('#delete-catalog-confirm')!.onclick = async () => {
    try {
      await invoke('delete_catalog_item', { id: item.id }); catalogItems = await invoke('list_catalog_items')
      closeModal(); renderCatalog(); toast('Objeto eliminado.', 'success')
    } catch (error) { toast(message(error), 'error') }
  }
}

function renderEditor() {
  const p = editing!.payload
  shell(`
    ${pageHeader(editing!.id ? 'Editar borrador' : 'Nuevo documento', editing!.id ? 'Editar factura' : 'Nueva factura', 'Los datos se enviarán a SAT únicamente cuando confirmes la emisión.',
      `${editing!.id ? `<button class="btn secondary" id="delete-draft">${icon('trash')} Eliminar</button>` : ''}<button class="btn secondary" id="cancel-edit">Cancelar</button><button class="btn secondary" id="save-draft">${icon('archive')} Guardar borrador</button>`)}
    <section class="content editor">
      <div class="editor-grid">
        <div class="form-stack">
          <article class="form-card"><div class="card-title"><span>01</span><div><h2>Datos del receptor</h2><p>Identificación y dirección de tu cliente</p></div></div>
            <div class="form-grid">
              <label>NIT del receptor<div class="autocomplete-wrap receptor-autocomplete"><div class="input-action"><input id="nit" autocomplete="off" value="${esc(p.nit_receptor)}" maxlength="20"><button id="lookup" type="button">Validar</button></div><div class="autocomplete-menu" id="nit-suggestions"></div></div><small>Escribe cualquier NIT, usa CF o elige uno guardado</small></label>
              <label>Nombre o razón social<input id="name" value="${esc(p.nombre_receptor)}" maxlength="200"></label>
              <label class="full">Dirección<input id="address" value="${esc(p.direccion_receptor)}" maxlength="255"></label>
              <label>Municipio<input id="city" value="${esc(p.municipio_receptor)}"></label>
            </div>
          </article>
          <article class="form-card"><div class="card-title"><span>02</span><div><h2>Detalle de la factura</h2><p>Agrega bienes o servicios</p></div></div>
            <div id="items">${p.items.map((item, index) => itemRow(item, index)).join('')}</div>
            <button class="add-line" id="add-item">${icon('plus')} Agregar línea</button>
          </article>
        </div>
        <aside class="summary-card">
          <div class="summary-head"><h2>Resumen</h2><span>GTQ</span></div>
          <div class="summary-layout">
            <div class="summary-client"><small>Facturar a</small><strong id="summary-name">${esc(p.nombre_receptor || 'Sin especificar')}</strong><span id="summary-nit">NIT ${esc(p.nit_receptor || '—')}</span></div>
            <div class="summary-lines"><div><span>Subtotal</span><strong id="subtotal">${money(total(p))}</strong></div><div><span>IVA incluido</span><strong id="tax">${money(total(p) - total(p) / 1.12)}</strong></div></div>
            <div class="grand-total"><span>Total</span><strong id="grand-total">${money(total(p))}</strong></div>
          </div>
          <div class="summary-actions">
            <div class="secure-note"><span>✓</span><p><strong>Emisión segura</strong>Se solicitará confirmación antes de enviar a FelCore.</p></div>
            <button class="btn primary emit-btn" id="emit">Emitir factura FEL</button>
          </div>
        </aside>
      </div>
    </section>`)
  bindEditor()
}

function itemRow(item: Item, index: number) {
  return `<div class="item-row" data-index="${index}">
    <label class="item-description-label"><span>Descripción del objeto o servicio</span>
      <div class="autocomplete-wrap item-autocomplete"><input data-field="descripcion" autocomplete="off" placeholder="Ej. Listones en V, amarillo con rojo..." value="${esc(item.descripcion)}"><div class="autocomplete-menu item-suggestions"></div></div>
    </label>
    <div class="item-meta">
      <label><span>Origen</span><input data-field="origen" type="hidden" value="${item.origen === 'whatsapp' ? 'whatsapp' : 'orden'}"><button type="button" class="source-toggle ${item.origen === 'whatsapp' ? 'whatsapp' : 'orden'}" title="${item.origen === 'whatsapp' ? 'WhatsApp' : 'Orden'}" aria-label="${item.origen === 'whatsapp' ? 'WhatsApp' : 'Orden'}">${icon(item.origen === 'whatsapp' ? 'phone' : 'receipt')}</button></label>
      <label><span>Fecha en que se agregó</span><input data-field="fecha_agregado" type="date" value="${esc(item.fecha_agregado || today())}"></label>
    </div>
    <div class="item-controls">
      <label><span>Tipo</span><select data-field="tipo"><option value="S" ${item.tipo === 'S' ? 'selected' : ''}>Servicio</option><option value="B" ${item.tipo === 'B' ? 'selected' : ''}>Bien</option></select></label>
      <label><span>Cantidad</span><input data-field="cantidad" type="number" min=".01" step=".01" value="${item.cantidad}"></label>
      <label><span>Precio</span><div class="money-input"><span>Q</span><input data-field="precio" type="number" min="0" step=".01" value="${item.precio}"></div></label>
      <label><span>Descuento</span><div class="money-input"><span>Q</span><input data-field="descuento" type="number" min="0" step=".01" value="${item.descuento}"></div></label>
      <button class="icon-btn delete-item" title="Eliminar">${icon('trash')}<span>Eliminar</span></button>
    </div>
  </div>`
}

function readEditor() {
  const p = editing!.payload
  p.nit_receptor = value('nit').trim().toUpperCase()
  p.nombre_receptor = value('name').trim()
  p.direccion_receptor = value('address').trim()
  p.municipio_receptor = value('city').trim() || 'GUATEMALA'
  document.querySelectorAll<HTMLElement>('.item-row').forEach((row, index) => {
    const get = (f: string) => row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-field="${f}"]`)!.value
    p.items[index] = {
      descripcion: get('descripcion').trim(), tipo: get('tipo') as 'B' | 'S',
      cantidad: Number(get('cantidad')), precio: Number(get('precio')), descuento: Number(get('descuento')),
      origen: get('origen') as 'orden' | 'whatsapp', fecha_agregado: get('fecha_agregado') || today(),
    }
  })
}
const value = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!.value

function bindEditor() {
  document.querySelector<HTMLButtonElement>('#cancel-edit')!.onclick = () => { editing = null; activeView = 'drafts'; render() }
  document.querySelector<HTMLButtonElement>('#delete-draft')?.addEventListener('click', deleteCurrentDraft)
  document.querySelector<HTMLButtonElement>('#add-item')!.onclick = () => {
    readEditor()
    editing!.payload.items.push({ cantidad: 1, descripcion: '', precio: 0, tipo: 'S', descuento: 0, origen: 'orden', fecha_agregado: today() })
    renderEditor()
  }
  document.querySelectorAll<HTMLButtonElement>('.delete-item').forEach((b, idx) => b.onclick = () => {
    readEditor(); if (editing!.payload.items.length === 1) return toast('La factura necesita al menos una línea.', 'error')
    editing!.payload.items.splice(idx, 1); renderEditor()
  })
  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('.item-row input,.item-row select,#nit,#name').forEach(el => el.oninput = updateSummary)
  bindRecipientAutocomplete()
  bindItemAutocomplete()
  bindSourceSelects()
  document.querySelector<HTMLButtonElement>('#lookup')!.onclick = lookup
  document.querySelector<HTMLButtonElement>('#save-draft')!.onclick = () => saveDraft(false)
  document.querySelector<HTMLButtonElement>('#emit')!.onclick = beginIssue
}

function bindSourceSelects() {
  document.querySelectorAll<HTMLButtonElement>('.source-toggle').forEach(button => {
    button.onclick = () => {
      const row = button.closest<HTMLElement>('.item-row')!
      const input = row.querySelector<HTMLInputElement>('[data-field="origen"]')!
      input.value = input.value === 'orden' ? 'whatsapp' : 'orden'
      const isWhatsApp = input.value === 'whatsapp'
      button.classList.toggle('orden', !isWhatsApp)
      button.classList.toggle('whatsapp', isWhatsApp)
      button.title = isWhatsApp ? 'WhatsApp' : 'Orden'
      button.ariaLabel = button.title
      button.innerHTML = icon(isWhatsApp ? 'phone' : 'receipt')
      updateSummary()
    }
  })
}

function bindRecipientAutocomplete() {
  const input = document.querySelector<HTMLInputElement>('#nit')!
  const menu = document.querySelector<HTMLDivElement>('#nit-suggestions')!
  const show = () => {
    const query = input.value.trim().toLowerCase()
    const matches = recipients.filter(recipient =>
      !query || recipient.nit.toLowerCase().includes(query) || recipient.nombre.toLowerCase().includes(query)
    ).slice(0, 7)
    menu.innerHTML = matches.map(recipient => `<button type="button" data-recipient-nit="${esc(recipient.nit)}"><strong>${esc(recipient.nit)}</strong><span>${esc(recipient.nombre)}</span></button>`).join('')
    menu.classList.toggle('visible', matches.length > 0)
    menu.querySelectorAll<HTMLButtonElement>('[data-recipient-nit]').forEach(button => {
      button.onmousedown = event => {
        event.preventDefault()
        const recipient = recipients.find(item => item.nit === button.dataset.recipientNit)
        if (!recipient) return
        input.value = recipient.nit
        document.querySelector<HTMLInputElement>('#name')!.value = recipient.nombre
        document.querySelector<HTMLInputElement>('#address')!.value = recipient.direccion
        document.querySelector<HTMLInputElement>('#city')!.value = recipient.municipio
        menu.classList.remove('visible')
        updateSummary()
      }
    })
  }
  input.addEventListener('focus', show)
  input.addEventListener('input', show)
  input.addEventListener('blur', () => setTimeout(() => menu.classList.remove('visible'), 120))
}

function bindItemAutocomplete() {
  document.querySelectorAll<HTMLElement>('.item-row').forEach(row => {
    const input = row.querySelector<HTMLInputElement>('[data-field="descripcion"]')!
    const price = row.querySelector<HTMLInputElement>('[data-field="precio"]')!
    const menu = row.querySelector<HTMLDivElement>('.item-suggestions')!
    const show = () => {
      const query = input.value.trim().toLowerCase()
      if (!query) {
        menu.classList.remove('visible')
        return
      }
      const matches = catalogItems.filter(item => item.descripcion.toLowerCase().includes(query)).slice(0, 7)
      menu.innerHTML = matches.map(item => `<button type="button" data-catalog-suggestion="${item.id}"><span>${esc(item.descripcion)}</span><strong>${money(item.precio)}</strong></button>`).join('')
      menu.classList.toggle('visible', matches.length > 0)
      menu.querySelectorAll<HTMLButtonElement>('[data-catalog-suggestion]').forEach(button => {
        button.onmousedown = event => {
          event.preventDefault()
          const item = catalogItems.find(entry => entry.id === Number(button.dataset.catalogSuggestion))
          if (!item) return
          input.value = item.descripcion
          price.value = item.precio.toString()
          menu.classList.remove('visible')
          updateSummary()
          input.focus()
          input.setSelectionRange(input.value.length, input.value.length)
        }
      })
    }
    input.addEventListener('focus', show)
    input.addEventListener('input', show)
    input.addEventListener('blur', () => setTimeout(() => menu.classList.remove('visible'), 120))
  })
}

function updateSummary() {
  readEditor()
  const t = total(editing!.payload)
  document.querySelector('#summary-name')!.textContent = editing!.payload.nombre_receptor || 'Sin especificar'
  document.querySelector('#summary-nit')!.textContent = `NIT ${editing!.payload.nit_receptor || '—'}`
  document.querySelector('#subtotal')!.textContent = money(t)
  document.querySelector('#tax')!.textContent = money(t - t / 1.12)
  document.querySelector('#grand-total')!.textContent = money(t)
}

function validatePayload(p: Payload) {
  if (!p.nit_receptor || !p.nombre_receptor || !p.direccion_receptor) throw new Error('Completa los datos obligatorios del receptor.')
  if (!p.items.length || p.items.some(i => !i.descripcion || i.cantidad <= 0 || i.precio < 0 || i.descuento < 0)) throw new Error('Revisa la descripción, cantidad y precio de cada línea.')
  if (p.nit_receptor === 'CF' && total(p) >= 2500) throw new Error('FelCore no permite consumidor final en facturas de Q2,500 o más.')
}

async function lookup() {
  const nit = value('nit').trim()
  if (!nit) return toast('Ingresa un NIT.', 'error')
  setBusy('lookup', true, 'Validando...')
  try {
    const name = await invoke<string>('lookup_receiver', { nitReceptor: nit })
    document.querySelector<HTMLInputElement>('#name')!.value = name
    updateSummary(); toast('Receptor validado con SAT.', 'success')
  } catch (error) { toast(String(error), 'error') }
  finally { setBusy('lookup', false, 'Validar') }
}

async function saveDraft(silent: boolean) {
  try {
    readEditor()
    if (silent) validatePayload(editing!.payload)
    const id = await invoke<string>('save_draft', { input: { id: editing!.id || null, payload: editing!.payload } })
    editing!.id = id
    ;[invoices, recipients] = await Promise.all([
      invoke<Invoice[]>('list_invoices'), invoke<Recipient[]>('list_recipients'),
    ])
    if (!silent) { toast('Borrador guardado.', 'success'); activeView = 'drafts'; editing = null; render() }
    return id
  } catch (error) { toast(message(error), 'error'); return null }
}

function deleteCurrentDraft() {
  openModal(`<div class="confirm-icon danger">${icon('trash')}</div><h2>Eliminar borrador</h2><p>Esta acción elimina el borrador de este equipo y no se puede deshacer.</p>
    <div class="modal-actions"><button class="btn secondary" data-close>Conservar</button><button class="btn danger" id="confirm-delete">Eliminar</button></div>`)
  document.querySelector<HTMLButtonElement>('#confirm-delete')!.onclick = async () => {
    try {
      await invoke('delete_draft', { id: editing!.id }); invoices = await invoke('list_invoices')
      editing = null; activeView = 'drafts'; closeModal(); render(); toast('Borrador eliminado.', 'success')
    } catch (error) { toast(message(error), 'error') }
  }
}

async function beginIssue() {
  readEditor()
  try { validatePayload(editing!.payload) } catch (e) { return toast(message(e), 'error') }
  const id = await saveDraft(true)
  if (!id) return
  const p = editing!.payload
  openModal(`
    <div class="confirm-icon">${icon('file')}</div><h2>¿Emitir factura FEL?</h2>
    <p>Se enviará a SAT por medio de FelCore. Esta acción creará un documento fiscal.</p>
    <div class="confirm-data"><span>${esc(p.nombre_receptor)}</span><strong>${money(total(p))}</strong><small>NIT ${esc(p.nit_receptor)}</small></div>
    ${settings.sandbox ? '<div class="modal-warning">Sandbox: el documento no tendrá validez fiscal.</div>' : ''}
    <div class="modal-actions"><button class="btn secondary" data-close>Volver</button><button class="btn primary" id="confirm-issue">Sí, emitir factura</button></div>`)
  document.querySelector<HTMLButtonElement>('#confirm-issue')!.onclick = async () => {
    setBusy('confirm-issue', true, 'Emitiendo...')
    try {
      await invoke('issue_invoice', { id }); closeModal(); editing = null; activeView = 'invoices'
      invoices = await invoke('list_invoices'); render(); toast('Factura emitida correctamente.', 'success')
    } catch (error) { closeModal(); invoices = await invoke('list_invoices'); toast(message(error), 'error', 8000) }
  }
}

function openInvoice(id: string) {
  const invoice = invoices.find(i => i.id === id)
  if (!invoice) return
  if (['draft', 'archived'].includes(invoice.status)) {
    editing = { id: invoice.id, payload: structuredClone(invoice.payload) }; activeView = 'new'; return render()
  }
  const [label, color] = statusMeta[invoice.status] || [invoice.status, 'gray']
  openModal(`
    <div class="detail-head"><div><span class="badge ${color}"><i></i>${label}</span><h2>${invoice.serie ? `${esc(invoice.serie)}-${esc(invoice.numero)}` : 'Documento pendiente de verificar'}</h2><p>${esc(invoice.authorization || invoice.id)}</p></div></div>
    <div class="detail-grid"><div><small>Receptor</small><strong>${esc(invoice.payload.nombre_receptor)}</strong><span>NIT ${esc(invoice.payload.nit_receptor)}</span></div><div><small>Fecha de certificación</small><strong>${date(invoice.certified_at)}</strong></div></div>
    <div class="detail-items">${invoice.payload.items.map(i => `<div><span>${esc(i.descripcion)} × ${i.cantidad}<small><b class="source-pill ${i.origen === 'whatsapp' ? 'whatsapp' : 'orden'}">${i.origen === 'whatsapp' ? 'WhatsApp' : 'Orden'}</b>${esc(i.fecha_agregado || 'Sin fecha')}</small></span><strong>${money(i.cantidad * i.precio - i.descuento)}</strong></div>`).join('')}</div>
    <div class="detail-total"><span>Total</span><strong>${money(total(invoice.payload))}</strong></div>
    ${invoice.last_error ? `<div class="modal-warning">${esc(invoice.last_error)}</div>` : ''}
    <div class="modal-actions split"><button class="btn secondary" data-close>Cerrar</button><div>
      ${invoice.status === 'issued' ? `<button class="btn secondary" id="cancel-invoice">Anular</button><button class="btn primary" id="pdf">${icon('download')} Guardar PDF</button>` : ''}
    </div></div>`, 'wide')
  document.querySelector<HTMLButtonElement>('#pdf')?.addEventListener('click', () => downloadPdf(invoice))
  document.querySelector<HTMLButtonElement>('#cancel-invoice')?.addEventListener('click', () => confirmCancel(invoice))
}

async function downloadPdf(invoice: Invoice) {
  const path = await save({ defaultPath: `Factura-${invoice.serie}-${invoice.numero}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (!path) return
  setBusy('pdf', true, 'Descargando...')
  try { await invoke('save_pdf', { id: invoice.id, path }); toast('PDF guardado correctamente.', 'success') }
  catch (error) { toast(message(error), 'error') }
  finally { setBusy('pdf', false, `${icon('download')} Guardar PDF`) }
}

function confirmCancel(invoice: Invoice) {
  openModal(`<div class="confirm-icon danger">${icon('alert')}</div><h2>Anular documento</h2><p>La anulación se enviará a SAT y consume una solicitud FelCore.</p>
    <label class="modal-label">Motivo de anulación<textarea id="reason" maxlength="255" placeholder="Describe el motivo"></textarea></label>
    <div class="modal-actions"><button class="btn secondary" data-close>Cancelar</button><button class="btn danger" id="do-cancel">Anular definitivamente</button></div>`)
  document.querySelector<HTMLButtonElement>('#do-cancel')!.onclick = async () => {
    const observacion = document.querySelector<HTMLTextAreaElement>('#reason')!.value.trim()
    if (!observacion) return toast('Escribe el motivo de anulación.', 'error')
    setBusy('do-cancel', true, 'Anulando...')
    try {
      await invoke('cancel_invoice', { input: { id: invoice.id, observacion } })
      invoices = await invoke('list_invoices'); closeModal(); render(); toast('Documento anulado.', 'success')
    } catch (error) { toast(message(error), 'error') }
  }
}

function openSettings(required: boolean) {
  openModal(`<div class="settings-modal-head"><div><span class="eyebrow">Conexión</span><h2>Configuración de FelCore</h2><p>Las credenciales se guardan en el almacén seguro de Windows.</p></div>${!required ? `<button class="icon-btn" data-close>${icon('close')}</button>` : ''}</div>
    <div class="settings-form">
      <label>NIT del emisor<input id="set-nit" value="${esc(settings.nit_emisor)}" placeholder="1234567"></label>
      <label>Número de establecimiento<input id="set-est" type="number" min="1" value="${settings.establecimiento || 1}"></label>
      <label class="full">Bearer token ${settings.credentials_configured ? '<em>Déjalo vacío para conservarlo</em>' : ''}<input id="set-bearer" type="password" placeholder="${settings.credentials_configured ? '••••••••••••••••' : 'Token administrable de FelCore'}"></label>
      <label class="full">Token FEL ${settings.credentials_configured ? '<em>Déjalo vacío para conservarlo</em>' : ''}<input id="set-fel" type="password" placeholder="${settings.credentials_configured ? '••••••••••••••••' : 'Token FEL cifrado del cliente'}"></label>
      <label class="switch-row full"><div><strong>Modo sandbox</strong><span>Emite documentos de prueba sin validez fiscal</span></div><input id="set-sandbox" type="checkbox" ${settings.sandbox ? 'checked' : ''}><i></i></label>
    </div>
    <div class="modal-actions"><button class="btn primary" id="save-settings">Guardar configuración</button></div>`, 'wide', !required)
  document.querySelector<HTMLButtonElement>('#save-settings')!.onclick = async () => {
    const input = {
      nit_emisor: value('set-nit'), establecimiento: Number(value('set-est')),
      bearer_token: value('set-bearer') || null, token_fel: value('set-fel') || null,
      sandbox: document.querySelector<HTMLInputElement>('#set-sandbox')!.checked,
    }
    if ((!settings.credentials_configured && (!input.bearer_token || !input.token_fel))) return toast('Ingresa ambos tokens.', 'error')
    setBusy('save-settings', true, 'Guardando...')
    try {
      await invoke('save_settings', { input }); settings = await invoke('get_settings')
      closeModal(); render(); toast('Configuración guardada.', 'success')
    } catch (error) { toast(message(error), 'error') }
  }
}

function openModal(html: string, cls = '', dismissible = true) {
  const root = document.querySelector<HTMLDivElement>('#modal-root') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'modal-root' }))
  root.innerHTML = `<div class="modal-backdrop"><div class="modal ${cls}">${html}</div></div>`
  if (dismissible) {
    root.querySelectorAll<HTMLElement>('[data-close]').forEach(el => el.onclick = closeModal)
    root.querySelector<HTMLElement>('.modal-backdrop')!.onclick = e => { if (e.target === e.currentTarget) closeModal() }
  }
}
function closeModal() { const root = document.querySelector('#modal-root'); if (root) root.innerHTML = '' }
function setBusy(id: string, busy: boolean, text: string) {
  const b = document.querySelector<HTMLButtonElement>(`#${id}`); if (!b) return
  b.disabled = busy; b.innerHTML = `${busy ? '<span class="spinner"></span>' : ''}${text}`
}
function message(error: unknown) { return String(error).replace(/^Error:\s*/, '') }
function toast(text: string, type: 'success' | 'error' = 'success', timeout = 4000) {
  let root = document.querySelector<HTMLDivElement>('#toast-root')
  if (!root) { root = document.createElement('div'); root.id = 'toast-root'; document.body.append(root) }
  const el = document.createElement('div'); el.className = `toast ${type}`; el.innerHTML = `<span>${type === 'success' ? '✓' : '!'}</span><p>${esc(text)}</p>`
  root.append(el); setTimeout(() => el.remove(), timeout)
}

load()
