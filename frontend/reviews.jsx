import React, { useState, useEffect } from "react";
import { Star, ShieldCheck } from "lucide-react";
import "./reviews.css";

export function useRatings(api, store) {
  const [data, set] = useState({});
  const [revision, update] = useState(0);
  useEffect(() => {
    if (!store) return;
    const c = new AbortController();
    api("/stores/" + store + "/ratings", "GET", undefined, c.signal)
      .then((rows) => {
        if (!c.signal.aborted)
          set({ store, map: new Map(rows.map((r) => [r.product_id, r])) });
      })
      .catch(() => {
        if (!c.signal.aborted) set({ store, offline: true });
      });
    return () => c.abort();
  }, [store, revision]);
  return [data.store === store ? data : {}, () => update((v) => v + 1)];
}

export function Rating({ item, ratings, inspect }) {
  const r = ratings.map?.get(item.id);
  return (
    <button className="rating" onClick={() => inspect(item)}>
      <Star fill={r ? "#ffd35d" : "none"} />
      {r
        ? r.average.toFixed(1) +
          " · " +
          r.count +
          " " +
          (r.count === 1 ? "review" : "reviews")
        : ratings.offline
          ? "Retry reviews"
          : ratings.map
            ? "No reviews"
            : "Reviews"}
    </button>
  );
}

export function Reviews({ item, api, user, refresh, signIn, expired }) {
  const url =
    "/stores/" +
    item.store_id +
    "/products/" +
    (item.product_id || item.id) +
    "/reviews";
  const [data, setData] = useState(null),
    [mine, setMine] = useState(null),
    [offset, page] = useState(0);
  const [rating, rate] = useState(0),
    [comment, write] = useState(""),
    [tags, tag] = useState([]);
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [note, notify] = useState(""),
    [revision, load] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    warn("");
    setData(null);
    const read = (p) => api(p, "GET", undefined, c.signal);
    Promise.all([
      read(url + "?offset=" + offset),
      user ? read(url + "/me") : null,
    ])
      .then(([d, m]) => {
        if (c.signal.aborted) return;
        setData(d);
        setMine(m);
        rate(m?.review?.rating || 0);
        write(m?.review?.comment || "");
        tag(m?.review?.tags || []);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e.status === 401) expired(e);
          else warn(e.message);
        }
      });
    return () => c.abort();
  }, [url, revision, offset]);
  async function save(remove = false) {
    if (remove && !confirm("Remove your review?")) return;
    wait(true);
    warn("");
    notify("");
    try {
      await api(
        url + "/me",
        remove ? "DELETE" : "PUT",
        remove ? undefined : { rating, comment, tags },
      );
      notify(remove ? "Review removed." : "Review saved.");
      page(0);
      load((v) => v + 1);
      refresh();
    } catch (e) {
      if (e.status === 401) expired(e);
      else warn(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="feedback">
      <h3>
        {item.name} · {item.variant}
      </h3>
      {error && (
        <div role="alert">
          {error}
          <button
            onClick={() => {
              load((v) => v + 1);
              refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {note && <p role="status">{note}</p>}
      {!data && !error && <p>Loading reviews…</p>}
      {data && (
        <>
          <div className="score">
            <Star fill="#ffdc74" />
            <b>
              {data.count ? data.average.toFixed(1) + " / 5" : "No ratings yet"}
            </b>
            <small>
              {data.count} verified {data.count === 1 ? "review" : "reviews"}
            </small>
          </div>
          {!user ? (
            <button className="wide" onClick={signIn}>
              Sign in to review
            </button>
          ) : mine.eligible ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <h3>{mine.review ? "Edit your review" : "Rate your purchase"}</h3>
              <div className="stars">
                {[1, 2, 3, 4, 5].map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-label={v + " stars"}
                    aria-pressed={rating === v}
                    onClick={() => rate(v)}
                  >
                    <Star fill={v <= rating ? "#ffd45c" : "none"} />
                  </button>
                ))}
              </div>
              <div className="tags">
                {["Good value", "Great taste", "Well packed", "Fresh"].map(
                  (t) => (
                    <button
                      type="button"
                      key={t}
                      aria-pressed={tags.includes(t)}
                      onClick={() =>
                        tag(
                          tags.includes(t)
                            ? tags.filter((x) => x !== t)
                            : [...tags, t],
                        )
                      }
                    >
                      {t}
                    </button>
                  ),
                )}
              </div>
              <textarea
                placeholder="Share your experience (optional)"
                aria-label="Review comment"
                rows={3}
                maxLength={600}
                value={comment}
                onChange={(e) => write(e.target.value)}
              />
              <small>Public comment · Leave out personal details.</small>
              <button className="primary wide" disabled={busy || !rating}>
                Save review
              </button>
            </form>
          ) : (
            <p>Only customers who collected this variant here can rate it.</p>
          )}
          {mine?.review && (
            <button className="wide" disabled={busy} onClick={() => save(true)}>
              Delete review
            </button>
          )}
          {data.items.map((r, i) => (
            <section key={i}>
              <b>{r.rating} / 5</b>
              <small>
                <ShieldCheck />
                Verified pickup ·{" "}
                {new Date(r.updated_at).toLocaleDateString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}
              </small>
              <small>{r.tags.join(" · ")}</small>
              {r.comment && <p>{r.comment}</p>}
            </section>
          ))}
          <div className="row">
            {offset > 0 && (
              <button onClick={() => page(offset - 10)}>Previous</button>
            )}
            {data.count > offset + 10 && (
              <button onClick={() => page(offset + 10)}>Next</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
