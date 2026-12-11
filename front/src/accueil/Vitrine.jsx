import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check } from "@phosphor-icons/react";
import { creerProjet, lireJson } from "../lib/api.js";
import { nombre } from "../lib/format.js";
import { SORTIE } from "../lib/mouvement.js";
import { Revele } from "./Revele.jsx";

const VILLE = { code: "68224", nom: "Mulhouse" };
// Six teintes douces. Le moteur colore les cellules (DSATUR) pour que deux voisines n'aient jamais la même.
const TEINTES = ["#ecd9a9", "#c2d8a6", "#bcc3ea", "#eab9c4", "#d8c3e6", "#acd5de"];
const FILTRES = [
  { cle: "tous", libelle: "Tous", mot: "du restaurant" },
  { cle: "restaurant", libelle: "Restaurants", type: "restaurant", mot: "du restaurant" },
  { cle: "fast_food", libelle: "Rapide", type: "fast_food", mot: "du fast-food" },
  { cle: "cafe", libelle: "Cafés", type: "cafe", mot: "du café" },
];
const adresse = (f) => `/api/villes/${VILLE.code}/voronoi${f.type ? `?type=${f.type}` : ""}`;

// Géométrie SVG : les coordonnées arrivent déjà dans le repère du dessin (mètres, y vers le bas).
const anneau = (points) => `M${points.join("L")}Z`;
const enCarreaux = (carreaux, garder) => carreaux.filter(garder).map(([x, y]) => `M${x - 100} ${y - 100}h200v200h-200Z`).join("");
const enPoints = (sites, indices) => indices.map((i) => `M${sites[i].x} ${sites[i].y}h0`).join("");
function aretesDelaunay(triangles, sites) {
  const vues = new Set(), traits = [];
  for (const [a, b, c] of triangles) {
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const cle = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (!vues.has(cle)) { vues.add(cle); traits.push(`M${sites[i].x} ${sites[i].y}L${sites[j].x} ${sites[j].y}`); }
    }
  }
  return traits.join("");
}
// Un carré qui contient tous les cercles donnés, avec une marge : le cadrage des deux figures.
function carreAutour(cercles, marge = 1.18) {
  const x0 = Math.min(...cercles.map((c) => c.x - c.r)), x1 = Math.max(...cercles.map((c) => c.x + c.r));
  const y0 = Math.min(...cercles.map((c) => c.y - c.r)), y1 = Math.max(...cercles.map((c) => c.y + c.r));
  const cote = Math.max(x1 - x0, y1 - y0) * marge;
  return [(x0 + x1 - cote) / 2, (y0 + y1 - cote) / 2, cote, cote];
}
// Le cadrage de la grande carte : le carré qui contient la commune (et ses abords donnés par l'API).
const carre = ([x, y, l, h]) => { const c = Math.max(l, h); return [x + (l - c) / 2, y + (h - c) / 2, c, c]; };
const exact = (m) => `${nombre.format(Math.round(m))} m`;
// Position d'un point du dessin dans une figure carrée, en pourcentage (pour les étiquettes HTML).
const place = (vue, x, y) => ({ left: `${((x - vue[0]) / vue[2]) * 100}%`, top: `${((y - vue[1]) / vue[3]) * 100}%` });
const nomDe = (s) => s.nom || "Sans nom";

/* Le dessin commun à la grande carte et aux deux figures : habitants (carreaux Insee) en gris, cellules de Voronoï,
   voile blanc hors de la commune, contour, points. Survol d'une cellule : elle passe en griotte, ses voisines de
   Delaunay en griotte pâle. Les traits gardent leur épaisseur à toutes les échelles (non-scaling-stroke). */
