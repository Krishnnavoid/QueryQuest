BEGIN;
CREATE SCHEMA phase3;
SET LOCAL search_path = phase3;

-- 1. Identity and ownership
CREATE TABLE users (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 email text NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND email <> ''),
 display_name text NOT NULL CHECK (trim(display_name) <> ''),
 is_admin boolean NOT NULL DEFAULT false
);
CREATE TABLE stores (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id bigint NOT NULL REFERENCES users,
 name text NOT NULL,
 pickup_location text NOT NULL,
 is_open boolean NOT NULL DEFAULT false
);

-- 2. Catalogue and store-specific offers
CREATE TABLE categories (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 name text UNIQUE NOT NULL
);
CREATE TABLE products (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 category_id bigint NOT NULL REFERENCES categories,
 name text NOT NULL,
 variant text NOT NULL,
 UNIQUE(category_id,name,variant)
);
CREATE TABLE inventory (
 store_id bigint REFERENCES stores,
 product_id bigint REFERENCES products,
 price_paise integer NOT NULL CHECK (price_paise > 0),
 stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
 PRIMARY KEY(store_id,product_id)
);

-- 3. One reusable cart per customer per shop
CREATE TABLE carts (
 store_id bigint REFERENCES stores,
 customer_id bigint REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(store_id,customer_id)
);
CREATE TABLE cart_items (
 store_id bigint,
 customer_id bigint,
 product_id bigint,
 quantity integer NOT NULL CHECK (quantity > 0),
 PRIMARY KEY(store_id,customer_id,product_id),
 FOREIGN KEY(store_id,customer_id) REFERENCES carts ON DELETE CASCADE,
 FOREIGN KEY(store_id,product_id) REFERENCES inventory
);

-- 4. Receipt number is scoped to the shop
CREATE TABLE orders (
 store_id bigint REFERENCES stores,
 order_no bigint GENERATED ALWAYS AS IDENTITY,
 customer_id bigint NOT NULL REFERENCES users,
 request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(store_id,order_no),
 UNIQUE(customer_id,request_id)
);
CREATE TABLE order_items (
 store_id bigint,
 order_no bigint,
 product_id bigint,
 quantity integer NOT NULL CHECK (quantity > 0),
 unit_price_paise integer NOT NULL CHECK (unit_price_paise > 0),
 PRIMARY KEY(store_id,order_no,product_id),
 FOREIGN KEY(store_id,order_no) REFERENCES orders,
 FOREIGN KEY(store_id,product_id) REFERENCES inventory
);

-- 5. A payment row means full payment collected at pickup
CREATE TABLE payments (
 store_id bigint,
 order_no bigint,
 amount_paise bigint NOT NULL CHECK (amount_paise > 0),
 method text NOT NULL CHECK (method IN ('cash','upi')),
 paid_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(store_id,order_no),
 FOREIGN KEY(store_id,order_no) REFERENCES orders
);
CREATE TABLE order_status_history (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 store_id bigint NOT NULL,
 order_no bigint NOT NULL,
 status text NOT NULL CHECK (status IN ('placed','accepted','ready','collected','cancelled')),
 changed_by bigint NOT NULL REFERENCES users,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(store_id,order_no) REFERENCES orders
);
CREATE TABLE inventory_logs (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 store_id bigint NOT NULL,
 product_id bigint NOT NULL,
 order_no bigint,
 delta integer NOT NULL CHECK (delta <> 0),
 reason text NOT NULL CHECK (reason IN ('sale','restock','cancellation','adjustment')),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((reason IN ('sale','cancellation')) = (order_no IS NOT NULL)),
 CHECK ((reason <> 'sale' OR delta < 0) AND (reason NOT IN ('restock','cancellation') OR delta > 0)),
 FOREIGN KEY(store_id,product_id) REFERENCES inventory,
 FOREIGN KEY(store_id,order_no,product_id) REFERENCES order_items,
 UNIQUE(store_id,order_no,product_id,reason)
);

-- 6. Common reads
CREATE INDEX customer_orders ON orders(customer_id,created_at DESC);
CREATE INDEX store_orders ON orders(store_id,created_at DESC);
CREATE INDEX latest_status ON order_status_history(store_id,order_no,event_id DESC);
CREATE INDEX stock_history ON inventory_logs(store_id,product_id,event_id DESC);
CREATE VIEW receipts AS
 SELECT o.store_id,o.order_no,o.customer_id,o.created_at,
   (SELECT sum(i.quantity::bigint*i.unit_price_paise) FROM order_items i
    WHERE (i.store_id,i.order_no)=(o.store_id,o.order_no)) AS total_paise,
   (SELECT h.status FROM order_status_history h
    WHERE (h.store_id,h.order_no)=(o.store_id,o.order_no)
    ORDER BY h.event_id DESC LIMIT 1) AS status
 FROM orders o;



