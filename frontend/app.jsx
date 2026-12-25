import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  ShoppingBag,
  MapPin,
  ChevronDown,
  ReceiptText,
  UserRound,
  Search,
  Plus,
  Minus,
  X,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Trash2,
  Store,
  Coffee,
  LayoutGrid,
  CakeSlice,
  Utensils,
  Package,
  Popcorn,
} from "lucide-react";
import "@fontsource-variable/dm-sans";
import "./style.css";
import { Rating, Reviews, useRatings } from "./reviews";
import Shop from "./shop";
import { Hero, Art } from "./art";

const money = (n) =>
  "₹" +
  (n / 100).toLocaleString("en-IN", {
    minimumFractionDigits: n % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
const date = (t) =>
  new Date(t).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
const empty = { items: [], total_paise: 0 };
const icons = [LayoutGrid, Coffee, Popcorn, Utensils, CakeSlice, Package];
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (b, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0"),
  ).join("");
}
let token = "";
async function api(path, method = "GET", body, signal) {
  const res = await fetch(path, {
    method,
    signal,
    cache: "no-store",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(
      new Error(
        typeof data.detail === "string"
          ? data.detail
          : "Check the details and try again.",
      ),
      { status: res.status },
    );
  return data;
}

function Stepper({ item, qty, change, busy }) {
  const id = item.product_id || item.id;
  return qty ? (
    <div className="step">
      <button
        disabled={busy}
        aria-label={"Decrease " + item.name}
        onClick={() => change(id, qty - 1)}
      >
        {qty === 1 ? <Trash2 /> : <Minus />}
      </button>
      <b>{qty}</b>
      <button
        disabled={busy || qty >= Math.min(item.stock, 99)}
        aria-label={"Increase " + item.name}
        onClick={() => change(id, qty + 1)}
      >
        <Plus />
      </button>
    </div>
  ) : (
    <button
      className="add"
      disabled={busy || !item.stock}
      onClick={() => change(id, 1, true)}
    >
      {item.stock ? (
        <>
          Add <Plus />
        </>
      ) : (
        "Sold out"
      )}
    </button>
  );
}

function Card({ variants, cart, change, busy, ratings, inspect }) {
  const [chosen, choose] = useState(null);
  const item =
    variants.find((i) => i.id === chosen) ||
    variants.find((i) => i.stock) ||
    variants[0];
  const qty = cart.items.find((i) => i.product_id === item.id)?.quantity;
  return (
    <article>
      <Art item={item} />
      <h3>{item.name}</h3>
      <Rating {...{ item, ratings, inspect }} />
      <select
        aria-label={item.name + " size"}
        value={item.id}
        onChange={(e) => choose(+e.target.value)}
      >
        {variants.map((v) => (
          <option key={v.id} value={v.id}>
            {v.variant}
            {!v.stock ? " · sold out" : ""}
          </option>
        ))}
      </select>
      <div className="row">
        <strong>{money(item.price_paise)}</strong>
        <Stepper {...{ item, qty, change, busy }} />
      </div>
    </article>
  );
}

function App() {
  const [stores, setStores] = useState([]),
    [shop, setShop] = useState(0),
    [cats, setCats] = useState([]);
  const [ratings, refreshRatings] = useRatings(api, shop);
  const [selected, selectReview] = useState(null);
  function inspect(item) {
    selectReview(item);
    show("Product reviews");
  }
  const [cat, setCat] = useState(0),
    [search, setSearch] = useState(""),
    [products, setProducts] = useState(null);
  const [user, setUser] = useState(null),
    [cart, setCart] = useState(empty),
    [panel, setPanel] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [orders, setOrders] = useState([]),
    [receipt, setReceipt] = useState(null);
  const [hasMore, more] = useState(false);
  const [reload, refresh] = useState(0),
    [menuError, setMenuError] = useState(false);
  const modal = useRef(null),
    retry = useRef(null),
    afterLogin = useRef(null);
  const store = stores.find((s) => s.id === shop),
    path = "/stores/" + shop;
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  function show(name) {
    setError("");
    setPanel(name);
  }
  function logout() {
    token = "";
    setUser(null);
    setCart(empty);
    setOrders([]);
    setReceipt(null);
    retry.current = null;
    afterLogin.current = null;
    show("");
  }
  useEffect(() => {
    if (
      !receipt ||
      !["Order details", "Order placed"].includes(panel) ||
      ["collected", "cancelled"].includes(receipt.status)
    )
      return;
    const ctrl = new AbortController();
    const timer = setInterval(async () => {
      try {
        const next = await api(
          "/stores/" + receipt.store_id + "/orders/" + receipt.order_no,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (!ctrl.signal.aborted) setReceipt(next);
      } catch (e) {
        if (!ctrl.signal.aborted && e.status === 401) fail(e);
      }
    }, 10000);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [panel, receipt?.order_no, receipt?.store_id, receipt?.status]);
  function fail(e) {
    if (e.status === 401) {
      const active = !!token;
      logout();
      show("Sign in");
      setError(
        active
          ? "Session expired. Sign in again."
          : "Check your email and password.",
      );
    } else
      setError(
        e.status ? e.message : "Connection interrupted. Please try again.",
      );
  }
  async function run(fn) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (panel) {
      if (!modal.current.open) modal.current.showModal();
      modal.current.scrollTop = 0;
    } else modal.current.close();
  }, [panel]);
  useEffect(() => {
    Promise.all([api("/stores?open_only=true"), api("/categories")])
      .then(([s, c]) => {
        setStores(s);
        setShop(s[0]?.id || 0);
        setCats(c);
        if (!s.length) setProducts([]);
      })
      .catch(() => setMenuError(true));
  }, []);
  useEffect(() => {
    if (!shop) return;
    const controller = new AbortController(),
      signal = controller.signal;
    setMenuError(false);
    setProducts(null);
    const timer = setTimeout(async () => {
      const rows = [];
      try {
        for (;;) {
          const params = new URLSearchParams({
            store_id: shop,
            q: search.trim(),
            limit: 100,
            offset: rows.length,
          });
          if (cat) params.set("category_id", cat);
          const page = await api(
            "/products?" + params,
            "GET",
            undefined,
            signal,
          );
          rows.push(...page);
          if (page.length < 100) break;
        }
        if (!signal.aborted) setProducts(rows);
      } catch {
        if (!signal.aborted) setMenuError(true);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shop, cat, search, reload]);
  function switchShop(id) {
    run(async () => {
      const current = user ? await api("/stores/" + id + "/cart") : empty;
      setCart(current);
      setShop(id);
      setCat(0);
      setSearch("");
      retry.current = null;
      show("");
    });
  }
  async function changeLine(id, qty, add) {
    const url = path + "/cart/items";
    setCart(
      await api(
        add ? url : url + "/" + id,
        add ? "POST" : qty ? "PATCH" : "DELETE",
        add
          ? { product_id: id, quantity: qty }
          : qty
            ? { quantity: qty }
            : undefined,
      ),
    );
    retry.current = null;
  }
  function change(id, qty, add) {
    if (!user) {
      afterLogin.current = () => changeLine(id, qty, add);
      show("Sign in");
      return;
    }
    run(() => changeLine(id, qty, add));
  }
  async function openCart() {
    setCart(await api(path + "/cart"));
    show("Your cart");
  }
  async function history(offset = 0) {
    const page = await api("/orders?limit=26&offset=" + offset);
    more(page.length > 25);
    page.splice(25);
    setOrders((old) => (offset ? [...old, ...page] : page));
    show("Your orders");
  }
  function protect(action) {
    if (!user) {
      afterLogin.current = action;
      show("Sign in");
    } else run(action);
  }
  function login(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    run(async () => {
      if (panel === "Create account") await api("/auth/register", "POST", data);
      const result = await api("/auth/login", "POST", {
        email: data.email,
        password: data.password,
      });
      token = result.access_token;
      const profile = await api("/auth/me");
      setUser(profile);
      show("");
      const next = afterLogin.current;
      afterLogin.current = null;
      if (shop) setCart(await api(path + "/cart"));
      if (next) await next();
    });
  }
  function checkout() {
    run(async () => {
      if (retry.current?.quote !== cart.quote)
        retry.current = { request_id: newId(), quote: cart.quote };
      try {
        const order = await api(path + "/checkout", "POST", retry.current);
        setReceipt(order);
        setCart(empty);
        retry.current = null;
        show("Order placed");
        refresh((n) => n + 1);
      } catch (e) {
        if (e.status === 409) {
          setCart(await api(path + "/cart"));
          refresh((n) => n + 1);
        }
        throw e;
      }
    });
  }
  const groups = new Map();
  for (const item of products || []) {
    const k = item.category_id + item.name;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  const close = () => {
    if (!busy) {
      afterLogin.current = null;
      show("");
    }
  };
  const auth = panel === "Sign in" || panel === "Create account";
  const isCart = panel === "Your cart";
  const lines = isCart ? cart : receipt;
  const alert = error && <div role="alert">{error}</div>;
  const bag = (
    <>
      <ShoppingBag /> Cart <b>{count}</b>
    </>
  );
  return (
    <>
      <header>
        <div className="wrap top">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setSearch("");
              setCat(0);
              window.scrollTo(0, 0);
            }}
          >
            <span className="logo">Q</span>QueryQuest
          </a>
          <button
            className="location"
            disabled={busy}
            onClick={() => show("Choose a canteen")}
          >
            <MapPin />
            <span>
              <small>Pickup from</small>
              {store?.name || "Choose a canteen"}
            </span>
            <ChevronDown />
          </button>
          <div className="nav">
            <button
              aria-label="Orders"
              disabled={busy}
              onClick={() => protect(() => history())}
            >
              <ReceiptText />
              <span>Orders</span>
            </button>
            <button
              aria-label={user ? "Account" : "Sign in"}
              disabled={busy}
              onClick={() => show(user ? "Account" : "Sign in")}
            >
              <UserRound />
              <span>{user ? "Account" : "Sign in"}</span>
            </button>
            <button
              className="primary"
              disabled={busy || !shop}
              onClick={() => protect(openCart)}
            >
              {bag}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        <section className="hero">
          <div>
            <small>
              <Store /> CAMPUS PICKUP
            </small>
            <h1>
              Hungry between
              <br /> <em>classes?</em>
            </h1>
            <p>Order ahead. Pay at the counter.</p>
          </div>
          <Hero />
        </section>
        <div className="toolbar">
          <h2>Explore the menu</h2>
          <label className="search">
            <Search />
            <input
              type="search"
              placeholder="Search for chai, snacks and more"
              aria-label="Search products"
              maxLength="80"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
        <nav>
          {[{ id: 0, name: "All items" }, ...cats].map((c) => {
            const Icon = icons[c.id] || Package;
            return (
              <button
                key={c.id}
                aria-pressed={cat === c.id}
                onClick={() => setCat(c.id)}
              >
                <Icon />
                {c.name}
              </button>
            );
          })}
        </nav>
        {!panel && alert}
        {menuError ? (
          <p>
            Menu unavailable.{" "}
            <button onClick={() => location.reload()}>Try again</button>
          </p>
        ) : products === null ? (
          <p role="status">Loading menu…</p>
        ) : !groups.size ? (
          <p>
            {shop
              ? "No matching items. Try a different search or category."
              : "No canteens are open."}
          </p>
        ) : (
          <div className="grid">
            {[...groups].map(([name, variants]) => (
              <Card
                key={shop + name}
                {...{ variants, cart, change, busy, ratings, inspect }}
              />
            ))}
          </div>
        )}
      </main>
      <footer>
        <button onClick={() => window.scrollTo(0, 0)}>
          <Store />
          Menu
        </button>
        <button onClick={() => protect(() => history())} disabled={busy}>
          <ReceiptText />
          Orders
        </button>
        <button disabled={busy || !shop} onClick={() => protect(openCart)}>
          <ShoppingBag />
          Cart ({count})
        </button>
        <button
          onClick={() => show(user ? "Account" : "Sign in")}
          disabled={busy}
        >
          <UserRound />
          {user ? "Account" : "Sign in"}
        </button>
      </footer>
      <dialog
        ref={modal}
        aria-label={panel}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === modal.current) close();
        }}
      >
        <section className="sheet">
          <div className="row">
            <h2>{panel}</h2>
            <button aria-label="Close" disabled={busy} onClick={close}>
              <X />
            </button>
          </div>
          {alert}
          {panel === "Product reviews" && selected && (
            <Reviews
              item={selected}
              api={api}
              user={user}
              refresh={refreshRatings}
              expired={fail}
              signIn={() => protect(() => inspect(selected))}
            />
          )}
          {auth && (
            <form key={panel} onSubmit={login}>
              {panel === "Create account" && (
                <label>
                  Name
                  <input
                    name="display_name"
                    required
                    maxLength="80"
                    autoComplete="name"
                  />
                </label>
              )}
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  minLength="15"
                  maxLength="128"
                  required
                  autoComplete={
                    panel === "Sign in" ? "current-password" : "new-password"
                  }
                />
              </label>
              <p>Use 15–128 characters. This is a local demo.</p>
              <button className="primary wide" disabled={busy}>
                {busy ? "Please wait…" : panel}
                <ArrowRight />
              </button>
              <button
                type="button"
                className="wide"
                disabled={busy}
                onClick={() =>
                  show(panel === "Sign in" ? "Create account" : "Sign in")
                }
              >
                {panel === "Sign in" ? "Create account" : "Back to sign in"}
              </button>
            </form>
          )}
          {panel === "Account" && user && (
            <>
              <h3>{user.display_name}</h3>
              <p>{user.email}</p>
              {user.role !== "student" && (
                <a className="wide" href="/shop">
                  Shopkeeper dashboard
                </a>
              )}
              <button className="wide" onClick={logout}>
                Sign out
              </button>
            </>
          )}
          {panel === "Choose a canteen" &&
            stores.map((s) => (
              <button
                key={s.id}
                className="line"
                disabled={busy}
                onClick={() => switchShop(s.id)}
              >
                <MapPin />
                <span>
                  {s.name}
                  <small>{s.pickup_location}</small>
                </span>
                {shop === s.id && <CheckCircle2 />}
              </button>
            ))}
          {panel === "Your orders" && (
            <>
              {!orders.length && (
                <p>No orders yet. Pick something from the menu.</p>
              )}
              {orders.map((o) => (
                <button
                  className="line"
                  disabled={busy}
                  key={o.store_id + "-" + o.order_no}
                  onClick={() =>
                    run(async () => {
                      setReceipt(
                        await api(
                          "/stores/" + o.store_id + "/orders/" + o.order_no,
                        ),
                      );
                      show("Order details");
                    })
                  }
                >
                  <span>
                    #{o.order_no} · {o.status}
                    <small>
                      {stores.find((s) => s.id === o.store_id)?.name ||
                        "Store " + o.store_id}
                    </small>
                    <small>{date(o.created_at)}</small>
                  </span>
                  {money(o.total_paise)}
                  <ArrowRight />
                </button>
              ))}
              {hasMore && (
                <button
                  disabled={busy}
                  onClick={() => run(() => history(orders.length))}
                >
                  Load more
                </button>
              )}
            </>
          )}
          {(isCart || panel === "Order placed" || panel === "Order details") &&
            lines && (
              <>
                {!isCart && (
                  <h3>
                    <CheckCircle2 /> #{lines.order_no} · {lines.status}
                  </h3>
                )}
                <p>
                  {stores.find((s) => s.id === lines.store_id)?.name ||
                    "Store " + lines.store_id}{" "}
                  · {isCart ? "Counter pickup" : date(lines.created_at)}
                </p>
                {!lines.items.length && <p>Your cart is empty.</p>}
                {lines.items.map((i) => (
                  <div className="line" key={i.product_id}>
                    <span>
                      {i.name}
                      <small>
                        {i.variant} · {money(i.unit_price_paise)} × {i.quantity}
                      </small>
                      {!isCart && lines.status === "collected" && (
                        <button
                          className="rating"
                          onClick={() =>
                            inspect({ ...i, store_id: lines.store_id })
                          }
                        >
                          Rate or edit review
                        </button>
                      )}
                      {isCart && i.stock < i.quantity && (
                        <small>Only {i.stock} left</small>
                      )}
                    </span>
                    {isCart && (
                      <Stepper
                        item={i}
                        qty={i.quantity}
                        change={change}
                        busy={busy}
                      />
                    )}
                    <strong>{money(i.line_paise)}</strong>
                  </div>
                ))}
                {!!lines.items.length && (
                  <div className="row total">
                    Total <strong>{money(lines.total_paise)}</strong>
                  </div>
                )}
                {isCart && lines.items.length > 0 ? (
                  <>
                    <p>Pay at {store.pickup_location}. No online payment.</p>
                    <button
                      className="wide primary"
                      disabled={
                        busy || cart.items.some((i) => i.quantity > i.stock)
                      }
                      onClick={checkout}
                    >
                      {busy ? "Working…" : "Place order"}
                      <ArrowRight />
                    </button>
                  </>
                ) : isCart ? (
                  <button className="primary wide" onClick={close}>
                    Browse menu
                  </button>
                ) : (
                  <>
                    <p>
                      {
                        {
                          placed: "Pay at pickup.",
                          accepted: "Your order is being prepared.",
                          ready: "Ready for pickup. Pay at the counter.",
                          collected: "Payment received. Order collected.",
                          cancelled: "This order was cancelled.",
                        }[lines.status]
                      }
                    </p>
                    <button
                      className="wide"
                      disabled={busy}
                      onClick={() => run(() => history())}
                    >
                      <ArrowLeft />
                      View orders
                    </button>
                  </>
                )}
              </>
            )}
        </section>
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")).render(
  location.pathname === "/shop" ? (
    <Shop
      api={api}
      setToken={(value) => {
        token = value;
      }}
      money={money}
      date={date}
    />
  ) : (
    <App />
  ),
);
