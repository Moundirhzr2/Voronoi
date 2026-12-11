import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import Compris from "../lib/Compris.jsx";
import { LIBELLES_TYPES, metres, nomCuisine, nombre, pucesProjet, sur10, verdict } from "../lib/format.js";
import { SORTIE } from "../lib/mouvement.js";
import { TEINTES_VORONOI } from "../lib/carte.js";
import { comptesReference, modeProjet, ONGLETS, trierEssais, zoneConcurrence } from "./logique.js";
import { comparables, evaluationSelection, voisinsDe } from "./selecteurs.js";
import useTravail from "./useTravail.js";
import useCarte from "./useCarte.jsx";
import Recherche from "./Recherche.jsx";
import { Adresses, Locaux, Reseau, Suggestions } from "./Listes.jsx";
import { Entree, Icone, Message, ressort, Resultat, vif } from "./composants.jsx";

function Projet({ travail }) {
  const s = travail.etat, p = s.projet, projet = modeProjet(p), profil = s.opportunites?.profil;
  return <Entree as="section" i={2} className={`projet-carte${projet ? "" : " vide"}`} id="projet-carte" aria-labelledby="projet-carte-titre">
    <div className="projet-carte-tete"><h2 id="projet-carte-titre">Votre projet</h2><button type="button" className="bouton-lien" id="projet-modifier" disabled={!p} aria-expanded={s.editeur} aria-controls="projet-editeur" onClick={() => travail.ouvrirEditeur(!s.editeur)}>{projet ? "Modifier" : "Décrire mon projet"}</button></div>
    <p className="projet-description" id="projet-description">{p?.description || (projet ? "" : "Décrivez ce que vous voulez ouvrir : boulangerie, coiffeur, restaurant japonais… Terroir vous montre où l'installer.")}</p>
    <ul className="projet-puces" id="projet-puces" aria-label="Ce que Terroir a compris">{(projet ? pucesProjet(p, profil?.libelle || travail.libelleActivite(p.activite)) : []).map((t) => <li key={t}>{t}</li>)}</ul><p className="projet-avertissement" id="projet-avertissement" hidden={!profil?.avertissement}>{profil?.avertissement || ""}</p>
    <form className="projet-editeur" id="projet-editeur" hidden={!s.editeur} onSubmit={(e) => { e.preventDefault(); travail.validerDescription(); }}>
      <label htmlFor="projet-texte">Décrivez ce que vous voulez ouvrir</label><textarea id="projet-texte" name="description" rows="3" maxLength="500" spellCheck placeholder="Une boulangerie artisanale près des écoles…" value={s.texte} onChange={(e) => travail.saisirDescription(e.target.value)} disabled={!p || s.analyseEnCours} />
      {s.analyseErreur ? <p className="compris" id="projet-comprehension" aria-live="polite">{s.analyseErreur}</p> : <Compris id="projet-comprehension" resultat={s.compris} onChoisir={(r) => travail.appliquerAnalyse(s.texte.trim(), { activite: r.cle, libelle: r.libelle })} />}
      <div className="projet-editeur-actions"><button type="submit" className="bouton" id="projet-valider" disabled={!p || s.analyseEnCours}>Trouver où ouvrir</button><button type="button" className="bouton-lien" id="projet-annuler" disabled={s.analyseEnCours} onClick={() => travail.ouvrirEditeur(false)}>Annuler</button></div>
    </form>
  </Entree>;
}
function Reglages({ travail }) {
  const s = travail.etat, p = s.projet, v = s.ville, entrees = Object.entries(v?.types?.amenities || {}), total = entrees.reduce((n, [, k]) => n + k, 0);
  const quoi = s.types.size ? [...s.types].map((t) => LIBELLES_TYPES[t] || t).join(", ") : "Toute la restauration", n = comparables(s).length;
  return <details className="concurrence" id="concurrence" hidden={modeProjet(p)}><summary><span className="concurrence-titre">Réglages</span><span className="concurrence-resume" id="concurrence-resume">{p && `${quoi}${p.cuisine ? `, cuisine ${nomCuisine(p.cuisine)}` : ""} · ${nombre.format(n)} établissements · ${metres(p.rayon)}`}</span></summary><div className="concurrence-corps">
    <fieldset className="champ"><legend>Type d'établissement</legend><div className="puces" id="types" role="group">{[["", "Tous", total], ...entrees.map(([k, n]) => [k, LIBELLES_TYPES[k] || k, n])].map(([k, l, n]) => <button type="button" key={k} className="puce" data-type={k} disabled={!p} aria-pressed={k ? s.types.has(k) : !s.types.size} onClick={() => {
      const types = new Set(s.types); if (!k) types.clear(); else if (types.has(k)) types.delete(k); else types.add(k); travail.apresReglage({}, types);
    }}>{l}<span className="compte">{nombre.format(n)}</span></button>)}</div></fieldset>
    <div className="champ"><label htmlFor="cuisine">Cuisine</label><div className="saisie"><Icone nom="ForkKnife" /><select id="cuisine" name="cuisine" value={p?.cuisine || ""} disabled={!p} onChange={(e) => travail.apresReglage({ cuisine: e.target.value })}><option value="">Toutes les cuisines</option>{Object.entries(v?.types?.cuisines || {}).map(([k, n]) => <option key={k} value={k}>{nomCuisine(k)} ({nombre.format(n)})</option>)}</select></div></div>
    {[['rayon', 'Vos clients viennent de', 'au plus', 300, 3000, p?.rayon ?? 1000], ['rayon-concurrence', 'Concurrents comptés à moins de', '', 200, 2000, zoneConcurrence(p, s.opportunites)], ['ecart', 'Écart entre deux suggestions', '', 0, 2000, p?.ecart ?? 800]].map(([id, debut, fin, min, max, valeur]) => <div className="curseur" key={id}><label htmlFor={id}>{debut} <output htmlFor={id} id={`${id}-val`}>{metres(valeur)}</output>{fin && ` ${fin}`}</label><input id={id} name={id.replaceAll('-', '_')} type="range" min={min} max={max} step="100" value={valeur} disabled={!p} aria-valuetext={metres(valeur)} onChange={(e) => id === "rayon-concurrence" ? travail.changerZone(Number(e.target.value)) : travail.apresReglage({ [id]: Number(e.target.value) }, null, id === "ecart")} /></div>)}
  </div></details>;
}
const VUES = { adresses: Adresses, locaux: Locaux, suggestions: Suggestions, reseau: Reseau };
function VueAnimee({ nom, actif, children }) {
  const [sortieFinie, setSortieFinie] = useState(!actif), reduit = useReducedMotion(), ouverte = useRef(actif); ouverte.current = actif;
  useEffect(() => { if (actif) setSortieFinie(false); }, [actif]);
  // Le panneau sortant reste visible pendant le fondu, mais quitte aussitôt l'ordre de lecture et le focus.
  return <section className="vue" id={`vue-${nom}`} role="tabpanel" aria-labelledby={`onglet-${nom}`} tabIndex={actif ? 0 : -1} hidden={!actif && sortieFinie} aria-hidden={!actif} inert={!actif}>
    <AnimatePresence initial={false} mode="popLayout" onExitComplete={() => { if (!ouverte.current) setSortieFinie(true); }}>{actif && <motion.div className="vue-contenu" key={nom} initial={reduit ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduit ? 0 : -8 }} transition={{ duration: 0.18, ease: SORTIE }}>{children}</motion.div>}</AnimatePresence>
  </section>;
}
function Onglets({ travail, reference, concurrents }) {
  const s = travail.etat, projet = modeProjet(s.projet), libelles = { adresses: "Mes adresses", locaux: "Locaux libres", suggestions: projet ? "Où ouvrir" : "Meilleurs coins", reseau: "Mes restaurants" }, comptes = { adresses: s.projet?.adresses.length || 0, locaux: s.ville?.locaux?.length || 0, reseau: s.projet?.reseau.length || 0 };
  return <><Entree i={4} className="onglets" id="onglets" role="tablist" aria-label="Vues de la recherche" onKeyDown={(e) => {
    const noms = ONGLETS.filter((o) => !projet || o !== "reseau"), i = noms.indexOf(s.onglet), pas = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (pas || e.key === "Home" || e.key === "End") { e.preventDefault(); travail.montrerOnglet(e.key === "Home" ? noms[0] : e.key === "End" ? noms.at(-1) : noms[(i + pas + noms.length) % noms.length], true); }
  }}>
    {ONGLETS.map((nom) => <button type="button" role="tab" key={nom} id={`onglet-${nom}`} aria-controls={`vue-${nom}`} aria-selected={s.onglet === nom} tabIndex={s.onglet === nom ? 0 : -1} hidden={projet && nom === "reseau"} onClick={() => travail.montrerOnglet(nom)}>
      {libelles[nom]}{nom !== "suggestions" && <span className="compteur" id={`compte-${nom}`}>{comptes[nom]}</span>}
      {s.onglet === nom && <motion.span className="onglets-trait" id="onglets-trait" aria-hidden="true" layoutId="onglets-trait" style={{ left: 6, right: 6, width: "auto" }} transition={vif} />}
    </button>)}
  </Entree>
    <div className="vues-animees">{ONGLETS.map((nom) => {
      const Vue = VUES[nom];
      return <VueAnimee key={nom} nom={nom} actif={s.onglet === nom}><Vue travail={travail} reference={reference} concurrents={concurrents} /></VueAnimee>;
    })}</div>
  </>;
}
function Chargement({ travail }) {
  const s = travail.etat, c = s.chargement, icones = { attente: "Circle", en_cours: "CircleNotch", fait: "CheckCircle", erreur: "WarningCircle" }, lus = { attente: "en attente", en_cours: "en cours", fait: "terminé", erreur: "en erreur" };
  return <div className={`chargement${c?.erreur ? " erreur" : ""}`} id="chargement" hidden={!c}><strong id="chargement-titre">{c?.titre}</strong><span id="chargement-texte">{c?.texte}</span><span className="chargement-barre" aria-hidden="true"><span /></span><ol className="chargement-etapes" id="chargement-etapes" hidden={!s.etapes.length}>{s.etapes.map((e, i) => <li key={i} data-etat={e.etat}><Icone nom={icones[e.etat]} />{e.libelle}<span className="visuellement-cache"> : {lus[e.etat] || ""}</span></li>)}</ol><span className="chargement-duree" id="chargement-duree" aria-hidden="true">{s.ecoule}</span><p className="visuellement-cache" id="chargement-annonce" role="status" aria-live="polite">{s.annonce}</p><a className="bouton" href="/" id="chargement-retour" hidden={!c?.erreur}>Revenir à l'accueil</a></div>;
}
function Comparateur({ travail, carte }) {
  const s = travail.etat, essais = trierEssais(s.essais), meilleur = essais.find((e) => e.percentile != null), reduit = useReducedMotion();
  return <AnimatePresence>{!!essais.length && <motion.section layout className={`comparateur${s.comparateur ? " ouvert" : ""}`} id="comparateur" aria-label="Points testés" initial={reduit ? false : { opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: reduit ? 0 : 8 }} transition={ressort}>
    <button type="button" className="comparateur-resume" id="comparateur-resume" aria-expanded={s.comparateur} aria-controls="comparateur-corps" onClick={() => travail.maj({ comparateur: !s.comparateur })}><span className="comparateur-note" id="comparateur-note" data-niveau={meilleur ? verdict(meilleur.percentile).niveau : ""}>{meilleur ? sur10(meilleur.percentile) : "…"}</span><span className="comparateur-texte" id="comparateur-texte">{essais.length === 1 ? "1 point testé" : `${essais.length} points testés · meilleure note`}</span><Icone nom="CaretUp" className="comparateur-chevron" /></button>
    <AnimatePresence initial={false}>{s.comparateur && <motion.div className="comparateur-corps" id="comparateur-corps" initial={reduit ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduit ? 0 : 8 }} transition={vif}>
      <p className="comparateur-titre">Classés de la meilleure note à la moins bonne</p><ol className="comparateur-liste" id="comparateur-liste">{essais.map((e, i) => <Entree as="li" layout="position" key={e.id} i={i} data-i={s.essais.findIndex((x) => x.id === e.id)} aria-current={String(s.selection?.genre === "point" && s.selection.cle === e.id)} onPointerEnter={() => carte.survolerEssai(e.id, true)} onPointerLeave={() => carte.survolerEssai(e.id, false)}>
        <button type="button" className="comparateur-ligne" onClick={() => { travail.carte.current?.centrer(e.lat, e.lon); travail.selectionner("point", e.id); }}><span className="comparateur-rang">{e.percentile != null ? i + 1 : ""}</span><span className="comparateur-pastille" data-niveau={e.percentile != null ? verdict(e.percentile).niveau : ""}>{e.percentile != null ? sur10(e.percentile) : "…"}</span><span className="comparateur-lieu">{e.libelle || "Recherche de l'adresse…"}</span></button><button type="button" className="bouton-icone" data-action="retirer" aria-label={`Retirer ${e.libelle || "ce point"}`} onClick={() => travail.retirerEssais([e.id])}><Icone nom="X" /></button>
      </Entree>)}</ol><button type="button" className="bouton-lien" id="effacer-essais" onClick={() => travail.retirerEssais(s.essais.map((e) => e.id))}><Icone nom="Eraser" />Tout effacer</button>
    </motion.div>}</AnimatePresence>
  </motion.section>}</AnimatePresence>;
}
function Legende({ travail, couleur }) {
  const s = travail.etat, projet = modeProjet(s.projet), reduit = useReducedMotion();
  return <Entree className="legende" i={2} layout><button type="button" className="legende-tete" id="legende-tete" aria-expanded={s.legende} aria-controls="legende-corps" onClick={() => travail.maj({ legende: !s.legende })}><Icone nom="Stack" /><span>Sur la carte</span><Icone nom="CaretDown" className="legende-chevron" /></button>
    <AnimatePresence initial={false}>{s.legende && <motion.div className="legende-corps" id="legende-corps" initial={reduit ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduit ? 0 : -6 }} transition={vif}>
      <fieldset className="legende-fond" id="fond-carte"><legend>Colorer la ville</legend><div className="segment-fond">{(projet ? [["voronoi", "Voronoï"], ["notes", "Notes"], ["habitants", "Habitants"], ["aucun", "Rien"]] : [["aucun", "Rien"], ["notes", "Notes"], ["habitants", "Habitants"]]).map(([valeur, libelle]) => <label key={valeur}><input type="radio" name="fond" value={valeur} checked={s.fond === valeur} onChange={() => travail.changerFond(valeur)} /><span>{libelle}</span></label>)}</div><div className="legende-echelle" id="legende-voronoi" hidden={!projet || s.fond !== "voronoi"}><div className="legende-teintes" aria-hidden="true">{TEINTES_VORONOI.map((t) => <span key={t} style={{ background: t }} />)}</div><div className="legende-bornes"><span>Une zone par concurrent</span></div></div><div className={`legende-echelle${s.notesEnCours ? " en-cours" : ""}`} id="legende-notes" hidden={s.fond !== "notes"}><div className="legende-degrade" /><div className="legende-bornes"><span>0</span><span id="legende-notes-titre">{projet ? "Note d'opportunité" : s.projet?.concept === "quartier" ? "Note de quartier" : "Note de passage"}</span><span>10</span></div></div><div className="legende-echelle" id="legende-habitants" hidden={s.fond !== "habitants"}><div className="legende-rampe">{Array.from({ length: 5 }, (_, i) => <span key={i} />)}</div><div className="legende-bornes"><span>peu</span><span>habitants</span><span id="legende-max">{nombre.format((s.ville?.carreaux.features || []).reduce((max, f) => Math.max(max, f.properties.habitants), 0))}</span></div></div></fieldset>
      <fieldset className="legende-filtres" id="filtres-carte"><legend className="visuellement-cache">Afficher sur la carte</legend>{[["rivaux", s.opportunites?.profil ? `${s.opportunites.profil.libelle} (concurrents)` : "Concurrents", "sym-rival"], ["restaurant", "Restaurants"], ["fast_food", "Restauration rapide"], ["cafe", "Cafés"], ["epicerie", "Épiceries"], ["locaux", "Locaux libres", "sym-local"], ["delaunay", "Triangulation de Delaunay", "sym-delaunay"], ["loin", "Le point le plus loin", "sym-loin"]].map(([valeur, libelle, sym]) => <label key={valeur} id={valeur === "rivaux" ? "filtre-rivaux" : undefined} className={valeur === "rivaux" ? "filtre-rivaux" : ["restaurant", "fast_food", "cafe", "epicerie"].includes(valeur) ? "filtre-resto" : undefined} hidden={["rivaux", "delaunay", "loin"].includes(valeur) ? !projet : valeur !== "locaux" && projet}><input type="checkbox" value={valeur} checked={s.coches.has(valeur)} onChange={() => { const coches = new Set(s.coches); if (coches.has(valeur)) coches.delete(valeur); else coches.add(valeur); travail.maj({ coches }); }} /><span className={`sym${sym ? ` ${sym}` : ""}`} style={sym ? undefined : { background: couleur[valeur] }} />{valeur === "rivaux" ? <span id="libelle-rivaux">{libelle}</span> : libelle}</label>)}</fieldset>
      <ul className="legende-symboles"><li><span className="sym sym-essai">7,5</span>Points testés</li><li><span className="sym sym-adresse" />Vos adresses</li><li><span className="sym sym-suggestion">1</span>Meilleurs coins</li><li id="legende-reseau" hidden={projet}><span className="sym sym-reseau" />Vos restaurants</li><li id="legende-cellule" hidden={!projet}><span className="sym sym-cellule" />Votre zone (Voronoï)</li><li id="legende-liens" hidden={!projet}><span className="sym sym-lien" />Vos voisins de Delaunay</li><li id="legende-actuelle" hidden={!projet}><span className="sym sym-actuelle" />Zone du concurrent le plus proche</li><li><span className="sym sym-concurrence" />Zone des concurrents comptés</li></ul>
    </motion.div>}</AnimatePresence>
  </Entree>;
}

