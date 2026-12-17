export type FlavorCategory = string;

export interface PackagingItem {
  id: string;
  name: string;
  unit: string; // เช่น "ชิ้น", "ใบ", "คัน", "กล่อง"
  usagePerCup: number; // จำนวนที่ใช้ต่อการขาย 1 หน่วยใน POS
  autoDeductOnSale?: boolean; // หักลบสต็อกอัตโนมัติตามจำนวนสินค้าที่ขายหรือไม่ (default: true)
  applyToType: string; // 'all' หรือระบุประเภทสินค้า
  minStockAlert?: number;
}

export interface PackagingLot {
  id: string;
  itemId: string;
  purchaseDate: string; // YYYY-MM-DD
  vendor: string; // ชื่อร้านค้า/ซัพพลายเออร์ที่ไม่ซ้ำกันได้ในแต่ละรอบ
  quantity: number; // จำนวนชิ้นที่ซื้อ
  totalPrice: number; // ราคารวม (บาท)
  unitCost: number; // ราคาต่อชิ้น (บาท/ชิ้น)
  manualAdjustment?: number; // ยอดปรับลด(+)/เพิ่ม(-) คงเหลือแบบ Manual (ไม่กระทบยอดซื้อและราคาต่อชิ้น)
  note?: string;
}

export interface Ingredient {
  id: string;
  name: string;
  category: string;
  note?: string;
}

export interface IngredientLot {
  id: string;
  ingredientId: string;
  purchaseDate: string; // YYYY-MM-DD
  vendor: string; // ชื่อร้านค้า/แหล่งซื้อ
  weightGrams: number; // จำนวนรวมที่ซื้อ (กรัม หรือ ชิ้น)
  unit?: 'g' | 'pcs'; // หน่วยนับ ('g' = กรัม, 'pcs' = ชิ้น)
  totalPrice: number; // ราคารวม (บาท)
  costPerGram: number; // ราคาต่อหน่วย (บาท/กรัม หรือ บาท/ชิ้น)
  note?: string;
}

export interface RecipeIngredientLine {
  ingredientId: string;
  gramsPerBatch: number; // ปริมาณกรัมที่ใช้ (ต่อ 1 ถ้วย หรือ ต่อ 1 หม้อปั่น ขึ้นกับ yieldCups)
  /**
   * ระบุว่าใช้วัตถุดิบจากการซื้อครั้งไหน (Lot ID):
   * - undefined หรือ 'fifo' = ตัดตามคิวเข้าก่อน-ออกก่อน (FIFO)
   * - 'latest' = ใช้ราคาล็อตล่าสุดที่ซื้อเข้า
   * - '<lotId>' = เจาะจงใช้ล็อตการซื้อครั้งนั้นโดยตรง
   */
  selectedLotId?: string;
}

export interface FlavorProductionRun {
  id: string;
  runNumber: number; // ครั้งที่ทำ เช่น 1, 2, 3...
  date: string; // YYYY-MM-DD วันที่ทำ/ปั่น
  label: string; // เช่น "ครั้งที่ 1 (ปั่นรอบแรก)", "ครั้งที่ 2 (เติม Stock)"
  batchYieldGrams?: number; // น้ำหนักเนื้อไอติมที่ได้ในครั้งนี้ (กรัม) ถ้าไม่ระบุใช้ผลรวมวัตถุดิบ
  ingredients: RecipeIngredientLine[]; // ปริมาณกรัมและล็อตวัตถุดิบที่ใช้ในการทำครั้งนี้โดยเฉพาะ
}

export interface ProductCategory {
  id: string;
  name: string;
  sortOrder: number;
  createdAt?: string;
}

export type SellingOptionPricingMode =
  | 'normal'
  | 'half_sum'
  | 'fixed_price'
  | 'sum_plus_addon';

