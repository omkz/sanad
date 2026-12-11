import { useEffect, useMemo, useState } from "react";
import { STRINGS } from "./i18n";
import { opinionGloss, rankGloss } from "./gloss";
import {
  checkHadith,
  getCounts,
  getFamilyDag,
  getEngineInfo,
  getHadithDetail,
  getNarratorDetail,
  getTextEntry,
  influenceRelate,
  initRelate,
  listHadiths,
  pasteCandidates,
  searchTextBhids,
  type EnginePath,
  type PasteCandidate,
} from "./relate";
import { commonNarrators, differingWords, gradeLabel, hadithSourceUrl, hadithTitle, matchStrength, narratorSourceUrl, type FamilyDag } from "./checks";
import { RoutesMapModal } from "./RoutesMap";
import { SEED_VERSION } from "./data-version";
import type { GraphCounts, HadithDetail, HadithReport, HadithStub, Lang, Narrator, NarratorDetail } from "./types";

const SOURCES = [
  "Jawami' al-Kalim open dataset via hadith.adhamzahran.com API (chains, narrator biographies, verdicts)",
  "fawazahmed0/hadith-api editions (Unlicense) for Indonesian and English translations",
];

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
  narrators,
  highlight,
  selected,
  onSelect,
  lang,
}: {
  narrators: Narrator[];
  highlight: Set<number>;
  selected: number | null;
  onSelect: (n: Narrator) => void;
  lang: Lang;
}) {
  const t = STRINGS[lang];
  return (
    <ol className="chain">
      {narrators.map((n, i) => {
        if (n.id === 30000 || n.id === 30001) {
          return (
            <li key={`${n.id}-${i}`} className="chain-step">
              {i > 0 && <div className="chain-line broken" aria-hidden />}
              <div className={`marker ${n.id === 30000 ? "break" : "suspension"}`}>
                {n.id === 30000 ? t.chainBreak : t.suspendedLink}
              </div>
            </li>
          );
        }
        return (
          <li key={`${n.id}-${i}`} className="chain-step">
            {i > 0 && <div className="chain-line" aria-hidden />}
            <button
              className={`narrator ${rankClass(n.rotba)} ${highlight.has(n.id) ? "common" : ""} ${selected === n.id ? "selected" : ""}`}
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

function Timeline({ narrators, lang }: { narrators: Narrator[]; lang: Lang }) {
  const t = STRINGS[lang];
  const people = narrators.filter((n) => n.id !== 30000 && n.id !== 30001 && n.died != null);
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
          const x1 = ((born - min) / span) * (W - 270) + 180;
          const x2 = ((n.died! - min) / span) * (W - 270) + 180;
          const y = i * rowH + 6;
          const name = displayName(n, lang);
          return (
            <g key={n.id}>
              <text x={0} y={y + 13} fontSize={12}>
                {name.length > 26 ? `${name.slice(0, 25)}…` : name}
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
  const [counts, setCounts] = useState<GraphCounts | null>(null);
  const [stubs, setStubs] = useState<HadithStub[]>([]);
  const [query, setQuery] = useState("");
  const [textBhids, setTextBhids] = useState<Set<string> | null>(null);
  const [selectedBhid, setSelectedBhid] = useState("");
  const [detail, setDetail] = useState<HadithDetail | null>(null);
  const [compareBhid, setCompareBhid] = useState<string>("");
  const [compareDetail, setCompareDetail] = useState<HadithDetail | null>(null);
  const [report, setReport] = useState<HadithReport | null>(null);
  const [narrator, setNarrator] = useState<Narrator | null>(null);
  const [narratorDetail, setNarratorDetail] = useState<NarratorDetail | null>(null);
  const [influence, setInfluence] = useState<{ routesTotal: number; routesThrough: number; routesSurviving: number; corpusRoutes: number } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [familyDag, setFamilyDag] = useState<FamilyDag | null>(null);
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pasteMatches, setPasteMatches] = useState<PasteCandidate[] | null>(null);
  const [pasteDiff, setPasteDiff] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const info = await initRelate();
      if (!alive) return;
      setEngine(info.path);
      const [list, c] = await Promise.all([listHadiths(), getCounts()]);
      if (!alive) return;
      setStubs(list);
      setCounts(c);
      const fromUrl = new URLSearchParams(location.search).get("h");
      const initial =
        fromUrl && list.some((h) => h.bhid === fromUrl)
          ? fromUrl
          : list.some((h) => h.bhid === "146_1")
            ? "146_1"
            : list[0]?.bhid ?? "";
      setSelectedBhid(initial);
    })();
    return () => {
      alive = false;
    };
  }, []);

  function selectHadith(bhid: string) {
    setSelectedBhid(bhid);
    setFamilyDag(null);
    setReport(null);
    setCompareBhid("");
    setCompareDetail(null);
    setNarrator(null);
    setNarratorDetail(null);
    setMapOpen(false);
    const url = new URL(location.href);
    url.searchParams.set("h", bhid);
    history.replaceState(null, "", url);
  }

  useEffect(() => {
    let alive = true;
    const stub = stubs.find((h) => h.bhid === selectedBhid);
    if (!stub) return;
    getHadithDetail(stub).then((d) => {
      if (alive) setDetail(d);
    });
    return () => {
      alive = false;
    };
  }, [stubs, selectedBhid]);

  useEffect(() => {
    let alive = true;
    if (!compareBhid || !detail) {
      setCompareDetail(null);
      return;
    }
    const stub = detail.siblings.find((s) => s.bhid === compareBhid);
    if (!stub) return;
    getHadithDetail(stub).then((d) => {
      if (alive) setCompareDetail(d);
    });
    return () => {
      alive = false;
    };
  }, [compareBhid, detail]);

  useEffect(() => {
    let alive = true;
    if (!mapOpen || !detail) return;
    getFamilyDag(detail.clusterId, detail.bhid).then((dag) => {
      if (alive) setFamilyDag(dag);
    });
    return () => {
      alive = false;
    };
  }, [mapOpen, detail]);

  useEffect(() => {
    let alive = true;
    if (!narrator) {
      setNarratorDetail(null);
      return;
    }
    getNarratorDetail(narrator.id).then((d) => {
      if (alive) setNarratorDetail(d);
    });
    return () => {
      alive = false;
    };
  }, [narrator]);

  useEffect(() => {
    let alive = true;
    if (!detail || !narrator) {
      setInfluence(null);
      return;
    }
    influenceRelate(detail.clusterId, narrator.id).then((inf) => {
      if (alive) setInfluence(inf);
    });
    return () => {
      alive = false;
    };
  }, [detail, narrator]);

  useEffect(() => {
    let alive = true;
    const q = query.trim();
    if (!q) {
      setTextBhids(null);
      return;
    }
    const timer = setTimeout(() => {
      searchTextBhids(q).then((s) => {
        if (alive) setTextBhids(s);
      });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    let alive = true;
    if (pasted.trim().length < 12) {
      setPasteMatches(null);
      setPasteDiff([]);
      return;
    }
    const timer = setTimeout(async () => {
      const matches = await pasteCandidates(pasted);
      if (!alive) return;
      setPasteMatches(matches);
      if (matches[0]) {
        const entry = await getTextEntry(matches[0].stub.bhid);
        if (alive && entry) setPasteDiff(differingWords(pasted, { ...entry, chains: [] }));
      } else {
        setPasteDiff([]);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pasted]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stubs;
    return stubs.filter(
      (h) =>
        [h.book, String(h.number)].join(" ").toLowerCase().includes(q) || (textBhids?.has(h.bhid) ?? false)
    );
  }, [stubs, query, textBhids]);

  const common = useMemo(() => {
    if (!detail || !compareDetail) return new Set<number>();
    return new Set(commonNarrators(detail.chains[0]?.chain ?? [], compareDetail.chains[0]?.chain ?? []));
  }, [detail, compareDetail]);

  async function runCheck() {
    if (!detail || checking) return;
    setChecking(true);
    try {
      setReport(await checkHadith(detail));
      setCopied(false);
    } finally {
      setChecking(false);
    }
  }

  function summaryText(): string {
    if (!detail || !report) return "";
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
    link.searchParams.set("h", detail.bhid);
    const carry = report.corroborating === 1 ? t.corroboratingOne : t.corroborating;
    return `${hadithTitle(detail)} — ${t.chainOf}: ${verdict}.${weak} ${report.corroborating} ${carry}. Sanad: ${link.href}`;
  }

  const translation = detail ? (lang === "id" ? detail.texts.indonesian : detail.texts.english) : "";
  const shownNarrator = narratorDetail?.narrator ?? narrator;
  const totalRoutes = detail ? detail.chains.length + detail.siblings.reduce((a, s) => a + (s.chainCount ?? 0), 0) : 0;

  const narratorPanelContent = shownNarrator ? (
    <>
      <h3 dir="auto">{displayName(shownNarrator, lang)}</h3>
      {lang === "en" && shownNarrator.latin && <p dir="auto">{shownNarrator.name}</p>}
      <p>
        {shownNarrator.rank}
        {rankGloss(shownNarrator.rank, lang) ? ` (${rankGloss(shownNarrator.rank, lang)})` : ""}
      </p>
      <p>{t.born}: {shownNarrator.born ?? t.unknown} H · {t.died}: {shownNarrator.died ?? t.unknown} H</p>
      {shownNarrator.place && <p>{shownNarrator.place}</p>}
      <p>
        <a href={narratorSourceUrl(shownNarrator.id)} target="_blank" rel="noreferrer">
          {t.narratorSource} (Jawami' al-Kalim)
        </a>
      </p>
      {detail && influence && (
        <div className="influence">
          <h4>{t.influence}</h4>
          <p>
            {influence.routesThrough} / {influence.routesTotal} {t.routesTotal} ·{" "}
            {influence.routesSurviving} {t.routesSurvive} · {influence.corpusRoutes}{" "}
            {t.corpusRoutes}
          </p>
        </div>
      )}
      {shownNarrator.opinions && shownNarrator.opinions.length > 0 && (
        <>
          <h4>{t.verdicts}</h4>
          <ul className="opinions">
            {shownNarrator.opinions.map((o, i) => (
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
        {(narratorDetail?.teachers ?? []).map((n) => (
          <li key={n.id}>{lang === "en" && n.latin ? n.latin : n.shortName || n.name}</li>
        ))}
      </ul>
      <h4>{t.students}</h4>
      <ul>
        {(narratorDetail?.students ?? []).map((n) => (
          <li key={n.id}>{lang === "en" && n.latin ? n.latin : n.shortName || n.name}</li>
        ))}
      </ul>
      <h4>{t.narrated}</h4>
      <ul>
        {(narratorDetail?.hadiths ?? []).map((h) => (
          <li key={h.bhid}>{hadithTitle(h)}</li>
        ))}
      </ul>
    </>
  ) : (
    <p className="hint">{t.narratorHint}</p>
  );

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
            ? ` [diag path=${getEngineInfo().path} seeded=${getEngineInfo().seeded} seedDownloaded=${getEngineInfo().seedDownloaded} ms=${getEngineInfo().initMs} err=${getEngineInfo().error ?? "-"}]`
            : ""}
        </span>
        <span><strong>{counts?.hadiths ?? "…"}</strong> {t.hadiths}</span>
        <span><strong>{counts?.narrators ?? "…"}</strong> {t.narrators}</span>
        <span><strong>{counts?.chains ?? "…"}</strong> {t.chains}</span>
        <span><strong>{counts?.cleanChains ?? "…"}</strong> {t.cleanChains}</span>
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
            {pasteMatches !== null &&
              (pasteMatches.length === 0 ? (
                <p className="paste-none">{t.pasteNoMatch}</p>
              ) : (
                <div className="paste-results">
                  <strong>{t.pasteMatches}</strong>
                  <ul>
                    {pasteMatches.map((m) => (
                      <li key={m.stub.bhid}>
                        <button
                          className={m.stub.bhid === selectedBhid ? "on" : ""}
                          onClick={() => selectHadith(m.stub.bhid)}
                        >
                          <span>{hadithTitle(m.stub)}</span>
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
                  {pasteDiff.length > 0 && (
                    <p className="paste-diff">
                      {t.differingWords}: {pasteDiff.join(", ")}
                    </p>
                  )}
                </div>
              ))}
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
          {detail && (
            <>
              <h2>{hadithTitle(detail)}</h2>
              <p className="grade-line">{t.grade}: <strong>{gradeLabel(detail.grade, t.grades, t.gradeUnknown)}</strong></p>
              <p className="arabic" dir="rtl" lang="ar">{detail.texts.arabic}</p>
              <p className="translation">{translation || t.translationMissing}</p>

              <div className="actions">
                <button className="primary" onClick={runCheck} disabled={checking}>
                  {checking ? t.checking : t.check}
                </button>
                {detail.siblings.length > 0 && (
                  <select value={compareBhid} onChange={(e) => setCompareBhid(e.target.value)} aria-label={t.compare}>
                    <option value="">{t.compare}…</option>
                    {detail.siblings.map((s) => (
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
                    {t.sourcesLine}:{" "}
                    <a href={hadithSourceUrl(detail.bhid)} target="_blank" rel="noreferrer">
                      {hadithTitle(detail)} (Jawami' al-Kalim #{detail.bhid})
                    </a>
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
                      const narrators = [...new Map(detail.chains.flatMap((c) => c.narrators).map((n) => [n.id, n])).values()];
                      const payload = {
                        hadith: {
                          book: detail.book,
                          number: detail.number,
                          grade: detail.grade,
                          clusterId: detail.clusterId,
                          ...detail.texts,
                          chains: detail.chains.map((c) => c.chain),
                        },
                        narrators,
                        report,
                        exportedFrom: "Sanad",
                        sources: SOURCES,
                      };
                      const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(blob);
                      a.download = `sanad-${detail.bhid}.json`;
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
                <ChainView narrators={detail.chains[0]?.narrators ?? []} highlight={common} selected={narrator?.id ?? null} onSelect={setNarrator} lang={lang} />
                {compareDetail && (
                  <ChainView narrators={compareDetail.chains[0]?.narrators ?? []} highlight={common} selected={narrator?.id ?? null} onSelect={setNarrator} lang={lang} />
                )}
              </div>
              <div className="explore-routes">
                <p>{t.routesTeaser(totalRoutes)}</p>
                <button className="primary" onClick={() => setMapOpen(true)}>
                  {t.exploreRoutes} · {t.routesCount(totalRoutes)}
                </button>
              </div>
              {compareDetail && common.size > 0 && (
                <p className="common-note">
                  {t.commonLink}:{" "}
                  {[...common]
                    .map((id) => {
                      const n =
                        detail.chains[0]?.narrators.find((x) => x.id === id) ??
                        compareDetail.chains[0]?.narrators.find((x) => x.id === id);
                      return n ? displayName(n, lang) : String(id);
                    })
                    .join(", ")}
                </p>
              )}
              <Timeline narrators={detail.chains[0]?.narrators ?? []} lang={lang} />
              {detail.siblings.length > 0 && (
                <div className="routes-by-book">
                  <h4>{t.routesByBook}</h4>
                  <ul>
                    {detail.siblings.map((s) => (
                      <li key={s.bhid}>
                        <button className={s.bhid === compareBhid ? "on" : ""} onClick={() => setCompareBhid(s.bhid)}>
                          {hadithTitle(s)} · {s.chainCount ?? 0} {t.chains}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        <aside className="narrator-panel">{narratorPanelContent}</aside>
      </main>

      {mapOpen && detail && (
        <RoutesMapModal
          dag={familyDag}
          lang={lang}
          title={hadithTitle(detail)}
          familyKey={`${detail.clusterId}:${detail.bhid}:${SEED_VERSION}`}
          selectedId={narrator?.id ?? null}
          onSelect={setNarrator}
          onClose={() => setMapOpen(false)}
          narratorPanel={narratorPanelContent}
        />
      )}

      <footer>
        <p>{t.noFatwa}</p>
        <p>{t.sources}: {SOURCES.join(" · ")}</p>
        <p><a href="./data/sanad.rl" download>{t.downloadStore}</a></p>
      </footer>
    </div>
  );
}
