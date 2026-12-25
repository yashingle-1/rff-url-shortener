import { useEffect, useRef, useState } from "react";
import { shortUrl } from "../links";

type Props = { slug: string; onClose: () => void };

export default function QrDialog({ slug, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  const url = shortUrl(slug);
  const localLink = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    let cancelled = false;
    import("qrcode")
      .then(({ default: qrCode }) => qrCode.toDataURL(url, { width: 320, margin: 4 }))
      .then((data) => { if (!cancelled) setImage(data); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [url]);

  return (
    <dialog className="link-dialog" ref={dialog} onClose={onClose} aria-labelledby="qr-title">
      <div className="dialog-heading">
        <h2 id="qr-title">Share as a QR code</h2>
        <button className="quiet-button" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="dialog-address">{url}</p>
      <div className="qr-image">
        {image ? <img src={image} width="240" height="240" alt={`QR code for /${slug}`} /> : (
          <p role="status">{failed ? "Couldn't generate the QR code. Close this window and try again." : "Generating QR code…"}</p>
        )}
      </div>
      <p className="field-hint">
        {localLink ? "This localhost link only opens on this computer." : "Scan the code with a camera to open the short link."}
      </p>
      {image && <a className="quiet-button qr-download" href={image} download={`${slug}-qr.png`}>Download PNG</a>}
    </dialog>
  );
}
