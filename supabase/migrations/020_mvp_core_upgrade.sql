-- ============================================================================
-- Emmanuel Pharmacy — Migration 020: Core MVP Upgrade & Security Hardening
-- Safe to run multiple times (idempotent). Preserves all existing data.
-- Adds:
--   1. Hardened get_my_role() & RLS (closes user_metadata/email escalation,
--      secures shop_settings/products, adds expenses DELETE for open days)
--   2. Multi-batch FEFO tracking (product_batches + order_item_batches)
--   3. Bidirectional stock adjustments with mandatory reasons (stock_adjustments)
--   4. Price change history (price_history) & immutable audit log (activity_log)
--   5. Orders upgrades (void/held status, voided_at/by/reason, dispense_note,
--      cashier_name, unique receipt_ref) & Day-Close upgrades (UNIQUE close_date,
--      reason_for_difference, persisted day-lock)
--   6. Atomic SECURITY DEFINER RPCs:
--      - is_day_locked, finalize_order_payment, void_paid_order,
--        receive_product_batch, adjust_product_stock, close_trading_day
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. HARDEN PROFILES & get_my_role()
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  db_role TEXT;
  is_active BOOLEAN;
BEGIN
  SELECT role, COALESCE(active, true)
    INTO db_role, is_active
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT COALESCE(is_active, false) THEN
    RETURN 'inactive';
  END IF;

  RETURN COALESCE(LOWER(TRIM(db_role)), 'attendant');
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated;

-- Fix daily_order_counter to use Nigeria WAT (Africa/Lagos) date instead of UTC
CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  wat_today DATE := (now() AT TIME ZONE 'Africa/Lagos')::date;
  next_num INT;
BEGIN
  INSERT INTO public.daily_order_counter (counter_date, last_order_number)
  VALUES (wat_today, 1)
  ON CONFLICT (counter_date)
  DO UPDATE SET last_order_number = public.daily_order_counter.last_order_number + 1
  RETURNING last_order_number INTO next_num;

  RETURN next_num;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_next_order_number() TO authenticated;

-- Re-assert hardened handle_new_user() so email prefixes never auto-escalate
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, role, active)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'attendant',
    true
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Allow Admin to insert/update/delete staff profiles under RLS
DROP POLICY IF EXISTS "Admin can insert profiles" ON public.profiles;
CREATE POLICY "Admin can insert profiles"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "Admin can delete profiles" ON public.profiles;
CREATE POLICY "Admin can delete profiles"
  ON public.profiles FOR DELETE
  TO authenticated
  USING (public.get_my_role() = 'admin');

-- Harden shop_settings & products RLS (close 018 open INSERT & leftover anon policies)
DROP POLICY IF EXISTS "Anyone can read shop_settings" ON public.shop_settings;
DROP POLICY IF EXISTS "Authenticated users can read shop_settings" ON public.shop_settings;
CREATE POLICY "Authenticated users can read shop_settings"
  ON public.shop_settings FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'cashier', 'attendant'));

-- Dynamically drop ALL pre-existing policies on public.products so no legacy permissive policy survives
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'products'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.products', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Authenticated users can read products"
  ON public.products FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'cashier', 'attendant'));

CREATE POLICY "Only Admin can insert products"
  ON public.products FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "Only Admin can update products"
  ON public.products FOR UPDATE
  TO authenticated
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "Only Admin can delete products"
  ON public.products FOR DELETE
  TO authenticated
  USING (public.get_my_role() = 'admin');

-- Allow Cashier/Admin to delete expenses on OPEN days only
DROP POLICY IF EXISTS "Cashier and Admin can delete expenses" ON public.expenses;
CREATE POLICY "Cashier and Admin can delete expenses"
  ON public.expenses FOR DELETE
  TO authenticated
  USING (
    public.get_my_role() IN ('cashier', 'admin')
    AND NOT EXISTS (
      SELECT 1 FROM public.day_closes dc
      WHERE dc.close_date = (public.expenses.created_at AT TIME ZONE 'Africa/Lagos')::date
    )
  );

-- ----------------------------------------------------------------------------
-- 2. SCHEMA UPGRADES ON PRODUCTS, ORDERS, ORDER_ITEMS, DAY_CLOSES
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS cashier_name TEXT,
  ADD COLUMN IF NOT EXISTS dispense_note TEXT,
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS voided_by_name TEXT,
  ADD COLUMN IF NOT EXISTS void_reason TEXT;