export default function App() {
  const travail = useTravail(), s = travail.etat, p = s.projet, conteneur = useRef(null), carte = useCarte(travail, conteneur), combo = useRef(null), dernier = useRef(travail), reduit = useReducedMotion(); dernier.current = travail;
  const concurrents = useMemo(() => comparables(s), [s.ville, s.opportunites, p?.activite, p?.cuisine, s.types]);
  const rayon = zoneConcurrence(p, s.opportunites), reference = useMemo(() => s.ville ? comptesReference(s.ville.carreaux, concurrents, rayon) : [], [s.ville, concurrents, rayon]);
  const voisins = useMemo(() => voisinsDe(s.focus, s, concurrents), [s.focus, concurrents, rayon, s.ville, p?.activite]);
  const ev = s.selection?.genre === "point" ? evaluationSelection(s) : null;
  const resultat = s.focus || ev ? <Resultat key={s.focus ? `lieu-${s.focus.genre}-${s.focus.lat}-${s.focus.lon}` : ev.id} travail={travail} ev={ev} voisins={voisins} reference={reference} concurrents={concurrents} couleur={carte.couleur} /> : null;
  useEffect(() => { travail.demarrer(); }, []);
  useEffect(() => {
    const touche = (e) => {
      if (e.target.closest?.('input:not([type="range"]), textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = dernier.current, s = t.courant.current;
      if (e.key === "/") { e.preventDefault(); document.getElementById("recherche-texte")?.focus(); }
      else if (e.key === "Escape") {
        if (s.comparateur) { t.maj({ comparateur: false }); document.getElementById("comparateur-resume")?.focus({ preventScroll: true }); }
        else if (s.focus || s.selection?.genre === "point") t.fermerResultat();
      }
    };
    addEventListener("keydown", touche); return () => removeEventListener("keydown", touche);
  }, []);
  function choisir(p) {
    if (!s.ville || !p) return;
    travail.maj({ recherche: p.libelle }); combo.current?.fermer(); document.getElementById("recherche-texte")?.blur(); travail.carte.current?.centrer(p.lat, p.lon); travail.inspecter(p.lat, p.lon, p.libelle);
  }
  const villeEtat = s.villeErreur ? `Les données de cette ville n'ont pas pu être chargées : ${s.villeErreur}` : s.ville ? `${s.ville.nom} · ${nombre.format(s.ville.residents_commune)} habitants · ${modeProjet(p) && s.opportunites ? `${nombre.format(s.opportunites.concurrents.length)} ${s.opportunites.concurrents.length > 1 ? "concurrents directs" : "concurrent direct"} (${s.opportunites.profil.libelle.toLowerCase()})` : `${nombre.format(s.ville.concurrents.length)} établissements de restauration`}` : p ? "Chargement des données de la ville…" : "Chargement…";
  return <LayoutGroup><a className="evitement" href="#onglets">Aller à la recherche</a><div className={`app app-react${s.plein ? " plein" : ""}`}>
    <aside className="panneau" id="panneau" aria-label="Ma recherche">{s.ouvertureErreur ? <Message erreur titre={`${s.ouvertureErreur.titre}.`}>{s.ouvertureErreur.texte}<br /><a className="bouton" href="/">Revenir à l'accueil</a></Message> : <>
      <Entree as="header" className="barre-projet"><a className="marque-nom" href="/" translate="no" aria-label="Terroir, accueil">Terroir</a><div className="barre-actions-projet"><span className="sauvegarde" id="sauvegarde" aria-live="polite">{s.sauvegarde}</span><button type="button" className="bouton-discret" id="partager" disabled={!p} onClick={travail.partager}><Icone nom="Link" />Copier le lien</button></div></Entree>
      <Entree className="titre-projet" i={1}><label className="visuellement-cache" htmlFor="nom-projet">Nom de la recherche</label><input id="nom-projet" name="nom" className="nom-projet" type="text" maxLength="120" spellCheck={false} autoComplete="off" value={s.nomSaisi} disabled={!p} onChange={(e) => { travail.maj({ nomSaisi: e.target.value }); travail.modifierProjet({ nom: e.target.value.trim() || "Projet sans nom" }); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /><p className={`aide${s.villeErreur ? " erreur" : ""}`} id="ville-etat" aria-live="polite">{villeEtat}</p></Entree>
      <section className="resultat-mobile" id="resultat-mobile" aria-live="polite" aria-label="Résultat" hidden={!carte.telephone || !resultat}>{carte.telephone && resultat}</section>
      <Projet travail={travail} /><Entree as="fieldset" i={3} className="concept" id="concept-champ" hidden={modeProjet(p)}><legend>Quel restaurant voulez-vous ouvrir ?</legend><div className="segments" id="concept">{[["passage", "Dans un lieu de passage", "Centre, gare, rues commerçantes"], ["quartier", "Pour un quartier", "Habitants, livraison, clients fidèles"]].map(([valeur, titre, texte]) => <label key={valeur}><input type="radio" name="concept" value={valeur} checked={(p?.concept || "passage") === valeur} disabled={!p} onChange={() => travail.apresReglage({ concept: valeur })} /><span><strong>{titre}</strong>{texte}</span></label>)}</div></Entree>
      <Onglets travail={travail} reference={reference} concurrents={concurrents} /><Reglages travail={travail} /><footer className="pied"><p>Distances à vol d'oiseau, habitants en logement ordinaire. Un score compare des emplacements ; ce n'est pas une prévision de chiffre d'affaires.</p><p>Données © contributeurs OpenStreetMap (ODbL), Insee Filosofi 2021, IGN Géoplateforme.</p></footer>
    </>}</aside>
    <main className="carte-zone"><div id="carte" ref={conteneur} role="region" aria-label="Carte : cliquez sur un point pour l'évaluer" /><Chargement travail={travail} />
      <Entree as="form" className="recherche" id="recherche" role="search" autoComplete="off" onSubmit={async (e) => { e.preventDefault(); const p = await combo.current?.choix(); if (p) choisir(p); }}>
        <Recherche ref={combo} valeur={s.recherche} onValeur={(recherche) => travail.maj({ recherche })} ville={s.ville} code={p?.ville} onChoisir={choisir} /><kbd className="raccourci" aria-hidden="true">/</kbd>
      </Entree>
      <Entree className="outils-haut" i={1}><a className="marque-pastille" href="/" translate="no" aria-label="Terroir, accueil">Terroir</a><button type="button" className="bascule-panneau" id="bascule-panneau" aria-controls="panneau" aria-expanded={!s.plein} onClick={() => travail.basculerPanneau()}><Icone nom={s.plein ? "SidebarSimple" : "ArrowsOut"} /><span>{s.plein ? "Ma recherche" : "Carte seule"}</span></button></Entree>
      <Comparateur travail={travail} carte={carte} /><button type="button" className="bascule-notes" id="bascule-notes" aria-pressed={s.fond === "notes"} onClick={() => travail.changerFond(s.fond === "notes" ? "aucun" : "notes")}><Icone nom="SquaresFour" /><span>Carte des notes</span><span className="mini-degrade" aria-hidden="true" /></button>
      <p className="astuce" id="astuce" hidden={!s.astuce}><Icone nom="CursorClick" /><span id="astuce-texte">{modeProjet(p) ? "Cliquez sur la carte pour noter un endroit, ou sur un concurrent pour voir ceux qui l'entourent." : "Cliquez sur la carte pour noter un endroit, ou sur un restaurant pour voir ses concurrents."}</span></p><Legende travail={travail} couleur={carte.couleur} />
    </main>
  </div>
    <AnimatePresence>{s.toast && <motion.div className="toast" id="toast" role="status" aria-live="polite" key="toast" initial={reduit ? false : { opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: reduit ? 0 : 8 }} transition={ressort}><span>{s.toast.texte}</span>{s.toast.action && <button type="button" onClick={() => { if (travail.courant.current.toast?.id !== s.toast.id) return; travail.maj({ toast: null }); s.toast.rappel?.(); }}>{s.toast.action}</button>}</motion.div>}</AnimatePresence>
    {carte.portails && !carte.telephone && createPortal(resultat, carte.portails.noeud)}{carte.portails && createPortal(carte.survol && <><strong>{carte.survol.nom}</strong><span>{carte.survol.type}</span></>, carte.portails.aide)}{carte.icones}
  </LayoutGroup>;
}
