import { useEffect, useRef, useState } from "react";
import { getVisitCount } from "../links";

type Props = { slug: string; visitKey: string; onClose: () => void };
type Visits = { count: string } | { error: string };

const numberFormat = new Intl.NumberFormat();

export default function VisitsDialog({ slug, visitKey, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [visits, setVisits] = useState<Visits | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    getVisitCount(slug, visitKey, request.signal)
      .then((count) => { if (!request.signal.aborted) setVisits({ count }); })
      .catch((error) => {
        if (request.signal.aborted) return;
        const message = error instanceof TypeError ? "Couldn't reach the link service. Please try again." : error.message;
        setVisits({ error: message });
      });
    return () => request.abort();
  }, [slug, visitKey, refresh]);

  return (
    <dialog className="link-dialog" ref={dialog} onClose={onClose} aria-labelledby="visits-title">
      <div className="dialog-heading">
        <h2 id="visits-title">Link visits</h2>
        <button className="quiet-button" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="dialog-address">/{slug}</p>
      <div className="visit-summary" role="status">
        {visits === null ? <p>Loading visits…</p> : "error" in visits ? <p>{visits.error}</p> : (
          <div><strong>{numberFormat.format(BigInt(visits.count))}</strong><p>Total visits</p></div>
        )}
      </div>
      <p className="field-hint">Repeat visits are included.</p>
      <button className="quiet-button visit-refresh" type="button" disabled={!visits}
        onClick={() => { setVisits(null); setRefresh(refresh + 1); }}>Refresh</button>
    </dialog>
  );
}
