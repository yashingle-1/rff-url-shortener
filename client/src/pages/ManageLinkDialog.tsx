import { useEffect, useRef, useState } from "react";
import { deactivateLink } from "../links";

type Props = {
  slug: string;
  managementKey: string;
  disabled: boolean;
  onClose: () => void;
  onDeactivated: (disabledAt: string) => void;
};

export default function ManageLinkDialog({ slug, managementKey, disabled, onClose, onDeactivated }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    if (disabled && !pending) closeButton.current?.focus();
  }, [disabled, pending]);

  async function confirm() {
    setPending(true);
    setError("");
    try {
      onDeactivated(await deactivateLink(slug, managementKey));
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "Error"
        ? cause.message : "Couldn't confirm deactivation. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog className="link-dialog" ref={dialog} onClose={onClose}
      onCancel={(event) => { if (pending) event.preventDefault(); }}
      aria-labelledby="manage-title" aria-describedby="manage-description">
      <div className="dialog-heading">
        <h2 id="manage-title">Manage link</h2>
        <button ref={closeButton} className="quiet-button" type="button" disabled={pending}
          onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="dialog-address">/{slug}</p>
      {disabled ? (
        <p id="manage-description" role="status">This link is deactivated. It no longer redirects.</p>
      ) : (
        <>
          <p id="manage-description">Deactivating this short link stops it from redirecting. This action is permanent.</p>
          <button className="quiet-button danger-button" type="button" disabled={pending} onClick={confirm}>
            {pending ? "Deactivating…" : "Deactivate link"}
          </button>
        </>
      )}
      {error && !disabled && <p className="manage-error" role="alert">{error}</p>}
    </dialog>
  );
}