export interface SellingOption {
  id: string;
  name: string;
  itemsPerUnit: number; // จำนวนสินค้า/รสที่ต้องเลือกต่อ 1 หน่วย เช่น 1 หรือ 2
  pricingMode: SellingOptionPricingMode;
  fixedPrice?: number; // ใช้เมื่อ pricingMode === 'fixed_price'
  addonPrice?: number; // ใช้เมื่อ pricingMode === 'sum_plus_addon'
  allowedCategoryIds?: string[]; // หมวดหมู่สินค้าที่เข้าร่วม (ว่างทั้ง 2 = ทุกสินค้า)
  allowedRecipeIds?: string[]; // สินค้าที่เข้าร่วมเฉพาะรายการ
  sortOrder: number;
  createdAt?: string;
}

export type PromotionApplyMode = 'suggest' | 'auto';
export type PromotionScope = 'item' | 'bill';
export type PromotionDiscountType = 'percent' | 'amount';
export type PromotionAmountBasis = 'per_unit' | 'per_bundle';
export type PromotionTargetType = 'all' | 'price_group' | 'category' | 'recipes';

export interface PromotionRule {
  id: string;
  name: string;
  isActive: boolean;
  /** 'suggest' = แนะนำให้พนักงานกดเลือกในหน้า POS, 'auto' = ลดอัตโนมัติเมื่อครบเงื่อนไข */
  applyMode: PromotionApplyMode;
  /** 'item' = ส่วนลดราย Item, 'bill' = ส่วนลดท้ายบิล */
  scope: PromotionScope;
  /** รูปแบบส่วนลด: '%' หรือ 'จำนวนเงิน (บาท)' */
  discountType: PromotionDiscountType;
  /** มูลค่าส่วนลด (% หรือ บาท) */
  discountValue: number;
  /** เพดานส่วนลดสูงสุด (บาท) สำหรับส่วนลดแบบ % */
  maxDiscountAmount?: number;
  /** สำหรับราย Item แบบบาท: 'per_unit' = ลดต่อชิ้น, 'per_bundle' = ลดต่อชุดที่ครบจำนวนขั้นต่ำ */
  amountBasis?: PromotionAmountBasis;
  /** ขอบเขตสินค้าที่เข้าร่วม */
  targetType: PromotionTargetType;
  targetPriceGroupIds?: string[];
  targetCategoryIds?: string[];
  targetRecipeIds?: string[];
  /** เงื่อนไขจำนวนชิ้นขั้นต่ำ (0/undefined = ไม่มีขั้นต่ำ) */
  minQty?: number;
  /** คิดส่วนลดซ้ำทุกๆ N ชิ้น (เช่น ครบ 3 ลด 20, ซื้อ 6 ลด 40) */
  repeatPerMinQty?: boolean;
  /** เงื่อนไขยอดซื้อขั้นต่ำ (บาท) (0/undefined = ไม่มีขั้นต่ำ) */
  minAmount?: number;
  sortOrder: number;
  createdAt?: string;
}

export interface RecipePackagingSelection {
  itemId: string;
  lotId?: string; // 'fifo' หรือ specific PackagingLot.id
}

export interface FlavorRecipe {
  id: string;
  name: string; // ชื่อสินค้า / เมนู
  categoryId?: string | null; // FK -> ProductCategory.id (1 สินค้าผูกได้แค่ 1 หมวดหมู่)
  category: FlavorCategory; // ชื่อหมวดหมู่ที่ sync จากตาราง categories (สำหรับแสดงผล/รองรับข้อมูลเดิม)
  sellingPrice?: number; // ราคาขายต่อหน่วย (บาท)
  costMode?: 'formula' | 'manual'; // 'formula' = คำนวณต้นทุนตามสูตรวัตถุดิบ, 'manual' = ระบุราคาขายและต้นทุนต่อชิ้นเอง (ซ่อนสูตร)
  manualUnitCost?: number; // ราคาต้นทุนต่อหน่วยแบบระบุเอง (บาท) เมื่อ costMode === 'manual'
  priceCategoryId?: string; // หมวดราคาที่เลือก ('Original', 'Premium', 'Signature', custom id, หรือ 'custom')
  unitLabel?: string; // หน่วยขาย เช่น "ชิ้น", "แก้ว", "กล่อง", "ชุด"
  image?: string;
  mode: 'per_cup' | 'per_batch';
  batchYieldCups: number; // จำนวนชิ้น/หน่วยที่ได้ต่อ 1 ล็อตผลิต
  batchYieldUnit?: 'กรัม' | 'ถ้วย' | 'ชิ้น'; // หน่วยของปริมาณทั้งหมดต่อ 1 Batch
  packagingSelections?: RecipePackagingSelection[]; // เลือก Consumables และล็อตที่ใช้คำนวณต้นทุนแพ็กเกจจิ้งของสินค้านี้
  /**
   * น้ำหนัก/ปริมาณรวมที่ได้ต่อ 1 ล็อตผลิต (กรัม)
   * หากไม่ระบุ (หรือเป็น 0) ระบบจะใช้ผลรวมน้ำหนักกรัมของวัตถุดิบทั้งหมดในสูตรอัตโนมัติ
   */
  batchYieldGrams?: number;
  /**
   * น้ำหนัก/ปริมาณต่อ 1 ชิ้น/หน่วยขาย (กรัม)
   */
  gramsPerCup?: number;
  gramsPerHalfCup?: number;
  halfScoopRatio: number;
  masterFormulaName?: string; // ชื่อของสูตรตั้งต้น (Master)
  ingredients: RecipeIngredientLine[];
  /**
   * รายการแต่ละ "รอบการผลิต / เติม Stock" ของสินค้านี้
   */
  productionRuns?: FlavorProductionRun[];
  notes?: string;
}