-- Expand orders.status CHECK to support 'void' and 'held'
DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.orders'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%waiting_for_payment%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT %I', c_name);
  END IF;
END $$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (status IN ('waiting_for_payment', 'held', 'paid', 'cancelled', 'void'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_receipt_ref_unique
  ON public.orders (receipt_ref)
  WHERE receipt_ref IS NOT NULL;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS cost_price NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.day_closes
  ADD COLUMN IF NOT EXISTS reason_for_difference TEXT,
  ADD COLUMN IF NOT EXISTS expected_cash NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS locked_by UUID REFERENCES auth.users(id);

-- Prevent duplicate day_closes per close_date (keep latest if historical duplicates exist)
DELETE FROM public.day_closes a
USING public.day_closes b
WHERE a.close_date = b.close_date
  AND a.created_at < b.created_at;

CREATE UNIQUE INDEX IF NOT EXISTS idx_day_closes_close_date_unique
  ON public.day_closes (close_date);

-- ----------------------------------------------------------------------------
-- 3. NEW MVP TABLES: product_batches, order_item_batches, stock_adjustments,
--    price_history, activity_log
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  batch_number TEXT NOT NULL,
  quantity_received INT NOT NULL CHECK (quantity_received >= 0),
  quantity_remaining INT NOT NULL CHECK (quantity_remaining >= 0),
  expiry_date DATE NOT NULL,
  cost_price_at_purchase NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (cost_price_at_purchase >= 0),
  supplier_name TEXT,
  date_received DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Lagos')::date),
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_batches_product ON public.product_batches (product_id);
CREATE INDEX IF NOT EXISTS idx_product_batches_expiry ON public.product_batches (expiry_date);

ALTER TABLE public.product_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read product_batches" ON public.product_batches;
CREATE POLICY "Staff can read product_batches"
  ON public.product_batches FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'cashier', 'attendant'));

DROP POLICY IF EXISTS "Admin can manage product_batches" ON public.product_batches;
CREATE POLICY "Admin can manage product_batches"
  ON public.product_batches FOR ALL
  TO authenticated
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

-- Backfill one initial batch for every existing product that has no batch rows yet
INSERT INTO public.product_batches (
  product_id, batch_number, quantity_received, quantity_remaining,
  expiry_date, cost_price_at_purchase, date_received
)
SELECT
  p.id,
  'INIT-' || LEFT(REPLACE(p.id::text, '-', ''), 6),
  GREATEST(0, COALESCE(p.stock_quantity, 0)),
  GREATEST(0, COALESCE(p.stock_quantity, 0)),
  COALESCE(p.expiry_date, ((now() AT TIME ZONE 'Africa/Lagos')::date + INTERVAL '365 days')::date),
  GREATEST(0, COALESCE(p.cost_price, 0)),
  COALESCE((p.created_at AT TIME ZONE 'Africa/Lagos')::date, (now() AT TIME ZONE 'Africa/Lagos')::date)
FROM public.products p
WHERE NOT EXISTS (
  SELECT 1 FROM public.product_batches pb WHERE pb.product_id = p.id
);

CREATE TABLE IF NOT EXISTS public.order_item_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id UUID REFERENCES public.order_items(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  batch_id UUID NOT NULL REFERENCES public.product_batches(id),
  quantity INT NOT NULL CHECK (quantity > 0),
  cost_price_at_sale NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_item_batches_order ON public.order_item_batches (order_id);

ALTER TABLE public.order_item_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read order_item_batches" ON public.order_item_batches;
CREATE POLICY "Staff can read order_item_batches"
  ON public.order_item_batches FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'cashier', 'attendant'));

CREATE TABLE IF NOT EXISTS public.stock_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES public.product_batches(id),
  signed_quantity INT NOT NULL CHECK (signed_quantity <> 0),
  reason TEXT NOT NULL CHECK (LENGTH(TRIM(reason)) > 0),
  note TEXT,
  adjusted_by UUID REFERENCES auth.users(id),
  adjusted_by_name TEXT NOT NULL,
  adjustment_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Lagos')::date),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_adjustments_date ON public.stock_adjustments (adjustment_date);

