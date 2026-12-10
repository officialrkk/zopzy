import {
  COMMISSION_RATE,
  STATIC_WEBAPP_KEY,
  STORAGE_KEY,
  type ActiveOrder,
  type ActiveOrderStatus,
  type AdminAccount,
  type ApprovalStatus,
  type CancelledOrder,
  type CatalogItem,
  type ClosedOrder,
  type DeletedCatalogItem,
  type OrderItem,
  type PayoutRecord,
  type PortalState,
  type RemotePayload,
  type SellerAccount,
  type TicketMessage,
  type TicketRecord,
} from './types';

export function formatINR(amount: number): string {
  const num = Number(amount) || 0;
  return '₹' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatINRWhole(amount: number): string {
  const num = Number(amount) || 0;
  return '₹' + Math.round(num).toLocaleString('en-IN');
}

export function uid(prefix: string): string {
  return prefix + '-' + Math.floor(1000 + Math.random() * 9000);
}

export function nowLabel(): string {
  return new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function parseBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === 'yes' || s === '1' || s === 'available' || s === 'active';
  }
  return Boolean(val);
}

function parseNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s]/g, '').trim();
    if (!cleaned) return fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function readRowField(row: Record<string, unknown>, ...candidates: string[]): unknown {
  for (const key of candidates) {
    if (key in row && row[key] !== undefined && row[key] !== null) return row[key];
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.trim().toLowerCase(), v);
  }
  for (const key of candidates) {
    const v = lowerMap.get(key.trim().toLowerCase());
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function normalizeCatalogBase(raw: Record<string, unknown>, idx: number): CatalogItem | null {
  const id = String(readRowField(raw, 'id') ?? '').trim();
  const sellerId = String(readRowField(raw, 'sellerId', 'seller_id') ?? '').trim();
  const sku = String(readRowField(raw, 'sku') ?? '').trim();
  const name = String(readRowField(raw, 'name') ?? '').trim();
  if (!id && !sku && !name) return null;

  const category = String(readRowField(raw, 'category') ?? '').trim() || 'Grocery';
  const type = String(readRowField(raw, 'type') ?? '').trim() || 'Grocery';
  const unit = String(readRowField(raw, 'unit') ?? '').trim();
  const mrp = parseNum(readRowField(raw, 'mrp'), 0);
  const price = parseNum(readRowField(raw, 'price'), mrp);
  const stock = Math.max(0, Math.round(parseNum(readRowField(raw, 'stock'), 0)));
  const lowStockThreshold = Math.max(1, Math.round(parseNum(readRowField(raw, 'lowStockThreshold', 'low_stock_threshold'), 8)));
  const rawAvail = readRowField(raw, 'available');
  const available =
    rawAvail === undefined || String(rawAvail).trim() === ''
      ? stock > 0
      : parseBool(rawAvail);
  const img_url = String(readRowField(raw, 'img_url', 'imgUrl', 'imageUrl', 'image') ?? '').trim();

  return {
    id: id || `ITM-ROW-${idx + 1}`,
    sellerId,
    sku: sku || id || `SKU-${idx + 1}`,
    name: name || sku || 'Unnamed Item',
    category,
    type,
    unit,
    mrp,
    price,
    stock,
    lowStockThreshold,
    available,
    img_url,
  };
}

function parseItemsJson(raw: unknown): OrderItem[] {
  if (Array.isArray(raw)) {
    return raw.map((it) => ({
      name: String((it as Record<string, unknown>)?.name ?? ''),
      qty: Number((it as Record<string, unknown>)?.qty) || 1,
      price: Number((it as Record<string, unknown>)?.price) || 0,
    }));
  }
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((it) => ({
      name: String((it as Record<string, unknown>)?.name ?? ''),
      qty: Number((it as Record<string, unknown>)?.qty) || 1,
      price: Number((it as Record<string, unknown>)?.price) || 0,
    }));
  } catch {
    return [];
  }
}

export function normalizeTimeStr(val: unknown, fallback: string): string {
  if (!val) return fallback;
  const s = String(val).trim();
  const hmMatch = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hmMatch) {
    return hmMatch[1].padStart(2, '0') + ':' + hmMatch[2];
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
  }
  return fallback;
}