export type ExpenseCategory = 'venue' | 'ice_power' | 'transport' | 'labor' | 'marketing' | 'other';

export interface EventExpense {
  id: string;
  category: ExpenseCategory;
  title: string;
  vendor?: string;
  amount: number;
  date: string;
  note?: string;
}

export interface PosSaleRow {
  id?: string;
  orderId: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM:SS
  type: 'gelato' | 'affogato' | string;
  flavorsPerCup: number; // 1 หรือ 2
  flavor1: string;
  flavor2: string;
  category1: string;
  category2: string;
  payment: 'QR' | 'Cash' | string;
  promotion?: string;
  discountAmount: number;
  amount: number; // ยอดสุทธิต่อถ้วย (บาท)
  eventName?: string; // ชื่อ Event / บูธที่ขายรายการนี้ (ใช้แสดงใน Google Sheet คอลัมน์ N)
  deductedPackagingIds?: string[]; // Snapshot ของ Consumable IDs ที่ติ๊กหักสต็อกอัตโนมัติ ณ ตอนขายบิลนี้
}

export interface EventPackagingLotAllocation {
  id: string;
  lotId: string; // ID ของล็อตการซื้อแพ็กเกจจิ้งที่เลือกนำมาใช้
  quantity: number; // จำนวนชิ้นที่ใช้จากล็อตนี้ในบูธนี้
  autoFillTotal?: boolean; // ถ้า true (ค่าเริ่มต้นเมื่อใช้เจ้าเดียว) จะปรับจำนวนตามยอดรวมของบูธอัตโนมัติ
}

export interface EventIngredientLotAllocation {
  id: string;
  lotId: string; // ID ของล็อตการซื้อวัตถุดิบที่เลือกนำมาใช้
  gramsUsed: number; // ปริมาณกรัมที่ใช้จริงจากล็อต/Vendor นี้ในบูธนี้
  autoFillTotal?: boolean; // ถ้า true (ค่าเริ่มต้นเมื่อใช้เจ้าเดียวและยังไม่แก้กรัมเอง) จะดึงปริมาณกรัมตามสูตรอัตโนมัติ
}

export interface EventFlavorProductionUsage {
  id: string;
  recipeId: string;
  runId: string;
  batchesUsed: number;
}

export interface BoothFlavorBatchIngredient {

  id: string; // unique id for this row
  ingredientId: string;
  lotId?: string; // specific lot id or 'fifo' or 'latest'
  grams: number; // grams used from this lot
}

export interface BoothFlavorBatch {
  id: string;
  recipeId: string;
  batchNumber: number; // ครั้งที่ 1, 2, 3...
  label?: string; // เช่น "รอบเปิดบูธ", "ปั่นเติมรอบ 2"
  ingredients: BoothFlavorBatchIngredient[];
}