INSERT INTO users(email,display_name) SELECT 'owner'||i||'@example.org','Manager '||i FROM generate_series(1,10) i;
INSERT INTO stores(owner_id,name,pickup_location,is_open)
SELECT i,'Hall '||(i+3)||' Canteen','Hall '||(i+3)||' counter',true FROM generate_series(1,10) i;
INSERT INTO categories(name) VALUES ('Drinks'),('Snacks'),('Meals'),('Desserts'),('Essentials');
-- 50 items x 4 sizes or pack counts
INSERT INTO products(category_id,name,variant)
SELECT 1+(n-1)/10,label,CASE WHEN n<=10 THEN (ARRAY['150 ml','200 ml','250 ml','350 ml'])[v]
 WHEN n<=40 THEN (ARRAY['Small','Regular','Large','Sharing'])[v]
 ELSE (ARRAY['Single','Pack of 2','Pack of 3','Pack of 4'])[v] END
FROM unnest(ARRAY['Masala chai','Cold coffee','Lassi','Lemon soda','Mango shake','Filter coffee','Iced tea','Buttermilk','Hot chocolate','Orange juice',
'Samosa','Veg sandwich','Paneer roll','Fries','Poha','Dhokla','Pasta','Bhel','Momos','Noodles',
'Rajma rice','Dal rice','Veg thali','Paneer rice','Veg biryani','Idli','Dosa','Paratha','Khichdi','Fried rice',
'Kheer','Brownie','Gulab jamun','Fruit salad','Kulfi','Rasgulla','Jalebi','Halwa','Ice cream','Cake',
'Notebook','Blue pen','Pencil','Soap','Tissue box','Toothpaste','Shampoo sachet','Biscuits','Chips','Water bottle'])
WITH ORDINALITY AS t(label,n) CROSS JOIN generate_series(1,4) v ORDER BY n,v;
INSERT INTO inventory
SELECT s.id,p.id,100*((ARRAY[15,25,55,20,10])[p.category_id]+(p.id-1)%4*10+(p.id-1)/4%10*2+s.id%3*5),
 floor(random()*45)::int
FROM stores s CROSS JOIN products p WHERE (s.id+p.id)%5<>0 ORDER BY s.id,p.id;



CREATE TABLE IF NOT EXISTS phase3.credentials (
    user_id bigint PRIMARY KEY REFERENCES phase3.users(id),
    password_hash text NOT NULL,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS phase3.store_managers (
    user_id bigint REFERENCES phase3.credentials(user_id),
    store_id bigint REFERENCES phase3.stores(id),
    PRIMARY KEY(user_id,store_id)
);


CREATE INDEX IF NOT EXISTS payments_store_paid_cover
 ON phase3.payments (store_id,paid_at DESC) INCLUDE (method,amount_paise);
CREATE INDEX IF NOT EXISTS items_store_product_order
 ON phase3.order_items (store_id,product_id,order_no) INCLUDE (quantity);


-- Neon SQL editor only. Replace the placeholder in the editor, never in Git.
DO $setup$
BEGIN
  IF 'REPLACE_IN_EDITOR' = 'REPLACE_' || 'IN_EDITOR' THEN
    RAISE EXCEPTION 'Replace both occurrences of the password placeholder in the editor';
  END IF;
END $setup$;
CREATE ROLE qq_app LOGIN PASSWORD 'REPLACE_IN_EDITOR';
GRANT USAGE ON SCHEMA phase3 TO qq_app;
GRANT SELECT ON ALL TABLES IN SCHEMA phase3 TO qq_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA phase3 TO qq_app;
GRANT INSERT (email,display_name) ON phase3.users TO qq_app;
GRANT INSERT (user_id,password_hash) ON phase3.credentials TO qq_app;
GRANT INSERT ON phase3.carts, phase3.cart_items, phase3.orders, phase3.order_items,
 phase3.inventory_logs,phase3.order_status_history,phase3.payments TO qq_app;
GRANT UPDATE,DELETE ON phase3.cart_items TO qq_app;
GRANT UPDATE ON phase3.carts,phase3.orders,phase3.stores TO qq_app;
GRANT UPDATE (stock,price_paise) ON phase3.inventory TO qq_app;

COMMIT;