export function createEmptyState(): PortalState {
  return {
    currentUserId: null,
    currentAdminId: null,
    authPortal: 'distributor',
    authMode: 'login',
    activeTab: 'home',
    adminTab: 'overview',
    adminSellerFilter: 'all',
    adminOrderFilter: 'all',
    adminPayoutFilter: 'all',
    adminPayoutSearch: '',
    selectedAdminTicketId: null,
    activeSubtab: {
      orders: 'orders-active',
      catalog: 'catalog-add',
    },
    orderSearch: '',
    orderFilter: 'all',
    completedOrderSearch: '',
    completedOrderFilter: 'all',
    catalogSearch: '',
    catalogCategory: 'all',
    catalogStockFilter: 'all',
    selectedTicketId: null,
    admins: [],
    sellers: [],
    catalog: [],
    deletedCatalog: [],
    orders: [],
    closedOrders: [],
    cancelledOrders: [],
    payouts: [],
    tickets: [],
  };
}

export function loadPortalState(): PortalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw) as Partial<PortalState> | null;
    if (!parsed || typeof parsed !== 'object') return createEmptyState();
    const base = createEmptyState();
    return {
      ...base,
      ...parsed,
      authMode: parsed.authPortal === 'admin' ? 'login' : parsed.authMode || 'login',
      adminOrderFilter: parsed.adminOrderFilter || 'all',
      adminPayoutFilter: parsed.adminPayoutFilter || 'all',
      adminPayoutSearch: parsed.adminPayoutSearch || '',
      completedOrderSearch: parsed.completedOrderSearch || '',
      completedOrderFilter: parsed.completedOrderFilter || 'all',
      activeSubtab: {
        orders: parsed.activeSubtab?.orders || 'orders-active',
        catalog: parsed.activeSubtab?.catalog || 'catalog-add',
      },
      admins: Array.isArray(parsed.admins) ? parsed.admins : [],
      sellers: Array.isArray(parsed.sellers) ? parsed.sellers : [],
      catalog: Array.isArray(parsed.catalog)
        ? parsed.catalog.map((i) => ({
            ...i,
            type: String(i.type || 'Grocery'),
            unit: String(i.unit ?? ''),
            img_url: String(i.img_url || ''),
            available: parseBool(i.available),
          }))
        : [],
      deletedCatalog: Array.isArray(parsed.deletedCatalog)
        ? parsed.deletedCatalog.map((i) => ({
            ...i,
            type: String(i.type || 'Grocery'),
            unit: String(i.unit ?? ''),
            available: i.available === undefined ? false : parseBool(i.available),
            img_url: String(i.img_url || ''),
          }))
        : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      closedOrders: Array.isArray(parsed.closedOrders) ? parsed.closedOrders : [],
      cancelledOrders: Array.isArray(parsed.cancelledOrders) ? parsed.cancelledOrders : [],
      payouts: Array.isArray(parsed.payouts) ? parsed.payouts : [],
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
    };
  } catch {
    return createEmptyState();
  }
}