export interface PosShiftRecord {
  id: string;
  openedAt: string; // YYYY-MM-DDTHH:mm (เวลาท้องถิ่น)
  closedAt?: string; // YYYY-MM-DDTHH:mm (เวลาท้องถิ่น)
  status: 'open' | 'closed';
  note?: string;
}

export interface BoothEvent {
  id: string;
  name: string;
  location: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  status: 'planned' | 'active' | 'completed';
  /**
   * เมื่อ isLocked === true หรือมี recipeSnapshots เก็บไว้:
   * การไปแก้ไขสูตรหรือเปลี่ยนล็อตวัตถุดิบในหน้าสูตรภายหลัง จะไม่กระทบยอดต้นทุนของบูธนี้ย้อนหลัง
   */
  isLocked?: boolean;
  recipeSnapshots?: FlavorRecipe[];
  expenses: EventExpense[];
  posSales: PosSaleRow[];
  /** บันทึกการเปิด/ปิดกะในหน้า POS ของบูธนี้ */
  shifts?: PosShiftRecord[];
  /**
   * ระบุวิธีคำนวณต้นทุนแยกตามสินค้าในบูธนี้ (key = ชื่อสินค้า, value = 'formula' | 'manual')
   */
  flavorCostModeOverrides?: Record<string, 'formula' | 'manual'>;
  /**
   * ระบุเจาะจงในแต่ละ Event ว่าวัตถุดิบแต่ละตัว (ingredientId) ดึงมาจากการซื้อครั้งไหน (lotId | 'fifo' | 'latest')
   */
  ingredientLotOverrides?: Record<string, string>;
  /**
   * ระบุว่าในบูธนี้ วัตถุดิบแต่ละตัว (key = ingredient.id) ใช้จากล็อต/Vendor ไหนบ้าง และใช้ไปกี่กรัม
   * รองรับทั้งการระบุกรัมที่ใช้จริงในบูธโดยตรง และการแบ่งใช้จากหลาย Vendor ในบูธเดียว
   */
  ingredientLotAllocations?: Record<string, EventIngredientLotAllocation[]>;
  /**
   * รายการสินค้า Consumables (packagingItem.id) ที่ผู้ใช้เลือกนำมาใช้ในบูธนี้ (ค่าเริ่มต้นว่างเปล่า)
   */
  selectedPackagingItemIds?: string[];
  /**
   * รายการสินค้า Consumables ที่ผู้ใช้กดลบออกจากบูธนี้เอง เพื่อไม่ให้ถูกดึงกลับเข้าอัตโนมัติจากบิลขาย POS
   */
  dismissedPackagingItemIds?: string[];
  /**
   * จำนวนแพ็กเกจจิ้งที่ใช้เพิ่มเติมนอกเหนือจากที่ผูกกับจำนวนถ้วย POS ในแต่ละบูธ
   * เช่น ช้อนชิม, ลูกค้าขอช้อนเพิ่ม, แก้วเสีย (key = packagingItem.id, value = จำนวนชิ้นที่ใช้เพิ่ม)
   */
  extraPackagingUsage?: Record<string, number>;
  /**
   * ระบุว่าแพ็กเกจจิ้งแต่ละชนิด (key = packagingItem.id) ในบูธนี้ เลือกนำมาจากการสั่งซื้อครั้งไหนบ้าง และใช้เจ้าละกี่ชิ้น
   * รองรับการเลือกมากกว่า 1 ล็อต/Vendor ในบูธเดียว (เช่น ล็อตแรกหมดระหว่างทางแล้วซื้อเพิ่มหน้างาน)
   */
  packagingLotAllocations?: Record<string, EventPackagingLotAllocation[]>;
  /**
   * โหมดการคิดต้นทุนเนื้อไอติมในบูธนี้:
   * - 'pos_cups' (ค่าเริ่มต้น): คิดเฉพาะรสชาติและจำนวนถ้วยที่ขายได้จริงใน POS (รสที่ไม่ได้เอาไปขายจะไม่ถูกคิด)
   * - 'produced_batches': เลือกระบุเองว่าบูธนี้ทำรสอะไรไปบ้าง และดึงมาจาก "ครั้งที่ทำ" (Production Run / เติม Stock) ครั้งไหนบ้าง
   */
  ingredientCostMode?: 'pos_cups' | 'produced_batches';
  /**
   * จำนวนหม้อปั่น (Batch) ของแต่ละรสชาติที่ผลิตไปสำหรับบูธนี้ (key = recipe.id, value = จำนวนหม้อ เช่น 1, 2)
   */
  producedBatches?: Record<string, number>;
  /**
   * รายการระบุว่าในบูธนี้ทำรสอะไรไปบ้าง และนำมาจาก "ครั้งที่ทำ / เติม Stock" (runId) ครั้งไหนบ้าง
   * รองรับการเพิ่มมากกว่า 1 ครั้งที่ทำในรสเดียวกัน (เช่น ครั้งที่ 1 ปั่นเปิดบูธ + ครั้งที่ 2 ปั่นเติม Stock ที่ใช้ปริมาณกรัมไม่เท่ากัน)
   */
  flavorProductionUsages?: EventFlavorProductionUsage[];
  /**
   * ระบบใหม่: บันทึกรอบการผลิต (Batches) ที่ทำไปขายในบูธนี้โดยตรง
   * แต่ละรอบระบุวัตถุดิบ, ล็อตที่หยิบมาใช้, และสามารถแตกแถวเลือกหลายล็อต/Clone รอบได้
   */
  boothBatches?: BoothFlavorBatch[];