function Dessin({ d, vue, pleines = true, survol = null, surSurvol, delaunay = false, cercles = false, etiquette, children }) {
  const traces = useMemo(() => ({
    cellules: d.cellules.map(anneau),
    habite: enCarreaux(d.carreaux, (c) => c[2] < 300),
    dense: enCarreaux(d.carreaux, (c) => c[2] >= 300),
    voile: `M0 0H${d.cadre[0]}V${d.cadre[1]}H0Z${d.contour.map(anneau).join("")}`,
    contour: d.contour.map(anneau).join(""),
    points: enPoints(d.sites, d.sites.map((_, i) => i)),
    triangles: aretesDelaunay(d.triangles, d.sites),
  }), [d]);
  const cible = (e) => { const i = e.target.closest?.("[data-i]")?.dataset.i; return i == null ? null : Number(i); };
  return (
    <svg className="dessin" viewBox={vue.join(" ")} role="img" aria-label={etiquette}
      onPointerMove={surSurvol && ((e) => surSurvol(cible(e), false))} onPointerLeave={surSurvol && (() => surSurvol(null, false))}
      onClick={surSurvol && ((e) => surSurvol(cible(e), true))}>
      <rect className="dessin-fond" width={d.cadre[0]} height={d.cadre[1]} />
      <path className="dessin-habite" d={traces.habite} />
      <path className="dessin-habite dense" d={traces.dense} />
      <g className={`dessin-cellules${pleines ? "" : " traits"}`}>
        {traces.cellules.map((c, i) => (
          <path key={i} d={c} data-i={surSurvol ? i : undefined} fill={pleines ? TEINTES[d.sites[i].couleur % TEINTES.length] : "none"} />
        ))}
      </g>
      {survol != null && (
        <g className="dessin-survol">
          {d.sites[survol].voisins.map((j) => <path key={j} className="voisin" d={traces.cellules[j]} />)}
          <path className="actif" d={traces.cellules[survol]} />
        </g>
      )}
      <path className="dessin-voile" d={traces.voile} fillRule="evenodd" />
      <path className="dessin-contour" d={traces.contour} />
      {delaunay && <path className="dessin-delaunay" d={traces.triangles} />}
      {cercles && <g className="dessin-cercles">{d.cercles.map(([x, y, r], k) => <circle key={k} cx={x} cy={y} r={r} />)}</g>}
      {children}
      <path className="dessin-points" d={traces.points} />
    </svg>
  );
}

/* Voronoï, la vitrine (d'après les « World Airports Voronoi » de Jason Davies) : la carte de Mulhouse découpée en zones,
   une par établissement ; puis deux figures, le point le plus loin (le plus grand cercle de Delaunay vide qui respecte
   les critères) et l'établissement le plus isolé. Peu de mots : le dessin explique. Données : /api/villes/{code}/voronoi. */
