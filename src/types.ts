export const STORAGE_KEY = 'zopzy_distributor_portal_v2';
export const STATIC_WEBAPP_KEY = 'zopzy_static_webapp_url';
export const COMMISSION_RATE = 0.1;

export const GROCERY_CATEGORIES = [
  'Fresh Vegetables & Fruits',
  'Dairy, Bread & Eggs',
  'Atta, Rice & Dal',
  'Oil, Ghee & Masala',
  'Snacks & Beverages',
  'Personal & Home Care',
] as const;

export const CATALOG_TYPES = [
  'Grocery',
  'Staples & Grains',
  'Dairy & Bakery',
  'Fresh Produce',
  'Snacks & Beverages',
  'Oil & Spices',
  'Home & Personal Care',
] as const;

export const DELIVERY_PARTNERS = [
  'Rohan, 8601107781',
] as const;

export interface AdminAccount {
  id: string;
  fullName: string;
  employeeId: string;
  role: string;
  email: string;
  phone: string;
  password: string;
  createdAt: string;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface SellerAccount {
  id: string;
  ownerName: string;
  shopName: string;
  email: string;
  phone: string;
  password: string;
  address: string;
  pincode: string;
  gstin: string;
  fssai: string;
  upiId: string;
  bankAccount: string;
  openTime: string;
  closeTime: string;
  isShopOpen: boolean;
  approvalStatus: ApprovalStatus;
  rejectionReason: string;
  registeredAt: string;
}

export interface CatalogItem {
  id: string;
  sellerId: string;
  sku: string;
  name: string;
  category: string;
  type: string;
  unit: string;
  mrp: number;
  price: number;
  stock: number;
  lowStockThreshold: number;
  available: boolean;
  img_url: string;
}

export interface DeletedCatalogItem {
  id: string;
  sellerId: string;
  sku: string;
  name: string;
  category: string;
  type: string;
  unit: string;
  mrp: number;
  price: number;
  stock: number;
  lowStockThreshold: number;
  available: boolean;
  img_url: string;
  deletedAt: string;
  deleteReason: string;
}

export interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

export type ActiveOrderStatus = 'pending' | 'accepted' | 'out_for_delivery';

export interface ActiveOrder {
  id: string;
  invoiceNo: string;
  sellerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  area: string;
  paymentMode: string;
  createdAt: string;
  status: ActiveOrderStatus;
  deliveryPartner: string | null;
  items: OrderItem[];
}

export interface ClosedOrder {
  id: string;
  invoiceNo: string;
  sellerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  area: string;
  paymentMode: string;
  deliveredAt: string;
  deliveryPartner: string;
  status?: string;
  grossTotal: number;
  commissionRate: number;
  commissionAmount: number;
  netEarnings: number;
  itemsCount: number;
  items: OrderItem[];
}

export interface CancelledOrder {
  id: string;
  invoiceNo: string;
  sellerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  area: string;
  paymentMode: string;
  cancelledAt: string;
  cancelledBy: string;
  reason: string;
  grossTotal: number;
  itemsCount: number;
  items: OrderItem[];
}

export interface PayoutRecord {
  id: string;
  sellerId: string;
  period: string;
  settledAt: string;
  grossAmount: number;
  commissionDeducted: number;
  netPaid: number;
  mode: string;
  utr: string;
  status: string;
}

export interface TicketMessage {
  ticketId: string;
  sender: string;
  role: 'seller' | 'support';
  time: string;
  body: string;
}

export interface TicketRecord {
  id: string;
  sellerId: string;
  shopName: string;
  subject: string;
  category: string;
  orderId: string;
  priority: string;
  status: string;
  createdAt: string;
  messages: TicketMessage[];
}

export type AuthPortal = 'distributor' | 'admin';
export type AuthMode = 'login' | 'register';
export type DistributorTab = 'home' | 'orders' | 'catalog' | 'payout' | 'ticket';
export type OrderSubtab = 'orders-active' | 'orders-completed' | 'orders-closed' | 'orders-cancelled';
export type CatalogSubtab = 'catalog-add' | 'catalog-deleted';
export type AdminTab = 'overview' | 'approvals' | 'orders' | 'payouts' | 'tickets';
export type AdminOrderFilter = 'all' | ActiveOrderStatus | 'completed' | 'cancelled';
export type AdminPayoutFilter = 'all' | 'pending' | 'paid' | 'rejected';

export interface PortalState {
  currentUserId: string | null;
  currentAdminId: string | null;
  authPortal: AuthPortal;
  authMode: AuthMode;
  activeTab: DistributorTab;
  adminTab: AdminTab;
  adminSellerFilter: 'all' | ApprovalStatus;
  adminOrderFilter: AdminOrderFilter;
  adminPayoutFilter: AdminPayoutFilter;
  adminPayoutSearch: string;
  selectedAdminTicketId: string | null;
  activeSubtab: {
    orders: OrderSubtab;
    catalog: CatalogSubtab;
  };
  orderSearch: string;
  orderFilter: 'all' | ActiveOrderStatus;
  completedOrderSearch: string;
  completedOrderFilter: 'all' | 'ready_payout' | 'settled';
  catalogSearch: string;
  catalogCategory: string;
  catalogStockFilter: 'all' | 'low' | 'out';
  selectedTicketId: string | null;
  admins: AdminAccount[];
  sellers: SellerAccount[];
  catalog: CatalogItem[];
  deletedCatalog: DeletedCatalogItem[];
  orders: ActiveOrder[];
  closedOrders: ClosedOrder[];
  cancelledOrders: CancelledOrder[];
  payouts: PayoutRecord[];
  tickets: TicketRecord[];
}

export interface BillDetails {
  source: 'active' | 'closed' | 'cancelled';
  id: string;
  sellerId: string;
  invoiceNo: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  area: string;
  paymentMode: string;
  timestampLabel: string;
  timestampValue: string;
  status: string;
  statusLabel: string;
  statusTone: 'success' | 'warn' | 'danger' | 'info';
  deliveryPartner: string;
  items: OrderItem[];
  gross: number;
  commission: number;
  net: number;
}

export type ModalState =
  | { type: 'order-bill'; orderId: string }
  | { type: 'reject-order'; orderId: string }
  | { type: 'reject-seller'; sellerId: string }
  | { type: 'create-order'; sellerId?: string }
  | { type: 'admin-create-payout'; sellerId?: string }
  | { type: 'admin-settle-payout'; payoutId: string }
  | { type: 'edit-item'; itemId: string }
  | { type: 'shop-timing' }
  | { type: 'payout-bank' }
  | null;

export interface SyncStatus {
  configured: boolean;
  maskedUrl: string;
  loading: boolean;
  lastSynced: string;
  error: string;
}

export interface RemotePayload {
  admins?: Record<string, unknown>[];
  sellers?: Record<string, unknown>[];
  catalog?: Record<string, unknown>[];
  deletedCatalog?: Record<string, unknown>[];
  orders?: Record<string, unknown>[];
  completedOrders?: Record<string, unknown>[];
  closedOrders?: Record<string, unknown>[];
  cancelledOrders?: Record<string, unknown>[];
  payouts?: Record<string, unknown>[];
  tickets?: Record<string, unknown>[];
}