  lastSyncedAt?: string;
  notes?: string;
}

export interface FifoLotUsageSlice {
  lotId: string;
  purchaseDate: string;
  vendor: string;
  quantityUsed: number;
  unitCost: number;
  totalCost: number;
}

export interface PackagingEventUsage {
  itemId: string;
  itemName: string;
  unit: string;
  posQuantityNeeded: number;
  extraQuantityNeeded: number;
  totalQuantityNeeded: number;
  slices: FifoLotUsageSlice[];
  unfulfilledQuantity: number;
  fallbackUnitCost: number;
  totalCost: number;
}

export interface IngredientEventUsage {
  ingredientId: string;
  ingredientName: string;
  selectedLotMode: string; // 'fifo' | 'latest' | lotId
  recipeGramsNeeded: number;
  totalGramsNeeded: number;
  slices: FifoLotUsageSlice[];
  unfulfilledGrams: number;
  fallbackCostPerGram: number;
  totalCost: number;
}

export interface FlavorEventSummary {
  flavorName: string;
  category: FlavorCategory | string;
  fullScoopCount: number;
  halfScoopCount: number;
  affogatoCount: number;
  equivalentFullCups: number;
  revenueAttributed: number;
  ingredientCost: number;
  costModeUsed?: 'formula' | 'manual';
  manualUnitCost?: number;
}

export interface EventPnLResult {
  eventId: string;
  totalOrders: number;
  totalCupsSold: number;
  totalDiscount: number;
  grossRevenue: number;
  netRevenue: number;
  cashRevenue: number;
  qrRevenue: number;
  packagingUsages: PackagingEventUsage[];
  totalPackagingCost: number;
  ingredientUsages: IngredientEventUsage[];
  totalIngredientCost: number;
  flavorSummaries: FlavorEventSummary[];
  expensesByCategory: Record<ExpenseCategory, number>;
  totalFixedExpenses: number;
  totalAllCosts: number;
  netProfit: number;
  profitMarginPct: number;
}

export type CloudStorageBackend = 'supabase' | 'google_sheets';

export interface CustomThemePalette {
  button: string;
  space: string;
  tab: string;
  text: string;
}

export interface SavedColorPattern {
  id: string;
  name: string;
  palette: CustomThemePalette;
  createdAt: string;
}

export type PaymentProviderId = 'promptpay_static' | 'gateway' | 'beam';
export type PaymentGatewayBrand = 'beam' | 'opn' | 'stripe' | '2c2p';
export type BeamPaymentMode = 'bolt_terminal' | 'screen_qr';
export type BeamEnvironment = 'sandbox' | 'production';