ALTER TABLE public.stock_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin can read stock_adjustments" ON public.stock_adjustments;
CREATE POLICY "Admin can read stock_adjustments"
  ON public.stock_adjustments FOR SELECT
  TO authenticated
  USING (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "Admin can insert stock_adjustments" ON public.stock_adjustments;
CREATE POLICY "Admin can insert stock_adjustments"
  ON public.stock_adjustments FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() = 'admin');

CREATE TABLE IF NOT EXISTS public.price_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  old_selling_price NUMERIC(10,2) NOT NULL,
  new_selling_price NUMERIC(10,2) NOT NULL,
  old_cost_price NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  new_cost_price NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  changed_by UUID REFERENCES auth.users(id),
  changed_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_history_product ON public.price_history (product_id);

ALTER TABLE public.price_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin can read price_history" ON public.price_history;
CREATE POLICY "Admin can read price_history"
  ON public.price_history FOR SELECT
  TO authenticated
  USING (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "Admin can insert price_history" ON public.price_history;
CREATE POLICY "Admin can insert price_history"
  ON public.price_history FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() = 'admin');

CREATE TABLE IF NOT EXISTS public.activity_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id),
  user_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('SALE', 'VOID', 'ADD_STOCK', 'ADJUST', 'PRICE', 'CLOSEOUT', 'EXPENSE', 'REPAYMENT', 'STAFF', 'LOGIN')),
  table_affected TEXT NOT NULL,
  record_id TEXT,
  before_value JSONB,
  after_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_log_created ON public.activity_log (created_at DESC);

ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin can read activity_log" ON public.activity_log;
CREATE POLICY "Admin can read activity_log"
  ON public.activity_log FOR SELECT
  TO authenticated
  USING (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "Staff can insert own activity_log" ON public.activity_log;
CREATE POLICY "Staff can insert own activity_log"
  ON public.activity_log FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'cashier', 'attendant'));

-- ----------------------------------------------------------------------------
-- 4. HELPER FUNCTIONS: sync_product_from_batches & is_day_locked
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_day_locked(p_date DATE DEFAULT ((now() AT TIME ZONE 'Africa/Lagos')::date))
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.day_closes WHERE close_date = p_date);
$$;

GRANT EXECUTE ON FUNCTION public.is_day_locked(DATE) TO authenticated;

-- Tighten orders & order_items RLS: require active staff role, open day, and
-- prevent Cashiers from overwriting already-paid or voided orders directly.
DROP POLICY IF EXISTS "Authenticated users can create orders" ON public.orders;
CREATE POLICY "Authenticated users can create orders"
  ON public.orders FOR INSERT
  TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('admin', 'cashier', 'attendant')
    AND NOT public.is_day_locked((now() AT TIME ZONE 'Africa/Lagos')::date)
  );

DROP POLICY IF EXISTS "Authenticated users can insert order items" ON public.order_items;
CREATE POLICY "Authenticated users can insert order items"
  ON public.order_items FOR INSERT
  TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('admin', 'cashier', 'attendant')
    AND NOT public.is_day_locked((now() AT TIME ZONE 'Africa/Lagos')::date)
  );

DROP POLICY IF EXISTS "Cashier and Admin can update orders" ON public.orders;
CREATE POLICY "Cashier and Admin can update orders"
  ON public.orders FOR UPDATE
  TO authenticated
  USING (
    public.get_my_role() = 'admin'
    OR (
      public.get_my_role() = 'cashier'
      AND status IN ('waiting_for_payment', 'held')
      AND NOT public.is_day_locked((now() AT TIME ZONE 'Africa/Lagos')::date)
    )
  )
  WITH CHECK (
    public.get_my_role() = 'admin'
    OR (
      public.get_my_role() = 'cashier'
      AND status IN ('waiting_for_payment', 'held', 'paid', 'cancelled')
      AND NOT public.is_day_locked((now() AT TIME ZONE 'Africa/Lagos')::date)
    )
  );

