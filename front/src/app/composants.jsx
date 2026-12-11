import { useEffect } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { ArrowsOut, ArrowsOutSimple, BookmarkSimple, CaretDown, CaretUp, CheckCircle, Circle, CircleNotch, Crosshair, CursorClick, DownloadSimple, Eraser, ForkKnife, HouseLine, Link, MagnifyingGlass, MapPinPlus, MinusCircle, PersonSimpleWalk, Polygon, SidebarSimple, SquaresFour, Stack, Storefront, Target, Trash, Warning, WarningCircle, X } from "@phosphor-icons/react";
import { metres, nombre, sur10, verdict } from "../lib/format.js";
import { SORTIE } from "../lib/mouvement.js";
import { ressort } from "./mouvement.js";
import { baseProjet, criteres, critereConcurrence, histoireLocal, libelleLocal, lienAnnonces, modeProjet, MOTS, pourcent, zoneConcurrence } from "./logique.js";
import { lieuDe, typeResto } from "./selecteurs.js";

const ICONES = { ArrowsOut, ArrowsOutSimple, BookmarkSimple, CaretDown, CaretUp, CheckCircle, Circle, CircleNotch, Crosshair, CursorClick, DownloadSimple, Eraser, ForkKnife, HouseLine, Link, MagnifyingGlass, MapPinPlus, MinusCircle, PersonSimpleWalk, Polygon, SidebarSimple, SquaresFour, Stack, Storefront, Target, Trash, Warning, WarningCircle, X };
export function Icone({ nom, ...props }) { const I = ICONES[nom] || Circle; return <I aria-hidden="true" {...props} />; }
export { ressort, vif } from "./mouvement.js";
export function Entree({ as = "div", i = 0, children, ...props }) {
  const reduit = useReducedMotion(), Element = motion[as];
  return <Element {...props} initial={reduit ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduit ? 0 : -8 }} transition={{ duration: 0.2, ease: SORTIE, delay: reduit ? 0 : Math.min(i * 0.035, 0.175) }}>{children}</Element>;
}
export function Message({ erreur, titre, children, action }) {
  return <div className={`message${erreur ? " erreur" : ""}`} role={erreur ? "alert" : undefined}><strong>{titre}</strong>{children}{action && <><br /><button type="button" className="bouton" onClick={action}>Réessayer</button></>}</div>;
}
export function Vide({ icone, titre, children }) { return <div className="vide"><Icone nom={icone} /><strong>{titre}</strong>{children}</div>; }
export function Squelettes({ n = 5 }) { return Array.from({ length: n }, (_, i) => <li key={i} className="squelette" aria-hidden="true" />); }
export function Zone({ travail }) {
  const s = travail.etat, rayon = zoneConcurrence(s.projet, s.opportunites);
  return <label className="critere-zone"><span>Zone des concurrents</span><input type="range" min="200" max="2000" step="100" value={rayon} aria-valuetext={metres(rayon)} data-zone onChange={(e) => travail.changerZone(Number(e.target.value))} /><output>{metres(rayon)}</output></label>;
}
export function Points({ ev, travail, reference, concurrents, avecZone = false }) {
  const s = travail.etat, lignes = criteres(ev, s.projet.concept, critereConcurrence(ev, concurrents, zoneConcurrence(s.projet, s.opportunites), reference));
  return <ul className="criteres">{lignes.map((c, i) => <Entree as="li" i={i} key={c.cle || c.titre} className={`critere${ev.raisons ? " critere-raison" : ""}`} data-cle={c.cle || ""} data-genre={c.genre} style={{ "--i": i, ...(c.barre == null ? {} : { "--n": `${Math.max(3, Math.min(100, c.barre))}%` }) }}>
    <Icone nom={c.icone} /><span className="critere-titre">{ev.raisons && <span className="visuellement-cache">{c.genre === "plus" ? "Atout : " : c.genre === "moins" ? "Point faible : " : ""}</span>}{c.titre}</span><span className="critere-valeur">{c.valeur}</span>
    {c.barre != null && <span className="critere-barre" aria-hidden="true"><span /></span>}<span className="critere-texte">{c.texte}</span>
    {c.cle === "concurrence" && avecZone && <Zone travail={travail} />}
  </Entree>)}</ul>;
}
export function Note({ ev, travail }) {
  const s = travail.etat, p = Math.min(99, ev.percentile), reduit = useReducedMotion(), valeur = useMotionValue(reduit ? p : 0);
  const chiffre = useTransform(valeur, (x) => sur10(x)), offset = useTransform(valeur, (x) => 2 * Math.PI * 26 * (1 - x / 100));
  useEffect(() => {
    if (reduit) { valeur.set(p); return; }
    const animation = animate(valeur, p, { duration: 0.48, ease: SORTIE });
    return () => animation.stop();
  }, [p, reduit, valeur]);
  return <><div className="note" data-niveau={verdict(ev.percentile).niveau} data-pourcent={p}>
    <span className="anneau" aria-label={`Note : ${sur10(ev.percentile)} sur 10`}><svg viewBox="0 0 60 60" aria-hidden="true"><circle className="anneau-fond" cx="30" cy="30" r="26" /><motion.circle className="anneau-valeur" cx="30" cy="30" r="26" strokeDasharray={2 * Math.PI * 26} style={{ strokeDashoffset: offset }} /></svg><motion.span className="anneau-chiffre" aria-hidden="true">{chiffre}</motion.span><small aria-hidden="true">/10</small></span>
    <span className="note-texte"><strong>{MOTS[verdict(ev.percentile).niveau]}</strong>meilleur que {pourcent(ev.percentile)} des emplacements de {s.ville.nom}</span>
  </div><p className="note-base">{modeProjet(s.projet) ? baseProjet(s.opportunites?.profil) : s.projet.concept === "quartier" ? "Pour un restaurant de quartier, la note compte surtout les habitants qui vous auraient comme restaurant le plus proche." : "Pour un lieu de passage, la note compte surtout l'animation de la rue. Les restaurants voisins en font souvent partie."}</p></>;
}
export function LocalInfo({ local, info, ici = false }) {
  return <p className="local-info"><Icone nom="Storefront" /><span><strong>Local probablement libre{ici ? " ici" : ""}</strong>{local ? `${libelleLocal(local)}. ${histoireLocal(local)}` : info} À vérifier sur place.</span></p>;
}
export function DetailsEvaluation({ ev, travail }) {
  const projet = Boolean(ev.raisons), rayon = travail.etat.opportunites?.profil?.rayon ?? 500, entier = (x) => x == null || !Number.isFinite(x) ? "non calculé" : nombre.format(Math.round(x));
  const lignes = projet ? [["Clients potentiels (modèle de Huff)", ev.demande == null ? "non calculé" : `≈ ${entier(ev.demande)}`], ["Habitants pour qui vous seriez le plus proche (Voronoï)", entier(ev.voronoi)], [`Habitants à moins de ${metres(rayon)}`, entier(ev.habitants_zone)], [`Concurrents directs à moins de ${metres(rayon)}`, entier(ev.concurrents_zone ?? 0)]]
    : [["Note « restaurant de passage »", `${sur10(ev.percentile_passage)}/10`], ["Note « restaurant de quartier »", `${sur10(ev.percentile_quartier)}/10`], ["Écoles à moins de 300 m", nombre.format(ev.activite?.etude ?? 0)], ["Bureaux à moins de 300 m", nombre.format(ev.activite?.bureau ?? 0)]];
  const proches = (projet ? ev.noms_proches || [] : ev.concurrents_touches || []).slice(0, 3);
  return <details className="details-eval"><summary>Voir le détail</summary><dl className="eval-chiffres">{lignes.map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl>
    {!!proches.length && <><h3>{projet ? "Concurrents les plus proches" : "Restaurants qui perdraient des clients"}</h3><ul className="touches">{proches.map((c, i) => {
      const nom = (Array.isArray(c) ? c[0] : c.nom) || "Sans nom", d = Array.isArray(c) ? c[1] : c.distance ?? c.d;
      return <li key={i}><span translate="no">{nom}</span><span>{projet ? d == null ? "" : metres(d) : `${nombre.format(c.population_perdue)} hab.`}</span></li>;
    })}</ul></>}
  </details>;
}
/* Voronoï pour l'adresse notée d'un projet, en deux lignes : le concurrent qui la sert aujourd'hui (sa zone est
   cerclée d'encre sur la carte), puis la zone qu'elle prendrait et ses voisins de Delaunay (reliés en griotte). */
export function VoronoiAdresse({ ev, travail }) {
  const o = travail.etat.opportunites, actuel = o?.concurrents?.[ev.plus_proche_i];
  const nom = actuel && (actuel.nom && actuel.nom !== "Sans nom" ? actuel.nom : `${o.profil?.libelle || "Concurrent"} sans nom`);
  return <div className="eval-voronoi"><Icone nom="Polygon" /><p>
    {actuel && <span>Aujourd'hui dans la zone de <b translate="no">{nom}</b>{ev.plus_proche != null && ` (${metres(ev.plus_proche)})`}</span>}
    <span>Votre zone : <b>{nombre.format(Math.round(ev.voronoi ?? 0))} habitants</b> · {ev.voronoi_voisins.length} voisin{ev.voronoi_voisins.length > 1 ? "s" : ""} de Delaunay</span>
  </p></div>;
}
export function Resultat({ travail, ev, voisins, reference, concurrents, couleur }) {
  const s = travail.etat, f = s.focus, reduit = useReducedMotion();
  if (!f && !ev) return null;
  return <motion.div layout className={`eval${f ? " eval-focus" : ""}`} initial={reduit ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={ressort}>
    {f ? <>
      <p className="eval-titre">{f.nom}</p><p className="focus-type">{f.type}</p>{f.info && <LocalInfo info={f.info} />}
      <Entree as="p" className="focus-compte" data-focus-compte>{voisins.length ? <><strong>{nombre.format(voisins.length)}</strong> {f.genre === "epicerie" ? voisins.length > 1 ? "autres épiceries" : "autre épicerie" : voisins.length > 1 ? "concurrents" : "concurrent"} à moins de {metres(zoneConcurrence(s.projet, s.opportunites))}</> : `Aucun${f.genre === "epicerie" ? "e autre épicerie" : " concurrent"} à moins de ${metres(zoneConcurrence(s.projet, s.opportunites))}`}</Entree>
      <Zone travail={travail} /><ol className="voisins" data-focus-liste>{voisins.slice(0, 6).map((x, i) => <Entree as="li" key={`${x.genre}-${x.c.lat}-${x.c.lon}-${i}`} i={i}><button type="button" className="voisin" data-i={i} onClick={() => { travail.maj({ focus: lieuDe(x.c, x.genre, s.opportunites?.profil), selection: null }); travail.carte.current?.centrer(x.c.lat, x.c.lon); }}><span className="voisin-point" style={{ background: x.genre === "epicerie" ? couleur.epicerie : couleur[x.c.amenity] || couleur.restaurant }} /><span className="voisin-nom">{x.c.nom || "Sans nom"}<small>{x.genre === "epicerie" ? "Épicerie" : x.genre === "rival" ? s.opportunites?.profil?.libelle || "Concurrent" : typeResto(x.c)}</small></span><span className="voisin-distance">{metres(x.d)}</span></button></Entree>)}{voisins.length > 6 && <li className="voisins-plus">et {nombre.format(voisins.length - 6)} autres, entourés sur la carte</li>}</ol>
      <div className="eval-actions"><button type="button" className="bouton" data-action="noter" onClick={() => { if (f.genre === "local") travail.inspecterLocal(f.donnee); else travail.inspecter(f.lat, f.lon); }}><Icone nom="Target" />{f.genre === "local" ? "Noter ce local" : "Noter cet emplacement"}</button><button type="button" className="bouton-lien" data-action="tout" onClick={travail.fermerResultat}><Icone nom="ArrowsOutSimple" />Tout réafficher</button></div>
    </> : ev.erreur ? <p className="eval-erreur" role="alert">{ev.erreur}</p> : ev.percentile == null ? <p className="eval-chargement">Calcul en cours…</p> : <>
      <p className="eval-titre">{ev.libelle || "Recherche de l'adresse…"}</p>{ev.info && <LocalInfo info={ev.info} />}<Note ev={ev} travail={travail} />{ev.voronoi_voisins && <VoronoiAdresse ev={ev} travail={travail} />}<Points ev={ev} travail={travail} reference={reference} concurrents={concurrents} avecZone />
      {!ev.dans_commune && <p className="aide">En dehors de la commune : comparé quand même à {s.ville.nom}.</p>}
      <div className="eval-actions"><button type="button" className="bouton" data-action="garder" onClick={travail.garderApercu}><Icone nom="BookmarkSimple" />Garder cette adresse</button><a className="bouton-discret" data-action="annonces" target="_blank" rel="noopener" href={lienAnnonces(ev, s.ville.nom)}><Icone nom="MagnifyingGlass" />Chercher des locaux à louer ici</a>{!modeProjet(s.projet) && <button type="button" className="bouton-lien" data-action="reseau" onClick={() => travail.ajouterAuReseau(ev)}>C'est déjà un de mes restaurants</button>}</div>
    </>}
  </motion.div>;
}