export interface PaymentGatewayAccount {
  id: string;
  label: string;
  brand: PaymentGatewayBrand;
  environment: BeamEnvironment;
  beamMode?: BeamPaymentMode;
  /** Non-secret identifier: Beam Merchant ID or 2C2P Merchant ID */
  merchantId?: string;
  /** Public key only (safe for browser): Opn pkey_... or Stripe pk_... */
  publicKey?: string;
  /** Non-secret device ID: Beam Bolt+ Terminal ID */
  terminalId?: string;
  /** AES-256-GCM ciphertext encrypted by Cloudflare Worker (never plaintext) */
  encryptedCredentials?: string;
  /** Masked last 4 characters for UI display only (e.g. ••••8f2a) */
  keyHint?: string;
  /** ISO timestamp when the secret key was encrypted */
  encryptedAt?: string;
}

export interface PaymentGatewayConfig {
  provider: PaymentProviderId;
  /** Multi-channel list of configured Payment Gateways / EDC terminals */
  gateways?: PaymentGatewayAccount[];
  /** Default gateway ID pre-selected on POS Cashier EDC tab */
  defaultGatewayId?: string;
  /** Legacy single-gateway fields (auto-migrated into gateways[]) */
  gatewayBrand?: PaymentGatewayBrand;
  environment?: BeamEnvironment;
  beamMode?: BeamPaymentMode;
  merchantId?: string;
  publicKey?: string;
  terminalId?: string;
  encryptedCredentials?: string;
  keyHint?: string;
  encryptedAt?: string;
}

export interface PosConnectionSettings {
  storageBackend?: CloudStorageBackend;
  sheetId: string;
  appsScriptUrl: string;
  googleSheetUrl?: string;
  googleAccountEmail?: string;
  googleClientId?: string;
  shopName: string;
  branchName: string;
  shopLogo?: string;
  shopEmail?: string;
  shopPhone?: string;
  promptPayNumber?: string;
  paymentConfig?: PaymentGatewayConfig;
  priceCategories?: PriceCategoryOption[];
  users?: ManagedAppUser[];
  customRoles?: string[];
  themeId?: string;
  customPalette?: CustomThemePalette;
  savedColorPatterns?: SavedColorPattern[];
}

export type AppTabKey = 'pos' | 'events' | 'warehouse' | 'recipes' | 'price_groups' | 'reports' | 'settings';

export type UserRole = 'owner' | 'staff';

export interface ManagedAppUser {
  id: string;
  name: string;
  email: string;
  password?: string;
  role: string;
  isAdmin?: boolean;
  allowedTabs: AppTabKey[];
  createdAt: string;
}

export interface PriceCategoryOption {
  id: string;
  name: string;
  singlePrice: number;
  halfPrice?: number;
}

export interface UserProfile {
  id: string;
  email: string;
  username: string;
  role: UserRole;
  ownerId?: string;
}

export type ReportDatasetType = 'pos_sales' | 'events_pnl' | 'expenses' | 'inventory';
export type ReportChartType = 'bar' | 'line' | 'table';
export type ReportAggregation = 'sum' | 'avg' | 'count' | 'max';

export interface SavedReportConfig {
  id: string;
  name: string;
  dataset: ReportDatasetType;
  /** Legacy single-level group field (fallback if groupByRows is absent) */
  groupByField?: string;
  /** Group By Rows (X-axis), up to 3 levels */
  groupByRows?: string[];
  /** Group By Columns (Y-axis / Pivot), up to 3 levels */
  groupByColumns?: string[];
  metricFields: { field: string; agg: ReportAggregation }[];
  chartType: ReportChartType;
  filterEventId?: string;
  filterDateFrom?: string;
  filterDateTo?: string;
  filterPayment?: string;
  createdAt: string;
}

export interface AppDatabaseState {
  settings: PosConnectionSettings;
  categories?: ProductCategory[];
  sellingOptions?: SellingOption[];
  promotions?: PromotionRule[];
  savedReports?: SavedReportConfig[];
  packagingItems: PackagingItem[];
  packagingLots: PackagingLot[];
  ingredients: Ingredient[];
  ingredientLots: IngredientLot[];
  recipes: FlavorRecipe[];
  events: BoothEvent[];
}