export default function Vitrine() {
  const [filtre, setFiltre] = useState(FILTRES[0]);
  const [d, setD] = useState(null);
  const [charge, setCharge] = useState(true);
  const [erreur, setErreur] = useState("");
  const [survol, setSurvol] = useState(null);
  const [fixe, setFixe] = useState(null);
  const [couches, setCouches] = useState({ delaunay: false, cercles: false });
  const [ouverture, setOuverture] = useState(false);
  const reduire = useReducedMotion();

  useEffect(() => {
    let actif = true;
    setCharge(true);
    setErreur("");
    lireJson(adresse(filtre)).then((r) => {
      if (!actif) return;
      setD(r);
      setSurvol(null);
      setFixe(null);
    }).catch((e) => actif && setErreur(`Calcul impossible : ${e.message}`))
      .finally(() => actif && setCharge(false));
    return () => { actif = false; };
  }, [filtre]);

  // Le survol suit la souris ; un clic (ou un toucher) garde la zone affichée.
  function surSurvol(i, clic) {
    if (clic) setFixe((f) => (f === i ? null : i));
    else setSurvol(i);
  }
  async function tester() {
    if (!d?.plus_loin || ouverture) return;
    setOuverture(true);
    try {
      const projet = await creerProjet(VILLE.code, `Recherche ${VILLE.nom}`);
      location.href = `app.html?projet=${projet.id}&vue=carte#point=${d.plus_loin.lat},${d.plus_loin.lon},`;
    } catch (e) {
      setOuverture(false);
      setErreur(`Ouverture impossible : ${e.message}`);
    }
  }

  const montre = survol ?? fixe;
  const site = d && montre != null ? d.sites[montre] : null;
  const loin = d?.plus_loin, isole = d?.plus_isole;
  const vueLoin = loin && carreAutour([loin, ...d.ecartes]);
  const vueIsole = isole && (() => {
    const a = d.sites[isole.i], b = d.sites[isole.voisin];
    return carreAutour([{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: Math.max(isole.distance, 500) }], 1.5);
  })();

  return (
    <section className="vitrine" id="voronoi" aria-labelledby="vitrine-titre" tabIndex={-1}>
      <div className="vitrine-haut">
        <div className="vitrine-cote">
          <Revele className="vitrine-tete">
            <p className="surtitre">Voronoï</p>
            <h2 id="vitrine-titre">Chaque zone a son restaurant le plus proche</h2>
            <p>Survolez la carte.</p>
          </Revele>
          <div className="segmente" role="radiogroup" aria-label="Établissements">
            {FILTRES.map((f) => (
              <button key={f.cle} type="button" role="radio" aria-checked={filtre.cle === f.cle} onClick={() => setFiltre(f)}>{f.libelle}</button>
            ))}
          </div>
          <div className="bascules">
            {[["delaunay", "Delaunay"], ["cercles", "Cercles"]].map(([cle, libelle]) => (
              <button key={cle} type="button" className="bascule" aria-pressed={couches[cle]}
                onClick={() => setCouches((c) => ({ ...c, [cle]: !c[cle] }))}>
                <span className="bascule-temoin" aria-hidden="true" />{libelle}
              </button>
            ))}
          </div>
          <div className="vitrine-fiche">
            {site ? (
              <>
                <strong>{nomDe(site)}</strong>
                <span>{nombre.format(site.clientele)} habitants · {site.voisins.length} voisins</span>
              </>
            ) : <span className="fiche-vide">{erreur || `${d ? d.sites.length : "…"} établissements, une zone chacun`}</span>}
          </div>
        </div>

        <figure className={`vitrine-carte${charge ? " charge" : ""}`}>
          {d ? (
            <Dessin d={d} vue={carre(d.vue)} survol={montre} surSurvol={surSurvol} delaunay={couches.delaunay} cercles={couches.cercles}
              etiquette={`Diagramme de Voronoï de ${d.sites.length} établissements de ${VILLE.nom}`}>
              {loin && (
                <g className="carte-loin">
                  <circle className="cercle-vide" cx={loin.x} cy={loin.y} r={loin.r} />
                  <path className="point-loin" d={`M${loin.x} ${loin.y}h0`} />
                </g>
              )}
            </Dessin>
          ) : <div className="dessin-attente" />}
        </figure>
      </div>

      {d && (
        <div className="vitrine-figures">
          {loin && (
            <Revele className="vitrine-figure" as="figure">
              <div className="figure-dessin">
                <Dessin d={d} vue={vueLoin} pleines={false} etiquette="Le plus grand cercle de Delaunay vide qui respecte les critères">
                  {d.ecartes.map((e, k) => <circle key={k} className="cercle-ecarte" cx={e.x} cy={e.y} r={e.r} />)}
                  <path className="triangle-vide" d={anneau(loin.sommets.map((i) => [d.sites[i].x, d.sites[i].y]))} />
                  <circle className="cercle-marche" cx={loin.x} cy={loin.y} r={d.criteres.rayon} />
                  <motion.circle key={`${filtre.cle}-loin`} className="cercle-vide" cx={loin.x} cy={loin.y}
                    initial={{ r: reduire ? loin.r : 0 }} whileInView={{ r: loin.r }} viewport={{ once: true, amount: 0.5 }}
                    transition={{ duration: 1.4, ease: SORTIE, delay: 0.2 }} />
                  <path className="point-loin" d={`M${loin.x} ${loin.y}h0`} />
                  <path className="sommets" d={enPoints(d.sites, loin.sommets)} />
                </Dessin>
                {d.ecartes.length > 0 && (
                  <span className="figure-etiquette" style={place(vueLoin, d.ecartes[0].x, d.ecartes[0].y - d.ecartes[0].r)}>Écarté</span>
                )}
              </div>
              <figcaption>
                <h3>Le point le plus loin</h3>
                <p className="chiffre"><strong>{exact(loin.r)}</strong> {filtre.mot} le plus proche</p>
                <ul className="criteres">
                  <li><Check weight="bold" aria-hidden="true" />Dans {VILLE.nom}</li>
                  <li><Check weight="bold" aria-hidden="true" />{nombre.format(loin.habitants)} habitants à 5 min</li>
                  <li><Check weight="bold" aria-hidden="true" />Cercle vide</li>
                </ul>
                <button type="button" className="lien-action" onClick={tester} disabled={ouverture}>
                  {ouverture ? "Ouverture…" : "Tester ce point"}<ArrowRight aria-hidden="true" />
                </button>
              </figcaption>
            </Revele>
          )}
          {isole && (
            <Revele className="vitrine-figure" as="figure" rang={1}>
              <div className="figure-dessin">
                <Dessin d={d} vue={vueIsole} pleines={false} etiquette="L'établissement le plus isolé et son plus proche voisin">
                  <path className="cellule-isolee" d={anneau(d.cellules[isole.i])} />
                  <path className="lien-voisin" d={`M${d.sites[isole.i].x} ${d.sites[isole.i].y}L${d.sites[isole.voisin].x} ${d.sites[isole.voisin].y}`} />
                  <path className="sommets" d={enPoints(d.sites, [isole.i, isole.voisin])} />
                </Dessin>
                <span className="figure-etiquette accent" style={place(vueIsole, d.sites[isole.i].x, d.sites[isole.i].y - 40)}>{nomDe(d.sites[isole.i])}</span>
                <span className="figure-etiquette" style={place(vueIsole, d.sites[isole.voisin].x, d.sites[isole.voisin].y - 40)}>{nomDe(d.sites[isole.voisin])}</span>
              </div>
              <figcaption>
                <h3>Le plus isolé</h3>
                <p className="chiffre"><strong>{exact(isole.distance)}</strong> de son voisin le plus proche</p>
              </figcaption>
            </Revele>
          )}
        </div>
      )}
    </section>
  );
}