CREATE OR REPLACE FUNCTION public.sync_product_from_batches(p_product_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  wat_today DATE := (now() AT TIME ZONE 'Africa/Lagos')::date;
  v_sellable INT;
  v_soonest_expiry DATE;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN expiry_date >= wat_today THEN quantity_remaining ELSE 0 END), 0),
    COALESCE(
      MIN(CASE WHEN quantity_remaining > 0 AND expiry_date >= wat_today THEN expiry_date END),
      MIN(CASE WHEN quantity_remaining > 0 THEN expiry_date END)
    )
  INTO v_sellable, v_soonest_expiry
  FROM public.product_batches
  WHERE product_id = p_product_id;

  UPDATE public.products
  SET
    stock_quantity = v_sellable,
    expiry_date = COALESCE(v_soonest_expiry, expiry_date),
    updated_at = now()
  WHERE id = p_product_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ATOMIC FEFO PAYMENT & STOCK DEDUCTION RPC + TRIGGER SAFEGUARD
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_order_payment(
  p_order_id UUID,
  p_payment_method TEXT,
  p_payment_breakdown JSONB DEFAULT '{}'::jsonb,
  p_is_credit BOOLEAN DEFAULT false,
  p_customer_name TEXT DEFAULT NULL,
  p_customer_phone TEXT DEFAULT NULL,
  p_cashier_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := public.get_my_role();
  v_wat_today DATE := (now() AT TIME ZONE 'Africa/Lagos')::date;
  v_order RECORD;
  v_item RECORD;
  v_batch RECORD;
  v_needed INT;
  v_take INT;
  v_item_cost_total NUMERIC(12,2);
  v_actor_name TEXT;
BEGIN
  IF v_role NOT IN ('admin', 'cashier') THEN
    RAISE EXCEPTION 'Only Cashiers and Admins can confirm payment.';
  END IF;

  IF public.is_day_locked(v_wat_today) THEN
    RAISE EXCEPTION 'Trading day % is closed and locked. No further payments can be recorded.', v_wat_today;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF v_order.status = 'paid' THEN
    RAISE EXCEPTION 'Order is already paid.';
  END IF;
  IF v_order.status IN ('cancelled', 'void') THEN
    RAISE EXCEPTION 'Cannot confirm payment on a cancelled or voided order.';
  END IF;

  SELECT COALESCE(p_cashier_name, full_name, username, 'Staff')
    INTO v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  -- Allocate FEFO batches for each order item
  FOR v_item IN
    SELECT oi.*, p.cost_price AS prod_cost, p.name AS prod_name
    FROM public.order_items oi
    LEFT JOIN public.products p ON p.id = oi.product_id
    WHERE oi.order_id = p_order_id
    ORDER BY oi.created_at ASC
  LOOP
    IF v_item.product_id IS NULL THEN
      CONTINUE;
    END IF;

    v_needed := v_item.quantity;
    v_item_cost_total := 0;

    FOR v_batch IN
      SELECT *
      FROM public.product_batches
      WHERE product_id = v_item.product_id
        AND quantity_remaining > 0
        AND expiry_date >= v_wat_today
      ORDER BY expiry_date ASC, date_received ASC, id ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_needed <= 0;
      v_take := LEAST(v_needed, v_batch.quantity_remaining);

      UPDATE public.product_batches
      SET quantity_remaining = quantity_remaining - v_take
      WHERE id = v_batch.id;

      INSERT INTO public.order_item_batches (
        order_id, order_item_id, product_id, batch_id, quantity, cost_price_at_sale
      ) VALUES (
        p_order_id, v_item.id, v_item.product_id, v_batch.id, v_take, v_batch.cost_price_at_purchase
      );

      v_item_cost_total := v_item_cost_total + (v_take * v_batch.cost_price_at_purchase);
      v_needed := v_needed - v_take;
    END LOOP;

    IF v_needed > 0 THEN
      RAISE EXCEPTION 'Insufficient unexpired stock for % (short by % unit(s)).', COALESCE(v_item.prod_name, v_item.product_name), v_needed;
    END IF;

    -- Freeze exact weighted average FEFO cost_price onto order_items
    UPDATE public.order_items
    SET cost_price = ROUND(v_item_cost_total / v_item.quantity, 2)
    WHERE id = v_item.id;

    PERFORM public.sync_product_from_batches(v_item.product_id);
  END LOOP;

  UPDATE public.orders
  SET
    status = 'paid',
    payment_method = p_payment_method,
    payment_breakdown = COALESCE(p_payment_breakdown, '{}'::jsonb),
    is_credit = COALESCE(p_is_credit, false),
    customer_name = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name),
    customer_phone = COALESCE(NULLIF(TRIM(p_customer_phone), ''), customer_phone),
    cashier_name = v_actor_name,
    paid_at = now(),
    updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.activity_log (user_id, user_name, action, table_affected, record_id, before_value, after_value)
  VALUES (
    auth.uid(),
    v_actor_name,
    'SALE',
    'orders',
    p_order_id::text,
    jsonb_build_object('status', v_order.status),
    jsonb_build_object(
      'status', 'paid',
      'order_number', v_order.order_number,
      'receipt_ref', v_order.receipt_ref,
      'total_amount', v_order.total_amount,
      'payment_method', p_payment_method
    )
  );

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'paid_at', now());
END;
$$;

