import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  ClipboardList,
  Download,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Store,
  Wallet,
  X,
} from 'lucide-react';
import {
  detectBackendConfig,
  fetchAllFromBackend,
  formatINR,
  formatINRWhole,
  loadPortalState,
  normalizeRemoteCollections,
  nowLabel,
  postActionToBackend,
  savePortalState,
  uid,
} from './api';
import { buildInvoicePdfBlob, exportClosedOrdersCsv, triggerDownloadBlob } from './pdfInvoice';
import {
  CATALOG_TYPES,
  COMMISSION_RATE,
  DELIVERY_PARTNERS,
  GROCERY_CATEGORIES,
  type ActiveOrder,
  type AdminAccount,
  type AdminOrderFilter,
  type AdminPayoutFilter,
  type ApprovalStatus,
  type BillDetails,
  type CatalogItem,
  type DeletedCatalogItem,
  type ModalState,
  type OrderItem,
  type OrderSubtab,
  type PayoutRecord,
  type PortalState,
  type SellerAccount,
  type SyncStatus,
  type TicketRecord,
} from './types';

interface ToastItem {
  id: number;
  message: string;
}

function orderTotals(items: OrderItem[]): { gross: number; commission: number; net: number } {
  const gross = items.reduce((sum, item) => sum + Number(item.qty) * Number(item.price), 0);
  const commission = Math.round(gross * COMMISSION_RATE * 100) / 100;
  const net = Math.round((gross - commission) * 100) / 100;
  return { gross, commission, net };
}

function getStockStatus(item: CatalogItem): { tone: 'success' | 'warn' | 'danger'; label: string } {
  if (!item.available) {
    return { tone: 'danger', label: 'Unavailable' };
  }
  if (item.stock <= 0) {
    return { tone: 'danger', label: 'Out of Stock' };
  }
  if (item.stock <= item.lowStockThreshold) {
    return { tone: 'warn', label: `Low Stock (${item.stock})` };
  }
  return { tone: 'success', label: 'In Stock' };
}

