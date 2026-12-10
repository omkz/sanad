import { useEffect, useMemo, useState } from "react";
import seedJson from "./data/seed.json";
import { STRINGS } from "./i18n";
import { opinionGloss, rankGloss } from "./gloss";
import { checkHadith, getEngineInfo, influenceRelate, initRelate, relateCounts, type EnginePath } from "./relate";
import {
  checkChain,
  commonNarrators,
  differingWords,
  findForwardMatches,
  gradeLabel,
  hadithTitle,
  matchStrength,
  narratorInfluence,
  narratorSourceUrl,
} from "./checks";
import type { Hadith, HadithReport, Lang, Narrator, Seed } from "./types";

const seed = seedJson as unknown as Seed;
const byId = new Map(seed.narrators.map((n) => [n.id, n]));

function rankClass(rotba: number | null): string {
  if (rotba == null) return "ungraded";
  if (rotba >= 6) return "weak";
  if (rotba >= 4) return "mid";
  return "strong";
}

function displayName(n: Narrator, lang: Lang): string {
  if (lang === "en" && n.latin) return n.latin;
  return n.shortName || n.name;
}

function ChainView({
  chain,
  highlight,
  selected,
  onSelect,
  lang,
}: {
  chain: number[];
  highlight: Set<number>;
  selected: number | null;
  onSelect: (n: Narrator) => void;
  lang: Lang;
}) {
  const t = STRINGS[lang];
  return (
    <ol className="chain">
      {chain.map((id, i) => {
        if (id === 30000 || id === 30001) {
          return (
            <li key={`${id}-${i}`} className="chain-step">
              {i > 0 && <div className="chain-line broken" aria-hidden />}
              <div className={`marker ${id === 30000 ? "break" : "suspension"}`}>
                {id === 30000 ? t.chainBreak : t.suspendedLink}
              </div>
            </li>
          );
        }
        const n = byId.get(id);
        if (!n) return null;
        return (
          <li key={`${id}-${i}`} className="chain-step">
            {i > 0 && <div className="chain-line" aria-hidden />}
            <button
              className={`narrator ${rankClass(n.rotba)} ${highlight.has(id) ? "common" : ""} ${selected === id ? "selected" : ""}`}
              onClick={() => onSelect(n)}
            >
              <span className="narrator-name" dir="auto">{displayName(n, lang)}</span>
              {lang === "en" && n.latin && <span className="narrator-arabic" dir="auto">{n.shortName || n.name}</span>}
              <span className="narrator-meta">
                {n.rank || t.ungradedCount}
                {rankGloss(n.rank, lang) ? ` (${rankGloss(n.rank, lang)})` : ""} · {n.born ?? "?"}–{n.died ?? "?"} H
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Timeline({ chain, lang }: { chain: number[]; lang: Lang }) {
  const t = STRINGS[lang];
  const people = chain
    .filter((id) => id !== 30000 && id !== 30001)
    .map((id) => byId.get(id))
    .filter((n): n is Narrator => !!n && n.died != null);
  if (people.length < 2) return null;
  const min = Math.min(...people.map((n) => n.born ?? n.died! - 60));
  const max = Math.max(...people.map((n) => n.died!));
  const span = Math.max(max - min, 1);
  const W = 640;
  const rowH = 26;
  return (
    <figure className="timeline">
      <figcaption>{t.timeline}</figcaption>
      <svg viewBox={`0 0 ${W} ${people.length * rowH + 8}`} role="img">
        {people.map((n, i) => {
          const born = n.born ?? n.died! - 60;
          const x1 = ((born - min) / span) * (W - 190) + 180;
          const x2 = ((n.died! - min) / span) * (W - 190) + 180;
          const y = i * rowH + 6;
          return (
            <g key={n.id}>
              <text x={0} y={y + 13} fontSize={12}>
                {displayName(n, lang).slice(0, 26)}
              </text>
              <rect
                x={x1}
                y={y + 3}
                width={Math.max(x2 - x1, 3)}
                height={10}
                rx={3}
                className={`life ${rankClass(n.rotba)} ${n.born == null ? "estimated" : ""}`}
              />
              <text x={x2 + 5} y={y + 13} fontSize={11} className="life-years">
                {n.born ?? "?"}–{n.died} H
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export default function App() {
  const [lang, setLang] = useState<Lang>("en");
  const t = STRINGS[lang];
  const [engine, setEngine] = useState<"loading" | EnginePath>("loading");
  const [checking, setChecking] = useState(false);
  const [influence, setInfluence] = useState<ReturnType<typeof narratorInfluence> | null>(null);
  const [counts, setCounts] = useState<{ hadiths: number; narrators: number; edges: number } | null>(null);
  const [query, setQuery] = useState("");
  const [selectedBhid, setSelectedBhid] = useState(() => {
    const fromUrl = new URLSearchParams(location.search).get("h");
    return fromUrl && seed.hadiths.some((h) => h.bhid === fromUrl) ? fromUrl : seed.hadiths[0]?.bhid ?? "";
  });

  function selectHadith(bhid: string) {
    setSelectedBhid(bhid);
    setReport(null);
    setCompareBhid("");
    setNarrator(null);
    const url = new URL(location.href);
    url.searchParams.set("h", bhid);
    history.replaceState(null, "", url);
  }
  const [report, setReport] = useState<HadithReport | null>(null);
  const [narrator, setNarrator] = useState<Narrator | null>(null);
  const [compareBhid, setCompareBhid] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState("");

  useEffect(() => {
    let alive = true;
    initRelate(seed).then(async (info) => {
      if (!alive) return;
      setEngine(info.path);
      setCounts(await relateCounts());
    });
    return () => {
      alive = false;
    };
  }, []);

  const hadith: Hadith | undefined = seed.hadiths.find((h) => h.bhid === selectedBhid);

  useEffect(() => {
    let alive = true;
    if (!hadith || !narrator) {
      setInfluence(null);
      return;
    }
    influenceRelate(hadith.clusterId, narrator.id).then((inf) => {
      if (!alive) return;
      setInfluence(inf ?? narratorInfluence(seed.hadiths, hadith.clusterId, narrator.id));
    });
    return () => {
      alive = false;
    };
  }, [hadith, narrator]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return seed.hadiths;
    return seed.hadiths.filter((h) =>
      [h.book, String(h.number), h.english, h.indonesian, h.arabic].join(" ").toLowerCase().includes(q)
    );
  }, [query]);

  const siblings = useMemo(
    () => (hadith ? seed.hadiths.filter((h) => h.clusterId === hadith.clusterId && h.bhid !== hadith.bhid) : []),
    [hadith]
  );
  const compare = seed.hadiths.find((h) => h.bhid === compareBhid);
  const common = useMemo(() => {
    if (!hadith || !compare) return new Set<number>();
    return new Set(commonNarrators(hadith.chains[0] ?? [], compare.chains[0] ?? []));
  }, [hadith, compare]);

  const cleanCount = useMemo(
    () =>
      seed.hadiths.filter((h) => h.chains.some((c) => checkChain(c, byId).verdict === "intact")).length,
    []
  );

  async function runCheck() {
    if (!hadith || checking) return;
    setChecking(true);
    try {
      setReport(await checkHadith(seed, hadith.bhid));
      setCopied(false);
    } finally {
      setChecking(false);
    }
  }

  function summaryText(): string {
    if (!hadith || !report) return "";
    const best = report.chains[0];
    const verdict =
      best?.verdict === "intact"
        ? best.ungraded.length > 0
          ? `${t.summaryIntactUngraded} (${best.ungraded.length} ${t.ungradedCount})`
          : t.summaryIntact
        : best?.verdict === "weak"
          ? t.summaryWeak
          : t.summaryBroken;
    const w = best?.weakest;
    const weak = w
      ? ` ${t.weakest}: ${displayName(w, lang)} (${w.rank}${rankGloss(w.rank, lang) ? ` — ${rankGloss(w.rank, lang)}` : ""}).`
      : "";
    const link = new URL(location.href);
    link.searchParams.set("h", hadith.bhid);
    const carry = report.corroborating === 1 ? t.corroboratingOne : t.corroborating;
    return `${hadithTitle(hadith)} — ${t.chainOf}: ${verdict}.${weak} ${report.corroborating} ${carry}. Sanad: ${link.href}`;
  }

  const translation = hadith ? (lang === "id" ? hadith.indonesian : hadith.english) : "";

  return (
    <div className="app">
      <header>
        <div>
          <h1>{t.title}</h1>
          <p className="subtitle">{t.subtitle}</p>
        </div>
        <div className="lang-toggle" role="group" aria-label="Language">
          <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>EN</button>
          <button className={lang === "id" ? "on" : ""} onClick={() => setLang("id")}>ID</button>
        </div>
      </header>

      <div className="stats" aria-live="polite">
        <span>
          {engine === "loading"
            ? t.loading
            : engine === "opfs"
              ? t.engineReadyOpfs
              : engine === "memory"
                ? t.engineReady
                : t.engineFallback}
          {new URLSearchParams(window.location.search).has("diag") && engine !== "loading"
            ? ` [diag path=${getEngineInfo().path} seeded=${getEngineInfo().seeded} ms=${getEngineInfo().initMs} err=${getEngineInfo().error ?? "-"}]`
            : ""}
        </span>
        <span><strong>{counts?.hadiths ?? seed.hadiths.length}</strong> {t.hadiths}</span>
        <span><strong>{counts?.narrators ?? seed.narrators.length}</strong> {t.narrators}</span>
        <span><strong>{seed.hadiths.reduce((a, h) => a + h.chains.length, 0)}</strong> {t.chains}</span>
        <span><strong>{cleanCount}</strong> {t.cleanChains}</span>
      </div>

      <main>
        <aside className="list">
          <div className="paste-box">
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={t.pasteForward}
              rows={3}
            />
            <p className="paste-hint">{t.pasteHint}</p>
            {pasted.trim().length >= 12 &&
              (() => {
                const matches = findForwardMatches(seed.hadiths, pasted);
                if (matches.length === 0) return <p className="paste-none">{t.pasteNoMatch}</p>;
                return (
                  <div className="paste-results">
                    <strong>{t.pasteMatches}</strong>
                    <ul>
                      {matches.map((m) => (
                        <li key={m.hadith.bhid}>
                          <button
                            className={m.hadith.bhid === selectedBhid ? "on" : ""}
                            onClick={() => selectHadith(m.hadith.bhid)}
                          >
                            <span>{hadithTitle(m.hadith)}</span>
                            <span className="match-score">
                              {Math.round(m.score * 100)}% {t.wordMatch} ·{" "}
                              {matchStrength(m.score) === "strong"
                                ? t.matchStrong
                                : matchStrength(m.score) === "close"
                                  ? t.matchClose
                                  : t.matchPartial}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {(() => {
                      const diff = differingWords(pasted, matches[0].hadith);
                      return diff.length > 0 ? (
                        <p className="paste-diff">
                          {t.differingWords}: {diff.join(", ")}
                        </p>
                      ) : null;
                    })()}
                  </div>
                );
              })()}
          </div>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} />
          <ul>
            {filtered.map((h) => (
              <li key={h.bhid}>
                <button
                  className={h.bhid === selectedBhid ? "on" : ""}
                  onClick={() => selectHadith(h.bhid)}
                >
                  <span>{hadithTitle(h)}</span>
                  <span className={`grade g${h.grade}`}>{gradeLabel(h.grade, t.grades, t.gradeUnknown)}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="detail">
          {hadith && (
            <>
              <h2>{hadithTitle(hadith)}</h2>
              <p className="grade-line">{t.grade}: <strong>{gradeLabel(hadith.grade, t.grades, t.gradeUnknown)}</strong></p>
              <p className="arabic" dir="rtl" lang="ar">{hadith.arabic}</p>
              <p className="translation">{translation || t.translationMissing}</p>

              <div className="actions">
                <button className="primary" onClick={runCheck} disabled={checking}>
                  {checking ? t.checking : t.check}
                </button>
                {siblings.length > 0 && (
                  <select value={compareBhid} onChange={(e) => setCompareBhid(e.target.value)} aria-label={t.compare}>
                    <option value="">{t.compare}…</option>
                    {siblings.map((s) => (
                      <option key={s.bhid} value={s.bhid}>{hadithTitle(s)}</option>
                    ))}
                  </select>
                )}
              </div>

              {report && (
                <div className="report">
                  {report.chains.map((c, i) => (
                    <div key={i} className={`verdict ${c.verdict}`}>
                      <strong>{c.verdict === "intact" ? t.intact : c.verdict === "weak" ? t.weak : t.broken}</strong>
                      {c.weakest && (
                        <span>
                          {" "}· {t.weakest}: {displayName(c.weakest, lang)} ({c.weakest.rank}
                          {rankGloss(c.weakest.rank, lang) ? ` — ${rankGloss(c.weakest.rank, lang)}` : ""})
                        </span>
                      )}
                      {c.impossible.map((x, j) => (
                        <span key={j}> · {t.impossible}: {displayName(x.student, lang)} {t.bornAfter} ({displayName(x.teacher, lang)}, {t.died} {x.teacher.died} H)</span>
                      ))}
                      {c.ungraded.length > 0 && (
                        <div className="report-note">
                          {c.ungraded.length} {t.ungradedNote}
                        </div>
                      )}
                      {c.hasBreakMarker && <div className="report-note">{t.breakMarker}</div>}
                      {c.hasSuspension && <div className="report-note">{t.suspension}</div>}
                      {c.tightMeetings.map((x, j) => (
                        <div key={`tight-${j}`} className="report-note">
                          {displayName(x.student, lang)} — {t.tightMeeting} {x.age} {t.yearsOld} ({displayName(x.teacher, lang)}).
                        </div>
                      ))}
                    </div>
                  ))}
                  <p className="report-meta">
                    {report.corroborating} {report.corroborating === 1 ? t.corroboratingOne : t.corroborating} · {report.clusterSiblings} {report.clusterSiblings === 1 ? t.siblingsOne : t.siblings}
                  </p>
                  <p className="report-note">{t.chainVsAuthenticity}</p>
                  <p className="report-sources">
                    {t.sourcesLine}: {hadithTitle(hadith)} (Jawami' al-Kalim #{hadith.bhid})
                    {report.chains[0]?.weakest && (
                      <>
                        {" · "}
                        <a href={narratorSourceUrl(report.chains[0].weakest.id)} target="_blank" rel="noreferrer">
                          {displayName(report.chains[0].weakest, lang)} — {t.narratorSource}
                        </a>
                      </>
                    )}
                  </p>
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(summaryText());
                      setCopied(true);
                    }}
                  >
                    {copied ? t.copied : t.copySummary}
                  </button>{" "}
                  <button
                    onClick={() => {
                      const payload = {
                        hadith,
                        narrators: [...new Set(hadith.chains.flat())].map((id) => byId.get(id)).filter(Boolean),
                        report,
                        exportedFrom: "Sanad",
                        sources: seed.sources,
                      };
                      const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(blob);
                      a.download = `sanad-${hadith.bhid}.json`;
                      a.click();
                      URL.revokeObjectURL(a.href);
                    }}
                  >
                    {t.exportJson}
                  </button>
                </div>
              )}

              <h3>{t.chainOf}</h3>
              <div className="chains">
                <ChainView chain={hadith.chains[0] ?? []} highlight={common} selected={narrator?.id ?? null} onSelect={setNarrator} lang={lang} />
                {compare && (
                  <ChainView chain={compare.chains[0] ?? []} highlight={common} selected={narrator?.id ?? null} onSelect={setNarrator} lang={lang} />
                )}
              </div>
              {compare && common.size > 0 && (
                <p className="common-note">
                  {t.commonLink}: {[...common].map((id) => byId.get(id)?.shortName || byId.get(id)?.name).join(", ")}
                </p>
              )}
              <Timeline chain={hadith.chains[0] ?? []} lang={lang} />
              {siblings.length > 0 && (
                <div className="routes-by-book">
                  <h4>{t.routesByBook}</h4>
                  <ul>
                    {siblings.map((s) => (
                      <li key={s.bhid}>
                        <button className={s.bhid === compareBhid ? "on" : ""} onClick={() => setCompareBhid(s.bhid)}>
                          {hadithTitle(s)} · {s.chains.length} {t.chains}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        <aside className="narrator-panel">
          {narrator ? (
            <>
              <h3 dir="auto">{displayName(narrator, lang)}</h3>
              {lang === "en" && narrator.latin && <p dir="auto">{narrator.name}</p>}
              <p>
                {narrator.rank}
                {rankGloss(narrator.rank, lang) ? ` (${rankGloss(narrator.rank, lang)})` : ""}
              </p>
              <p>{t.born}: {narrator.born ?? t.unknown} H · {t.died}: {narrator.died ?? t.unknown} H</p>
              {narrator.place && <p>{narrator.place}</p>}
              <p>
                <a href={narratorSourceUrl(narrator.id)} target="_blank" rel="noreferrer">
                  {t.narratorSource} (Jawami' al-Kalim)
                </a>
              </p>
              {hadith && influence && (
                <div className="influence">
                  <h4>{t.influence}</h4>
                  <p>
                    {influence.routesThrough} / {influence.routesTotal} {t.routesTotal} ·{" "}
                    {influence.routesSurviving} {t.routesSurvive} · {influence.corpusRoutes}{" "}
                    {t.corpusRoutes}
                  </p>
                </div>
              )}
              {narrator.opinions && narrator.opinions.length > 0 && (
                <>
                  <h4>{t.verdicts}</h4>
                  <ul className="opinions">
                    {narrator.opinions.map((o, i) => (
                      <li key={i}>
                        <span dir="auto">“{o.opinion}”</span>
                        {opinionGloss(o.opinion, lang) && (
                          <span className="opinion-gloss"> ({opinionGloss(o.opinion, lang)})</span>
                        )}
                        {o.critic && <span className="critic"> — {o.critic}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h4>{t.teachers}</h4>
              <ul>
                {seed.hadiths.flatMap((h) => h.chains).filter((c) => c.includes(narrator.id)).map((c) => c[c.indexOf(narrator.id) - 1]).filter((id) => id && id !== 30000 && id !== 30001).filter((v, i, a) => a.indexOf(v) === i).map((id) => (
                  <li key={id}>{byId.get(id)?.shortName || byId.get(id)?.name}</li>
                ))}
              </ul>
              <h4>{t.students}</h4>
              <ul>
                {seed.hadiths.flatMap((h) => h.chains).filter((c) => c.includes(narrator.id)).map((c) => c[c.indexOf(narrator.id) + 1]).filter((id) => id && id !== 30000 && id !== 30001).filter((v, i, a) => a.indexOf(v) === i).map((id) => (
                  <li key={id}>{byId.get(id)?.shortName || byId.get(id)?.name}</li>
                ))}
              </ul>
              <h4>{t.narrated}</h4>
              <ul>
                {seed.hadiths.filter((h) => h.chains.some((c) => c.includes(narrator.id))).map((h) => (
                  <li key={h.bhid}>{hadithTitle(h)}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="hint">{t.narratorHint}</p>
          )}
        </aside>
      </main>

      <footer>
        <p>{t.noFatwa}</p>
        <p>{t.sources}: {seed.sources.join(" · ")}</p>
        <p><a href="./data/sanad.rl" download>{t.downloadStore}</a></p>
      </footer>
    </div>
  );
}
