import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { accord, nombre, sur10, verdict } from "../lib/format.js";
import { histoireLocal, libelleLocal, modeProjet, MOTS, STATUTS, trierAdresses } from "./logique.js";
import { DetailsEvaluation, Entree, Icone, LocalInfo, Message, Points, ressort, Squelettes, Vide } from "./composants.jsx";

export function Fiche({ actif, i, children, detail, identite, ...props }) {
  const reduit = useReducedMotion();
  return <Entree as="li" layout i={i} className="fiche" aria-current={String(Boolean(actif))} {...props}>
    {children}<motion.div layout="position" id={identite} className="fiche-detail" aria-hidden={!actif} initial={false} animate={{ opacity: actif ? 1 : 0, y: actif || reduit ? 0 : 8 }} transition={ressort}>{detail}</motion.div>
  </Entree>;
}
export function Adresses({ travail, reference, concurrents }) {
  const s = travail.etat, p = s.projet, adresses = p?.adresses || [];
  return <>
    <div className="outils-liste" id="outils-adresses" hidden={!adresses.length}><button type="button" className="bouton-discret" id="exporter-adresses" onClick={travail.exporter}><Icone nom="DownloadSimple" />Exporter en CSV</button></div>
    <div id="adresses-etat" aria-live="polite">{s.erreurs.adresses && <Message erreur titre="Le calcul n'a pas abouti.">{s.erreurs.adresses}</Message>}{!adresses.length && <Vide icone="MapPinPlus" titre="Testez votre première adresse"><p>Tapez l'adresse d'un local dans la barre de recherche, ou cliquez n'importe où sur la carte. Vous obtenez une note sur 10 qui compare cet endroit à tout le reste de la ville.</p><button type="button" className="bouton-discret" data-vers="suggestions" onClick={() => travail.montrerOnglet("suggestions")}>Voir les meilleurs coins de la ville</button></Vide>}</div>
    <ol className="liste" id="adresses">{trierAdresses(adresses, s.evaluations).map((a, i) => {
      const ev = s.evaluations.get(a.id), actif = s.selection?.genre === "adresse" && s.selection.cle === a.id;
      return <Fiche key={a.id} actif={actif} i={i} data-id={a.id} data-statut={a.statut} identite={`detail-${a.id}`} detail={<>
        {ev && <><Points ev={{ ...ev, lat: a.lat, lon: a.lon }} travail={travail} reference={reference} concurrents={concurrents} /><DetailsEvaluation ev={ev} travail={travail} /></>}
        <div className="fiche-champs"><label>Statut<select data-champ="statut" value={a.statut} onChange={(e) => travail.modifierAdresse(a.id, { statut: e.target.value })}>{Object.entries(STATUTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label>Note<textarea data-champ="note" rows="3" maxLength="2000" placeholder="Loyer, surface, visite du 12…" value={a.note} onChange={(e) => travail.modifierAdresse(a.id, { note: e.target.value })} /></label></div>
        <button type="button" className="bouton-lien" data-action="supprimer" onClick={() => travail.supprimerAdresse(a.id)}><Icone nom="Trash" />Retirer cette adresse</button>
      </>}><button type="button" className="fiche-tete" aria-expanded={actif} aria-controls={`detail-${a.id}`} onClick={() => travail.selectionner("adresse", a.id, true)}>
        <span className="fiche-libelle">{a.libelle}</span>{ev ? <><span className="fiche-score">{sur10(ev.percentile)}<small>/10 · {MOTS[verdict(ev.percentile).niveau].toLowerCase()}</small></span><span className="fiche-barre" style={{ width: `${Math.max(3, ev.percentile)}%` }} />{a.statut !== "a_etudier" && <span className="fiche-meta">{STATUTS[a.statut]}</span>}</> : <span className="fiche-meta">Calcul en cours…</span>}
      </button></Fiche>;
    })}</ol>
  </>;
}
function Suggestion({ s: site, i, travail, reference, concurrents }) {
  const s = travail.etat, projet = modeProjet(s.projet), quartier = s.projet.concept === "quartier", rayon = s.opportunites?.profil?.rayon ?? 500, actif = s.selection?.genre === "suggestion" && s.selection.cle === i, a = site.activite || {}, [enCours, setEnCours] = useState(false);
  async function garder() { if (enCours) return; setEnCours(true); try { await travail.garderSuggestion(i); } finally { setEnCours(false); } }
  return <Fiche actif={actif} i={i} data-i={i} identite={`sugg-${i}`} style={{ "--i": i }} detail={<>
    {projet && site.local && <LocalInfo local={site.local} ici />}<Points ev={site} travail={travail} reference={reference} concurrents={concurrents} /><DetailsEvaluation ev={site} travail={travail} />
    <button type="button" className="bouton" data-action="garder" disabled={enCours} onClick={garder}><Icone nom="BookmarkSimple" />{projet ? "Garder ce coin" : "Garder cette zone"}</button>
  </>}><button type="button" className="fiche-tete fiche-tete-rang" aria-expanded={actif} aria-controls={`sugg-${i}`} onClick={() => travail.selectionner("suggestion", i, true)}>
    <span className="fiche-rang">{i + 1}</span><span className="fiche-score">{sur10(site.percentile ?? 0)}<small>/10</small></span><span className="fiche-barre" style={{ width: `${Math.max(3, site.percentile ?? 0)}%` }} />
    <span className="fiche-meta">{projet ? `${site.demande == null ? "" : `≈ ${nombre.format(Math.round(site.demande))} clients potentiels · `}${site.concurrents_zone ? accord(site.concurrents_zone, "concurrent") : "aucun concurrent"} à moins de ${rayon >= 1000 ? `${(rayon / 1000).toLocaleString("fr-FR")} km` : `${nombre.format(rayon)} m`}${site.local ? " · local libre" : ""}`
      : quartier ? `${nombre.format(site.population_nette)} habitants sans restaurant plus proche` : `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} autour`}</span>
  </button></Fiche>;
}
export function Suggestions({ travail, reference, concurrents }) {
  const s = travail.etat, sites = s.suggestions?.sites, projet = modeProjet(s.projet), quartier = s.projet?.concept === "quartier";
  const aide = !sites || !s.ville ? "" : projet ? `Les ${sites.length} meilleurs emplacements de ${s.ville.nom} pour votre projet (${(s.opportunites?.profil?.libelle || "").toLowerCase()}). Chaque note combine les clients à portée (modèle de Huff), la concurrence directe, le passage et les commerces voisins.`
    : quartier ? `Les ${sites.length} coins de ${s.ville.nom} où beaucoup d'habitants n'ont pas de restaurant près de chez eux.` : `Les ${sites.length} coins de ${s.ville.nom} où il y a le plus de passage. C'est là que les restaurants ouverts depuis 2022 se sont le plus installés.`;
  return <><p className="aide" id="suggestions-aide">{aide}</p><div id="suggestions-etat" aria-live="polite">{s.erreurs.suggestions ? <Message erreur titre={projet ? "Les emplacements n'ont pas pu être calculés." : "Les suggestions n'ont pas pu être calculées."} action={travail.suggerer}>{s.erreurs.suggestions}</Message> : sites && !sites.length && !s.villeErreur && <Message titre={projet ? "Aucun emplacement à proposer." : "Aucune zone à proposer."}>{projet ? "Essayez une description plus générale, par exemple sans type de cuisine." : "Augmentez la distance que vos clients acceptent de parcourir, ou retirez le filtre de cuisine."}</Message>}</div>
    <ol className="liste" id="suggestions">{sites ? sites.map((site, i) => <Suggestion key={`${s.version}-${site.lat}-${site.lon}-${i}`} s={site} i={i} travail={travail} reference={reference} concurrents={concurrents} />) : <Squelettes n={s.projet?.n || 5} />}</ol></>;
}
export function Locaux({ travail }) {
  const s = travail.etat, locaux = s.ville?.locaux || [];
  return <><p className="aide">Locaux qui semblent vides aujourd'hui, classés par note : restaurants fermés depuis moins de deux ans sans repreneur (registre SIRENE) et commerces signalés vides sur OpenStreetMap. À vérifier sur place : rien ne garantit qu'ils sont à louer.</p>
    <div id="locaux-etat" aria-live="polite">{s.erreurs.locaux ? <Message erreur titre="Le classement des locaux n'a pas abouti.">{s.erreurs.locaux}</Message> : !locaux.length && <Vide icone="Storefront" titre="Aucun local libre repéré"><p>{s.ville?.avertissements?.[0] || "Les sources publiques ne signalent pas de local vide dans cette ville."} Testez directement l'adresse d'une annonce avec la recherche.</p></Vide>}</div>
    <ol className="liste" id="locaux">{s.locaux ? [...s.locaux].sort((a, b) => b.percentile - a.percentile).map((ev, i) => <Entree as="li" key={ev.i} i={i} className="fiche" data-local={ev.i}><button type="button" className="fiche-tete" onClick={() => travail.inspecterLocal(ev.local)}><span className="fiche-libelle">{libelleLocal(ev.local)}</span><span className="fiche-score">{sur10(ev.percentile)}<small>/10 · {MOTS[verdict(ev.percentile).niveau].toLowerCase()}</small></span><span className="fiche-barre" style={{ width: `${Math.max(3, ev.percentile)}%` }} /><span className="fiche-meta">{histoireLocal(ev.local)}</span></button></Entree>) : locaux.length ? <Squelettes n={Math.min(5, locaux.length)} /> : null}</ol>
  </>;
}
export function Reseau({ travail }) {
  const s = travail.etat, reseau = s.projet?.reseau || [];
  return <><p className="aide">Vous avez déjà des restaurants dans cette ville ? Ajoutez-les : Terroir vous dira si une nouvelle adresse leur volerait des clients.</p><div id="reseau-etat" aria-live="polite">{!reseau.length && <Vide icone="Storefront" titre="Aucun restaurant à vous"><p>Cherchez l'adresse d'un de vos restaurants, puis choisissez « C'est l'un de mes restaurants ».</p></Vide>}</div><ul className="liste" id="reseau">{reseau.map((r, i) => <Entree as="li" key={r.id} i={i} className="ligne-reseau" data-id={r.id}>
    <Icone nom="Storefront" weight="fill" /><label className="visuellement-cache" htmlFor={`nom-${r.id}`}>Nom du restaurant</label><input id={`nom-${r.id}`} type="text" defaultValue={r.nom} maxLength="120" spellCheck={false} onChange={(e) => travail.modifierProjet({ reseau: reseau.map((x) => x.id === r.id ? { ...x, nom: e.target.value.trim() || "Mon restaurant" } : x) })} />
    <button type="button" className="bouton-icone" data-action="voir" aria-label="Voir sur la carte" onClick={() => travail.carte.current?.centrer(r.lat, r.lon)}><Icone nom="Crosshair" /></button><button type="button" className="bouton-icone" data-action="retirer" aria-label="Retirer de mon réseau" onClick={() => travail.retirerReseau(r.id)}><Icone nom="X" /></button>
  </Entree>)}</ul></>;
}