function CatalogThumb({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const cleanUrl = (url || '').trim();
  const hasImage = Boolean(cleanUrl) && !failed && (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://') || cleanUrl.startsWith('/'));

  return (
    <div className="w-10 h-10 rounded-md border border-slate-200 bg-slate-100 overflow-hidden grid place-items-center shrink-0">
      {hasImage ? (
        <img
          src={cleanUrl}
          alt={alt}
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package className="w-4 h-4 text-slate-400" />
      )}
    </div>
  );
}

function StatusTag({
  tone,
  children,
}: {
  tone: 'success' | 'warn' | 'danger' | 'info';
  children: React.ReactNode;
}) {
  const styles =
    tone === 'success'
      ? 'text-green-700 bg-green-50 border-green-200'
      : tone === 'warn'
        ? 'text-amber-700 bg-amber-50 border-amber-200'
        : tone === 'danger'
          ? 'text-red-700 bg-red-50 border-red-200'
          : 'text-blue-700 bg-blue-50 border-blue-200';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-semibold whitespace-nowrap shrink-0 ${styles}`}
    >
      {children}
    </span>
  );
}

export default function App() {
  const [state, setState] = useState<PortalState>(() => loadPortalState());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [modalState, setModalState] = useState<ModalState>(null);
  const [authError, setAuthError] = useState('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    configured: false,
    maskedUrl: '',
    loading: false,
    lastSynced: '',
    error: '',
  });

  // Form states for controlled inputs where needed
  const [createOrderSellerId, setCreateOrderSellerId] = useState('');
  const [createOrderSelectedIds, setCreateOrderSelectedIds] = useState<string[]>([]);
  const [rejectReason, setRejectReason] = useState('Item(s) currently out of stock');
  const [rejectSellerReason, setRejectSellerReason] = useState('Invalid or unverified FSSAI / GSTIN number');

  const showToast = (message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  };

  const updatePortal = (updater: (prev: PortalState) => PortalState) => {
    setState((prev) => {
      const next = updater(prev);
      savePortalState(next);
      return next;
    });
  };

  const syncFromBackend = async (showSuccessToast = false): Promise<boolean> => {
    setSyncStatus((prev) => ({ ...prev, loading: true, error: '' }));
    const res = await fetchAllFromBackend();
    if (!res.configured) {
      setSyncStatus((prev) => ({ ...prev, configured: false, loading: false, error: '' }));
      if (showSuccessToast) showToast('Local browser workspace refreshed');
      return false;
    }
    if (!res.ok || !res.data) {
      setSyncStatus((prev) => ({
        ...prev,
        configured: true,
        loading: false,
        error: res.error || 'Sync failed',
      }));
      if (showSuccessToast) showToast('Sync failed: please check backend connection');
      return false;
    }
    const normalized = normalizeRemoteCollections(res.data);
    updatePortal((prev) => ({
      ...prev,
      ...normalized,
    }));
    setSyncStatus((prev) => ({
      ...prev,
      configured: true,
      loading: false,
      lastSynced: nowLabel(),
      error: '',
    }));
    if (showSuccessToast) showToast('Latest data synced');
    return true;
  };

  const persistAction = async (action: string, payload: unknown) => {
    const res = await postActionToBackend(action, payload);
    if (!res.ok) {
      showToast('Backend save warning: ' + (res.error || 'Unknown error'));
    } else if (!res.localOnly) {
      setSyncStatus((prev) => ({ ...prev, lastSynced: nowLabel() }));
    }
    return res;
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      const cfg = await detectBackendConfig();
      if (!mounted) return;
      setSyncStatus((prev) => ({ ...prev, configured: cfg.configured, maskedUrl: cfg.maskedUrl }));
      if (cfg.configured) {
        await syncFromBackend(false);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalState) {
        setModalState(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalState]);

  const currentSeller = useMemo(
    () => (state.currentUserId ? state.sellers.find((s) => s.id === state.currentUserId) || null : null),
    [state.currentUserId, state.sellers]
  );

  const currentAdmin = useMemo(
    () => (state.currentAdminId ? state.admins.find((a) => a.id === state.currentAdminId) || null : null),
    [state.currentAdminId, state.admins]
  );

  // Seller-scoped selectors
  const sellerCatalog = useMemo(() => {
    if (!currentSeller) return [];
    const target = currentSeller.id.trim().toUpperCase();
    return state.catalog.filter((i) => !i.sellerId.trim() || i.sellerId.trim().toUpperCase() === target);
  }, [currentSeller, state.catalog]);

  const sellerDeletedCatalog = useMemo(() => {
    if (!currentSeller) return [];
    const target = currentSeller.id.trim().toUpperCase();
    return state.deletedCatalog.filter((i) => !i.sellerId.trim() || i.sellerId.trim().toUpperCase() === target);
  }, [currentSeller, state.deletedCatalog]);

  const catalogCategoryOptions = useMemo(() => {
    const set = new Set<string>(GROCERY_CATEGORIES);
    for (const item of state.catalog) {
      if (item.category.trim()) set.add(item.category.trim());
    }
    for (const item of state.deletedCatalog) {
      if (item.category.trim()) set.add(item.category.trim());
    }
    return Array.from(set);
  }, [state.catalog, state.deletedCatalog]);

  const catalogTypeOptions = useMemo(() => {
    const set = new Set<string>(CATALOG_TYPES);
    for (const item of state.catalog) {
      if (item.type.trim()) set.add(item.type.trim());
    }
    for (const item of state.deletedCatalog) {
      if (item.type.trim()) set.add(item.type.trim());
    }
    return Array.from(set);
  }, [state.catalog, state.deletedCatalog]);
  const sellerOrders = useMemo(
    () => (currentSeller ? state.orders.filter((o) => !o.sellerId || o.sellerId === currentSeller.id) : []),
    [currentSeller, state.orders]
  );
  const sellerClosedOrders = useMemo(
    () => (currentSeller ? state.closedOrders.filter((o) => !o.sellerId || o.sellerId === currentSeller.id) : []),
    [currentSeller, state.closedOrders]
  );
  const sellerCancelledOrders = useMemo(
    () => (currentSeller ? state.cancelledOrders.filter((o) => !o.sellerId || o.sellerId === currentSeller.id) : []),
    [currentSeller, state.cancelledOrders]
  );
  const sellerPayouts = useMemo(
    () => (currentSeller ? state.payouts.filter((p) => !p.sellerId || p.sellerId === currentSeller.id) : []),
    [currentSeller, state.payouts]
  );
  const sellerTickets = useMemo(
    () => (currentSeller ? state.tickets.filter((t) => !t.sellerId || t.sellerId === currentSeller.id) : []),
    [currentSeller, state.tickets]
  );

  const getSellerPayoutSummary = (sellerId?: string) => {
    const closed = sellerId
      ? state.closedOrders.filter((o) => !o.sellerId || o.sellerId === sellerId)
      : state.closedOrders;
    const payouts = sellerId ? state.payouts.filter((p) => !p.sellerId || p.sellerId === sellerId) : state.payouts;
    const grossSales = closed.reduce((sum, o) => sum + Number(o.grossTotal || 0), 0);
    const commissionDeducted = closed.reduce((sum, o) => sum + Number(o.commissionAmount || 0), 0);
    const netEarned = closed.reduce((sum, o) => sum + Number(o.netEarnings || 0), 0);
    const paidTotal = payouts
      .filter((p) => String(p.status || '').toLowerCase() === 'paid')
      .reduce((sum, p) => sum + Number(p.netPaid || 0), 0);
    const pendingTotal = payouts
      .filter((p) => {
        const st = String(p.status || '').toLowerCase();
        return st === 'pending' || st === 'processing';
      })
      .reduce((sum, p) => sum + Number(p.netPaid || 0), 0);
    const availableBalance = Math.max(0, Math.round((netEarned - paidTotal - pendingTotal) * 100) / 100);
    return {
      closedCount: closed.length,
      grossSales,
      commissionDeducted,
      netEarned,
      paidTotal,
      pendingTotal,
      availableBalance,
    };
  };

  const orderSettlementStatusMap = useMemo(() => {
    const map = new Map<string, 'settled' | 'pending_payout' | 'ready'>();
    const paidTotal = sellerPayouts
      .filter((p) => String(p.status || '').toLowerCase() === 'paid')
      .reduce((sum, p) => sum + Number(p.netPaid || 0), 0);
    const pendingTotal = sellerPayouts
      .filter((p) => {
        const st = String(p.status || '').toLowerCase();
        return st === 'pending' || st === 'processing';
      })
      .reduce((sum, p) => sum + Number(p.netPaid || 0), 0);

    let remPaid = paidTotal;
    let remPending = pendingTotal;
    for (let idx = sellerClosedOrders.length - 1; idx >= 0; idx -= 1) {
      const ord = sellerClosedOrders[idx];
      const net = Number(ord.netEarnings || 0);
      if (remPaid >= net - 0.01 && net > 0) {
        map.set(ord.id, 'settled');
        remPaid -= net;
      } else if (remPending >= net - 0.01 && net > 0) {
        map.set(ord.id, 'pending_payout');
        remPending -= net;
      } else {
        map.set(ord.id, 'ready');
      }
    }
    return map;
  }, [sellerClosedOrders, sellerPayouts]);

  const getAvailablePayoutBalance = (sellerId?: string): number => getSellerPayoutSummary(sellerId).availableBalance;

  const findOrderBillDetails = (orderId: string): BillDetails | null => {
    const active = state.orders.find((o) => o.id === orderId);
    if (active) {
      const { gross, commission, net } = orderTotals(active.items);
      return {
        source: 'active',
        id: active.id,
        sellerId: active.sellerId,
        invoiceNo: active.invoiceNo || `INV-${active.id}`,
        customerName: active.customerName,
        customerPhone: active.customerPhone || '—',
        deliveryAddress: active.deliveryAddress || active.area,
        area: active.area,
        paymentMode: active.paymentMode || 'UPI Paid',
        timestampLabel: 'Order Placed',
        timestampValue: active.createdAt,
        status: active.status,
        statusLabel:
          active.status === 'pending'
            ? 'Awaiting Acceptance'
            : active.status === 'accepted'
              ? 'Ready · Zopzy Delivery Pool'
              : 'Out for Delivery',
        statusTone: active.status === 'pending' ? 'warn' : active.status === 'accepted' ? 'info' : 'success',
        deliveryPartner: active.deliveryPartner || 'Assigned upon store acceptance',
        items: active.items,
        gross,
        commission,
        net,
      };
    }

    const closed = state.closedOrders.find((o) => o.id === orderId);
    if (closed) {
      return {
        source: 'closed',
        id: closed.id,
        sellerId: closed.sellerId,
        invoiceNo: closed.invoiceNo || `INV-${closed.id}`,
        customerName: closed.customerName,
        customerPhone: closed.customerPhone || '—',
        deliveryAddress: closed.deliveryAddress || closed.area,
        area: closed.area,
        paymentMode: closed.paymentMode || 'UPI Paid',
        timestampLabel: 'Delivered At',
        timestampValue: closed.deliveredAt,
        status: 'delivered',
        statusLabel: 'Delivered & Settled',
        statusTone: 'success',
        deliveryPartner: closed.deliveryPartner,
        items: closed.items,
        gross: Number(closed.grossTotal),
        commission: Number(closed.commissionAmount),
        net: Number(closed.netEarnings),
      };
    }

    const cancelled = state.cancelledOrders.find((o) => o.id === orderId);
    if (cancelled) {
      return {
        source: 'cancelled',
        id: cancelled.id,
        sellerId: cancelled.sellerId,
        invoiceNo: cancelled.invoiceNo || `INV-${cancelled.id}`,
        customerName: cancelled.customerName,
        customerPhone: cancelled.customerPhone || '—',
        deliveryAddress: cancelled.deliveryAddress || cancelled.area,
        area: cancelled.area,
        paymentMode: cancelled.paymentMode || 'Refund Initiated',
        timestampLabel: 'Cancelled At',
        timestampValue: cancelled.cancelledAt,
        status: 'cancelled',
        statusLabel: `Cancelled (${cancelled.cancelledBy})`,
        statusTone: 'danger',
        deliveryPartner: cancelled.reason,
        items: cancelled.items,
        gross: Number(cancelled.grossTotal),
        commission: 0,
        net: 0,
      };
    }

    return null;
  };

  // ==========================================================================
  // Handlers
  // ==========================================================================

  const handleLogout = () => {
    updatePortal((prev) => ({
      ...prev,
      currentUserId: null,
      currentAdminId: null,
      authMode: 'login',
    }));
    setMobileSidebarOpen(false);
    setModalState(null);
    setAuthError('');
    showToast('Logged out successfully');
  };

  const handleAdminLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const identity = String(fd.get('identity') || '').trim().toLowerCase();
    const password = String(fd.get('password') || '');

    const findMatch = (admins: AdminAccount[]) =>
      admins.find(
        (a) =>
          (a.email.toLowerCase() === identity ||
            a.phone.replace(/\s+/g, '').toLowerCase() === identity.replace(/\s+/g, '')) &&
          a.password === password
      );

    let match = findMatch(state.admins);
    if (!match && syncStatus.configured) {
      const res = await fetchAllFromBackend();
      if (res.ok && res.data) {
        const normalized = normalizeRemoteCollections(res.data);
        updatePortal((prev) => ({ ...prev, ...normalized }));
        match = findMatch(normalized.admins);
      }
    }

    if (!match) {
      setAuthError('Invalid admin email/mobile or password.');
      return;
    }

    setAuthError('');
    updatePortal((prev) => ({
      ...prev,
      currentUserId: null,
      currentAdminId: match!.id,
      adminTab: 'overview',
    }));
    showToast(`Welcome, ${match.fullName}`);
  };

  const handleDistributorLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const identity = String(fd.get('identity') || '').trim().toLowerCase();
    const password = String(fd.get('password') || '');

    const findMatch = (sellers: SellerAccount[]) =>
      sellers.find(
        (s) =>
          (s.email.toLowerCase() === identity ||
            s.phone.replace(/\s+/g, '').toLowerCase() === identity.replace(/\s+/g, '')) &&
          s.password === password
      );

    let match = findMatch(state.sellers);
    if (!match && syncStatus.configured) {
      const res = await fetchAllFromBackend();
      if (res.ok && res.data) {
        const normalized = normalizeRemoteCollections(res.data);
        updatePortal((prev) => ({ ...prev, ...normalized }));
        match = findMatch(normalized.sellers);
      }
    }

    if (!match) {
      setAuthError('Invalid email/mobile or password. Register your grocery shop first if not yet registered.');
      return;
    }

    setAuthError('');
    updatePortal((prev) => ({
      ...prev,
      currentAdminId: null,
      currentUserId: match!.id,
      activeTab: 'home',
    }));
    showToast(`Welcome back, ${match.ownerName}`);
  };

  const handleDistributorRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email') || '').trim();
    if (state.sellers.some((s) => s.email.toLowerCase() === email.toLowerCase())) {
      setAuthError('An account with this email is already registered.');
      return;
    }
    const upiId = String(fd.get('upiId') || '').trim();
    const fssai = String(fd.get('fssai') || '').trim();
    const newSeller: SellerAccount = {
      id: uid('SEL'),
      ownerName: String(fd.get('ownerName') || '').trim(),
      shopName: String(fd.get('shopName') || '').trim(),
      email,
      phone: String(fd.get('phone') || '').trim(),
      password: String(fd.get('password') || ''),
      address: String(fd.get('address') || '').trim(),
      pincode: String(fd.get('pincode') || '').trim(),
      gstin: fssai,
      fssai,
      upiId,
      bankAccount: `Linked via UPI (${upiId})`,
      openTime: String(fd.get('openTime') || '07:00'),
      closeTime: String(fd.get('closeTime') || '22:00'),
      isShopOpen: true,
      approvalStatus: 'pending',
      rejectionReason: '',
      registeredAt: nowLabel(),
    };
    setAuthError('');
    updatePortal((prev) => ({
      ...prev,
      sellers: [...prev.sellers, newSeller],
      currentAdminId: null,
      currentUserId: newSeller.id,
    }));
    await persistAction('registerSeller', newSeller);
    showToast('Shop registered and submitted for Admin approval');
  };

  const handleToggleShopOpen = async () => {
    if (!currentSeller) return;
    const nextOpen = !currentSeller.isShopOpen;
    updatePortal((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) => (s.id === currentSeller.id ? { ...s, isShopOpen: nextOpen } : s)),
    }));
    await persistAction('updateSeller', { id: currentSeller.id, isShopOpen: nextOpen });
    showToast(nextOpen ? 'Store is now Open for Zopzy orders' : 'Store paused temporarily');
  };

  const handleAcceptOrder = async (orderId: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;
    const partner = DELIVERY_PARTNERS[Math.floor(Math.random() * DELIVERY_PARTNERS.length)];
    updatePortal((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, status: 'accepted', deliveryPartner: partner } : o
      ),
    }));
    if (modalState?.type === 'order-bill') {
      setModalState(null);
    }
    await persistAction('updateOrder', { id: orderId, status: 'accepted', deliveryPartner: partner });
    showToast(`Order ${orderId} accepted & assigned to ${partner}`);
  };

  const handleDispatchOrder = async (orderId: string) => {
    updatePortal((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, status: 'out_for_delivery' } : o)),
    }));
    await persistAction('updateOrder', { id: orderId, status: 'out_for_delivery' });
    showToast(`Order ${orderId} handed over to Zopzy delivery team`);
  };

  const handleCompleteDelivery = async (orderId: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;
    const { gross, commission, net } = orderTotals(order.items);
    const closedRecord = {
      id: order.id,
      invoiceNo: order.invoiceNo || `INV-${order.id}`,
      sellerId: order.sellerId,
      customerName: order.customerName,
      customerPhone: order.customerPhone || '',
      deliveryAddress: order.deliveryAddress || order.area,
      area: order.area,
      paymentMode: order.paymentMode || 'UPI Paid',
      deliveredAt: nowLabel(),
      deliveryPartner: order.deliveryPartner || DELIVERY_PARTNERS[0],
      status: 'completed',
      grossTotal: gross,
      commissionRate: COMMISSION_RATE,
      commissionAmount: commission,
      netEarnings: net,
      itemsCount: order.items.reduce((s, i) => s + Number(i.qty), 0),
      items: order.items,
    };
    updatePortal((prev) => ({
      ...prev,
      orders: prev.orders.filter((o) => o.id !== orderId),
      closedOrders: [closedRecord, ...prev.closedOrders],
    }));
    await persistAction('closeOrder', {
      id: order.id,
      closedRecord: { ...closedRecord, itemsJson: JSON.stringify(order.items) },
    });
    showToast(`Order ${order.id} completed! ${formatINR(net)} credited to payout balance.`);
  };

  const handleConfirmRejectOrder = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (modalState?.type !== 'reject-order') return;
    const order = state.orders.find((o) => o.id === modalState.orderId);
    if (order) {
      const { gross } = orderTotals(order.items);
      const cancelledRecord = {
        id: order.id,
        invoiceNo: order.invoiceNo || `INV-${order.id}`,
        sellerId: order.sellerId,
        customerName: order.customerName,
        customerPhone: order.customerPhone || '',
        deliveryAddress: order.deliveryAddress || order.area,
        area: order.area,
        paymentMode: order.paymentMode || 'Refund Initiated',
        cancelledAt: nowLabel(),
        cancelledBy: 'Distributor',
        reason: rejectReason,
        grossTotal: gross,
        itemsCount: order.items.reduce((s, i) => s + Number(i.qty), 0),
        items: order.items,
      };
      updatePortal((prev) => ({
        ...prev,
        orders: prev.orders.filter((o) => o.id !== order.id),
        cancelledOrders: [cancelledRecord, ...prev.cancelledOrders],
      }));
      await persistAction('cancelOrder', {
        id: order.id,
        cancelledRecord: { ...cancelledRecord, itemsJson: JSON.stringify(order.items) },
      });
      showToast(`Order ${order.id} rejected and moved to Cancelled Orders`);
    }
    setModalState(null);
  };

  const handleAddItem = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!currentSeller) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const stock = Number(fd.get('stock') || 0);
    const availField = String(fd.get('available') ?? 'true');
    const available = availField === 'true' && stock > 0;
    const newItem: CatalogItem = {
      id: uid('ITM'),
      sellerId: currentSeller.id,
      sku: String(fd.get('sku') || '').trim() || uid('ZOP'),
      name: String(fd.get('name') || '').trim(),
      category: String(fd.get('category') || GROCERY_CATEGORIES[0]),
      type: String(fd.get('type') || 'Grocery').trim() || 'Grocery',
      unit: String(fd.get('unit') || '').trim(),
      mrp: Number(fd.get('mrp') || 0),
      price: Number(fd.get('price') || 0),
      stock,
      lowStockThreshold: Number(fd.get('lowStockThreshold') || 8),
      available,
      img_url: String(fd.get('img_url') || '').trim(),
    };
    form.reset();
    updatePortal((prev) => ({
      ...prev,
      catalog: [newItem, ...prev.catalog],
    }));
    await persistAction('addCatalogItem', newItem);
    showToast(`Added ${newItem.name} to grocery catalog`);
  };

  const handleAdjustStock = async (itemId: string, delta: number) => {
    const item = state.catalog.find((i) => i.id === itemId);
    if (!item) return;
    const nextStock = Math.max(0, item.stock + delta);
    const nextAvail = nextStock > 0;
    const updatedItem: CatalogItem = {
      id: item.id,
      sellerId: item.sellerId || (currentSeller ? currentSeller.id : ''),
      sku: item.sku,
      name: item.name,
      category: item.category,
      type: item.type || 'Grocery',
      unit: item.unit,
      mrp: item.mrp,
      price: item.price,
      stock: nextStock,
      lowStockThreshold: item.lowStockThreshold,
      available: nextAvail,
      img_url: item.img_url || '',
    };
    updatePortal((prev) => ({
      ...prev,
      catalog: prev.catalog.map((i) => (i.id === itemId ? updatedItem : i)),
    }));
    await persistAction('updateCatalogItem', updatedItem);
    if (delta === 15) {
      showToast(`Restocked ${item.name} (+15 units)`);
    }
  };

  const handleToggleItemAvailable = async (itemId: string) => {
    const item = state.catalog.find((i) => i.id === itemId);
    if (!item) return;
    const nextAvail = !item.available;
    const updatedItem: CatalogItem = {
      id: item.id,
      sellerId: item.sellerId || (currentSeller ? currentSeller.id : ''),
      sku: item.sku,
      name: item.name,
      category: item.category,
      type: item.type || 'Grocery',
      unit: item.unit,
      mrp: item.mrp,
      price: item.price,
      stock: item.stock,
      lowStockThreshold: item.lowStockThreshold,
      available: nextAvail,
      img_url: item.img_url || '',
    };
    updatePortal((prev) => ({
      ...prev,
      catalog: prev.catalog.map((i) => (i.id === itemId ? updatedItem : i)),
    }));
    await persistAction('updateCatalogItem', updatedItem);
    showToast(`${item.name} marked as ${nextAvail ? 'Available' : 'Unavailable'}`);
  };

  const handleEditItemSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (modalState?.type !== 'edit-item') return;
    const item = state.catalog.find((i) => i.id === modalState.itemId);
    if (!item) {
      setModalState(null);
      return;
    }
    const fd = new FormData(e.currentTarget);
    const stock = Math.max(0, Number(fd.get('stock') || 0));
    const availField = String(fd.get('available') ?? 'true');
    const updated: CatalogItem = {
      id: item.id,
      sellerId: item.sellerId || (currentSeller ? currentSeller.id : ''),
      sku: String(fd.get('sku') || item.sku).trim(),
      name: String(fd.get('name') || item.name).trim(),
      category: String(fd.get('category') || item.category).trim() || item.category,
      type: String(fd.get('type') || item.type || 'Grocery').trim() || 'Grocery',
      unit: String(fd.get('unit') || item.unit).trim(),
      mrp: Number(fd.get('mrp') || item.mrp),
      price: Number(fd.get('price') || item.price),
      stock,
      lowStockThreshold: Math.max(1, Number(fd.get('lowStockThreshold') || 8)),
      available: availField === 'true' && stock > 0,
      img_url: String(fd.get('img_url') ?? item.img_url ?? '').trim(),
    };
    updatePortal((prev) => ({
      ...prev,
      catalog: prev.catalog.map((i) => (i.id === item.id ? updated : i)),
    }));
    setModalState(null);
    await persistAction('updateCatalogItem', updated);
    showToast('Catalog item updated');
  };

  const handleDeleteItem = async (itemId: string) => {
    const item = state.catalog.find((i) => i.id === itemId);
    if (!item) return;
    const deletedRecord: DeletedCatalogItem = {
      ...item,
      deletedAt: nowLabel(),
      deleteReason: 'Removed from active catalog',
    };
    updatePortal((prev) => ({
      ...prev,
      catalog: prev.catalog.filter((i) => i.id !== itemId),
      deletedCatalog: [deletedRecord, ...prev.deletedCatalog],
    }));
    await persistAction('softDeleteCatalogItem', { id: item.id, deletedRecord });
    showToast(`Moved ${item.name} to Deleted Item archive`);
  };

  const handleRestoreItem = async (itemId: string) => {
    const restored = state.deletedCatalog.find((i) => i.id === itemId);
    if (!restored) return;
    const restoredRecord: CatalogItem = {
      id: restored.id,
      sellerId: restored.sellerId || (currentSeller ? currentSeller.id : ''),
      sku: restored.sku,
      name: restored.name,
      category: restored.category,
      type: restored.type || 'Grocery',
      unit: restored.unit,
      mrp: restored.mrp,
      price: restored.price,
      stock: restored.stock > 0 ? restored.stock : 10,
      lowStockThreshold: restored.lowStockThreshold || 8,
      available: true,
      img_url: restored.img_url || '',
    };
    updatePortal((prev) => ({
      ...prev,
      deletedCatalog: prev.deletedCatalog.filter((i) => i.id !== itemId),
      catalog: [restoredRecord, ...prev.catalog],
    }));
    await persistAction('restoreCatalogItem', { id: restored.id, restoredRecord });
    showToast(`Restored ${restored.name} to active catalog`);
  };

  const handlePurgeItem = async (itemId: string) => {
    updatePortal((prev) => ({
      ...prev,
      deletedCatalog: prev.deletedCatalog.filter((i) => i.id !== itemId),
    }));
    await persistAction('purgeCatalogItem', { id: itemId });
    showToast('Item permanently removed');
  };

  const handleRequestPayout = async () => {
    if (!currentSeller) return;
    const balance = getAvailablePayoutBalance(currentSeller.id);
    if (balance <= 0) return;
    const grossEst = Math.round((balance / (1 - COMMISSION_RATE)) * 100) / 100;
    const commEst = Math.round((grossEst - balance) * 100) / 100;
    const payoutRecord: PayoutRecord = {
      id: uid('PAY'),
      sellerId: currentSeller.id,
      period: 'Distributor Payout Request',
      settledAt: nowLabel(),
      grossAmount: grossEst,
      commissionDeducted: commEst,
      netPaid: balance,
      mode: `UPI · ${currentSeller.upiId}`,
      utr: 'Awaiting Admin Settlement',
      status: 'Pending',
    };
    updatePortal((prev) => ({
      ...prev,
      payouts: [payoutRecord, ...prev.payouts],
    }));
    await persistAction('createPayout', payoutRecord);
    showToast(`Payout request of ${formatINR(balance)} submitted for Admin settlement`);
  };

  const handleAdminCreatePayout = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const sellerId = String(fd.get('sellerId') || '').trim();
    const seller = state.sellers.find((s) => s.id === sellerId);
    if (!seller) return;
    const netPaid = Math.round(Number(fd.get('amount') || 0) * 100) / 100;
    if (netPaid <= 0) {
      showToast('Enter a valid payout amount greater than ₹0');
      return;
    }
    const period = String(fd.get('period') || 'Admin Settlement').trim() || 'Admin Settlement';
    const mode = String(fd.get('mode') || `UPI · ${seller.upiId}`).trim();
    const utr =
      String(fd.get('utr') || '').trim() ||
      'UTR' + Math.floor(10000000000 + Math.random() * 89999999999);
    const grossEst = Math.round((netPaid / (1 - COMMISSION_RATE)) * 100) / 100;
    const commEst = Math.round((grossEst - netPaid) * 100) / 100;

    const payoutRecord: PayoutRecord = {
      id: uid('PAY'),
      sellerId: seller.id,
      period,
      settledAt: nowLabel(),
      grossAmount: grossEst,
      commissionDeducted: commEst,
      netPaid,
      mode,
      utr,
      status: 'Paid',
    };
    updatePortal((prev) => ({
      ...prev,
      payouts: [payoutRecord, ...prev.payouts],
    }));
    setModalState(null);
    await persistAction('createPayout', payoutRecord);
    showToast(`Released ${formatINR(netPaid)} to ${seller.shopName} (${utr})`);
  };

  const handleAdminSettlePendingPayout = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (modalState?.type !== 'admin-settle-payout') return;
    const target = state.payouts.find((p) => p.id === modalState.payoutId);
    if (!target) {
      setModalState(null);
      return;
    }
    const fd = new FormData(e.currentTarget);
    const mode = String(fd.get('mode') || target.mode).trim();
    const utr =
      String(fd.get('utr') || '').trim() ||
      'UTR' + Math.floor(10000000000 + Math.random() * 89999999999);
    const settledAt = nowLabel();

    updatePortal((prev) => ({
      ...prev,
      payouts: prev.payouts.map((p) =>
        p.id === target.id ? { ...p, mode, utr, settledAt, status: 'Paid' } : p
      ),
    }));
    setModalState(null);
    await persistAction('updatePayout', {
      id: target.id,
      mode,
      utr,
      settledAt,
      status: 'Paid',
    });
    showToast(`Payout ${target.id} marked Paid (${utr})`);
  };

  const handleAdminRejectPayout = async (payoutId: string) => {
    const target = state.payouts.find((p) => p.id === payoutId);
    if (!target) return;
    const settledAt = nowLabel();
    updatePortal((prev) => ({
      ...prev,
      payouts: prev.payouts.map((p) =>
        p.id === payoutId ? { ...p, status: 'Rejected', settledAt, utr: 'Rejected by Admin' } : p
      ),
    }));
    await persistAction('updatePayout', {
      id: payoutId,
      status: 'Rejected',
      settledAt,
      utr: 'Rejected by Admin',
    });
    showToast(`Payout ${payoutId} rejected; balance returned to seller`);
  };

  const handleSaveShopTiming = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!currentSeller) return;
    const fd = new FormData(e.currentTarget);
    const openTime = String(fd.get('openTime') || currentSeller.openTime);
    const closeTime = String(fd.get('closeTime') || currentSeller.closeTime);
    const isShopOpen = fd.get('isShopOpen') === 'true';
    updatePortal((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === currentSeller.id ? { ...s, openTime, closeTime, isShopOpen } : s
      ),
    }));
    setModalState(null);
    await persistAction('updateSeller', { id: currentSeller.id, openTime, closeTime, isShopOpen });
    showToast('Shop timing and status updated');
  };

  const handleSavePayoutBank = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!currentSeller) return;
    const fd = new FormData(e.currentTarget);
    const upiId = String(fd.get('upiId') || currentSeller.upiId).trim();
    const bankAccount = String(fd.get('bankAccount') || currentSeller.bankAccount).trim();
    updatePortal((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === currentSeller.id ? { ...s, upiId, bankAccount } : s
      ),
    }));
    setModalState(null);
    await persistAction('updateSeller', { id: currentSeller.id, upiId, bankAccount });
    showToast('Settlement details saved');
  };

  const handleCreateTicket = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!currentSeller) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const ticketId = uid('TKT');
    const firstMsg = {
      ticketId,
      sender: `${currentSeller.shopName} (You)`,
      role: 'seller' as const,
      time: nowLabel(),
      body: String(fd.get('message') || '').trim(),
    };
    const newTicket: TicketRecord = {
      id: ticketId,
      sellerId: currentSeller.id,
      shopName: currentSeller.shopName,
      subject: String(fd.get('subject') || '').trim(),
      category: String(fd.get('category') || 'Order Dispute'),
      orderId: String(fd.get('orderId') || 'None'),
      priority: String(fd.get('priority') || 'Normal'),
      status: 'Open',
      createdAt: nowLabel(),
      messages: [firstMsg],
    };
    form.reset();
    updatePortal((prev) => ({
      ...prev,
      tickets: [newTicket, ...prev.tickets],
      selectedTicketId: newTicket.id,
    }));
    await persistAction('createTicket', {
      ticket: {
        id: newTicket.id,
        sellerId: newTicket.sellerId,
        shopName: newTicket.shopName,
        subject: newTicket.subject,
        category: newTicket.category,
        orderId: newTicket.orderId,
        priority: newTicket.priority,
        status: newTicket.status,
        createdAt: newTicket.createdAt,
      },
      firstMessage: firstMsg,
    });
    showToast(`Support ticket ${newTicket.id} created`);
  };

  const handleReplyTicket = async (e: React.FormEvent<HTMLFormElement>, ticketId: string, asAdmin: boolean) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const body = String(fd.get('reply') || '').trim();
    if (!body) return;
    const replyObj = {
      ticketId,
      sender: asAdmin
        ? `${currentAdmin ? currentAdmin.fullName : 'Zopzy Admin'} (Admin Support)`
        : `${currentSeller ? currentSeller.shopName : 'Distributor'} (You)`,
      role: asAdmin ? ('support' as const) : ('seller' as const),
      time: nowLabel(),
      body,
    };
    form.reset();
    updatePortal((prev) => ({
      ...prev,
      tickets: prev.tickets.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              status: asAdmin ? 'In Review' : t.status,
              messages: [...t.messages, replyObj],
            }
          : t
      ),
    }));
    await persistAction('addTicketReply', {
      ticketId,
      status: asAdmin ? 'In Review' : undefined,
      message: replyObj,
    });
    showToast(asAdmin ? 'Admin reply posted to ticket' : 'Reply sent');
  };

  const handleResolveTicket = async (ticketId: string) => {
    updatePortal((prev) => ({
      ...prev,
      tickets: prev.tickets.map((t) => (t.id === ticketId ? { ...t, status: 'Resolved' } : t)),
    }));
    await persistAction('resolveTicket', { id: ticketId });
    showToast(`Ticket ${ticketId} marked as Resolved`);
  };

  const handleApproveSeller = async (sellerId: string) => {
    const target = state.sellers.find((s) => s.id === sellerId);
    if (!target) return;
    updatePortal((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === sellerId ? { ...s, approvalStatus: 'approved', rejectionReason: '' } : s
      ),
    }));
    await persistAction('updateSeller', { id: sellerId, approvalStatus: 'approved', rejectionReason: '' });
    showToast(`Approved ${target.shopName}`);
  };

  const handleConfirmRejectSeller = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (modalState?.type !== 'reject-seller') return;
    const sellerId = modalState.sellerId;
    updatePortal((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === sellerId ? { ...s, approvalStatus: 'rejected', rejectionReason: rejectSellerReason } : s
      ),
    }));
    setModalState(null);
    await persistAction('updateSeller', {
      id: sellerId,
      approvalStatus: 'rejected',
      rejectionReason: rejectSellerReason,
    });
    showToast('Distributor application rejected');
  };

  const openCreateOrderModal = () => {
    const approved = state.sellers.filter((s) => s.approvalStatus === 'approved');
    setCreateOrderSellerId(approved[0]?.id || '');
    setCreateOrderSelectedIds([]);
    setModalState({ type: 'create-order' });
  };

  const handleCreateCustomerOrder = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const sellerId = createOrderSellerId || String(fd.get('sellerId') || '');
    const selectedItems: OrderItem[] = createOrderSelectedIds
      .map((id) => state.catalog.find((c) => c.id === id))
      .filter((c): c is CatalogItem => Boolean(c))
      .map((c) => ({ name: `${c.name} (${c.unit})`, qty: 1, price: c.price }));

    const customName = String(fd.get('customItemName') || '').trim();
    const customPrice = Number(fd.get('customItemPrice') || 0);
    if (customName && customPrice > 0) {
      selectedItems.push({ name: customName, qty: 1, price: customPrice });
    }
    if (selectedItems.length === 0) {
      showToast('Select at least one catalog item or enter a custom item');
      return;
    }

    const orderId = uid('ZOP');
    const newOrder: ActiveOrder = {
      id: orderId,
      invoiceNo: 'INV-' + orderId,
      sellerId,
      customerName: String(fd.get('customerName') || '').trim(),
      customerPhone: String(fd.get('customerPhone') || '').trim(),
      deliveryAddress: String(fd.get('deliveryAddress') || '').trim(),
      area: String(fd.get('area') || '').trim(),
      paymentMode: String(fd.get('paymentMode') || 'UPI Paid'),
      createdAt: nowLabel(),
      status: 'pending',
      deliveryPartner: null,
      items: selectedItems,
    };
    updatePortal((prev) => ({
      ...prev,
      orders: [newOrder, ...prev.orders],
    }));
    setModalState(null);
    await persistAction('createOrder', {
      ...newOrder,
      deliveryPartner: '',
      itemsJson: JSON.stringify(newOrder.items),
    });
    showToast(`Order ${newOrder.id} dispatched to distributor`);
  };

  const handleDownloadBillPdf = (orderId: string) => {
    const bill = findOrderBillDetails(orderId);
    if (!bill) return;
    const store = currentSeller ||
      state.sellers.find((s) => s.id === bill.sellerId) ||
      state.sellers[0] || {
        shopName: 'Zopzy Partner Store',
        address: '',
        pincode: '',
        gstin: 'N/A',
        fssai: 'N/A',
      };
    const blob = buildInvoicePdfBlob(bill, store, { hideCustomerContact: !currentAdmin });
    triggerDownloadBlob(blob, `${bill.invoiceNo || 'Invoice-' + bill.id}.pdf`);
    showToast(`Downloaded ${bill.invoiceNo || bill.id}.pdf`);
  };

  // ==========================================================================
  // Render Helpers
  // ==========================================================================

  const inputClass =
    'w-full min-h-[42px] px-3 py-2 bg-white border border-slate-300 rounded-md text-slate-900 text-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-green-700 focus:border-green-700';
  const btnPrimary =
    'inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-md bg-green-700 hover:bg-green-800 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const btnPrimarySm =
    'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md bg-green-700 hover:bg-green-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer';
  const btnSecondary =
    'inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer';
  const btnSecondarySm =
    'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer';
  const btnDangerSm =
    'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer';
  const btnGhostSm =
    'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md bg-transparent hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer';

  const renderModals = () => {
    if (!modalState) return null;

    if (modalState.type === 'order-bill') {
      const bill = findOrderBillDetails(modalState.orderId);
      if (!bill) return null;
      const store = currentSeller ||
        state.sellers.find((s) => s.id === bill.sellerId) ||
        state.sellers[0] || {
          shopName: 'Zopzy Partner Store',
          address: '',
          pincode: '',
          gstin: 'N/A',
          fssai: 'N/A',
        };

      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5 print:static print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[700px] max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 print:max-w-full print:border-0 print:p-0 print:max-h-none print:overflow-visible">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200 print:hidden">
              <h2 className="text-base font-bold text-slate-900">
                Order Bill Details · <span className="font-mono tabular-nums">{bill.id}</span>
              </h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                <X className="w-4 h-4" /> Close
              </button>
            </div>

            <div className="border border-slate-200 rounded-lg bg-white p-5">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-dashed border-slate-300 flex-wrap">
                <div>
                  <div className="text-xs text-slate-500">Tax Invoice / Grocery Bill</div>
                  <div className="font-mono tabular-nums text-lg font-bold text-slate-900">{bill.invoiceNo}</div>
                  <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-1">
                    <span>
                      Order ID: <strong className="font-mono tabular-nums text-slate-800">{bill.id}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {bill.timestampLabel}:{' '}
                      <span className="font-mono tabular-nums">{bill.timestampValue}</span>
                    </span>
                  </div>
                </div>
                <StatusTag tone={bill.statusTone}>{bill.statusLabel}</StatusTag>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 py-4 border-b border-slate-200">
                <div>
                  <div className="text-xs font-semibold text-slate-500 mb-1">Billed By (Distributor)</div>
                  <div className="text-sm font-bold text-slate-900">{store.shopName}</div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {store.address} {store.pincode ? `· PIN ${store.pincode}` : ''}
                  </div>
                  <div className="text-xs font-mono text-slate-600 mt-0.5">
                    GSTIN: {store.gstin || 'N/A'} · FSSAI: {store.fssai || 'N/A'}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-500 mb-1">
                    {currentAdmin ? 'Customer & Delivery Details' : 'Customer & Logistics Details'}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {bill.customerName}
                    {currentAdmin && (
                      <>
                        {' '}
                        · <span className="font-mono font-medium">{bill.customerPhone}</span>
                      </>
                    )}
                  </div>
                  {currentAdmin && <div className="text-xs text-slate-600 mt-0.5">{bill.deliveryAddress}</div>}
                  <div className="text-xs text-slate-600 mt-0.5">
                    Payment: <strong>{bill.paymentMode}</strong>
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    Logistics: <strong>{bill.deliveryPartner}</strong>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto mt-3">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3 w-10">#</th>
                      <th className="py-2.5 px-3">Grocery Item</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Unit Rate</th>
                      <th className="py-2.5 px-3 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bill.items.map((item, idx) => (
                      <tr key={`${item.name}-${idx}`} className="border-b border-slate-100 last:border-b-0">
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{item.name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{item.qty}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(item.price)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatINR(item.qty * item.price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 pt-3.5 border-t border-dashed border-slate-300 flex flex-col gap-2 max-w-[340px] ml-auto">
                <div className="flex items-center justify-between gap-4 text-sm text-slate-600">
                  <span>Items Subtotal ({bill.items.reduce((s, i) => s + Number(i.qty), 0)} units)</span>
                  <span className="font-mono tabular-nums">{formatINR(bill.gross)}</span>
                </div>
                <div className="flex items-center justify-between gap-4 text-sm text-slate-600">
                  <span>Delivery &amp; Handling</span>
                  <span className="font-mono">Included (Zopzy Fleet)</span>
                </div>
                <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-200 text-sm font-bold text-slate-900">
                  <span>Customer Bill Total</span>
                  <span className="font-mono tabular-nums">{formatINR(bill.gross)}</span>
                </div>
                {bill.source === 'cancelled' ? (
                  <div className="flex items-center justify-between gap-4 text-sm text-red-700">
                    <span>Order Cancelled</span>
                    <span>No Commission Charged</span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-4 text-sm text-red-700">
                      <span>Zopzy Commission (10%)</span>
                      <span className="font-mono tabular-nums">-{formatINR(bill.commission)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4 text-sm font-bold text-green-700">
                      <span>Net Distributor {bill.source === 'closed' ? 'Credited' : 'Receivable'}</span>
                      <span className="font-mono tabular-nums">{formatINR(bill.net)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 mt-5 flex-wrap print:hidden">
              <div className="flex gap-2 flex-wrap">
                <button type="button" className={btnSecondarySm} onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" /> Print Invoice
                </button>
                <button
                  type="button"
                  className={btnPrimarySm}
                  onClick={() => handleDownloadBillPdf(bill.id)}
                >
                  <Download className="w-3.5 h-3.5" /> Download PDF
                </button>
              </div>
              <div className="flex gap-2 flex-wrap">
                {bill.status === 'pending' && currentSeller && (
                  <>
                    <button
                      type="button"
                      className={btnDangerSm}
                      onClick={() => {
                        setRejectReason('Item(s) currently out of stock');
                        setModalState({ type: 'reject-order', orderId: bill.id });
                      }}
                    >
                      Reject Order
                    </button>
                    <button
                      type="button"
                      className={btnPrimarySm}
                      onClick={() => handleAcceptOrder(bill.id)}
                    >
                      Accept Order
                    </button>
                  </>
                )}
                <button type="button" className={btnSecondarySm} onClick={() => setModalState(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (modalState.type === 'create-order') {
      const approvedSellers = state.sellers.filter((s) => s.approvalStatus === 'approved');
      const activeSellerId = createOrderSellerId || approvedSellers[0]?.id || '';
      const storeCatalog = state.catalog.filter(
        (i) => (!i.sellerId || i.sellerId === activeSellerId) && i.stock > 0 && i.available
      );

      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[700px] max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Create Customer Grocery Order</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            {approvedSellers.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No approved distributors available</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Approve at least one registered grocery shop before creating a customer order.
                </p>
              </div>
            ) : (
              <form onSubmit={handleCreateCustomerOrder} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-seller">
                      Assign to Approved Grocery Shop
                    </label>
                    <select
                      className={inputClass}
                      id="co-seller"
                      name="sellerId"
                      value={activeSellerId}
                      onChange={(e) => {
                        setCreateOrderSellerId(e.target.value);
                        setCreateOrderSelectedIds([]);
                      }}
                      required
                    >
                      {approvedSellers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.shopName} ({s.pincode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-cust">
                      Customer Name
                    </label>
                    <input className={inputClass} id="co-cust" name="customerName" type="text" placeholder="Customer full name" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-phone">
                      Customer Phone
                    </label>
                    <input className={inputClass} id="co-phone" name="customerPhone" type="tel" placeholder="+91 98XXXXXXXX" required />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-addr">
                      Delivery Address
                    </label>
                    <input className={inputClass} id="co-addr" name="deliveryAddress" type="text" placeholder="House / Flat, Street, Landmark" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-area">
                      Delivery Area
                    </label>
                    <input className={inputClass} id="co-area" name="area" type="text" placeholder="e.g. Indiranagar · 1.2 km" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-pay">
                      Payment Mode
                    </label>
                    <select className={inputClass} id="co-pay" name="paymentMode">
                      <option>UPI Paid (Zopzy Checkout)</option>
                      <option>Cash on Delivery</option>
                      <option>Zopzy Wallet Paid</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5">
                    Select Grocery Items from Store Catalog (or enter custom item below)
                  </label>
                  {storeCatalog.length > 0 ? (
                    <div className="border border-slate-200 rounded-md p-2.5 max-h-40 overflow-y-auto flex flex-col gap-2">
                      {storeCatalog.map((item) => {
                        const checked = createOrderSelectedIds.includes(item.id);
                        return (
                          <label key={item.id} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setCreateOrderSelectedIds((prev) => [...prev, item.id]);
                                  } else {
                                    setCreateOrderSelectedIds((prev) => prev.filter((id) => id !== item.id));
                                  }
                                }}
                              />
                              <span>
                                {item.name} ({item.unit})
                              </span>
                            </span>
                            <span className="font-mono tabular-nums">{formatINR(item.price)}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      This store has no catalog items yet. Add one custom item below.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-custom-name">
                      Custom Item Name (optional)
                    </label>
                    <input className={inputClass} id="co-custom-name" name="customItemName" type="text" placeholder="e.g. Fresh Milk 1 L" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="co-custom-price">
                      Custom Item Price (₹) &amp; Qty=1
                    </label>
                    <input className={`${inputClass} font-mono`} id="co-custom-price" name="customItemPrice" type="number" min="1" step="0.5" placeholder="60" />
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={btnPrimary}>
                    Place Order to Distributor
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      );
    }

    if (modalState.type === 'admin-create-payout') {
      const approvedSellers = state.sellers.filter((s) => s.approvalStatus === 'approved');
      const selectedSeller =
        approvedSellers.find((s) => s.id === modalState.sellerId) || approvedSellers[0] || null;
      const summary = selectedSeller ? getSellerPayoutSummary(selectedSeller.id) : null;
      const defaultUtr = 'UTR' + Math.floor(10000000000 + Math.random() * 89999999999);

      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Release Distributor Payout</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            {approvedSellers.length === 0 || !selectedSeller || !summary ? (
              <div className="py-8 text-center">
                <strong className="block text-sm text-slate-900">No approved distributors found</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Approve a grocery distributor before releasing payouts.
                </p>
              </div>
            ) : (
              <form
                key={selectedSeller.id}
                onSubmit={handleAdminCreatePayout}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="ap-seller">
                    Distributor Shop
                  </label>
                  <select
                    className={inputClass}
                    id="ap-seller"
                    name="sellerId"
                    value={selectedSeller.id}
                    onChange={(e) =>
                      setModalState({ type: 'admin-create-payout', sellerId: e.target.value })
                    }
                  >
                    {approvedSellers.map((s) => {
                      const sBal = getAvailablePayoutBalance(s.id);
                      return (
                        <option key={s.id} value={s.id}>
                          {s.shopName} ({s.ownerName}) — Payable {formatINR(sBal)}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-slate-500 block">UPI / Bank Account</span>
                    <strong className="font-mono text-slate-900">
                      {selectedSeller.upiId} · {selectedSeller.bankAccount}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Available Payable Balance</span>
                    <strong className="font-mono tabular-nums text-green-700">
                      {formatINR(summary.availableBalance)}
                    </strong>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="ap-amount">
                      Net Settlement Amount (₹)
                    </label>
                    <input
                      className={`${inputClass} font-mono`}
                      id="ap-amount"
                      name="amount"
                      type="number"
                      min="1"
                      step="0.01"
                      defaultValue={summary.availableBalance > 0 ? summary.availableBalance : ''}
                      placeholder="Enter amount in ₹"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="ap-period">
                      Settlement Period
                    </label>
                    <input
                      className={inputClass}
                      id="ap-period"
                      name="period"
                      type="text"
                      defaultValue="Weekly Settlement"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="ap-mode">
                      Transfer Mode
                    </label>
                    <select
                      className={inputClass}
                      id="ap-mode"
                      name="mode"
                      defaultValue={`UPI · ${selectedSeller.upiId}`}
                    >
                      <option value={`UPI · ${selectedSeller.upiId}`}>
                        UPI · {selectedSeller.upiId}
                      </option>
                      <option value={`IMPS · ${selectedSeller.bankAccount}`}>
                        IMPS · {selectedSeller.bankAccount}
                      </option>
                      <option value={`NEFT · ${selectedSeller.bankAccount}`}>
                        NEFT · {selectedSeller.bankAccount}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="ap-utr">
                      UTR / Bank Reference
                    </label>
                    <input
                      className={`${inputClass} font-mono`}
                      id="ap-utr"
                      name="utr"
                      type="text"
                      defaultValue={defaultUtr}
                      required
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={btnPrimary}>
                    Release &amp; Mark Paid
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      );
    }

    if (modalState.type === 'admin-settle-payout') {
      const target = state.payouts.find((p) => p.id === modalState.payoutId);
      if (!target) return null;
      const seller = state.sellers.find((s) => s.id === target.sellerId);
      const defaultUtr =
        target.utr && !target.utr.toLowerCase().includes('awaiting')
          ? target.utr
          : 'UTR' + Math.floor(10000000000 + Math.random() * 89999999999);

      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Approve &amp; Pay · {target.id}</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleAdminSettlePendingPayout} className="space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Distributor</span>
                  <strong className="text-slate-900">
                    {seller ? `${seller.shopName} (${seller.ownerName})` : target.sellerId}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Seller UPI / Bank</span>
                  <strong className="font-mono text-slate-900">
                    {seller ? `${seller.upiId} · ${seller.bankAccount}` : target.mode}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Net Amount to Transfer</span>
                  <strong className="font-mono tabular-nums text-green-700">{formatINR(target.netPaid)}</strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="settle-mode">
                  Transfer Mode
                </label>
                <input
                  className={inputClass}
                  id="settle-mode"
                  name="mode"
                  type="text"
                  defaultValue={target.mode || (seller ? `UPI · ${seller.upiId}` : 'UPI')}
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="settle-utr">
                  Bank / UPI UTR Reference Number
                </label>
                <input
                  className={`${inputClass} font-mono`}
                  id="settle-utr"
                  name="utr"
                  type="text"
                  defaultValue={defaultUtr}
                  required
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Confirm &amp; Mark Paid
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    if (modalState.type === 'reject-seller') {
      const targetSeller = state.sellers.find((s) => s.id === modalState.sellerId);
      if (!targetSeller) return null;
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Reject {targetSeller.shopName}</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleConfirmRejectSeller}>
              <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reject-seller-reason">
                Rejection Reason
              </label>
              <select
                className={inputClass}
                id="reject-seller-reason"
                value={rejectSellerReason}
                onChange={(e) => setRejectSellerReason(e.target.value)}
              >
                <option>Invalid or unverified FSSAI / GSTIN number</option>
                <option>Store location outside active Zopzy delivery zone</option>
                <option>Incomplete payout UPI / bank details</option>
                <option>Duplicate store registration</option>
              </select>
              <div className="flex justify-end gap-2.5 mt-5">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-md bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-sm font-semibold cursor-pointer"
                >
                  Confirm Rejection
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    if (modalState.type === 'reject-order') {
      const order = state.orders.find((o) => o.id === modalState.orderId);
      if (!order) return null;
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Reject Order {order.id}</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleConfirmRejectOrder}>
              <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reject-reason">
                Reason for Rejection
              </label>
              <select
                className={inputClass}
                id="reject-reason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              >
                <option>Item(s) currently out of stock</option>
                <option>Shop closing soon / unable to pack in time</option>
                <option>High order volume at store</option>
                <option>Incorrect pricing or weight mismatch</option>
              </select>
              <div className="flex justify-end gap-2.5 mt-5">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-md bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-sm font-semibold cursor-pointer"
                >
                  Confirm Reject Order
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    if (modalState.type === 'edit-item') {
      const item = state.catalog.find((i) => i.id === modalState.itemId);
      if (!item) return null;
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <div className="flex items-center gap-3 min-w-0">
                <CatalogThumb url={item.img_url} alt={item.name} />
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900 truncate">Edit Item · {item.sku}</h2>
                  <p className="text-xs text-slate-500 font-mono truncate">
                    ID {item.id} · Seller {item.sellerId || currentSeller?.id || '—'}
                  </p>
                </div>
              </div>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleEditItemSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-name">
                    Product Name
                  </label>
                  <input className={inputClass} id="edit-name" name="name" type="text" defaultValue={item.name} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-cat">
                    Category
                  </label>
                  <input
                    className={inputClass}
                    id="edit-cat"
                    name="category"
                    type="text"
                    list="catalog-category-options"
                    defaultValue={item.category}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-type">
                    Product Type
                  </label>
                  <input
                    className={inputClass}
                    id="edit-type"
                    name="type"
                    type="text"
                    list="catalog-type-options"
                    defaultValue={item.type || 'Grocery'}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-sku">
                    SKU Code
                  </label>
                  <input className={`${inputClass} font-mono`} id="edit-sku" name="sku" type="text" defaultValue={item.sku} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-unit">
                    Unit / Pack Size
                  </label>
                  <input className={inputClass} id="edit-unit" name="unit" type="text" defaultValue={item.unit} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-mrp">
                    MRP (₹)
                  </label>
                  <input className={`${inputClass} font-mono`} id="edit-mrp" name="mrp" type="number" step="0.5" defaultValue={item.mrp} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-price">
                    Selling Price (₹)
                  </label>
                  <input className={`${inputClass} font-mono`} id="edit-price" name="price" type="number" step="0.5" defaultValue={item.price} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-stock">
                    Stock Qty
                  </label>
                  <input className={`${inputClass} font-mono`} id="edit-stock" name="stock" type="number" min="0" defaultValue={item.stock} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-alert">
                    Alert Threshold
                  </label>
                  <input className={`${inputClass} font-mono`} id="edit-alert" name="lowStockThreshold" type="number" min="1" defaultValue={item.lowStockThreshold} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-avail">
                    Availability
                  </label>
                  <select
                    className={inputClass}
                    id="edit-avail"
                    name="available"
                    defaultValue={item.available ? 'true' : 'false'}
                  >
                    <option value="true">Available (Live)</option>
                    <option value="false">Unavailable (Hidden)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="edit-img">
                    Image URL (img_url)
                  </label>
                  <input
                    className={inputClass}
                    id="edit-img"
                    name="img_url"
                    type="url"
                    placeholder="https://..."
                    defaultValue={item.img_url}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    if (modalState.type === 'shop-timing') {
      if (!currentSeller) return null;
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Shop Timing &amp; Store Status</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleSaveShopTiming} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="timing-open">
                    Opening Time
                  </label>
                  <input className={`${inputClass} font-mono`} id="timing-open" name="openTime" type="time" defaultValue={currentSeller.openTime} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="timing-close">
                    Closing Time
                  </label>
                  <input className={`${inputClass} font-mono`} id="timing-close" name="closeTime" type="time" defaultValue={currentSeller.closeTime} required />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="timing-status">
                  Accepting Customer Orders
                </label>
                <select className={inputClass} id="timing-status" name="isShopOpen" defaultValue={currentSeller.isShopOpen ? 'true' : 'false'}>
                  <option value="true">Open — Accepting Orders on Zopzy</option>
                  <option value="false">Closed — Temporarily Paused</option>
                </select>
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Update Timing
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    if (modalState.type === 'payout-bank') {
      if (!currentSeller) return null;
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalState(null);
          }}
        >
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Payout Bank &amp; UPI Settings</h2>
              <button type="button" className={btnGhostSm} onClick={() => setModalState(null)}>
                Close
              </button>
            </div>
            <form onSubmit={handleSavePayoutBank} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="bank-upi">
                  UPI ID
                </label>
                <input className={inputClass} id="bank-upi" name="upiId" type="text" defaultValue={currentSeller.upiId} required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="bank-acc">
                  Bank Account Display
                </label>
                <input className={inputClass} id="bank-acc" name="bankAccount" type="text" defaultValue={currentSeller.bankAccount} required />
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" className={btnSecondary} onClick={() => setModalState(null)}>
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Save Settlement Details
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    return null;
  };

  // ==========================================================================
  // View 1: Auth View (Distributor Login + Register, Admin Login-Only)
  // ==========================================================================

  const renderAuthView = () => {
    const isAdminPortal = state.authPortal === 'admin';
    const isLogin = isAdminPortal ? true : state.authMode === 'login';

    return (
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[1.05fr_1fr] bg-slate-50">
        <section className="bg-slate-900 text-slate-50 p-8 lg:px-14 lg:py-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
          <div>
            <div className="inline-flex items-center gap-3 whitespace-nowrap">
              <span className="w-9 h-9 rounded-lg bg-green-700 text-white grid place-items-center shrink-0">
                <Store className="w-5 h-5" />
              </span>
              <span className="text-lg font-bold tracking-tight">
                {isAdminPortal ? 'Zopzy Admin' : 'Zopzy Distributor'}
              </span>
            </div>

            <div className="max-w-lg my-10 lg:my-12">
              <div className="text-xs font-semibold text-green-300 mb-3">
                {isAdminPortal ? 'Platform Governance & Approvals Portal' : 'Grocery Seller Operations Portal'}
              </div>
              <h1 className="text-3xl lg:text-4xl font-bold leading-tight text-white mb-4">
                {isAdminPortal
                  ? 'Verify grocery distributors, monitor fleet dispatch, and oversee commissions.'
                  : 'Manage your grocery shop, incoming orders, and payouts in one place.'}
              </h1>
              <p className="text-base leading-relaxed text-slate-300">
                {isAdminPortal
                  ? 'Review newly registered kirana stores and supermarkets, approve KYC & FSSAI credentials, dispatch orders to stores, and resolve partner tickets.'
                  : 'Register your kirana store or supermarket, receive customer grocery orders from the Zopzy app, dispatch via the common Zopzy delivery team, and track net earnings.'}
              </p>

              <div className="grid grid-cols-1 gap-4 mt-8 pt-7 border-t border-slate-800">
                <div className="grid grid-cols-[28px_1fr] gap-3 items-start">
                  <span className="font-mono text-xs font-semibold text-green-300 pt-0.5">01</span>
                  <div>
                    <strong className="block text-sm font-semibold text-slate-50">
                      Shop Registration &amp; Admin Verification
                    </strong>
                    <span className="block text-xs text-slate-400 mt-0.5">
                      Distributor registers store &amp; KYC; Zopzy Admin approves account activation.
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-[28px_1fr] gap-3 items-start">
                  <span className="font-mono text-xs font-semibold text-green-300 pt-0.5">02</span>
                  <div>
                    <strong className="block text-sm font-semibold text-slate-50">
                      Real-Time Order &amp; Inventory Sync
                    </strong>
                    <span className="block text-xs text-slate-400 mt-0.5">
                      Manage grocery categories, live stock alerts, incoming orders, and common Zopzy fleet dispatch.
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-[28px_1fr] gap-3 items-start">
                  <span className="font-mono text-xs font-semibold text-green-300 pt-0.5">03</span>
                  <div>
                    <strong className="block text-sm font-semibold text-slate-50">
                      Bill-Wise Invoices &amp; 10% Commission Ledger
                    </strong>
                    <span className="block text-xs text-slate-400 mt-0.5">
                      Download PDF invoices, track 10% commission deductions, and settle payouts cleanly.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-400 flex items-center justify-between gap-4 flex-wrap">
            <span>Zopzy Grocery Partner Network</span>
          </div>
        </section>

        <section className="flex items-center justify-center p-6 sm:p-10 overflow-y-auto">
          <div className="w-full max-w-[520px] bg-white border border-slate-200 rounded-xl p-8">
            <div className="grid grid-cols-2 gap-2 mb-4" role="group" aria-label="Select Portal">
              <button
                type="button"
                className={`min-h-[44px] px-3.5 py-2 rounded-md border text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  !isAdminPortal
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
                onClick={() => {
                  setAuthError('');
                  updatePortal((prev) => ({ ...prev, authPortal: 'distributor' }));
                }}
              >
                Distributor Portal
              </button>
              <button
                type="button"
                className={`min-h-[44px] px-3.5 py-2 rounded-md border text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  isAdminPortal
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
                onClick={() => {
                  setAuthError('');
                  updatePortal((prev) => ({ ...prev, authPortal: 'admin', authMode: 'login' }));
                }}
              >
                Admin Portal
              </button>
            </div>

            {!isAdminPortal && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isLogin}
                  className={`h-10 rounded-md text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    isLogin ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  onClick={() => {
                    setAuthError('');
                    updatePortal((prev) => ({ ...prev, authMode: 'login' }));
                  }}
                >
                  Distributor Login
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isLogin}
                  className={`h-10 rounded-md text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    !isLogin ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  onClick={() => {
                    setAuthError('');
                    updatePortal((prev) => ({ ...prev, authMode: 'register' }));
                  }}
                >
                  Distributor Register
                </button>
              </div>
            )}

            {authError && (
              <div
                className="px-3 py-2.5 bg-red-50 border border-red-200 text-red-700 rounded-md text-xs font-medium mb-4"
                role="alert"
              >
                {authError}
              </div>
            )}

            {isAdminPortal ? (
              <>
                <h2 className="text-xl font-bold text-slate-900 mb-1.5">Sign in to Zopzy Admin</h2>
                <p className="text-sm text-slate-600 mb-6">
                  Enter your authorized admin credentials to access platform approvals and operations.
                </p>
                <form onSubmit={handleAdminLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="admin-login-identity">
                      Admin Email or Mobile Number
                    </label>
                    <input
                      className={inputClass}
                      id="admin-login-identity"
                      name="identity"
                      type="text"
                      placeholder="Enter registered admin email or mobile"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="admin-login-password">
                      Password
                    </label>
                    <input
                      className={inputClass}
                      id="admin-login-password"
                      name="password"
                      type="password"
                      placeholder="Enter password"
                      required
                    />
                  </div>
                  <button type="submit" className={`${btnPrimary} w-full`}>
                    Sign In to Admin Panel
                  </button>
                </form>
              </>
            ) : isLogin ? (
              <>
                <h2 className="text-xl font-bold text-slate-900 mb-1.5">Sign in to Zopzy Distributor</h2>
                <p className="text-sm text-slate-600 mb-6">
                  Sign in with your registered shop account, or register a new grocery shop.
                </p>
                <form onSubmit={handleDistributorLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="login-identity">
                      Registered Email or Mobile Number
                    </label>
                    <input
                      className={inputClass}
                      id="login-identity"
                      name="identity"
                      type="text"
                      placeholder="Enter registered email or mobile"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="login-password">
                      Password
                    </label>
                    <input
                      className={inputClass}
                      id="login-password"
                      name="password"
                      type="password"
                      placeholder="Enter password"
                      required
                    />
                  </div>
                  <button type="submit" className={`${btnPrimary} w-full`}>
                    Sign In to Distributor Panel
                  </button>
                </form>
                {state.sellers.length === 0 && (
                  <p className="text-xs text-slate-500 mt-3.5">
                    No distributor shop registered yet. Switch to <strong>Distributor Register</strong> above to
                    register your store.
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="text-xl font-bold text-slate-900 mb-1.5">Register Your Grocery Shop</h2>
                <p className="text-sm text-slate-600 mb-6">
                  Your shop account is activated once Zopzy Admin approves your KYC details.
                </p>
                <form onSubmit={handleDistributorRegister} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-owner">
                        Owner Full Name
                      </label>
                      <input className={inputClass} id="reg-owner" name="ownerName" type="text" placeholder="Owner full name" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-shop">
                        Grocery Shop Name
                      </label>
                      <input className={inputClass} id="reg-shop" name="shopName" type="text" placeholder="Shop / store name" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-email">
                        Email Address
                      </label>
                      <input className={inputClass} id="reg-email" name="email" type="email" placeholder="owner@shop.in" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-phone">
                        Mobile Number
                      </label>
                      <input className={inputClass} id="reg-phone" name="phone" type="tel" placeholder="+91 98XXXXXXXX" required />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-address">
                        Shop Address &amp; Landmark
                      </label>
                      <input className={inputClass} id="reg-address" name="address" type="text" placeholder="Shop no., street, landmark" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-pincode">
                        Service Pincode
                      </label>
                      <input className={`${inputClass} font-mono`} id="reg-pincode" name="pincode" type="text" placeholder="560038" maxLength={6} required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-fssai">
                        FSSAI / GSTIN Number
                      </label>
                      <input className={`${inputClass} font-mono`} id="reg-fssai" name="fssai" type="text" placeholder="License or GSTIN" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-open">
                        Shop Opening Time
                      </label>
                      <input className={`${inputClass} font-mono`} id="reg-open" name="openTime" type="time" defaultValue="07:00" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-close">
                        Shop Closing Time
                      </label>
                      <input className={`${inputClass} font-mono`} id="reg-close" name="closeTime" type="time" defaultValue="22:00" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-upi">
                        Payout UPI ID
                      </label>
                      <input className={inputClass} id="reg-upi" name="upiId" type="text" placeholder="shop@upi" required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="reg-pass">
                        Create Password
                      </label>
                      <input className={inputClass} id="reg-pass" name="password" type="password" minLength={6} placeholder="Min. 6 characters" required />
                    </div>
                  </div>
                  <button type="submit" className={`${btnPrimary} w-full`}>
                    Submit Shop for Admin Approval
                  </button>
                </form>
              </>
            )}
          </div>
        </section>
      </div>
    );
  };

  // ==========================================================================
  // View 2: Approval Gate (Pending / Rejected Distributor)
  // ==========================================================================

  const renderApprovalGate = (seller: SellerAccount) => {
    const isRejected = seller.approvalStatus === 'rejected';
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="w-full max-w-[640px] bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="inline-flex items-center gap-3">
              <span className="w-9 h-9 rounded-lg bg-green-700 text-white grid place-items-center shrink-0">
                <Store className="w-5 h-5" />
              </span>
              <span className="text-lg font-bold text-slate-900">Zopzy Distributor</span>
            </div>
            <StatusTag tone={isRejected ? 'danger' : 'warn'}>
              {isRejected ? 'Application Rejected' : 'Pending Admin Approval'}
            </StatusTag>
          </div>

          <h1 className="text-2xl font-bold text-slate-900 mt-6">
            {isRejected ? 'Your grocery shop registration needs attention' : 'Your grocery shop registration is under review'}
          </h1>
          <p className="text-sm text-slate-600 mt-2">
            {isRejected
              ? `Reason noted by Zopzy Admin: ${seller.rejectionReason || 'KYC documents require verification.'}`
              : 'Zopzy Admin verifies shop location, FSSAI/GST credentials, and payout details before enabling live customer orders.'}
          </p>

          <dl className="my-6 py-4 border-y border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <dt className="text-xs text-slate-500">Shop Name</dt>
              <dd className="text-sm font-semibold text-slate-900 mt-0.5">{seller.shopName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Owner</dt>
              <dd className="text-sm font-semibold text-slate-900 mt-0.5">
                {seller.ownerName} · {seller.phone}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Address &amp; Service Pincode</dt>
              <dd className="text-sm font-semibold text-slate-900 mt-0.5">
                {seller.address} · {seller.pincode}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">FSSAI / GSTIN</dt>
              <dd className="text-sm font-semibold font-mono text-slate-900 mt-0.5">{seller.fssai || seller.gstin}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Shop Timing</dt>
              <dd className="text-sm font-semibold font-mono text-slate-900 mt-0.5">
                {seller.openTime} – {seller.closeTime}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Settlement UPI / Bank</dt>
              <dd className="text-sm font-semibold text-slate-900 mt-0.5">{seller.upiId}</dd>
            </div>
          </dl>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex gap-2.5 flex-wrap">
              <button
                type="button"
                className={btnPrimary}
                onClick={() =>
                  updatePortal((prev) => ({
                    ...prev,
                    currentUserId: null,
                    currentAdminId: null,
                    authPortal: 'admin',
                    authMode: 'login',
                  }))
                }
              >
                Open Admin Login to Approve
              </button>
              <button type="button" className={btnSecondary} onClick={() => syncFromBackend(true)}>
                Refresh Status
              </button>
            </div>
            <button type="button" className={btnSecondary} onClick={handleLogout}>
              Logout &amp; Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  };

  // ==========================================================================
  // View 3: Distributor Dashboard Pages
  // ==========================================================================

  const renderOrderIdButton = (id: string) => (
    <button
      type="button"
      className="font-mono tabular-nums font-semibold text-green-700 hover:text-green-800 underline underline-offset-4 decoration-green-700/40 cursor-pointer"
      onClick={() => setModalState({ type: 'order-bill', orderId: id })}
    >
      {id}
    </button>
  );

  const renderDistributorContent = (seller: SellerAccount) => {
    const lowStockItems = sellerCatalog.filter((i) => i.stock <= i.lowStockThreshold || !i.available);
    const pendingOrders = sellerOrders.filter((o) => o.status === 'pending');
    const activeAccepted = sellerOrders.filter((o) => o.status === 'accepted' || o.status === 'out_for_delivery');

    const goToOrderStatus = (
      subtab: OrderSubtab,
      filter?: 'all' | 'pending' | 'accepted' | 'out_for_delivery'
    ) => {
      updatePortal((prev) => ({
        ...prev,
        activeTab: 'orders',
        activeSubtab: { ...prev.activeSubtab, orders: subtab },
        orderFilter: filter ?? prev.orderFilter,
      }));
    };

    if (state.activeTab === 'home') {
      const closedGross = sellerClosedOrders.reduce((s, o) => s + Number(o.grossTotal || 0), 0);
      const activeGross = activeAccepted.reduce((s, o) => s + orderTotals(o.items).gross, 0);
      const totalGross = closedGross + activeGross;
      const totalNet = Math.round(totalGross * (1 - COMMISSION_RATE) * 100) / 100;

      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Home With Dashboard</h1>
              <p className="text-sm text-slate-600 mt-1">
                {seller.shopName} · Service Pincode {seller.pincode} · Commission 10% per delivered order
              </p>
            </div>
            <button
              type="button"
              className={btnPrimary}
              onClick={() =>
                updatePortal((prev) => ({
                  ...prev,
                  activeTab: 'catalog',
                  activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-add' },
                }))
              }
            >
              Add Grocery Item
            </button>
          </div>

          {pendingOrders.length > 0 && (
            <div
              className="bg-amber-50 border border-amber-200 rounded-lg px-5 py-4 flex items-center justify-between gap-4 flex-wrap"
              role="region"
              aria-label="Order Notification"
            >
              <div>
                <strong className="block text-sm text-slate-900">
                  {pendingOrders.length} new grocery {pendingOrders.length === 1 ? 'order' : 'orders'} waiting for
                  acceptance
                </strong>
                <span className="block text-xs text-slate-600 mt-0.5">
                  Review items and accept to dispatch the common Zopzy delivery team, or reject if out of stock.
                </span>
              </div>
              <button
                type="button"
                className={btnPrimarySm}
                onClick={() => goToOrderStatus('orders-active', 'pending')}
              >
                Review Pending Orders
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => goToOrderStatus('orders-completed')}
              className="text-left bg-white border border-slate-200 hover:border-green-300 rounded-lg p-5 cursor-pointer transition-colors"
            >
              <div className="text-xs font-medium text-slate-600">Total Gross Sales</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINRWhole(totalGross)}
              </div>
              <div className="text-xs text-slate-500">
                {activeAccepted.length} active + {sellerClosedOrders.length} completed orders →
              </div>
            </button>
            <button
              type="button"
              onClick={() => updatePortal((prev) => ({ ...prev, activeTab: 'payout' }))}
              className="text-left bg-white border border-slate-200 hover:border-green-300 rounded-lg p-5 cursor-pointer transition-colors"
            >
              <div className="text-xs font-medium text-slate-600">Net Distributor Earnings</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINRWhole(totalNet)}
              </div>
              <div className="text-xs text-slate-500">After 10% Zopzy commission · View payout →</div>
            </button>
            <button
              type="button"
              onClick={() => goToOrderStatus('orders-active', 'pending')}
              className="text-left bg-white border border-slate-200 hover:border-amber-300 rounded-lg p-5 cursor-pointer transition-colors"
            >
              <div className="text-xs font-medium text-slate-600">Pending Order Approvals</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {pendingOrders.length}
              </div>
              <div className="text-xs text-slate-500">Requires Accept or Reject →</div>
            </button>
            <button
              type="button"
              onClick={() =>
                updatePortal((prev) => ({
                  ...prev,
                  activeTab: 'catalog',
                  catalogStockFilter: 'low',
                  activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-add' },
                }))
              }
              className="text-left bg-white border border-slate-200 hover:border-amber-300 rounded-lg p-5 cursor-pointer transition-colors"
            >
              <div className="text-xs font-medium text-slate-600">Stock Alerts</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {lowStockItems.length}
              </div>
              <div className="text-xs text-slate-500">Low stock or out-of-stock SKUs →</div>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-5 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Incoming Orders Queue</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Click any Order ID for full bill-wise details</p>
                </div>
                <button
                  type="button"
                  className={btnGhostSm}
                  onClick={() =>
                    updatePortal((prev) => ({
                      ...prev,
                      activeTab: 'orders',
                      activeSubtab: { ...prev.activeSubtab, orders: 'orders-active' },
                    }))
                  }
                >
                  View All Orders
                </button>
              </div>

              {pendingOrders.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No pending order requests</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Customer grocery orders placed via Zopzy or dispatched from Admin will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {pendingOrders.map((order) => {
                    const { gross, commission, net } = orderTotals(order.items);
                    return (
                      <div key={order.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold text-slate-900">
                              {renderOrderIdButton(order.id)} · {order.customerName}
                            </div>
                            <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                              <span>{order.createdAt}</span>
                              <span aria-hidden="true">·</span>
                              <span>{order.items.length} items</span>
                            </div>
                          </div>
                          <StatusTag tone="warn">Pending Action</StatusTag>
                        </div>
                        <div className="text-xs text-slate-600">
                          {order.items.map((it) => `${it.qty} × ${it.name}`).join(' · ')}
                        </div>
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-800">
                            <span>
                              Bill <strong className="font-mono tabular-nums">{formatINR(gross)}</strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Zopzy Fee <span className="font-mono tabular-nums">-{formatINR(commission)}</span>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Net <strong className="font-mono tabular-nums text-green-700">{formatINR(net)}</strong>
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              className={btnDangerSm}
                              onClick={() => {
                                setRejectReason('Item(s) currently out of stock');
                                setModalState({ type: 'reject-order', orderId: order.id });
                              }}
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              className={btnPrimarySm}
                              onClick={() => handleAcceptOrder(order.id)}
                            >
                              Accept Order
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="flex flex-col gap-5">
              <section className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Stock Alerts</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Items at or below reorder threshold</p>
                  </div>
                  <button
                    type="button"
                    className={btnGhostSm}
                    onClick={() =>
                      updatePortal((prev) => ({
                        ...prev,
                        activeTab: 'catalog',
                        activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-add' },
                      }))
                    }
                  >
                    Manage Stock
                  </button>
                </div>

                {lowStockItems.length === 0 ? (
                  <p className="text-sm text-slate-500">No low-stock alerts right now.</p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {lowStockItems.slice(0, 4).map((item) => {
                      const st = getStockStatus(item);
                      return (
                        <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="text-sm font-semibold text-slate-900">{item.name}</div>
                              <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                                <span>{item.category}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{item.stock} units left</span>
                              </div>
                            </div>
                            <StatusTag tone={st.tone}>{st.label}</StatusTag>
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              className={btnSecondarySm}
                              onClick={() => handleAdjustStock(item.id, 15)}
                            >
                              +15 Restock
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between gap-3 pb-3.5 mb-3 border-b border-slate-200">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Category Stock Levels</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Total inventory units across grocery categories</p>
                  </div>
                </div>
                {sellerCatalog.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">No catalog items to visualize.</p>
                ) : (
                  <div className="h-[220px] w-full pt-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={(() => {
                          const map = new Map<string, number>();
                          for (const item of sellerCatalog) {
                            const cat = item.category || 'Grocery';
                            map.set(cat, (map.get(cat) || 0) + Math.max(0, item.stock));
                          }
                          return Array.from(map.entries()).map(([category, stock]) => ({
                            category: category.length > 16 ? category.slice(0, 15) + '…' : category,
                            fullCategory: category,
                            stock,
                          }));
                        })()}
                        margin={{ top: 10, right: 10, left: -15, bottom: 25 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis
                          dataKey="category"
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          angle={-20}
                          textAnchor="end"
                          interval={0}
                        />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                        <Tooltip
                          formatter={(value: any) => [`${value} units`, 'Stock']}
                          labelFormatter={(label, payload) => payload?.[0]?.payload?.fullCategory || label}
                          contentStyle={{ backgroundColor: '#0f172a', color: '#fff', borderRadius: '6px', fontSize: '12px', border: 'none' }}
                        />
                        <Bar dataKey="stock" fill="#15803d" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>

              <section className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Shop Timing &amp; Dispatch</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Controls customer visibility on Zopzy app</p>
                  </div>
                  <button
                    type="button"
                    className={btnSecondarySm}
                    onClick={() => setModalState({ type: 'shop-timing' })}
                  >
                    Edit Timing
                  </button>
                </div>
                <div className="flex flex-col gap-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Operating Hours</span>
                    <strong className="font-mono tabular-nums text-slate-900">
                      {seller.openTime} – {seller.closeTime}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Store Order Status</span>
                    <StatusTag tone={seller.isShopOpen ? 'success' : 'danger'}>
                      {seller.isShopOpen ? 'Accepting Orders' : 'Shop Paused'}
                    </StatusTag>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Delivery Logistics</span>
                    <strong className="text-slate-900">Common Zopzy Delivery Team</strong>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </>
      );
    }

    if (state.activeTab === 'orders') {
      const sub = state.activeSubtab.orders || 'orders-active';
      const pendingStatusCount = sellerOrders.filter((o) => o.status === 'pending').length;
      const acceptedStatusCount = sellerOrders.filter((o) => o.status === 'accepted').length;
      const dispatchStatusCount = sellerOrders.filter((o) => o.status === 'out_for_delivery').length;

      const statusPipeline = (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5" aria-label="Status-wise order links">
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-active', 'pending')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-active' && state.orderFilter === 'pending'
                ? 'bg-amber-50 border-amber-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Pending</div>
            <div className="font-mono tabular-nums text-lg font-bold text-amber-700 mt-0.5">{pendingStatusCount}</div>
          </button>
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-active', 'accepted')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-active' && state.orderFilter === 'accepted'
                ? 'bg-blue-50 border-blue-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Accepted Pool</div>
            <div className="font-mono tabular-nums text-lg font-bold text-blue-700 mt-0.5">{acceptedStatusCount}</div>
          </button>
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-active', 'out_for_delivery')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-active' && state.orderFilter === 'out_for_delivery'
                ? 'bg-green-50 border-green-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Out for Delivery</div>
            <div className="font-mono tabular-nums text-lg font-bold text-green-700 mt-0.5">{dispatchStatusCount}</div>
          </button>
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-completed')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-completed'
                ? 'bg-green-50 border-green-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Completed</div>
            <div className="font-mono tabular-nums text-lg font-bold text-green-700 mt-0.5">
              {sellerClosedOrders.length}
            </div>
          </button>
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-closed')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-closed'
                ? 'bg-slate-100 border-slate-400'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Closed Ledger</div>
            <div className="font-mono tabular-nums text-lg font-bold text-slate-900 mt-0.5">
              {sellerClosedOrders.length}
            </div>
          </button>
          <button
            type="button"
            onClick={() => goToOrderStatus('orders-cancelled')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              sub === 'orders-cancelled'
                ? 'bg-red-50 border-red-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Cancelled</div>
            <div className="font-mono tabular-nums text-lg font-bold text-red-700 mt-0.5">
              {sellerCancelledOrders.length}
            </div>
          </button>
        </div>
      );

      const subNav = (
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap" role="tablist">
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'orders-active' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => goToOrderStatus('orders-active', 'all')}
          >
            a. Orders ({sellerOrders.length})
          </button>
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'orders-completed' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => goToOrderStatus('orders-completed')}
          >
            b. Completed Orders ({sellerClosedOrders.length})
          </button>
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'orders-closed' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => goToOrderStatus('orders-closed')}
          >
            c. Closed Orders ({sellerClosedOrders.length})
          </button>
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'orders-cancelled' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => goToOrderStatus('orders-cancelled')}
          >
            d. Cancelled Orders ({sellerCancelledOrders.length})
          </button>
        </div>
      );

      if (sub === 'orders-completed') {
        const settledCount = sellerClosedOrders.filter(
          (o) => orderSettlementStatusMap.get(o.id) === 'settled'
        ).length;
        const readyCount = sellerClosedOrders.length - settledCount;

        const cq = state.completedOrderSearch.trim().toLowerCase();
        const filteredCompleted = sellerClosedOrders.filter((o) => {
          const st = orderSettlementStatusMap.get(o.id) || 'ready';
          const statusOk =
            state.completedOrderFilter === 'all' ||
            (state.completedOrderFilter === 'settled' && st === 'settled') ||
            (state.completedOrderFilter === 'ready_payout' && st !== 'settled');
          const queryOk =
            !cq ||
            o.id.toLowerCase().includes(cq) ||
            o.invoiceNo.toLowerCase().includes(cq) ||
            o.customerName.toLowerCase().includes(cq);
          return statusOk && queryOk;
        });

        const totalGross = filteredCompleted.reduce((s, o) => s + Number(o.grossTotal || 0), 0);
        const totalComm = filteredCompleted.reduce((s, o) => s + Number(o.commissionAmount || 0), 0);
        const totalNet = filteredCompleted.reduce((s, o) => s + Number(o.netEarnings || 0), 0);

        return (
          <>
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Order Management · Completed Orders</h1>
                <p className="text-sm text-slate-600 mt-1">
                  Delivered orders linked by completion &amp; settlement status · Click any Order ID for bill invoice
                </p>
              </div>
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => {
                    exportClosedOrdersCsv(sellerClosedOrders, { includeArea: false });
                    showToast('Exported zopzy-commission-report.csv');
                  }}
                >
                  <Download className="w-4 h-4" /> Export CSV
                </button>
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={() => updatePortal((prev) => ({ ...prev, activeTab: 'payout' }))}
                >
                  Go to Payout ({readyCount} Ready)
                </button>
              </div>
            </div>

            {statusPipeline}
            <div>{subNav}</div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap">
                  {(
                    [
                      ['all', `All Completed (${sellerClosedOrders.length})`],
                      ['ready_payout', `Unsettled / Requested (${readyCount})`],
                      ['settled', `Payout Settled (${settledCount})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        state.completedOrderFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      onClick={() => updatePortal((prev) => ({ ...prev, completedOrderFilter: val }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="w-full sm:w-72">
                  <input
                    type="search"
                    className={inputClass}
                    placeholder="Search Order ID, Invoice, customer..."
                    value={state.completedOrderSearch}
                    onChange={(e) => updatePortal((prev) => ({ ...prev, completedOrderSearch: e.target.value }))}
                  />
                </div>
              </div>

              <div className="pb-3.5 mb-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs text-slate-500">
                  Gross <span className="font-mono tabular-nums">{formatINR(totalGross)}</span> · Zopzy Fee (10%){' '}
                  <span className="font-mono tabular-nums text-red-700">-{formatINR(totalComm)}</span> · Net{' '}
                  <strong className="font-mono tabular-nums text-green-700">{formatINR(totalNet)}</strong>
                </p>
              </div>

              {filteredCompleted.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No completed orders match this status</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Orders marked Delivered from Active Orders appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Order ID</th>
                        <th className="py-2.5 px-3">Invoice</th>
                        <th className="py-2.5 px-3">Customer &amp; Items</th>
                        <th className="py-2.5 px-3">Zopzy Delivery Partner</th>
                        <th className="py-2.5 px-3">Completed At</th>
                        <th className="py-2.5 px-3 text-right">Gross Bill</th>
                        <th className="py-2.5 px-3 text-right">Net Credit</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Bill</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCompleted.map((o) => {
                        const settleState = orderSettlementStatusMap.get(o.id) || 'ready';
                        return (
                          <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                            <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                            <td className="py-3 px-3 font-mono text-xs text-slate-600">{o.invoiceNo}</td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-900">{o.customerName}</div>
                              <div className="text-xs text-slate-500">{o.itemsCount} items</div>
                            </td>
                            <td className="py-3 px-3">{o.deliveryPartner}</td>
                            <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.deliveredAt}</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-green-700">
                              {formatINR(o.netEarnings)}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <StatusTag tone="success">Completed</StatusTag>
                                <StatusTag tone={settleState === 'settled' ? 'info' : 'warn'}>
                                  {settleState === 'settled'
                                    ? 'Settled'
                                    : settleState === 'pending_payout'
                                      ? 'Payout Requested'
                                      : 'Payout Ready'}
                                </StatusTag>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <button
                                type="button"
                                className={btnSecondarySm}
                                onClick={() => setModalState({ type: 'order-bill', orderId: o.id })}
                              >
                                View Bill
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        );
      }

      if (sub === 'orders-closed') {
        const totalGross = sellerClosedOrders.reduce((s, o) => s + Number(o.grossTotal || 0), 0);
        const totalComm = sellerClosedOrders.reduce((s, o) => s + Number(o.commissionAmount || 0), 0);
        const totalNet = sellerClosedOrders.reduce((s, o) => s + Number(o.netEarnings || 0), 0);

        return (
          <>
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Order Management · Closed Orders</h1>
                <p className="text-sm text-slate-600 mt-1">
                  Click any Order ID to inspect the full bill-wise invoice and commission details
                </p>
              </div>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => {
                  exportClosedOrdersCsv(sellerClosedOrders, { includeArea: false });
                  showToast('Exported zopzy-commission-report.csv');
                }}
              >
                <Download className="w-4 h-4" /> Export Commission CSV
              </button>
            </div>

            {statusPipeline}
            <div>{subNav}</div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="pb-3.5 mb-4 border-b border-slate-200">
                <h2 className="text-base font-bold text-slate-900">Delivered Orders Ledger</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Gross <span className="font-mono tabular-nums">{formatINR(totalGross)}</span> · Zopzy Commission{' '}
                  <span className="font-mono tabular-nums">-{formatINR(totalComm)}</span> · Net Earned{' '}
                  <strong className="font-mono tabular-nums text-slate-900">{formatINR(totalNet)}</strong>
                </p>
              </div>

              {sellerClosedOrders.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No closed orders yet</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Delivered orders appear here once handed over and completed by Zopzy delivery partners.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Order ID</th>
                        <th className="py-2.5 px-3">Customer &amp; Items</th>
                        <th className="py-2.5 px-3">Zopzy Delivery Partner</th>
                        <th className="py-2.5 px-3">Delivered At</th>
                        <th className="py-2.5 px-3 text-right">Gross Bill</th>
                        <th className="py-2.5 px-3 text-right">Zopzy Fee (10%)</th>
                        <th className="py-2.5 px-3 text-right">Net Credit</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sellerClosedOrders.map((o) => (
                        <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{o.customerName}</div>
                            <div className="text-xs text-slate-500">{o.itemsCount} items</div>
                          </td>
                          <td className="py-3 px-3">{o.deliveryPartner}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.deliveredAt}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700">
                            -{formatINR(o.commissionAmount)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-green-700">
                            {formatINR(o.netEarnings)}
                          </td>
                          <td className="py-3 px-3">
                            <StatusTag tone="success">Delivered &amp; Closed</StatusTag>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        );
      }

      if (sub === 'orders-cancelled') {
        return (
          <>
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Order Management · Cancelled Orders</h1>
                <p className="text-sm text-slate-600 mt-1">Click any Order ID to inspect the cancelled bill details</p>
              </div>
            </div>

            {statusPipeline}
            <div>{subNav}</div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              {sellerCancelledOrders.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No cancelled orders</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Rejected or customer-cancelled orders will be recorded here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Order ID</th>
                        <th className="py-2.5 px-3">Customer &amp; Items</th>
                        <th className="py-2.5 px-3">Cancelled By</th>
                        <th className="py-2.5 px-3">Reason</th>
                        <th className="py-2.5 px-3">Timestamp</th>
                        <th className="py-2.5 px-3 text-right">Order Value</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sellerCancelledOrders.map((o) => (
                        <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{o.customerName}</div>
                            <div className="text-xs text-slate-500">{o.itemsCount} items</div>
                          </td>
                          <td className="py-3 px-3">{o.cancelledBy}</td>
                          <td className="py-3 px-3">{o.reason}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.cancelledAt}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                          <td className="py-3 px-3">
                            <StatusTag tone="danger">Cancelled</StatusTag>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        );
      }

      const q = state.orderSearch.trim().toLowerCase();
      const filteredOrders = sellerOrders.filter((o) => {
        const statusOk = state.orderFilter === 'all' || o.status === state.orderFilter;
        const queryOk =
          !q ||
          o.id.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q);
        return statusOk && queryOk;
      });

      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Order Management · Orders</h1>
              <p className="text-sm text-slate-600 mt-1">
                Click any Order ID for full bill-wise breakdown · Accept orders to notify the Zopzy delivery team
              </p>
            </div>
            <button type="button" className={btnSecondary} onClick={() => syncFromBackend(true)}>
              Refresh Orders
            </button>
          </div>

          {statusPipeline}
          <div>{subNav}</div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap">
                {(
                  [
                    ['all', 'All Active'],
                    ['pending', 'Pending'],
                    ['accepted', 'Zopzy Pool'],
                    ['out_for_delivery', 'Out for Delivery'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      state.orderFilter === val
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    onClick={() => updatePortal((prev) => ({ ...prev, orderFilter: val }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="w-full sm:w-72">
                <input
                  type="search"
                  className={inputClass}
                  placeholder="Search Order ID or customer..."
                  value={state.orderSearch}
                  onChange={(e) => updatePortal((prev) => ({ ...prev, orderSearch: e.target.value }))}
                />
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No active orders found</strong>
                <p className="text-xs text-slate-500 mt-1">Customer grocery orders placed via Zopzy will appear here.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredOrders.map((order) => {
                  const { gross, commission, net } = orderTotals(order.items);
                  const meta =
                    order.status === 'pending'
                      ? { tone: 'warn' as const, label: 'Awaiting Acceptance' }
                      : order.status === 'accepted'
                        ? { tone: 'info' as const, label: 'Ready · Zopzy Delivery Pool' }
                        : { tone: 'success' as const, label: 'Out for Delivery' };

                  return (
                    <div key={order.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {renderOrderIdButton(order.id)} · {order.customerName}
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                            <span>{order.createdAt}</span>
                            {order.deliveryPartner && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Fleet: <strong className="text-slate-700">{order.deliveryPartner}</strong>
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <StatusTag tone={meta.tone}>{meta.label}</StatusTag>
                      </div>

                      <div className="text-xs text-slate-600">
                        {order.items.map((it) => `${it.qty} × ${it.name} (${formatINR(it.price)})`).join(' · ')}
                      </div>

                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-800">
                          <span>
                            Gross <strong className="font-mono tabular-nums">{formatINR(gross)}</strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Zopzy Commission (10%) <span className="font-mono tabular-nums">-{formatINR(commission)}</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Your Net <strong className="font-mono tabular-nums text-green-700">{formatINR(net)}</strong>
                          </span>
                        </div>

                        <div className="flex gap-2 flex-wrap">
                          {order.status === 'pending' ? (
                            <>
                              <button
                                type="button"
                                className={btnDangerSm}
                                onClick={() => {
                                  setRejectReason('Item(s) currently out of stock');
                                  setModalState({ type: 'reject-order', orderId: order.id });
                                }}
                              >
                                Reject Order
                              </button>
                              <button
                                type="button"
                                className={btnPrimarySm}
                                onClick={() => handleAcceptOrder(order.id)}
                              >
                                Accept &amp; Notify Zopzy Fleet
                              </button>
                            </>
                          ) : order.status === 'accepted' ? (
                            <button
                              type="button"
                              className={btnSecondarySm}
                              onClick={() => handleDispatchOrder(order.id)}
                            >
                              Handover to Zopzy Rider
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={btnPrimarySm}
                              onClick={() => handleCompleteDelivery(order.id)}
                            >
                              Mark Delivered &amp; Credit Payout
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      );
    }

    if (state.activeTab === 'catalog') {
      const sub = state.activeSubtab.catalog || 'catalog-add';
      const subNav = (
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap" role="tablist">
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'catalog-add' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() =>
              updatePortal((prev) => ({
                ...prev,
                activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-add' },
              }))
            }
          >
            a. Add Items &amp; Inventory ({sellerCatalog.length})
          </button>
          <button
            type="button"
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
              sub === 'catalog-deleted' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() =>
              updatePortal((prev) => ({
                ...prev,
                activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-deleted' },
              }))
            }
          >
            b. Deleted Item ({sellerDeletedCatalog.length})
          </button>
        </div>
      );

      if (sub === 'catalog-deleted') {
        return (
          <>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Catalog Management · Deleted Items</h1>
              <p className="text-sm text-slate-600 mt-1">
                Restore discontinued or removed grocery items back into your active catalog
              </p>
            </div>
            <div>{subNav}</div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              {sellerDeletedCatalog.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No deleted items in archive</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Items removed from your active grocery catalog will appear here for safe restoration.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">ID / SKU</th>
                        <th className="py-2.5 px-3">Product Name</th>
                        <th className="py-2.5 px-3">Category &amp; Type</th>
                        <th className="py-2.5 px-3">Deleted On</th>
                        <th className="py-2.5 px-3 text-right">Price / MRP</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sellerDeletedCatalog.map((item) => (
                        <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3 font-mono text-xs">
                            <div className="font-semibold text-slate-900">{item.id}</div>
                            <div className="text-slate-500">{item.sku} · {item.sellerId || seller.id}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-3">
                              <CatalogThumb url={item.img_url} alt={item.name} />
                              <div>
                                <div className="font-semibold text-slate-900">{item.name}</div>
                                <div className="text-xs text-slate-500">
                                  Unit: {item.unit || '—'} · {item.deleteReason || 'Removed by seller'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-slate-900">{item.category}</div>
                            <div className="text-xs text-slate-500">{item.type || 'Grocery'}</div>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{item.deletedAt}</td>
                          <td className="py-3 px-3 text-right">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">{formatINR(item.price)}</div>
                            <div className="font-mono tabular-nums text-xs text-slate-400 line-through">{formatINR(item.mrp)}</div>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex gap-2">
                              <button
                                type="button"
                                className={btnPrimarySm}
                                onClick={() => handleRestoreItem(item.id)}
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                className={btnDangerSm}
                                onClick={() => handlePurgeItem(item.id)}
                              >
                                Remove Forever
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        );
      }

      const q = state.catalogSearch.trim().toLowerCase();
      const filteredCatalog = sellerCatalog.filter((item) => {
        const catOk = state.catalogCategory === 'all' || item.category === state.catalogCategory;
        const stockOk =
          state.catalogStockFilter === 'all' ||
          (state.catalogStockFilter === 'low' && item.stock > 0 && item.stock <= item.lowStockThreshold) ||
          (state.catalogStockFilter === 'out' && (item.stock <= 0 || !item.available));
        const searchOk =
          !q ||
          item.name.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.type.toLowerCase().includes(q) ||
          item.unit.toLowerCase().includes(q) ||
          item.sellerId.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q);
        return catOk && stockOk && searchOk;
      });

      return (
        <>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Catalog Management · Add Items</h1>
            <p className="text-sm text-slate-600 mt-1">
              Manage ID, sellerId, SKU, name, category, type, unit, MRP, price, stock, low-stock threshold, available &amp; img_url
            </p>
          </div>
          <div>{subNav}</div>

          <datalist id="catalog-category-options">
            {catalogCategoryOptions.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <datalist id="catalog-type-options">
            {catalogTypeOptions.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>

          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="pb-3.5 mb-4 border-b border-slate-200">
                <h2 className="text-base font-bold text-slate-900">Add New Grocery Item</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Seller ID: <span className="font-mono font-semibold text-slate-700">{seller.id}</span>
                </p>
              </div>
              <form onSubmit={handleAddItem} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-name">
                    Item Name
                  </label>
                  <input className={inputClass} id="item-name" name="name" type="text" placeholder="e.g. Organic Toor Dal" required />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-cat">
                      Grocery Category
                    </label>
                    <input
                      className={inputClass}
                      id="item-cat"
                      name="category"
                      type="text"
                      list="catalog-category-options"
                      defaultValue={GROCERY_CATEGORIES[0]}
                      placeholder="Select or enter category"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-type">
                      Product Type
                    </label>
                    <input
                      className={inputClass}
                      id="item-type"
                      name="type"
                      type="text"
                      list="catalog-type-options"
                      defaultValue="Grocery"
                      placeholder="Grocery"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-unit">
                      Pack Size / Unit
                    </label>
                    <input className={inputClass} id="item-unit" name="unit" type="text" placeholder="1 kg or 5" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-sku">
                      SKU Code
                    </label>
                    <input className={`${inputClass} font-mono`} id="item-sku" name="sku" type="text" placeholder="ZOP-DL12" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-mrp">
                      MRP (₹)
                    </label>
                    <input className={`${inputClass} font-mono`} id="item-mrp" name="mrp" type="number" min="1" step="0.5" placeholder="180" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-price">
                      Selling Price (₹)
                    </label>
                    <input className={`${inputClass} font-mono`} id="item-price" name="price" type="number" min="1" step="0.5" placeholder="162" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-stock">
                      Opening Stock
                    </label>
                    <input className={`${inputClass} font-mono`} id="item-stock" name="stock" type="number" min="0" defaultValue={25} required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-alert">
                      Low Stock Alert At
                    </label>
                    <input className={`${inputClass} font-mono`} id="item-alert" name="lowStockThreshold" type="number" min="1" defaultValue={8} required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-avail">
                      Available
                    </label>
                    <select className={inputClass} id="item-avail" name="available" defaultValue="true">
                      <option value="true">Available</option>
                      <option value="false">Unavailable</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="item-img">
                      Image URL (img_url)
                    </label>
                    <input className={inputClass} id="item-img" name="img_url" type="url" placeholder="https://..." />
                  </div>
                </div>
                <button type="submit" className={`${btnPrimary} w-full`}>
                  Add Item to Catalog
                </button>
              </form>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="pb-3.5 mb-4 border-b border-slate-200">
                <h2 className="text-base font-bold text-slate-900">Active Grocery Inventory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {sellerCatalog.length} active SKUs across {catalogCategoryOptions.length} categories
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                <select
                  className="min-h-[40px] px-3 py-1.5 bg-white border border-slate-300 rounded-md text-sm text-slate-900"
                  value={state.catalogCategory}
                  onChange={(e) => updatePortal((prev) => ({ ...prev, catalogCategory: e.target.value }))}
                >
                  <option value="all">All Categories</option>
                  {catalogCategoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                  {(
                    [
                      ['all', 'All'],
                      ['low', 'Low Stock'],
                      ['out', 'Out of Stock'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        state.catalogStockFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      onClick={() => updatePortal((prev) => ({ ...prev, catalogStockFilter: val }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <input
                  type="search"
                  className="min-h-[40px] px-3 py-1.5 bg-white border border-slate-300 rounded-md text-sm text-slate-900 w-full sm:w-52"
                  placeholder="Search ID, SKU, name, type..."
                  value={state.catalogSearch}
                  onChange={(e) => updatePortal((prev) => ({ ...prev, catalogSearch: e.target.value }))}
                />
              </div>

              {filteredCatalog.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No catalog items yet</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    Use the form on the left to add your grocery products.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Product &amp; ID / SKU</th>
                        <th className="py-2.5 px-3">Category / Type / Unit</th>
                        <th className="py-2.5 px-3 text-right">Price / MRP</th>
                        <th className="py-2.5 px-3">Stock / Alert</th>
                        <th className="py-2.5 px-3">Available</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCatalog.map((item) => {
                        const st = getStockStatus(item);
                        return (
                          <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-3">
                                <CatalogThumb url={item.img_url} alt={item.name} />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900">{item.name}</div>
                                  <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5 font-mono">
                                    <span>{item.id}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{item.sku}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{item.sellerId || seller.id}</span>
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="text-slate-900 font-medium">{item.category}</div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {item.type || 'Grocery'} · Unit: {item.unit || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <div className="font-mono tabular-nums font-semibold text-slate-900">
                                {formatINR(item.price)}
                              </div>
                              <div className="font-mono tabular-nums text-xs text-slate-400 line-through">
                                {formatINR(item.mrp)}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label="Decrease stock"
                                  className="w-7 h-7 border border-slate-300 bg-white hover:bg-slate-100 rounded grid place-items-center cursor-pointer"
                                  onClick={() => handleAdjustStock(item.id, -1)}
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="font-mono tabular-nums min-w-[28px] text-center font-semibold">
                                  {item.stock}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Increase stock"
                                  className="w-7 h-7 border border-slate-300 bg-white hover:bg-slate-100 rounded grid place-items-center cursor-pointer"
                                  onClick={() => handleAdjustStock(item.id, 1)}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="text-[11px] font-mono text-slate-400 mt-1">
                                Alert ≤ {item.lowStockThreshold}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-col items-start gap-1">
                                <StatusTag tone={st.tone}>{st.label}</StatusTag>
                                <button
                                  type="button"
                                  onClick={() => handleToggleItemAvailable(item.id)}
                                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
                                >
                                  {item.available ? 'Set Unavailable' : 'Set Available'}
                                </button>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  className={btnSecondarySm}
                                  onClick={() => setModalState({ type: 'edit-item', itemId: item.id })}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className={btnDangerSm}
                                  onClick={() => handleDeleteItem(item.id)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      );
    }

    if (state.activeTab === 'payout') {
      const sellerSummary = getSellerPayoutSummary(seller.id);

      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Payout &amp; Commission Reports</h1>
              <p className="text-sm text-slate-600 mt-1">
                Automatic 10% Zopzy platform commission per successful delivery · Settlement to {seller.upiId}
              </p>
            </div>
            <div className="flex gap-2.5 flex-wrap">
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setModalState({ type: 'payout-bank' })}
              >
                Update Bank / UPI
              </button>
              <button
                type="button"
                className={btnPrimary}
                disabled={sellerSummary.availableBalance <= 0}
                onClick={handleRequestPayout}
              >
                Request Payout ({formatINR(sellerSummary.availableBalance)})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Available Payout Balance</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-green-700 my-2">
                {formatINR(sellerSummary.availableBalance)}
              </div>
              <div className="text-xs text-slate-500">
                {sellerSummary.pendingTotal > 0
                  ? `${formatINR(sellerSummary.pendingTotal)} pending Admin release`
                  : 'Ready to request bank/UPI transfer'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Total Settled Payouts</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINR(sellerSummary.paidTotal)}
              </div>
              <div className="text-xs text-slate-500">
                {sellerPayouts.filter((p) => p.status.toLowerCase() === 'paid').length} paid settlements
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Delivered Gross Sales</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINR(sellerSummary.grossSales)}
              </div>
              <div className="text-xs text-slate-500">{sellerClosedOrders.length} completed orders</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Zopzy Commission (10%)</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINR(sellerSummary.commissionDeducted)}
              </div>
              <div className="text-xs text-slate-500">Deducted on successful orders only</div>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Payout History</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bank account: {seller.bankAccount} · UPI: {seller.upiId}
              </p>
            </div>
            {sellerPayouts.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No payouts settled yet</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Once orders are delivered, your net balance becomes available for payout.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Payout ID</th>
                      <th className="py-2.5 px-3">Settlement Period</th>
                      <th className="py-2.5 px-3">Timestamp</th>
                      <th className="py-2.5 px-3">Mode &amp; UTR Reference</th>
                      <th className="py-2.5 px-3 text-right">Gross Sales</th>
                      <th className="py-2.5 px-3 text-right">Commission</th>
                      <th className="py-2.5 px-3 text-right">Net Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sellerPayouts.map((p) => {
                      const stLower = String(p.status || 'Paid').toLowerCase();
                      const tone =
                        stLower === 'paid' ? 'success' : stLower === 'rejected' ? 'danger' : 'warn';
                      return (
                        <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3 font-mono font-semibold">{p.id}</td>
                          <td className="py-3 px-3">{p.period}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{p.settledAt}</td>
                          <td className="py-3 px-3">
                            <div>{p.mode}</div>
                            <div className="font-mono text-xs text-slate-500">{p.utr}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(p.grossAmount)}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700">
                            -{formatINR(p.commissionDeducted)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-green-700">
                            {formatINR(p.netPaid)}
                          </td>
                          <td className="py-3 px-3">
                            <StatusTag tone={tone}>{p.status}</StatusTag>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">Order-Wise Commission Report</h2>
                <p className="text-xs text-slate-500 mt-0.5">Click any Order ID to view the full customer grocery bill</p>
              </div>
              <button
                type="button"
                className={btnSecondarySm}
                onClick={() => {
                  exportClosedOrdersCsv(sellerClosedOrders, { includeArea: false });
                  showToast('Exported zopzy-commission-report.csv');
                }}
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
            {sellerClosedOrders.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No delivered orders recorded</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Commission entries appear automatically when orders are marked Delivered.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Order ID</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Delivered Timestamp</th>
                      <th className="py-2.5 px-3 text-right">Gross Order</th>
                      <th className="py-2.5 px-3 text-right">Commission %</th>
                      <th className="py-2.5 px-3 text-right">Zopzy Fee</th>
                      <th className="py-2.5 px-3 text-right">Net Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sellerClosedOrders.map((o) => (
                      <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                        <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                        <td className="py-3 px-3">{o.customerName}</td>
                        <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.deliveredAt}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">10.0%</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700">
                          -{formatINR(o.commissionAmount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-green-700">
                          {formatINR(o.netEarnings)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      );
    }

    // Tab 5: Ticket
    const activeTicket =
      sellerTickets.find((t) => t.id === state.selectedTicketId) || sellerTickets[0] || null;
    const allOrderIds = [
      ...sellerOrders.map((o) => o.id),
      ...sellerClosedOrders.map((o) => o.id),
      ...sellerCancelledOrders.map((o) => o.id),
    ];

    return (
      <>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ticket · Partner Support</h1>
          <p className="text-sm text-slate-600 mt-1">
            Raise queries for Zopzy delivery dispatch, payout reconciliations, or catalog support
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Raise New Support Ticket</h2>
              <p className="text-xs text-slate-500 mt-0.5">Synced with Zopzy Admin support console</p>
            </div>
            <form onSubmit={handleCreateTicket} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="tkt-subject">
                  Subject
                </label>
                <input className={inputClass} id="tkt-subject" name="subject" type="text" placeholder="e.g. Settlement UTR query" required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="tkt-cat">
                  Issue Category
                </label>
                <select className={inputClass} id="tkt-cat" name="category">
                  <option>Order Dispute</option>
                  <option>Zopzy Delivery Partner Issue</option>
                  <option>Payout / Commission Query</option>
                  <option>Catalog / Account Support</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="tkt-order">
                    Related Order ID
                  </label>
                  <select className={`${inputClass} font-mono`} id="tkt-order" name="orderId">
                    <option value="None">None</option>
                    {allOrderIds.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="tkt-priority">
                    Priority
                  </label>
                  <select className={inputClass} id="tkt-priority" name="priority">
                    <option>Normal</option>
                    <option>High</option>
                    <option>Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-1.5" htmlFor="tkt-msg">
                  Description
                </label>
                <textarea
                  className={`${inputClass} min-h-[96px]`}
                  id="tkt-msg"
                  name="message"
                  placeholder="Describe your issue..."
                  required
                />
              </div>
              <button type="submit" className={`${btnPrimary} w-full`}>
                Submit Ticket
              </button>
            </form>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Support Tickets ({sellerTickets.length})</h2>
              <p className="text-xs text-slate-500 mt-0.5">Select a ticket to view conversation or reply</p>
            </div>

            {sellerTickets.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No support tickets raised</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Use the form on the left if you need assistance with orders or payouts.
                </p>
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-200 mb-5">
                  {sellerTickets.map((t) => {
                    const tone = t.status === 'Resolved' ? 'success' : t.status === 'In Review' ? 'info' : 'warn';
                    const isSelected = activeTicket?.id === t.id;
                    return (
                      <div
                        key={t.id}
                        className={`py-3 first:pt-0 last:pb-0 ${isSelected ? 'bg-slate-50 px-3 rounded-md' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            className="text-left flex-1 cursor-pointer"
                            onClick={() => updatePortal((prev) => ({ ...prev, selectedTicketId: t.id }))}
                          >
                            <div className="text-sm font-semibold text-slate-900">
                              <span className="font-mono">{t.id}</span> · {t.subject}
                            </div>
                            <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                              <span>{t.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>Priority: {t.priority}</span>
                              <span aria-hidden="true">·</span>
                              <span>{t.createdAt}</span>
                            </div>
                          </button>
                          <StatusTag tone={tone}>{t.status}</StatusTag>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {activeTicket && (
                  <div className="border-t border-slate-200 pt-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div>
                        <strong className="font-mono text-sm text-slate-900">{activeTicket.id}</strong> ·{' '}
                        <strong className="text-sm text-slate-900">{activeTicket.subject}</strong>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                          <span>Order Ref: {activeTicket.orderId}</span>
                          <span aria-hidden="true">·</span>
                          <span>Shop: {seller.shopName}</span>
                        </div>
                      </div>
                      {activeTicket.status !== 'Resolved' && (
                        <button
                          type="button"
                          className={btnSecondarySm}
                          onClick={() => handleResolveTicket(activeTicket.id)}
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-200 flex flex-col gap-2.5">
                      {activeTicket.messages.map((m, idx) => (
                        <div
                          key={idx}
                          className={`px-3 py-2.5 rounded-md text-xs ${
                            m.role === 'support' ? 'bg-green-50' : 'bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 mb-0.5">
                            <span>{m.sender}</span>
                            <span className="font-mono font-normal text-slate-500">{m.time}</span>
                          </div>
                          <div className="text-slate-700">{m.body}</div>
                        </div>
                      ))}
                    </div>

                    {activeTicket.status !== 'Resolved' && (
                      <form
                        onSubmit={(e) => handleReplyTicket(e, activeTicket.id, false)}
                        className="flex gap-2.5 mt-3.5"
                      >
                        <input
                          className={inputClass}
                          name="reply"
                          type="text"
                          placeholder="Write a follow-up message..."
                          required
                        />
                        <button type="submit" className={btnPrimary}>
                          Send Reply
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </>
    );
  };

  // ==========================================================================
  // View 4: Admin Workspace Pages
  // ==========================================================================

  const renderAdminContent = (admin: AdminAccount) => {
    const pendingSellers = state.sellers.filter((s) => s.approvalStatus === 'pending');
    const approvedSellers = state.sellers.filter((s) => s.approvalStatus === 'approved');
    const totalCommission = state.closedOrders.reduce((s, o) => s + Number(o.commissionAmount || 0), 0);
    const openTickets = state.tickets.filter((t) => t.status !== 'Resolved').length;

    if (state.adminTab === 'overview') {
      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Zopzy Admin Overview</h1>
              <p className="text-sm text-slate-600 mt-1">
                Platform-wide grocery distributor onboarding, live order dispatch, and 10% commission summary
              </p>
            </div>
            <div className="flex gap-2.5 flex-wrap">
              <button type="button" className={btnSecondary} onClick={openCreateOrderModal}>
                Create Customer Order
              </button>
              <button
                type="button"
                className={btnPrimary}
                onClick={() => updatePortal((prev) => ({ ...prev, adminTab: 'approvals' }))}
              >
                Review Pending Shops ({pendingSellers.length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Pending Distributor Approvals</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {pendingSellers.length}
              </div>
              <div className="text-xs text-slate-500">{approvedSellers.length} approved stores active</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Active Platform Orders</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {state.orders.length}
              </div>
              <div className="text-xs text-slate-500">
                {state.closedOrders.length} delivered · {state.cancelledOrders.length} cancelled
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Zopzy Commission Earned</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-green-700 my-2">
                {formatINR(totalCommission)}
              </div>
              <div className="text-xs text-slate-500">10% flat platform commission</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Open Partner Tickets</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {openTickets}
              </div>
              <div className="text-xs text-slate-500">{state.tickets.length} total support threads</div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-5 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Pending Distributor Applications</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Approve grocery shops so they can accept Zopzy customer orders
                  </p>
                </div>
                <button
                  type="button"
                  className={btnGhostSm}
                  onClick={() => updatePortal((prev) => ({ ...prev, adminTab: 'approvals' }))}
                >
                  Manage All Shops
                </button>
              </div>
              {pendingSellers.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No pending applications</strong>
                  <p className="text-xs text-slate-500 mt-1">
                    New grocery shop registrations from Distributor Register will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {pendingSellers.map((s) => (
                    <div key={s.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{s.shopName}</div>
                          <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                            <span>{s.ownerName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{s.phone}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">FSSAI {s.fssai || s.gstin}</span>
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                            <span>
                              {s.address} ({s.pincode})
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>UPI: {s.upiId}</span>
                          </div>
                        </div>
                        <StatusTag tone="warn">Pending</StatusTag>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          className={btnDangerSm}
                          onClick={() => {
                            setRejectSellerReason('Invalid or unverified FSSAI / GSTIN number');
                            setModalState({ type: 'reject-seller', sellerId: s.id });
                          }}
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          className={btnPrimarySm}
                          onClick={() => handleApproveSeller(s.id)}
                        >
                          Approve Shop
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Live Zopzy Delivery Pool</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Click any Order ID to inspect bill details</p>
                </div>
                <button
                  type="button"
                  className={btnGhostSm}
                  onClick={() => updatePortal((prev) => ({ ...prev, adminTab: 'orders' }))}
                >
                  All Orders
                </button>
              </div>
              {state.orders.length === 0 ? (
                <p className="text-sm text-slate-500">No active orders on the network right now.</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {state.orders.slice(0, 4).map((o) => {
                    const { gross } = orderTotals(o.items);
                    const tone = o.status === 'pending' ? 'warn' : o.status === 'accepted' ? 'info' : 'success';
                    const lbl =
                      o.status === 'pending'
                        ? 'Awaiting Store'
                        : o.status === 'accepted'
                          ? 'Fleet Pool'
                          : 'Out for Delivery';
                    return (
                      <div key={o.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {renderOrderIdButton(o.id)} · {o.customerName}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                            <span>{o.area}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatINR(gross)}</span>
                          </div>
                        </div>
                        <StatusTag tone={tone}>{lbl}</StatusTag>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </>
      );
    }

    if (state.adminTab === 'approvals') {
      const filteredSellers = state.sellers.filter(
        (s) => state.adminSellerFilter === 'all' || s.approvalStatus === state.adminSellerFilter
      );
      return (
        <>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Distributor Approvals &amp; Directory</h1>
            <p className="text-sm text-slate-600 mt-1">
              Verify grocery shop KYC, FSSAI/GSTIN numbers, and activate or reject seller accounts
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap mb-4">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((status) => {
                const count =
                  status === 'all'
                    ? state.sellers.length
                    : state.sellers.filter((s) => s.approvalStatus === status).length;
                const label = status.charAt(0).toUpperCase() + status.slice(1);
                return (
                  <button
                    key={status}
                    type="button"
                    className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      state.adminSellerFilter === status
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    onClick={() => updatePortal((prev) => ({ ...prev, adminSellerFilter: status }))}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>

            {filteredSellers.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No distributor accounts yet</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Registered grocery shops will appear here once submitted via Distributor Register.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Shop &amp; Owner</th>
                      <th className="py-2.5 px-3">Location &amp; Pincode</th>
                      <th className="py-2.5 px-3">FSSAI / GSTIN</th>
                      <th className="py-2.5 px-3">Payout UPI</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Admin Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSellers.map((s) => {
                      const tone =
                        s.approvalStatus === 'approved'
                          ? 'success'
                          : s.approvalStatus === 'pending'
                            ? 'warn'
                            : 'danger';
                      const label =
                        s.approvalStatus === 'approved'
                          ? 'Approved'
                          : s.approvalStatus === 'pending'
                            ? 'Pending'
                            : 'Rejected';
                      return (
                        <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{s.shopName}</div>
                            <div className="text-xs text-slate-500">
                              {s.ownerName} · {s.email}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div>{s.address}</div>
                            <div className="font-mono text-xs text-slate-500">
                              PIN {s.pincode} · {s.openTime}–{s.closeTime}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono text-xs">{s.fssai || s.gstin}</td>
                          <td className="py-3 px-3 text-xs">{s.upiId}</td>
                          <td className="py-3 px-3">
                            <StatusTag tone={tone}>{label}</StatusTag>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex gap-1.5">
                              {s.approvalStatus !== 'approved' && (
                                <button
                                  type="button"
                                  className={btnPrimarySm}
                                  onClick={() => handleApproveSeller(s.id)}
                                >
                                  Approve
                                </button>
                              )}
                              {s.approvalStatus !== 'rejected' && (
                                <button
                                  type="button"
                                  className={btnDangerSm}
                                  onClick={() => {
                                    setRejectSellerReason('Invalid or unverified FSSAI / GSTIN number');
                                    setModalState({ type: 'reject-seller', sellerId: s.id });
                                  }}
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      );
    }

    if (state.adminTab === 'orders') {
      const adminFilter = state.adminOrderFilter || 'all';
      const activeFiltered = state.orders.filter((o) => adminFilter === 'all' || o.status === adminFilter);
      const pendingCnt = state.orders.filter((o) => o.status === 'pending').length;
      const acceptedCnt = state.orders.filter((o) => o.status === 'accepted').length;
      const dispatchCnt = state.orders.filter((o) => o.status === 'out_for_delivery').length;

      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Platform Orders &amp; Delivery Fleet</h1>
              <p className="text-sm text-slate-600 mt-1">
                Create customer orders for approved grocery shops and track orders status-wise
              </p>
            </div>
            <button type="button" className={btnPrimary} onClick={openCreateOrderModal}>
              Create Customer Order
            </button>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-3 flex-wrap pb-3.5 mb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">Status-Wise Order Tracking</h2>
                <p className="text-xs text-slate-500 mt-0.5">Click any Order ID to view full bill-wise breakdown</p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap">
                {(
                  [
                    ['all', `All Active (${state.orders.length})`],
                    ['pending', `Pending (${pendingCnt})`],
                    ['accepted', `Zopzy Pool (${acceptedCnt})`],
                    ['out_for_delivery', `Out for Delivery (${dispatchCnt})`],
                    ['completed', `Completed (${state.closedOrders.length})`],
                    ['cancelled', `Cancelled (${state.cancelledOrders.length})`],
                  ] as Array<[AdminOrderFilter, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      adminFilter === val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    onClick={() => updatePortal((prev) => ({ ...prev, adminOrderFilter: val }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {adminFilter === 'completed' ? (
              state.closedOrders.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No completed orders yet</strong>
                  <p className="text-xs text-slate-500 mt-1">Completed deliveries appear here automatically.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Order ID</th>
                        <th className="py-2.5 px-3">Customer &amp; Area</th>
                        <th className="py-2.5 px-3">Distributor Store</th>
                        <th className="py-2.5 px-3">Completed At</th>
                        <th className="py-2.5 px-3">Delivery Fleet</th>
                        <th className="py-2.5 px-3 text-right">Gross Bill</th>
                        <th className="py-2.5 px-3 text-right">Zopzy Fee (10%)</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.closedOrders.map((o) => {
                        const store = state.sellers.find((s) => s.id === o.sellerId);
                        return (
                          <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                            <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-900">{o.customerName}</div>
                              <div className="text-xs text-slate-500">{o.area}</div>
                            </td>
                            <td className="py-3 px-3">{store ? store.shopName : o.sellerId || '—'}</td>
                            <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.deliveredAt}</td>
                            <td className="py-3 px-3">{o.deliveryPartner || 'Zopzy Fleet'}</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.commissionAmount)}</td>
                            <td className="py-3 px-3">
                              <StatusTag tone="success">Completed</StatusTag>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : adminFilter === 'cancelled' ? (
              state.cancelledOrders.length === 0 ? (
                <div className="py-10 text-center">
                  <strong className="block text-sm text-slate-900">No cancelled orders</strong>
                  <p className="text-xs text-slate-500 mt-1">Rejected or cancelled orders appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                        <th className="py-2.5 px-3">Order ID</th>
                        <th className="py-2.5 px-3">Customer &amp; Area</th>
                        <th className="py-2.5 px-3">Distributor Store</th>
                        <th className="py-2.5 px-3">Cancelled At</th>
                        <th className="py-2.5 px-3">Reason</th>
                        <th className="py-2.5 px-3 text-right">Order Value</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.cancelledOrders.map((o) => {
                        const store = state.sellers.find((s) => s.id === o.sellerId);
                        return (
                          <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                            <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-900">{o.customerName}</div>
                              <div className="text-xs text-slate-500">{o.area}</div>
                            </td>
                            <td className="py-3 px-3">{store ? store.shopName : o.sellerId || '—'}</td>
                            <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.cancelledAt}</td>
                            <td className="py-3 px-3">{o.reason}</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(o.grossTotal)}</td>
                            <td className="py-3 px-3">
                              <StatusTag tone="danger">Cancelled</StatusTag>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : activeFiltered.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No active orders in this status</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Use &ldquo;Create Customer Order&rdquo; above to place an order for an approved grocery shop.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Order ID</th>
                      <th className="py-2.5 px-3">Customer &amp; Area</th>
                      <th className="py-2.5 px-3">Distributor Store</th>
                      <th className="py-2.5 px-3">Created</th>
                      <th className="py-2.5 px-3">Delivery Fleet</th>
                      <th className="py-2.5 px-3 text-right">Gross Bill</th>
                      <th className="py-2.5 px-3 text-right">Zopzy Fee (10%)</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFiltered.map((o) => {
                      const { gross, commission } = orderTotals(o.items);
                      const store = state.sellers.find((s) => s.id === o.sellerId);
                      const tone = o.status === 'pending' ? 'warn' : o.status === 'accepted' ? 'info' : 'success';
                      const lbl =
                        o.status === 'pending'
                          ? 'Awaiting Store'
                          : o.status === 'accepted'
                            ? 'Zopzy Pool'
                            : 'Out for Delivery';
                      return (
                        <tr key={o.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3">{renderOrderIdButton(o.id)}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{o.customerName}</div>
                            <div className="text-xs text-slate-500">{o.area}</div>
                          </td>
                          <td className="py-3 px-3">{store ? store.shopName : o.sellerId || '—'}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{o.createdAt}</td>
                          <td className="py-3 px-3">{o.deliveryPartner || 'Pending store acceptance'}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(gross)}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(commission)}</td>
                          <td className="py-3 px-3">
                            <StatusTag tone={tone}>{lbl}</StatusTag>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      );
    }

    if (state.adminTab === 'payouts') {
      const closedGross = state.closedOrders.reduce((s, o) => s + Number(o.grossTotal || 0), 0);
      const closedComm = state.closedOrders.reduce((s, o) => s + Number(o.commissionAmount || 0), 0);
      const paidPayouts = state.payouts.filter((p) => String(p.status || '').toLowerCase() === 'paid');
      const pendingPayouts = state.payouts.filter((p) => {
        const st = String(p.status || '').toLowerCase();
        return st === 'pending' || st === 'processing';
      });
      const rejectedPayouts = state.payouts.filter((p) => String(p.status || '').toLowerCase() === 'rejected');

      const totalPaid = paidPayouts.reduce((s, p) => s + Number(p.netPaid || 0), 0);
      const totalPendingReq = pendingPayouts.reduce((s, p) => s + Number(p.netPaid || 0), 0);
      const unrequestedBalance = getAvailablePayoutBalance();

      const approvedSellers = state.sellers.filter((s) => s.approvalStatus === 'approved');

      const pq = state.adminPayoutSearch.trim().toLowerCase();
      const filteredPayouts = state.payouts.filter((p) => {
        const st = String(p.status || '').toLowerCase();
        const filterOk =
          state.adminPayoutFilter === 'all' ||
          (state.adminPayoutFilter === 'paid' && st === 'paid') ||
          (state.adminPayoutFilter === 'pending' && (st === 'pending' || st === 'processing')) ||
          (state.adminPayoutFilter === 'rejected' && st === 'rejected');
        const seller = state.sellers.find((s) => s.id === p.sellerId);
        const queryOk =
          !pq ||
          p.id.toLowerCase().includes(pq) ||
          p.utr.toLowerCase().includes(pq) ||
          p.mode.toLowerCase().includes(pq) ||
          p.period.toLowerCase().includes(pq) ||
          (seller?.shopName.toLowerCase().includes(pq) ?? false) ||
          (seller?.ownerName.toLowerCase().includes(pq) ?? false);
        return filterOk && queryOk;
      });

      return (
        <>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Admin Payout System &amp; Commissions</h1>
              <p className="text-sm text-slate-600 mt-1">
                Review seller payout requests, release UPI/IMPS/NEFT settlements, and audit 10% Zopzy commissions
              </p>
            </div>
            <div className="flex gap-2.5 flex-wrap">
              <button
                type="button"
                className={btnSecondary}
                onClick={() => {
                  exportClosedOrdersCsv(state.closedOrders, { includeArea: true });
                  showToast('Exported zopzy-commission-report.csv');
                }}
              >
                <Download className="w-4 h-4" /> Export Commission CSV
              </button>
              <button
                type="button"
                className={btnPrimary}
                onClick={() =>
                  setModalState({
                    type: 'admin-create-payout',
                    sellerId: approvedSellers[0]?.id,
                  })
                }
              >
                Release Seller Payout
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Closed Gross GMV</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINR(closedGross)}
              </div>
              <div className="text-xs text-slate-500">{state.closedOrders.length} delivered orders</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Platform Commission (10%)</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-green-700 my-2">
                {formatINR(closedComm)}
              </div>
              <div className="text-xs text-slate-500">Earned from successful deliveries</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Total Paid to Distributors</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 my-2">
                {formatINR(totalPaid)}
              </div>
              <div className="text-xs text-slate-500">{paidPayouts.length} settled payout batches</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-600">Pending &amp; Unsettled Payable</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-amber-700 my-2">
                {formatINR(totalPendingReq + unrequestedBalance)}
              </div>
              <div className="text-xs text-slate-500">
                {pendingPayouts.length} requested ({formatINR(totalPendingReq)}) · {formatINR(unrequestedBalance)}{' '}
                ready
              </div>
            </div>
          </div>

          {pendingPayouts.length > 0 && (
            <section className="bg-amber-50/60 border border-amber-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 pb-3.5 mb-4 border-b border-amber-200 flex-wrap">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Pending Payout Requests ({pendingPayouts.length})
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Approve &amp; enter UTR reference after transferring funds, or reject to restore seller balance
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto bg-white border border-amber-200 rounded-md">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Payout ID</th>
                      <th className="py-2.5 px-3">Distributor Shop</th>
                      <th className="py-2.5 px-3">UPI / Bank Mode</th>
                      <th className="py-2.5 px-3">Requested At</th>
                      <th className="py-2.5 px-3 text-right">Net Payable</th>
                      <th className="py-2.5 px-3 text-right">Admin Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingPayouts.map((p) => {
                      const seller = state.sellers.find((s) => s.id === p.sellerId);
                      return (
                        <tr key={p.id} className="border-b border-slate-100 last:border-b-0">
                          <td className="py-3 px-3 font-mono font-semibold">{p.id}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">
                              {seller ? seller.shopName : p.sellerId}
                            </div>
                            <div className="text-xs text-slate-500">{seller?.ownerName || 'Seller'}</div>
                          </td>
                          <td className="py-3 px-3 font-mono text-xs">{p.mode}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{p.settledAt}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {formatINR(p.netPaid)}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                className={btnPrimarySm}
                                onClick={() => setModalState({ type: 'admin-settle-payout', payoutId: p.id })}
                              >
                                Approve &amp; Pay
                              </button>
                              <button
                                type="button"
                                className={btnDangerSm}
                                onClick={() => handleAdminRejectPayout(p.id)}
                              >
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="pb-3.5 mb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Distributor-Wise Payout Balances</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live gross sales, 10% Zopzy fee, settled payouts, and payable balance per approved shop
              </p>
            </div>
            {approvedSellers.length === 0 ? (
              <div className="py-8 text-center">
                <strong className="block text-sm text-slate-900">No approved distributors yet</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Approve registered grocery shops in Distributor Approvals to manage settlements.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Distributor Shop</th>
                      <th className="py-2.5 px-3">UPI / Bank Details</th>
                      <th className="py-2.5 px-3 text-right">Completed</th>
                      <th className="py-2.5 px-3 text-right">Gross Sales</th>
                      <th className="py-2.5 px-3 text-right">Zopzy Fee (10%)</th>
                      <th className="py-2.5 px-3 text-right">Paid Out</th>
                      <th className="py-2.5 px-3 text-right">Payable Balance</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {approvedSellers.map((s) => {
                      const sum = getSellerPayoutSummary(s.id);
                      return (
                        <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{s.shopName}</div>
                            <div className="text-xs text-slate-500">
                              {s.ownerName} · <span className="font-mono">{s.id}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-mono text-xs text-slate-900">{s.upiId}</div>
                            <div className="text-xs text-slate-500">{s.bankAccount}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{sum.closedCount}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(sum.grossSales)}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                            {formatINR(sum.commissionDeducted)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(sum.paidTotal)}</td>
                          <td className="py-3 px-3 text-right">
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                sum.availableBalance > 0 ? 'text-green-700' : 'text-slate-500'
                              }`}
                            >
                              {formatINR(sum.availableBalance)}
                            </span>
                            {sum.pendingTotal > 0 && (
                              <div className="text-[11px] font-mono text-amber-700">
                                +{formatINR(sum.pendingTotal)} req
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              className={sum.availableBalance > 0 ? btnPrimarySm : btnSecondarySm}
                              onClick={() => setModalState({ type: 'admin-create-payout', sellerId: s.id })}
                            >
                              Release Payout
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-3 flex-wrap pb-3.5 mb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">Distributor Payout Ledger</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All UPI / IMPS / NEFT payout requests and completed settlements
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                  {(
                    [
                      ['all', `All (${state.payouts.length})`],
                      ['pending', `Pending (${pendingPayouts.length})`],
                      ['paid', `Paid (${paidPayouts.length})`],
                      ['rejected', `Rejected (${rejectedPayouts.length})`],
                    ] as Array<[AdminPayoutFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        state.adminPayoutFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      onClick={() => updatePortal((prev) => ({ ...prev, adminPayoutFilter: val }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  className="min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-md text-sm text-slate-900 w-full sm:w-56"
                  placeholder="Search ID, shop, UTR..."
                  value={state.adminPayoutSearch}
                  onChange={(e) => updatePortal((prev) => ({ ...prev, adminPayoutSearch: e.target.value }))}
                />
              </div>
            </div>
            {filteredPayouts.length === 0 ? (
              <div className="py-10 text-center">
                <strong className="block text-sm text-slate-900">No payouts match this filter</strong>
                <p className="text-xs text-slate-500 mt-1">
                  Use &ldquo;Release Seller Payout&rdquo; above or review distributor requests when submitted.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 text-left">
                      <th className="py-2.5 px-3">Payout ID</th>
                      <th className="py-2.5 px-3">Distributor Shop</th>
                      <th className="py-2.5 px-3">Period</th>
                      <th className="py-2.5 px-3">Timestamp</th>
                      <th className="py-2.5 px-3">Mode &amp; UTR</th>
                      <th className="py-2.5 px-3 text-right">Gross</th>
                      <th className="py-2.5 px-3 text-right">Zopzy Fee</th>
                      <th className="py-2.5 px-3 text-right">Net Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayouts.map((p) => {
                      const seller = state.sellers.find((s) => s.id === p.sellerId);
                      const stLower = String(p.status || 'Paid').toLowerCase();
                      const tone =
                        stLower === 'paid' ? 'success' : stLower === 'rejected' ? 'danger' : 'warn';
                      const isPending = stLower === 'pending' || stLower === 'processing';
                      return (
                        <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50 last:border-b-0">
                          <td className="py-3 px-3 font-mono font-semibold">{p.id}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">
                              {seller ? seller.shopName : p.sellerId || '—'}
                            </div>
                            <div className="text-xs text-slate-500">{seller?.ownerName || ''}</div>
                          </td>
                          <td className="py-3 px-3">{p.period}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs">{p.settledAt}</td>
                          <td className="py-3 px-3">
                            <div>{p.mode}</div>
                            <div className="font-mono text-xs text-slate-500">{p.utr}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(p.grossAmount)}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            {formatINR(p.commissionDeducted)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                            {formatINR(p.netPaid)}
                          </td>
                          <td className="py-3 px-3">
                            <StatusTag tone={tone}>{p.status}</StatusTag>
                          </td>
                          <td className="py-3 px-3 text-right">
                            {isPending ? (
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  className={btnPrimarySm}
                                  onClick={() => setModalState({ type: 'admin-settle-payout', payoutId: p.id })}
                                >
                                  Pay
                                </button>
                                <button
                                  type="button"
                                  className={btnDangerSm}
                                  onClick={() => handleAdminRejectPayout(p.id)}
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      );
    }

    // Admin Tickets
    const activeTicket =
      state.tickets.find((t) => t.id === state.selectedAdminTicketId) || state.tickets[0] || null;

    return (
      <>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Partner Support Tickets</h1>
          <p className="text-sm text-slate-600 mt-1">
            Respond to distributor inquiries on orders, delivery riders, and payouts
          </p>
        </div>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          {state.tickets.length === 0 ? (
            <div className="py-10 text-center">
              <strong className="block text-sm text-slate-900">No partner tickets</strong>
              <p className="text-xs text-slate-500 mt-1">Distributor support tickets will appear here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
              <div className="divide-y divide-slate-200">
                {state.tickets.map((t) => {
                  const tone = t.status === 'Resolved' ? 'success' : t.status === 'In Review' ? 'info' : 'warn';
                  const isSelected = activeTicket?.id === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`py-3 first:pt-0 last:pb-0 ${isSelected ? 'bg-slate-50 px-3 rounded-md' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          className="text-left flex-1 cursor-pointer"
                          onClick={() => updatePortal((prev) => ({ ...prev, selectedAdminTicketId: t.id }))}
                        >
                          <div className="text-sm font-semibold text-slate-900">
                            <span className="font-mono">{t.id}</span> · {t.subject}
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 mt-0.5">
                            <span>{t.shopName || 'Distributor'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{t.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{t.priority}</span>
                          </div>
                        </button>
                        <StatusTag tone={tone}>{t.status}</StatusTag>
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeTicket && (
                <div className="border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <strong className="font-mono text-sm text-slate-900">{activeTicket.id}</strong> ·{' '}
                      <strong className="text-sm text-slate-900">{activeTicket.subject}</strong>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                        <span>Order Ref: {activeTicket.orderId}</span>
                        <span aria-hidden="true">·</span>
                        <span>Status: {activeTicket.status}</span>
                      </div>
                    </div>
                    {activeTicket.status !== 'Resolved' && (
                      <button
                        type="button"
                        className={btnSecondarySm}
                        onClick={() => handleResolveTicket(activeTicket.id)}
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>

                  <div className="mt-3 pt-3 border-t border-slate-200 flex flex-col gap-2.5">
                    {activeTicket.messages.map((m, idx) => (
                      <div
                        key={idx}
                        className={`px-3 py-2.5 rounded-md text-xs ${
                          m.role === 'support' ? 'bg-green-50' : 'bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 mb-0.5">
                          <span>{m.sender}</span>
                          <span className="font-mono font-normal text-slate-500">{m.time}</span>
                        </div>
                        <div className="text-slate-700">{m.body}</div>
                      </div>
                    ))}
                  </div>

                  {activeTicket.status !== 'Resolved' && (
                    <form
                      onSubmit={(e) => handleReplyTicket(e, activeTicket.id, true)}
                      className="flex gap-2.5 mt-3.5"
                    >
                      <input
                        className={inputClass}
                        name="reply"
                        type="text"
                        placeholder={`Reply as ${admin.fullName} (Zopzy Admin)...`}
                        required
                      />
                      <button type="submit" className={btnPrimary}>
                        Send Admin Reply
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </>
    );
  };

  // ==========================================================================
  // Shell Render
  // ==========================================================================

  const renderToastStack = () => (
    <div className="fixed right-6 bottom-6 z-50 flex flex-col gap-2 max-w-[360px] print:hidden">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="bg-slate-900 text-white px-4 py-3 rounded-lg text-sm font-medium shadow-lg"
        >
          {t.message}
        </div>
      ))}
    </div>
  );

  if (currentAdmin) {
    const pendingSellersCount = state.sellers.filter((s) => s.approvalStatus === 'pending').length;
    const pendingPayoutsCount = state.payouts.filter((p) => {
      const st = String(p.status || '').toLowerCase();
      return st === 'pending' || st === 'processing';
    }).length;
    const openTicketsCount = state.tickets.filter((t) => t.status !== 'Resolved').length;
    const adminBreadcrumbs: Record<PortalState['adminTab'], string> = {
      overview: 'Admin Overview',
      approvals: 'Distributor Approvals',
      orders: 'Platform Orders & Fleet',
      payouts: 'Payout System & Commissions',
      tickets: 'Support Tickets',
    };

    return (
      <>
        <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[268px_1fr] bg-slate-50">
          {mobileSidebarOpen && (
            <div
              className="fixed inset-0 z-30 bg-slate-900/45 lg:hidden"
              onClick={() => setMobileSidebarOpen(false)}
            />
          )}

          <aside
            aria-label="Admin Navigation"
            className={`fixed lg:sticky top-0 left-0 bottom-0 z-40 w-[268px] h-screen bg-slate-900 text-slate-300 border-r border-slate-800 px-4 py-5 flex flex-col justify-between overflow-y-auto transition-transform duration-200 ${
              mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
            }`}
          >
            <div>
              <div className="px-2 pb-5 mb-4 border-b border-slate-800">
                <div className="inline-flex items-center gap-3 text-white whitespace-nowrap">
                  <span className="w-9 h-9 rounded-lg bg-green-700 text-white grid place-items-center shrink-0">
                    <Store className="w-5 h-5" />
                  </span>
                  <span className="text-lg font-bold tracking-tight">Zopzy Admin</span>
                </div>
              </div>

              <nav className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({ ...prev, adminTab: 'overview' }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.adminTab === 'overview'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Home className="w-4 h-4 shrink-0" />
                    <span>Admin Overview</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({ ...prev, adminTab: 'approvals' }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.adminTab === 'approvals'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Package className="w-4 h-4 shrink-0" />
                    <span>Distributor Approvals</span>
                  </span>
                  {pendingSellersCount > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-400">
                      {pendingSellersCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({ ...prev, adminTab: 'orders' }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.adminTab === 'orders'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <ClipboardList className="w-4 h-4 shrink-0" />
                    <span>Platform Orders</span>
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-slate-400">
                    {state.orders.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({ ...prev, adminTab: 'payouts' }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.adminTab === 'payouts'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Wallet className="w-4 h-4 shrink-0" />
                    <span>Payout System</span>
                  </span>
                  {pendingPayoutsCount > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-amber-300">
                      {pendingPayoutsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({ ...prev, adminTab: 'tickets' }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.adminTab === 'tickets'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <MessageSquare className="w-4 h-4 shrink-0" />
                    <span>Support Tickets</span>
                  </span>
                  {openTicketsCount > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-400">
                      {openTicketsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>Logout</span>
                  </span>
                </button>
              </nav>
            </div>

            <div className="pt-4 border-t border-slate-800">
              <div className="p-3 bg-slate-800 rounded-lg">
                <div className="text-xs font-semibold text-slate-50 truncate">{currentAdmin.fullName}</div>
                <div className="text-xs text-slate-400 mt-0.5 truncate">{currentAdmin.role}</div>
              </div>
            </div>
          </aside>

          <div className="flex flex-col min-w-0">
            <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-7 flex items-center justify-between gap-6 sticky top-0 z-20">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  aria-label="Open navigation"
                  className="lg:hidden w-10 h-10 border border-slate-200 bg-white rounded-md grid place-items-center text-slate-900 cursor-pointer"
                  onClick={() => setMobileSidebarOpen(true)}
                >
                  <Menu className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2 text-sm text-slate-500 whitespace-nowrap truncate">
                  <span>Zopzy Admin</span>
                  <span>/</span>
                  <strong className="text-slate-900 font-semibold">{adminBreadcrumbs[state.adminTab]}</strong>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  className={btnSecondarySm}
                  onClick={() => syncFromBackend(true)}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncStatus.loading ? 'animate-spin' : ''}`} />
                  {syncStatus.loading ? 'Refreshing...' : 'Refresh Data'}
                </button>
                <StatusTag tone="info">{currentAdmin.employeeId}</StatusTag>
              </div>
            </header>

            <main className="p-4 lg:p-7 max-w-[1280px] w-full mx-auto flex flex-col gap-6">
              {renderAdminContent(currentAdmin)}
            </main>
          </div>
        </div>
        {renderModals()}
        {renderToastStack()}
      </>
    );
  }

  if (!currentSeller) {
    return (
      <>
        {renderAuthView()}
        {renderModals()}
        {renderToastStack()}
      </>
    );
  }

  if (currentSeller.approvalStatus !== 'approved') {
    return (
      <>
        {renderApprovalGate(currentSeller)}
        {renderModals()}
        {renderToastStack()}
      </>
    );
  }

  // Approved Distributor Workspace
  const pendingCount = sellerOrders.filter((o) => o.status === 'pending').length;
  const lowStockCount = sellerCatalog.filter((i) => i.stock <= i.lowStockThreshold || !i.available).length;
  const openTicketsCount = sellerTickets.filter((t) => t.status !== 'Resolved').length;

  const distributorBreadcrumb =
    state.activeTab === 'home'
      ? 'Home With Dashboard'
      : state.activeTab === 'orders'
        ? state.activeSubtab.orders === 'orders-completed'
          ? 'Order Management / Completed Orders'
          : state.activeSubtab.orders === 'orders-closed'
            ? 'Order Management / Closed Orders'
            : state.activeSubtab.orders === 'orders-cancelled'
              ? 'Order Management / Cancelled Orders'
              : 'Order Management / Orders'
        : state.activeTab === 'catalog'
          ? state.activeSubtab.catalog === 'catalog-deleted'
            ? 'Catalog Management / Deleted Item'
            : 'Catalog Management / Add Items'
          : state.activeTab === 'payout'
            ? 'Payout'
            : 'Ticket';

  return (
    <>
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[268px_1fr] bg-slate-50">
        {mobileSidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-900/45 lg:hidden"
            onClick={() => setMobileSidebarOpen(false)}
          />
        )}

        <aside
          aria-label="Distributor Navigation"
          className={`fixed lg:sticky top-0 left-0 bottom-0 z-40 w-[268px] h-screen bg-slate-900 text-slate-300 border-r border-slate-800 px-4 py-5 flex flex-col justify-between overflow-y-auto transition-transform duration-200 ${
            mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div>
            <div className="px-2 pb-5 mb-4 border-b border-slate-800">
              <div className="inline-flex items-center gap-3 text-white whitespace-nowrap">
                <span className="w-9 h-9 rounded-lg bg-green-700 text-white grid place-items-center shrink-0">
                  <Store className="w-5 h-5" />
                </span>
                <span className="text-lg font-bold tracking-tight">Zopzy Distributor</span>
              </div>
            </div>

            <nav className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  updatePortal((prev) => ({ ...prev, activeTab: 'home' }));
                }}
                className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  state.activeTab === 'home'
                    ? 'bg-green-700 text-white font-semibold'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Home className="w-4 h-4 shrink-0" />
                  <span>1. Home With Dashboard</span>
                </span>
              </button>

              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({
                      ...prev,
                      activeTab: 'orders',
                      activeSubtab: { ...prev.activeSubtab, orders: 'orders-active' },
                    }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.activeTab === 'orders'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <ClipboardList className="w-4 h-4 shrink-0" />
                    <span>2. Order Management</span>
                  </span>
                  {pendingCount > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-300">
                      {pendingCount}
                    </span>
                  )}
                </button>
                <div className="flex flex-col gap-0.5 pl-6 my-0.5">
                  {(
                    [
                      ['orders-active', 'a. Orders', sellerOrders.length],
                      ['orders-completed', 'b. Completed Orders', sellerClosedOrders.length],
                      ['orders-closed', 'c. Closed Orders', sellerClosedOrders.length],
                      ['orders-cancelled', 'd. Cancelled Orders', sellerCancelledOrders.length],
                    ] as const
                  ).map(([subKey, label, count]) => (
                    <button
                      key={subKey}
                      type="button"
                      onClick={() => {
                        setMobileSidebarOpen(false);
                        updatePortal((prev) => ({
                          ...prev,
                          activeTab: 'orders',
                          activeSubtab: { ...prev.activeSubtab, orders: subKey },
                        }));
                      }}
                      className={`w-full min-h-[36px] px-3 py-1.5 rounded-md flex items-center justify-between gap-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        state.activeTab === 'orders' && state.activeSubtab.orders === subKey
                          ? 'bg-white/10 text-white font-semibold'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <span>{label}</span>
                      <span className="font-mono tabular-nums">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileSidebarOpen(false);
                    updatePortal((prev) => ({
                      ...prev,
                      activeTab: 'catalog',
                      activeSubtab: { ...prev.activeSubtab, catalog: 'catalog-add' },
                    }));
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    state.activeTab === 'catalog'
                      ? 'bg-green-700 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Package className="w-4 h-4 shrink-0" />
                    <span>3. Catalog Management</span>
                  </span>
                  {lowStockCount > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-300">
                      {lowStockCount}
                    </span>
                  )}
                </button>
                <div className="flex flex-col gap-0.5 pl-6 my-0.5">
                  {(
                    [
                      ['catalog-add', 'a. Add Items', sellerCatalog.length],
                      ['catalog-deleted', 'b. Deleted Item', sellerDeletedCatalog.length],
                    ] as const
                  ).map(([subKey, label, count]) => (
                    <button
                      key={subKey}
                      type="button"
                      onClick={() => {
                        setMobileSidebarOpen(false);
                        updatePortal((prev) => ({
                          ...prev,
                          activeTab: 'catalog',
                          activeSubtab: { ...prev.activeSubtab, catalog: subKey },
                        }));
                      }}
                      className={`w-full min-h-[36px] px-3 py-1.5 rounded-md flex items-center justify-between gap-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        state.activeTab === 'catalog' && state.activeSubtab.catalog === subKey
                          ? 'bg-white/10 text-white font-semibold'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <span>{label}</span>
                      <span className="font-mono tabular-nums">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  updatePortal((prev) => ({ ...prev, activeTab: 'payout' }));
                }}
                className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  state.activeTab === 'payout'
                    ? 'bg-green-700 text-white font-semibold'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>4. Payout</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  updatePortal((prev) => ({ ...prev, activeTab: 'ticket' }));
                }}
                className={`w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  state.activeTab === 'ticket'
                    ? 'bg-green-700 text-white font-semibold'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span>5. Ticket</span>
                </span>
                {openTicketsCount > 0 && (
                  <span className="font-mono tabular-nums text-xs font-semibold text-slate-300">
                    {openTicketsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[42px] px-3 py-2 rounded-md flex items-center justify-between gap-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap cursor-pointer transition-colors"
              >
                <span className="inline-flex items-center gap-2.5">
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>6. Logout</span>
                </span>
              </button>
            </nav>
          </div>

          <div className="pt-4 border-t border-slate-800">
            <div className="p-3 bg-slate-800 rounded-lg">
              <div className="text-xs font-semibold text-slate-50 truncate">{currentSeller.shopName}</div>
              <div className="text-xs text-slate-400 mt-0.5 truncate">
                {currentSeller.ownerName} · Approved Seller
              </div>
            </div>
          </div>
        </aside>

        <div className="flex flex-col min-w-0">
          <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-7 flex items-center justify-between gap-6 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation"
                className="lg:hidden w-10 h-10 border border-slate-200 bg-white rounded-md grid place-items-center text-slate-900 cursor-pointer"
                onClick={() => setMobileSidebarOpen(true)}
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2 text-sm text-slate-500 whitespace-nowrap truncate">
                <span>Zopzy Distributor</span>
                <span>/</span>
                <strong className="text-slate-900 font-semibold">{distributorBreadcrumb}</strong>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                className={btnSecondarySm}
                onClick={() => syncFromBackend(true)}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus.loading ? 'animate-spin' : ''}`} />
                {syncStatus.loading ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={handleToggleShopOpen}
                className={`min-h-[36px] px-3 py-1.5 rounded-md border text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  currentSeller.isShopOpen
                    ? 'border-green-200 bg-green-50 text-green-700 hover:bg-green-100'
                    : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                }`}
              >
                {currentSeller.isShopOpen ? 'Store Open' : 'Store Paused'}
              </button>
            </div>
          </header>

          <main className="p-4 lg:p-7 max-w-[1280px] w-full mx-auto flex flex-col gap-6">
            {renderDistributorContent(currentSeller)}
          </main>
        </div>
      </div>
      {renderModals()}
      {renderToastStack()}
    </>
  );
}
