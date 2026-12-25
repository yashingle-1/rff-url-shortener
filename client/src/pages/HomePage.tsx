import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseLocalExpiration } from "../expiration";
import {
  campaignFields, createLink, customSlugPattern, isExpired, isHistoryStorageKey, isWebUrl, LinkRequestError,
  mergeHistory, readHistory, rememberLink, shortLinkHost, shortUrl, withCampaignTags, type Campaign, type ShortLink,
} from "../links";
import ManageLinkDialog from "./ManageLinkDialog";
import QrDialog from "./QrDialog";
import RecentLinks from "./RecentLinks";
import VisitsDialog from "./VisitsDialog";

type FormError = { message: string; field?: "destination" | "slug" | "expiration" };
type CopyFeedback = { slug: string; success: boolean };

export default function HomePage() {
  const [history, setHistory] = useState(readHistory);
  const [now, setNow] = useState(Date.now);
  const [destination, setDestination] = useState("");
  const [slug, setSlug] = useState("");
  const [expiration, setExpiration] = useState("");
  const [campaign, setCampaign] = useState<Campaign>({});
  const [trackVisits, setTrackVisits] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ShortLink | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const [qrSlug, setQrSlug] = useState<string | null>(null);
  const [visitLink, setVisitLink] = useState<{ slug: string; visitKey: string } | null>(null);
  const [manageSlug, setManageSlug] = useState<string | null>(null);
  const options = useRef<HTMLDetailsElement>(null);
  const campaignOptions = useRef<HTMLDetailsElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const taggedDestination = withCampaignTags(destination.trim(), campaign);
  const managedLink = history.find((link) => link.slug === manageSlug);
  const resultIsDisabled = history.some((link) => link.slug === result?.slug && link.disabledAt);
  const resultHasExpired = result !== null && isExpired(result, now);

  useEffect(() => {
    if (!copyFeedback?.success) return;
    const timer = window.setTimeout(() => setCopyFeedback(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyFeedback]);

  useEffect(() => {
    if (result) copyButton.current?.focus();
  }, [result]);

  useEffect(() => {
    function syncHistory(event: StorageEvent) {
      if (isHistoryStorageKey(event.key)) setHistory(readHistory());
    }
    window.addEventListener("storage", syncHistory);
    return () => window.removeEventListener("storage", syncHistory);
  }, []);

  useEffect(() => {
    const resultExpiration = result?.expiresAt ? Date.parse(result.expiresAt) : 0;
    const nextExpiration = history.reduce((soonest, link) => {
      const expiresAt = link.expiresAt ? Date.parse(link.expiresAt) : 0;
      return expiresAt > now ? Math.min(soonest, expiresAt) : soonest;
    }, resultExpiration > now ? resultExpiration : Infinity);
    if (!Number.isFinite(nextExpiration)) return;
    const wait = Math.max(0, Math.min(nextExpiration - Date.now(), 2_147_483_647));
    const timer = window.setTimeout(() => setNow(Date.now()), wait);
    return () => window.clearTimeout(timer);
  }, [history, now, result]);

  function saveLink(link: ShortLink) {
    rememberLink(link);
    setHistory((current) => mergeHistory(current, link));
  }

  function showError(nextError: FormError) {
    if ((nextError.field === "slug" || nextError.field === "expiration") && options.current) {
      options.current.open = true;
    }
    setError(nextError);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    const url = destination.trim();
    const customSlug = slug.trim();
    const expiry = expiration ? parseLocalExpiration(expiration) : null;

    if (!isWebUrl(url)) {
      showError({ field: "destination", message: "Enter a full URL starting with https:// or http://." });
      return;
    }
    if (customSlug && !customSlugPattern.test(customSlug)) {
      showError({ field: "slug", message: "Start with a letter or number. Use letters, numbers, hyphens, or underscores." });
      return;
    }
    if (expiry?.error) {
      showError({ field: "expiration", message: expiry.error });
      return;
    }
    if (expiry?.date && expiry.date.getTime() <= Date.now()) {
      showError({ field: "expiration", message: "Choose a date and time in the future." });
      return;
    }

    setSubmitting(true);
    try {
      const link = await createLink({ url: taggedDestination, slug: customSlug || undefined, expiresAt: expiry?.date?.toISOString(), trackVisits });
      saveLink(link);
      setNow(Date.now());
      setResult(link);
      setDestination("");
      setSlug("");
      setExpiration("");
      setCampaign({});
      setTrackVisits(false);
      setCopyFeedback(null);
      if (options.current) options.current.open = false;
      if (campaignOptions.current) campaignOptions.current.open = false;
    } catch (cause) {
      if (cause instanceof LinkRequestError) {
        showError({ field: cause.status === 409 ? "slug" : undefined, message: cause.message });
      } else {
        showError({ message: "Couldn't reach the link service. Please try again." });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function copyLink(linkSlug: string) {
    try {
      await navigator.clipboard.writeText(shortUrl(linkSlug));
      setCopyFeedback({ slug: linkSlug, success: true });
    } catch {
      setCopyFeedback({ slug: linkSlug, success: false });
    }
  }

  const copiedSlug = copyFeedback?.success ? copyFeedback.slug : null;
  const describedBy = (field: FormError["field"]) => error?.field === field ? "form-error" : undefined;

  return (
    <>
      <header className="site-header" id="top">
        <div className="site-width header-content">
          <a className="brand" href="#top">
            <span className="brand-mark" aria-hidden="true"><span className="link-symbol" /></span>
            Linkfold
          </a>
          <a className="header-link" href="#recent">Recent links <span aria-hidden="true">↓</span></a>
        </div>
      </header>

      <main className="site-width">
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <h1 id="page-title">Long links.<br />Cut short<span>.</span></h1>
            <p>Give a long URL a shorter address.<br className="desktop-break" /> Ready to share in seconds.</p>
          </div>

          <div className="composer">
            <form onSubmit={submit} noValidate aria-labelledby="composer-title">
              <h2 id="composer-title">Create a short link</h2>
              <fieldset disabled={submitting}>
                <label className="field-label" htmlFor="destination">Destination URL</label>
                <input
                  className="field"
                  id="destination"
                  type="url"
                  placeholder="https://example.com/your-long-link"
                  autoComplete="url"
                  required
                  value={destination}
                  aria-invalid={error?.field === "destination" || undefined}
                  aria-describedby={describedBy("destination")}
                  onChange={(event) => { setDestination(event.target.value); setError(null); }}
                />

                <details className="options" ref={options}>
                  <summary>Link options</summary>
                  <label className="field-label" htmlFor="slug">Custom ending <span>optional</span></label>
                  <div className="slug-field">
                    <span className="slug-prefix" aria-hidden="true">{shortLinkHost}/</span>
                    <input
                      className="field"
                      id="slug"
                      placeholder="summer-sale"
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={64}
                      value={slug}
                      aria-invalid={error?.field === "slug" || undefined}
                      aria-describedby={describedBy("slug")}
                      onChange={(event) => { setSlug(event.target.value); setError(null); }}
                    />
                  </div>
                  <label className="field-label expiration-label" htmlFor="expiration">Expires at <span>optional</span></label>
                  <input
                    className="field"
                    id="expiration"
                    type="datetime-local"
                    value={expiration}
                    aria-invalid={error?.field === "expiration" || undefined}
                    aria-describedby={`expiration-hint${describedBy("expiration") ? " form-error" : ""}`}
                    onChange={(event) => { setExpiration(event.target.value); setError(null); }}
                  />
                  <p className="field-hint" id="expiration-hint">Uses your current time zone. Leave blank to keep the link active.</p>

                  <details className="options campaign-options" ref={campaignOptions}>
                    <summary>Campaign tags</summary>
                    <p className="field-hint">Add tracking labels your destination's analytics can read.</p>
                    <div className="campaign-fields">
                      {campaignFields.map(({ key, label, placeholder }) => (
                        <label key={key} className="field-label">
                          {label}
                          <input className="field" placeholder={placeholder} value={campaign[key] ?? ""}
                            maxLength={120} onChange={(event) => setCampaign({ ...campaign, [key]: event.target.value })} />
                        </label>
                      ))}
                    </div>
                    {taggedDestination !== destination.trim() && (
                      <div className="campaign-preview">
                        <p>Destination preview</p>
                        <output>{taggedDestination}</output>
                      </div>
                    )}
                  </details>

                  <div className="tracking-option">
                    <label className="tracking-label">
                      <input type="checkbox" checked={trackVisits} onChange={(event) => setTrackVisits(event.target.checked)}
                        aria-describedby="visit-hint" />
                      Count visits
                    </label>
                    <p className="field-hint" id="visit-hint">View the total from Recent links in this browser.</p>
                  </div>
                </details>

                {error && <p id="form-error" className="form-error" role="alert">{error.message}</p>}
                <button className="primary-button" type="submit">
                  {submitting ? "Creating link…" : "Shorten link"}
                  <span aria-hidden="true">→</span>
                </button>
              </fieldset>
            </form>

            {resultHasExpired && !resultIsDisabled && (
              <p className="result" role="status">This short link has expired.</p>
            )}
            {result && !resultIsDisabled && !resultHasExpired && (
              <div className="result">
                <div className="result-address">
                  <p>Short link ready</p>
                  <a href={shortUrl(result.slug)} target="_blank" rel="noreferrer">{shortUrl(result.slug)}</a>
                </div>
                <div className="result-buttons">
                  <button ref={copyButton} type="button" className="quiet-button" onClick={() => copyLink(result.slug)}>
                    {copiedSlug === result.slug ? "Copied" : "Copy link"}
                  </button>
                  <button type="button" className="quiet-button" onClick={() => setQrSlug(result.slug)}>QR code</button>
                </div>
              </div>
            )}
          </div>
        </section>

        <RecentLinks links={history} now={now} copiedSlug={copiedSlug} onCopy={copyLink} onShowQr={setQrSlug}
          onShowVisits={(slug, visitKey) => setVisitLink({ slug, visitKey })} onManage={setManageSlug} />
        {qrSlug && <QrDialog key={qrSlug} slug={qrSlug} onClose={() => setQrSlug(null)} />}
        {visitLink && <VisitsDialog key={visitLink.slug} {...visitLink} onClose={() => setVisitLink(null)} />}
        {managedLink?.managementKey && (
          <ManageLinkDialog key={managedLink.slug} slug={managedLink.slug} managementKey={managedLink.managementKey}
            disabled={Boolean(managedLink.disabledAt)} onClose={() => setManageSlug(null)}
            onDeactivated={(disabledAt) => saveLink({ ...managedLink, disabledAt })} />
        )}
        <p className={copyFeedback && !copyFeedback.success ? "copy-error" : "visually-hidden"} role="status">
          {copyFeedback ? (copyFeedback.success
            ? `Copied ${copyFeedback.slug} to your clipboard.`
            : `Couldn't copy /${copyFeedback.slug}. Use the link’s menu to copy its address.`)
            : ""}
        </p>
      </main>
    </>
  );
}