export function savePortalState(state: PortalState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function normalizeRemoteCollections(data: RemotePayload): Pick<
  PortalState,
  'admins' | 'sellers' | 'catalog' | 'deletedCatalog' | 'orders' | 'closedOrders' | 'cancelledOrders' | 'payouts' | 'tickets'
> {
  const admins: AdminAccount[] = (data.admins || []).map((a) => ({
    id: String(a.id || ''),
    fullName: String(a.fullName || ''),
    employeeId: String(a.employeeId || ''),
    role: String(a.role || 'Admin'),
    email: String(a.email || ''),
    phone: String(a.phone || ''),
    password: String(a.password || ''),
    createdAt: String(a.createdAt || ''),
  }));

  const sellers: SellerAccount[] = (data.sellers || []).map((s) => {
    const rawApproval = String(s.approvalStatus || 'pending');
    const approvalStatus: ApprovalStatus =
      rawApproval === 'approved' || rawApproval === 'rejected' ? rawApproval : 'pending';
    return {
      id: String(s.id || ''),
      ownerName: String(s.ownerName || ''),
      shopName: String(s.shopName || ''),
      email: String(s.email || ''),
      phone: String(s.phone || ''),
      password: String(s.password || ''),
      address: String(s.address || ''),
      pincode: String(s.pincode || ''),
      gstin: String(s.gstin || ''),
      fssai: String(s.fssai || ''),
      upiId: String(s.upiId || ''),
      bankAccount: String(s.bankAccount || ''),
      openTime: normalizeTimeStr(s.openTime, '07:00'),
      closeTime: normalizeTimeStr(s.closeTime, '22:00'),
      isShopOpen: parseBool(s.isShopOpen),
      approvalStatus,
      rejectionReason: String(s.rejectionReason || ''),
      registeredAt: String(s.registeredAt || ''),
    };
  });

  const catalog: CatalogItem[] = (data.catalog || [])
    .map((row, idx) => normalizeCatalogBase(row, idx))
    .filter((item): item is CatalogItem => Boolean(item));

  const deletedCatalog: DeletedCatalogItem[] = (data.deletedCatalog || [])
    .map((row, idx) => {
      const base = normalizeCatalogBase(row, idx);
      if (!base) return null;
      return {
        ...base,
        available:
          readRowField(row, 'available') === undefined
            ? false
            : parseBool(readRowField(row, 'available')),
        deletedAt: String(readRowField(row, 'deletedAt') ?? ''),
        deleteReason: String(readRowField(row, 'deleteReason') ?? ''),
      };
    })
    .filter((item): item is DeletedCatalogItem => Boolean(item));

  const rawClosedRows = [...(data.closedOrders || []), ...(data.completedOrders || [])];
  const closedMap = new Map<string, ClosedOrder>();

  const toClosedOrder = (o: Record<string, unknown>, fallbackStatus = 'completed'): ClosedOrder => {
    const items = parseItemsJson(o.itemsJson ?? o.items);
    const computedGross = items.reduce((s, it) => s + Number(it.qty) * Number(it.price), 0);
    const grossTotal = Number(o.grossTotal) || computedGross;
    const commissionRate = Number(o.commissionRate) || COMMISSION_RATE;
    const commissionAmount =
      o.commissionAmount !== undefined && o.commissionAmount !== ''
        ? Number(o.commissionAmount) || 0
        : Math.round(grossTotal * commissionRate * 100) / 100;
    const netEarnings =
      o.netEarnings !== undefined && o.netEarnings !== ''
        ? Number(o.netEarnings) || 0
        : Math.round((grossTotal - commissionAmount) * 100) / 100;
    const itemsCount = Number(o.itemsCount) || items.reduce((s, it) => s + Number(it.qty), 0);

    return {
      id: String(o.id || ''),
      invoiceNo: String(o.invoiceNo || (o.id ? `INV-${o.id}` : '')),
      sellerId: String(o.sellerId || ''),
      customerName: String(o.customerName || ''),
      customerPhone: String(o.customerPhone || ''),
      deliveryAddress: String(o.deliveryAddress || ''),
      area: String(o.area || ''),
      paymentMode: String(o.paymentMode || 'UPI Paid'),
      deliveredAt: String(o.deliveredAt || o.completedAt || o.createdAt || ''),
      deliveryPartner: o.deliveryPartner ? String(o.deliveryPartner) : 'Zopzy Delivery Team',
      status: String(o.status || fallbackStatus),
      grossTotal,
      commissionRate,
      commissionAmount,
      netEarnings,
      itemsCount,
      items,
    };
  };

  for (const row of rawClosedRows) {
    const rec = toClosedOrder(row, 'completed');
    if (rec.id) closedMap.set(rec.id, rec);
  }

  const cancelledMap = new Map<string, CancelledOrder>();
  for (const o of data.cancelledOrders || []) {
    const id = String(o.id || '');
    if (!id) continue;
    cancelledMap.set(id, {
      id,
      invoiceNo: String(o.invoiceNo || `INV-${id}`),
      sellerId: String(o.sellerId || ''),
      customerName: String(o.customerName || ''),
      customerPhone: String(o.customerPhone || ''),
      deliveryAddress: String(o.deliveryAddress || ''),
      area: String(o.area || ''),
      paymentMode: String(o.paymentMode || ''),
      cancelledAt: String(o.cancelledAt || ''),
      cancelledBy: String(o.cancelledBy || ''),
      reason: String(o.reason || ''),
      grossTotal: Number(o.grossTotal) || 0,
      itemsCount: Number(o.itemsCount) || 0,
      items: parseItemsJson(o.itemsJson ?? o.items),
    });
  }

  const orders: ActiveOrder[] = [];
  for (const o of data.orders || []) {
    const rawStatus = String(o.status || 'pending')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');

    if (rawStatus === 'completed' || rawStatus === 'delivered' || rawStatus === 'closed') {
      const rec = toClosedOrder(o, 'completed');
      if (rec.id && !closedMap.has(rec.id)) {
        closedMap.set(rec.id, rec);
      }
      continue;
    }

    if (rawStatus === 'cancelled' || rawStatus === 'rejected') {
      const id = String(o.id || '');
      const items = parseItemsJson(o.itemsJson ?? o.items);
      const grossTotal = Number(o.grossTotal) || items.reduce((s, it) => s + Number(it.qty) * Number(it.price), 0);
      if (id && !cancelledMap.has(id)) {
        cancelledMap.set(id, {
          id,
          invoiceNo: String(o.invoiceNo || `INV-${id}`),
          sellerId: String(o.sellerId || ''),
          customerName: String(o.customerName || ''),
          customerPhone: String(o.customerPhone || ''),
          deliveryAddress: String(o.deliveryAddress || ''),
          area: String(o.area || ''),
          paymentMode: String(o.paymentMode || 'Refund Initiated'),
          cancelledAt: String(o.cancelledAt || o.createdAt || ''),
          cancelledBy: String(o.cancelledBy || 'System'),
          reason: String(o.reason || 'Order cancelled'),
          grossTotal,
          itemsCount: Number(o.itemsCount) || items.reduce((s, it) => s + Number(it.qty), 0),
          items,
        });
      }
      continue;
    }

    const status: ActiveOrderStatus =
      rawStatus === 'accepted' || rawStatus === 'out_for_delivery' ? rawStatus : 'pending';
    orders.push({
      id: String(o.id || ''),
      invoiceNo: String(o.invoiceNo || ''),
      sellerId: String(o.sellerId || ''),
      customerName: String(o.customerName || ''),
      customerPhone: String(o.customerPhone || ''),
      deliveryAddress: String(o.deliveryAddress || ''),
      area: String(o.area || ''),
      paymentMode: String(o.paymentMode || ''),
      createdAt: String(o.createdAt || ''),
      status,
      deliveryPartner: o.deliveryPartner ? String(o.deliveryPartner) : null,
      items: parseItemsJson(o.itemsJson ?? o.items),
    });
  }

  const closedOrders: ClosedOrder[] = Array.from(closedMap.values());
  const cancelledOrders: CancelledOrder[] = Array.from(cancelledMap.values());

  const payouts: PayoutRecord[] = (data.payouts || []).map((p) => ({
    id: String(p.id || ''),
    sellerId: String(p.sellerId || ''),
    period: String(p.period || ''),
    settledAt: String(p.settledAt || ''),
    grossAmount: Number(p.grossAmount) || 0,
    commissionDeducted: Number(p.commissionDeducted) || 0,
    netPaid: Number(p.netPaid) || 0,
    mode: String(p.mode || ''),
    utr: String(p.utr || ''),
    status: String(p.status || 'Paid'),
  }));

  const tickets: TicketRecord[] = (data.tickets || []).map((t) => ({
    id: String(t.id || ''),
    sellerId: String(t.sellerId || ''),
    shopName: String(t.shopName || ''),
    subject: String(t.subject || ''),
    category: String(t.category || ''),
    orderId: String(t.orderId || ''),
    priority: String(t.priority || 'Normal'),
    status: String(t.status || 'Open'),
    createdAt: String(t.createdAt || ''),
    messages: Array.isArray(t.messages)
      ? (t.messages as Record<string, unknown>[]).map(
          (m): TicketMessage => ({
            ticketId: String(m.ticketId || t.id || ''),
            sender: String(m.sender || ''),
            role: m.role === 'support' ? 'support' : 'seller',
            time: String(m.time || ''),
            body: String(m.body || ''),
          })
        )
      : [],
  }));

  return {
    admins,
    sellers,
    catalog,
    deletedCatalog,
    orders,
    closedOrders,
    cancelledOrders,
    payouts,
    tickets,
  };
}

function isHttpOrigin(): boolean {
  return typeof window !== 'undefined' && (window.location.protocol === 'http:' || window.location.protocol === 'https:');
}

function maskUrlClient(url: string): string {
  if (!url) return '';
  if (url.length <= 28) return url;
  return `${url.slice(0, 26)}...${url.slice(-12)}`;
}

let hasExpressBackend = false;
let backendChecked = false;
let staticWebAppUrl = '';

async function resolveStaticWebAppUrl(): Promise<string> {
  try {
    const saved = localStorage.getItem(STATIC_WEBAPP_KEY);
    if (saved === '__DISCONNECTED__') return '';
    if (saved && (saved.startsWith('https://') || saved.startsWith('http://'))) {
      return saved.trim();
    }
  } catch {
    // ignore storage errors
  }
  try {
    const res = await fetch('./zopzy.config.json', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const cfg = (await res.json()) as { webAppUrl?: unknown };
      const raw = typeof cfg?.webAppUrl === 'string' ? cfg.webAppUrl.trim() : '';
      if (raw && (raw.startsWith('https://') || raw.startsWith('http://'))) {
        return raw;
      }
    }
  } catch {
    // ignore missing config
  }
  return '';
}

export async function detectBackendConfig(): Promise<{ configured: boolean; maskedUrl: string }> {
  if (!isHttpOrigin()) {
    backendChecked = true;
    hasExpressBackend = false;
    staticWebAppUrl = '';
    return { configured: false, maskedUrl: '' };
  }

  try {
    const res = await fetch('./api/config', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const json = (await res.json()) as { ok?: boolean; configured?: boolean; maskedUrl?: string };
      if (json && json.ok === true) {
        backendChecked = true;
        hasExpressBackend = true;
        return { configured: Boolean(json.configured), maskedUrl: json.maskedUrl || '' };
      }
    }
  } catch {
    // Static / GitHub Pages host
  }

  backendChecked = true;
  hasExpressBackend = false;
  staticWebAppUrl = await resolveStaticWebAppUrl();
  return {
    configured: Boolean(staticWebAppUrl),
    maskedUrl: maskUrlClient(staticWebAppUrl),
  };
}

export async function fetchAllFromBackend(): Promise<{
  ok: boolean;
  configured: boolean;
  data: RemotePayload | null;
  error?: string;
}> {
  if (!isHttpOrigin()) return { ok: false, configured: false, data: null };
  if (!backendChecked) {
    await detectBackendConfig();
  }
  if (!hasExpressBackend && !staticWebAppUrl) {
    return { ok: false, configured: false, data: null };
  }

  try {
    if (hasExpressBackend) {
      const res = await fetch('./api/data', { method: 'GET', cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        return { ok: false, configured: true, data: null, error: `HTTP ${res.status}` };
      }
      const json = (await res.json()) as { ok?: boolean; configured?: boolean; data?: RemotePayload; error?: string };
      return {
        ok: Boolean(json.ok && json.configured && json.data),
        configured: Boolean(json.configured),
        data: json.data ?? null,
        error: json.error,
      };
    }

    const sep = staticWebAppUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${staticWebAppUrl}${sep}action=getAll&_ts=${Date.now()}`, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, configured: true, data: null, error: `HTTP ${res.status}` };
    }
    const json = JSON.parse(await res.text()) as { ok?: boolean; data?: RemotePayload; error?: string };
    return {
      ok: Boolean(json.ok && json.data),
      configured: true,
      data: json.data ?? null,
      error: json.error,
    };
  } catch (err) {
    return { ok: false, configured: true, data: null, error: String((err as Error)?.message || err) };
  }
}

export async function postActionToBackend(
  action: string,
  payload: unknown
): Promise<{ ok: boolean; localOnly?: boolean; error?: string }> {
  if (!isHttpOrigin()) return { ok: true, localOnly: true };
  if (!backendChecked) {
    await detectBackendConfig();
  }
  if (!hasExpressBackend && !staticWebAppUrl) {
    return { ok: true, localOnly: true };
  }

  try {
    if (hasExpressBackend) {
      const res = await fetch('./api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        return { ok: true, localOnly: true };
      }
      return (await res.json()) as { ok: boolean; error?: string };
    }

    const res = await fetch(staticWebAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, payload }),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return JSON.parse(await res.text()) as { ok: boolean; error?: string };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message || err) };
  }
}