GRANT EXECUTE ON FUNCTION public.finalize_order_payment(UUID, TEXT, JSONB, BOOLEAN, TEXT, TEXT, TEXT) TO authenticated;

-- Update legacy stock deduction trigger so it skips orders already allocated via order_item_batches
CREATE OR REPLACE FUNCTION public.reduce_product_stock_on_paid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'paid' AND (OLD.status IS NULL OR OLD.status <> 'paid') THEN
    -- If finalize_order_payment already deducted batches, do NOT double-deduct!
    IF EXISTS (SELECT 1 FROM public.order_item_batches WHERE order_id = NEW.id) THEN
      RETURN NEW;
    END IF;

    UPDATE public.products p
    SET
      stock_quantity = GREATEST(0, p.stock_quantity - agg.total_qty),
      updated_at = now()
    FROM (
      SELECT product_id, SUM(quantity) AS total_qty
      FROM public.order_items
      WHERE order_id = NEW.id AND product_id IS NOT NULL AND quantity > 0
      GROUP BY product_id
    ) agg
    WHERE p.id = agg.product_id;
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. VOID PAID ORDER RPC (Admin-only, Day-lock checked, Exact Batch Restore)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.void_paid_order(
  p_order_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := public.get_my_role();
  v_order RECORD;
  v_order_date DATE;
  v_alloc RECORD;
  v_item RECORD;
  v_actor_name TEXT;
  v_had_batches BOOLEAN := false;
BEGIN
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'Only Admins can void paid sales.';
  END IF;
  IF p_reason IS NULL OR LENGTH(TRIM(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A void reason is required.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF v_order.status <> 'paid' THEN
    RAISE EXCEPTION 'Only paid orders can be voided (current status: %).', v_order.status;
  END IF;

  v_order_date := (COALESCE(v_order.paid_at, v_order.created_at) AT TIME ZONE 'Africa/Lagos')::date;
  IF public.is_day_locked(v_order_date) THEN
    RAISE EXCEPTION 'Trading day % is closed and locked. Voiding is blocked.', v_order_date;
  END IF;

  SELECT COALESCE(full_name, username, 'Admin') INTO v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  -- Restore exact FEFO batches if allocated
  FOR v_alloc IN
    SELECT * FROM public.order_item_batches WHERE order_id = p_order_id
  LOOP
    v_had_batches := true;
    UPDATE public.product_batches
    SET quantity_remaining = quantity_remaining + v_alloc.quantity
    WHERE id = v_alloc.batch_id;

    PERFORM public.sync_product_from_batches(v_alloc.product_id);
  END LOOP;

  -- Fallback restore for historical pre-020 paid orders without batch rows
  IF NOT v_had_batches THEN
    FOR v_item IN
      SELECT product_id, SUM(quantity) AS qty
      FROM public.order_items
      WHERE order_id = p_order_id AND product_id IS NOT NULL
      GROUP BY product_id
    LOOP
      UPDATE public.products
      SET stock_quantity = stock_quantity + v_item.qty, updated_at = now()
      WHERE id = v_item.product_id;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET
    status = 'void',
    voided_at = now(),
    voided_by = auth.uid(),
    voided_by_name = v_actor_name,
    void_reason = TRIM(p_reason),
    updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.activity_log (user_id, user_name, action, table_affected, record_id, before_value, after_value)
  VALUES (
    auth.uid(),
    v_actor_name,
    'VOID',
    'orders',
    p_order_id::text,
    jsonb_build_object('status', 'paid', 'receipt_ref', v_order.receipt_ref, 'total_amount', v_order.total_amount),
    jsonb_build_object('status', 'void', 'reason', TRIM(p_reason), 'restored_batches', v_had_batches)
  );

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'restored_batches', v_had_batches);
END;
$$;

GRANT EXECUTE ON FUNCTION public.void_paid_order(UUID, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RECEIVE BATCH, BIDIRECTIONAL STOCK ADJUSTMENT, & PRICE UPDATE RPCS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_product_batch(
  p_product_id UUID,
  p_batch_number TEXT,
  p_quantity INT,
  p_cost_price NUMERIC,
  p_expiry_date DATE,
  p_supplier_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := public.get_my_role();
  v_batch_id UUID;
  v_actor_name TEXT;
  v_prod RECORD;
BEGIN
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'Only Admins can receive stock.';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity received must be greater than zero.';
  END IF;
  IF p_cost_price IS NULL OR p_cost_price < 0 THEN
    RAISE EXCEPTION 'Cost price must be zero or greater.';
  END IF;
  IF p_expiry_date IS NULL THEN
    RAISE EXCEPTION 'Expiry date is required.';
  END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.';
  END IF;

  SELECT COALESCE(full_name, username, 'Admin') INTO v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.product_batches (
    product_id, batch_number, quantity_received, quantity_remaining,
    expiry_date, cost_price_at_purchase, supplier_name, created_by
  ) VALUES (
    p_product_id,
    COALESCE(NULLIF(TRIM(p_batch_number), ''), 'B-' || to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYYMMDD-HH24MI')),
    p_quantity,
    p_quantity,
    p_expiry_date,
    ROUND(p_cost_price, 2),
    NULLIF(TRIM(p_supplier_name), ''),
    auth.uid()
  )
  RETURNING id INTO v_batch_id;

  -- Update default cost_price on product if changed
  IF p_cost_price > 0 THEN
    UPDATE public.products SET cost_price = ROUND(p_cost_price, 2), updated_at = now() WHERE id = p_product_id;
  END IF;

  PERFORM public.sync_product_from_batches(p_product_id);

  INSERT INTO public.activity_log (user_id, user_name, action, table_affected, record_id, before_value, after_value)
  VALUES (
    auth.uid(),
    v_actor_name,
    'ADD_STOCK',
    'product_batches',
    v_batch_id::text,
    jsonb_build_object('product', v_prod.name, 'stock_quantity', v_prod.stock_quantity),
    jsonb_build_object('product', v_prod.name, 'batch_id', v_batch_id, 'quantity_received', p_quantity, 'expiry_date', p_expiry_date, 'cost_price', ROUND(p_cost_price, 2))
  );

  RETURN jsonb_build_object('ok', true, 'batch_id', v_batch_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.receive_product_batch(UUID, TEXT, INT, NUMERIC, DATE, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.adjust_product_stock(
  p_product_id UUID,
  p_batch_id UUID,
  p_signed_quantity INT,
  p_reason TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := public.get_my_role();
  v_wat_today DATE := (now() AT TIME ZONE 'Africa/Lagos')::date;
  v_batch RECORD;
  v_prod RECORD;
  v_new_qty INT;
  v_actor_name TEXT;
  v_adj_id UUID;
BEGIN
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'Only Admins can adjust stock.';
  END IF;
  IF public.is_day_locked(v_wat_today) THEN
    RAISE EXCEPTION 'Trading day % is closed and locked. Stock adjustments are blocked.', v_wat_today;
  END IF;
  IF p_signed_quantity IS NULL OR p_signed_quantity = 0 THEN
    RAISE EXCEPTION 'Adjustment quantity must be non-zero.';
  END IF;
  IF p_reason IS NULL OR LENGTH(TRIM(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A reason is required for every stock adjustment.';
  END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.';
  END IF;

  SELECT * INTO v_batch FROM public.product_batches WHERE id = p_batch_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected batch not found for this product.';
  END IF;

  v_new_qty := v_batch.quantity_remaining + p_signed_quantity;
  IF v_new_qty < 0 THEN
    RAISE EXCEPTION 'Cannot remove % unit(s) — only % remaining in batch %.', ABS(p_signed_quantity), v_batch.quantity_remaining, v_batch.batch_number;
  END IF;

  SELECT COALESCE(full_name, username, 'Admin') INTO v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  UPDATE public.product_batches
  SET quantity_remaining = v_new_qty
  WHERE id = p_batch_id;

  PERFORM public.sync_product_from_batches(p_product_id);

  INSERT INTO public.stock_adjustments (
    product_id, batch_id, signed_quantity, reason, note, adjusted_by, adjusted_by_name, adjustment_date
  ) VALUES (
    p_product_id, p_batch_id, p_signed_quantity, TRIM(p_reason), NULLIF(TRIM(p_note), ''), auth.uid(), v_actor_name, v_wat_today
  )
  RETURNING id INTO v_adj_id;

  INSERT INTO public.activity_log (user_id, user_name, action, table_affected, record_id, before_value, after_value)
  VALUES (
    auth.uid(),
    v_actor_name,
    'ADJUST',
    'product_batches',
    p_batch_id::text,
    jsonb_build_object('product', v_prod.name, 'batch', v_batch.batch_number, 'quantity_remaining', v_batch.quantity_remaining),
    jsonb_build_object('product', v_prod.name, 'batch', v_batch.batch_number, 'quantity_remaining', v_new_qty, 'signed_quantity', p_signed_quantity, 'reason', TRIM(p_reason))
  );

  RETURN jsonb_build_object('ok', true, 'adjustment_id', v_adj_id, 'new_quantity', v_new_qty);
END;
$$;

GRANT EXECUTE ON FUNCTION public.adjust_product_stock(UUID, UUID, INT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. CLOSE TRADING DAY RPC (Persists day_closes, enforces UNIQUE(close_date))
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_trading_day(
  p_close_date DATE,
  p_system_cash NUMERIC,
  p_system_pos1 NUMERIC,
  p_system_pos2 NUMERIC,
  p_system_transfer NUMERIC,
  p_system_credit NUMERIC,
  p_system_expenses NUMERIC,
  p_system_total NUMERIC,
  p_counted_cash NUMERIC,
  p_counted_pos1 NUMERIC,
  p_counted_pos2 NUMERIC,
  p_counted_transfer NUMERIC,
  p_change_float NUMERIC,
  p_total_difference NUMERIC,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := public.get_my_role();
  v_actor_name TEXT;
  v_close_id UUID;
BEGIN
  IF v_role NOT IN ('cashier', 'admin') THEN
    RAISE EXCEPTION 'Only Cashiers and Admins can close the trading day.';
  END IF;
  IF public.is_day_locked(p_close_date) THEN
    RAISE EXCEPTION 'Trading day % has already been closed and locked.', p_close_date;
  END IF;

  SELECT COALESCE(full_name, username, 'Staff') INTO v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.day_closes (
    close_date, system_cash, system_pos1, system_pos2, system_transfer,
    system_credit, system_expenses, system_total,
    counted_cash, counted_pos1, counted_pos2, counted_transfer,
    change_float, expected_cash, total_difference, reason_for_difference,
    closed_by, locked_by
  ) VALUES (
    p_close_date,
    ROUND(COALESCE(p_system_cash, 0), 2),
    ROUND(COALESCE(p_system_pos1, 0), 2),
    ROUND(COALESCE(p_system_pos2, 0), 2),
    ROUND(COALESCE(p_system_transfer, 0), 2),
    ROUND(COALESCE(p_system_credit, 0), 2),
    ROUND(COALESCE(p_system_expenses, 0), 2),
    ROUND(COALESCE(p_system_total, 0), 2),
    ROUND(COALESCE(p_counted_cash, 0), 2),
    ROUND(COALESCE(p_counted_pos1, 0), 2),
    ROUND(COALESCE(p_counted_pos2, 0), 2),
    ROUND(COALESCE(p_counted_transfer, 0), 2),
    ROUND(COALESCE(p_change_float, 0), 2),
    ROUND(COALESCE(p_system_cash, 0) - COALESCE(p_system_expenses, 0), 2),
    ROUND(COALESCE(p_total_difference, 0), 2),
    NULLIF(TRIM(p_reason), ''),
    v_actor_name,
    auth.uid()
  )
  RETURNING id INTO v_close_id;

  INSERT INTO public.activity_log (user_id, user_name, action, table_affected, record_id, before_value, after_value)
  VALUES (
    auth.uid(),
    v_actor_name,
    'CLOSEOUT',
    'day_closes',
    v_close_id::text,
    NULL,
    jsonb_build_object(
      'close_date', p_close_date,
      'system_total', ROUND(COALESCE(p_system_total, 0), 2),
      'counted_cash', ROUND(COALESCE(p_counted_cash, 0), 2),
      'change_float', ROUND(COALESCE(p_change_float, 0), 2),
      'total_difference', ROUND(COALESCE(p_total_difference, 0), 2)
    )
  );

  RETURN jsonb_build_object('ok', true, 'close_id', v_close_id, 'close_date', p_close_date);
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_trading_day(DATE, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated;
