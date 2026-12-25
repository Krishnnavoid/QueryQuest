import React, { useState, useEffect, useRef } from "react";
import {
  Store,
  ClipboardList,
  Package,
  ChartColumn,
  RefreshCw,
  LogOut,
  Check,
  ArrowRight,
  X,
} from "lucide-react";
import "./shop.css";

export default function Shop({ api, setToken, money, date }) {
  const [shops, setShops] = useState([]),
    [id, select] = useState(0),
    [error, message] = useState(""),
    [busy, wait] = useState(false);
  function logout(msg = "") {
    setToken("");
    select(0);
    setShops([]);
    message(msg);
  }
  async function login(e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    wait(true);
    message("");
    try {
      setToken((await api("/auth/login", "POST", data)).access_token);
      const me = await api("/auth/me");
      const assigned = (await api("/stores")).filter(
        (s) => me.role === "admin" || me.store_ids.includes(s.id),
      );
      if (!assigned.length)
        return logout("This account has no assigned stores.");
      setShops(assigned);
      select(assigned[0].id);
    } catch (e) {
      logout(e.status === 401 ? "Check your email and password." : e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="merchant">
      <header>
        <div className="wrap top">
          <a href="/">
            <span className="logo">Q</span>QueryQuest
          </a>
          {id ? (
            <>
              <select
                aria-label="Managed store"
                value={id}
                onChange={(e) => select(+e.target.value)}
              >
                {shops.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button aria-label="Sign out" onClick={() => logout()}>
                <LogOut />
                <span>Sign out</span>
              </button>
            </>
          ) : (
            <a href="/">Student menu</a>
          )}
        </div>
      </header>
      {id ? (
        <Board key={id} {...{ api, id, money, date, logout }} />
      ) : (
        <main className="wrap access">
          <section>
            <Store />
            <h1>
              Shopkeeper <br />
              dashboard
            </h1>
            <p>Manage pickup orders, stock and sales for your canteen.</p>
          </section>
          <form onSubmit={login}>
            <h2>Store sign in</h2>
            {error && <p role="alert">{error}</p>}
            <label>
              Email
              <input
                type="email"
                name="email"
                required
                autoComplete="username"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                name="password"
                required
                autoComplete="current-password"
              />
            </label>
            <button className="primary wide" disabled={busy}>
              Sign in <ArrowRight />
            </button>
            <small>Use an assigned shopkeeper or administrator account.</small>
          </form>
        </main>
      )}
    </div>
  );
}

function Board({ api, id, money, date, logout }) {
  const [tab, setTab] = useState("Orders"),
    [view, setView] = useState("active"),
    [page, setPage] = useState(0);
  const [days, range] = useState("all"),
    [query, search] = useState(""),
    [low, filter] = useState(false);
  const [rows, setRows] = useState(null),
    [error, message] = useState(""),
    [busy, wait] = useState(false);
  const [action, choose] = useState(null),
    [nonce, reload] = useState(0),
    [notice, notify] = useState("");
  const dialog = useRef(null);
  const url = "/manage/" + id;
  function refresh() {
    reload((n) => n + 1);
  }
  function failure(e) {
    if ([401, 403].includes(e.status))
      logout("Please sign in again with an assigned account.");
    else message(e.message);
  }
  useEffect(() => {
    if (action) {
      dialog.current.showModal();
    } else dialog.current.close();
  }, [action]);
  useEffect(() => {
    const ctrl = new AbortController();
    const read = (p) => api(p, "GET", undefined, ctrl.signal);
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        let result;
        if (tab === "Orders")
          result = await read(
            url + "/orders?view=" + view + "&offset=" + page * 20,
          );
        if (tab === "Sales") result = await read(url + "/sales?days=" + days);
        if (tab === "Inventory") {
          result = [];
          while (true) {
            const batch = await read(
              "/products?limit=100&store_id=" + id + "&offset=" + result.length,
            );
            result.push(...batch);
            if (batch.length < 100) break;
          }
        }
        if (!ctrl.signal.aborted) setRows(result);
      } catch (e) {
        if (!ctrl.signal.aborted) failure(e);
      } finally {
        pending = false;
      }
    }
    load();
    const timer = tab === "Orders" ? setInterval(load, 10000) : null;
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [tab, view, page, days, nonce]);
  function change(fn) {
    setRows(null);
    message("");
    notify("");
    fn();
  }
  async function save(e) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    const { item, status } = action;
    wait(true);
    message("");
    notify("");
    try {
      if (status) {
        await api(url + "/orders/" + item.order_no + "/status", "POST", {
          expected: item.status,
          status,
          ...fields,
        });
        notify("Order #" + item.order_no + " · " + status);
      } else {
        await api(url + "/inventory/" + item.id, "PATCH", {
          expected_price_paise: item.price_paise,
          expected_stock: item.stock,
          price_paise: Math.round(Number(fields.price) * 100),
          stock: Number(fields.stock),
        });
        notify(item.name + " · " + item.variant + " updated");
      }
      choose(null);
    } catch (e) {
      failure(e);
      choose(null);
    } finally {
      wait(false);
      refresh();
    }
  }
  const item = action?.item,
    status = action?.status;
  const sum = (k) => rows?.reduce((n, r) => n + r[k], 0) || 0;
  const shown =
    tab === "Inventory"
      ? rows?.filter(
          (r) =>
            (!low || r.stock <= 5) &&
            (r.name + " " + r.variant)
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        )
      : [];
  const max = Math.max(1, ...(rows || []).map((r) => r.revenue || 0));
  return (
    <main className="wrap board">
      <nav>
        {[
          ["Orders", ClipboardList],
          ["Inventory", Package],
          ["Sales", ChartColumn],
        ].map(([name, Icon]) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() =>
              change(() => {
                setTab(name);
                setPage(0);
                refresh();
              })
            }
          >
            <Icon />
            {name}
          </button>
        ))}
      </nav>
      <div className="row">
        <h2>
          {
            {
              Orders: "Pickup orders",
              Inventory: "Stock & prices",
              Sales: "Revenue",
            }[tab]
          }
        </h2>
        <button
          onClick={() => {
            message("");
            notify("");
            refresh();
          }}
        >
          <RefreshCw />
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {tab === "Orders" && (
        <>
          <div className="filters">
            {["active", "collected", "cancelled"].map((v) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() =>
                  change(() => {
                    setView(v);
                    setPage(0);
                    refresh();
                  })
                }
              >
                {v[0].toUpperCase() + v.slice(1)}
              </button>
            ))}
            <small>Updates every 10 seconds</small>
          </div>
          {rows && (
            <>
              <div className="tickets">
                {rows.slice(0, 20).map((o) => (
                  <article key={o.order_no}>
                    <div className="row">
                      <b>#{o.order_no}</b>
                      <span className={"badge " + o.status}>{o.status}</span>
                    </div>
                    <small>{date(o.created_at)} IST</small>
                    {o.items.map((i, k) => (
                      <div className="row food" key={k}>
                        <span>
                          {i.quantity} × {i.name}
                          <small>{i.variant}</small>
                        </span>
                        {money(i.quantity * i.unit_price_paise)}
                      </div>
                    ))}
                    <div className="row bill">
                      <strong>
                        {o.method ? o.method.toUpperCase() + " paid" : "Total"}
                      </strong>
                      <strong>{money(o.total_paise)}</strong>
                    </div>
                    <details>
                      <summary>Status history</summary>
                      {o.events.map((event, k) => (
                        <small key={k}>
                          {event.status} · {date(event.at)} IST
                        </small>
                      ))}
                    </details>
                    {["placed", "accepted", "ready"].includes(o.status) && (
                      <div className="actions">
                        {o.status !== "ready" && (
                          <button
                            className="danger"
                            onClick={() =>
                              choose({ item: o, status: "cancelled" })
                            }
                          >
                            {o.status === "placed" ? "Reject" : "Cancel"}
                          </button>
                        )}
                        <button
                          className="primary"
                          onClick={() =>
                            choose({
                              item: o,
                              status: {
                                placed: "accepted",
                                accepted: "ready",
                                ready: "collected",
                              }[o.status],
                            })
                          }
                        >
                          {
                            {
                              placed: "Accept",
                              accepted: "Mark ready",
                              ready: "Confirm pickup",
                            }[o.status]
                          }
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
              {!rows.length && <p>No {view} orders on this page.</p>}
              <div className="actions">
                {page > 0 && (
                  <button onClick={() => change(() => setPage(page - 1))}>
                    Previous
                  </button>
                )}
                {rows.length > 20 && (
                  <button onClick={() => change(() => setPage(page + 1))}>
                    Next
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {tab === "Inventory" && (
        <>
          <div className="filters">
            <input
              type="search"
              placeholder="Find a product or size"
              aria-label="Search inventory"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button aria-pressed={low} onClick={() => filter(!low)}>
              5 or fewer
            </button>
          </div>
          {shown?.map((r) => (
            <div className="listing" key={r.id}>
              <b>
                {r.name}
                <small>{r.variant}</small>
              </b>
              <strong>{money(r.price_paise)}</strong>
              <span className={r.stock <= 5 ? "danger" : ""}>
                {r.stock} left
              </span>
              <button onClick={() => choose({ item: r })}>Edit</button>
            </div>
          ))}
          {shown?.length === 0 && <p>No matching products.</p>}
        </>
      )}
      {tab === "Sales" && (
        <>
          <div className="filters">
            {Object.entries({
              1: "Today",
              7: "7 days",
              30: "30 days",
              all: "All time",
            }).map(([k, v]) => (
              <button
                key={k}
                aria-pressed={days === k}
                onClick={() =>
                  change(() => {
                    range(k);
                    refresh();
                  })
                }
              >
                {v}
              </button>
            ))}
            <small>Collected payments · IST</small>
          </div>
          {rows && (
            <>
              <div className="metrics">
                {[
                  ["Revenue", money(sum("revenue"))],
                  ["Paid orders", sum("orders")],
                  [
                    "Average bill",
                    money(sum("orders") ? sum("revenue") / sum("orders") : 0),
                  ],
                  ["Cash", money(sum("cash"))],
                  ["UPI", money(sum("upi"))],
                ].map(([k, v]) => (
                  <article key={k}>
                    <small>{k}</small>
                    <strong>{v}</strong>
                  </article>
                ))}
              </div>
              <h3>Daily sales</h3>
              {!rows.length && <p>No payments in this period.</p>}
              {rows.map((r) => (
                <div className="day" key={r.day}>
                  <span>
                    {r.day}
                    <small>{r.orders} paid</small>
                  </span>
                  <div>
                    <i style={{ width: (r.revenue * 100) / max + "%" }} />
                  </div>
                  <b>{money(r.revenue)}</b>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {!rows && !error && <p>Loading…</p>}
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) choose(null);
        }}
      >
        {item && (
          <form
            className="sheet"
            onSubmit={save}
            key={item.order_no || item.id}
          >
            <div className="row">
              <h2>{status ? "Order #" + item.order_no : item.name}</h2>
              <button
                type="button"
                aria-label="Close"
                disabled={busy}
                onClick={() => choose(null)}
              >
                <X />
              </button>
            </div>
            {!status ? (
              <>
                <p>
                  {item.variant} · Current stock {item.stock}
                </p>
                <label>
                  Units on hand
                  <input
                    required
                    type="number"
                    min="0"
                    max="1000000"
                    name="stock"
                    defaultValue={item.stock}
                  />
                </label>
                <label>
                  Price (₹)
                  <input
                    required
                    type="number"
                    min=".01"
                    max="1000000"
                    step=".01"
                    name="price"
                    defaultValue={item.price_paise / 100}
                  />
                </label>
              </>
            ) : status === "collected" ? (
              <>
                <p>
                  Record {money(item.total_paise)} only after receiving the full
                  amount. This also marks the order collected.
                </p>
                <label>
                  Payment method
                  <select name="method" required defaultValue="">
                    <option value="">Select method</option>
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                  </select>
                </label>
              </>
            ) : (
              <p>
                {
                  {
                    accepted: "Accept this order and start preparation?",
                    ready: "Mark this order ready for pickup?",
                    cancelled:
                      "Cancel this order and return all items to available stock?",
                  }[status]
                }
              </p>
            )}
            <button className="primary wide" disabled={busy}>
              <Check />
              {busy
                ? "Saving…"
                : !status
                  ? "Save changes"
                  : status === "collected"
                    ? "Payment received & collected"
                    : "Confirm"}
            </button>
          </form>
        )}
      </dialog>
    </main>
  );
}
