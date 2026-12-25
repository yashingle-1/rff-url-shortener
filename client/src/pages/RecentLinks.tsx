import { useState } from "react";
import { isExpired, shortUrl, type ShortLink } from "../links";

type Props = {
  links: ShortLink[];
  now: number;
  copiedSlug: string | null;
  onCopy: (slug: string) => void;
  onShowQr: (slug: string) => void;
  onShowVisits: (slug: string, key: string) => void;
  onManage: (slug: string) => void;
};

const expirationFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export default function RecentLinks({ links, now, copiedSlug, onCopy, onShowQr, onShowVisits, onManage }: Props) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visibleLinks = links.filter((link) =>
    link.slug.toLowerCase().includes(query) || link.destinationUrl.toLowerCase().includes(query),
  );

  return (
    <section className="recent" id="recent" aria-labelledby="recent-title">
      <div className="recent-heading">
        <div>
          <h2 id="recent-title">Recent links</h2>
          <p>Links you create in this browser.</p>
        </div>
        {links.length > 0 && (
          <input
            className="field search"
            type="search"
            aria-label="Search recent links"
            placeholder="Search links"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
      </div>

      {visibleLinks.length === 0 ? (
        <div className="empty-state">
          <span className="empty-symbol" aria-hidden="true"><span className="link-symbol" /></span>
          <div>
            <p>{query ? "No matching links" : "No links yet"}</p>
            <span>{query ? "Try a different name or address." : "Your first short link will show up here."}</span>
          </div>
        </div>
      ) : (
        <ul className="link-list">
          {visibleLinks.map((link) => {
            const { visitKey } = link;
            const expired = isExpired(link, now);
            const inactive = expired || Boolean(link.disabledAt);
            const status = link.disabledAt ? "Deactivated" : expired ? "Expired" : "Active";
            const copied = copiedSlug === link.slug;
            return (
              <li className="link-row" key={link.slug}>
                <div className="link-addresses">
                  {inactive ? <span className="row-slug">/{link.slug}</span> : (
                    <a className="row-slug" href={shortUrl(link.slug)} target="_blank" rel="noreferrer">
                      /{link.slug}<span aria-hidden="true"> ↗</span>
                    </a>
                  )}
                  <p className="destination" title={link.destinationUrl}>{link.destinationUrl}</p>
                </div>
                <div className="row-actions">
                  <div className="row-meta">
                    <span
                      className={`link-status${inactive ? " inactive" : ""}`}
                      title={link.expiresAt && !link.disabledAt ? expirationFormat.format(new Date(link.expiresAt)) : undefined}
                    >{status}</span>
                    {link.managementKey && (
                      <button className="manage-button" type="button" onClick={() => onManage(link.slug)}
                        aria-label={`Manage /${link.slug}`}>Manage</button>
                    )}
                  </div>
                  {(!inactive || visitKey) && <div className="row-buttons">
                    {visitKey && (
                      <button className="quiet-button visits-button" type="button"
                        onClick={() => onShowVisits(link.slug, visitKey)} aria-label={`Visits for /${link.slug}`}>
                        Visits
                      </button>
                    )}
                    {!inactive && (
                      <>
                        <button className="quiet-button" type="button" onClick={() => onCopy(link.slug)}
                          aria-label={`${copied ? "Copied" : "Copy"} /${link.slug}`}>
                          {copied ? "Copied" : "Copy"}
                        </button>
                        <button className="quiet-button qr-button" type="button" onClick={() => onShowQr(link.slug)}
                          aria-label={`QR code for /${link.slug}`}>QR</button>
                      </>
                    )}
                  </div>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
