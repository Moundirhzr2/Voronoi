import { useEffect, useRef, useState } from "react";
import { lireJson, envoyerJson, creerProjet, retenirProjet, adresseProche, analyserProjet } from "../lib/api.js";
import { accord, identifiant } from "../lib/format.js";
import { correspond } from "../lib/donnees.js";
import { actualiserEssais, cleNotes, duree, evaluerPoints, exporterCsv, histoireLocal, libelleLocal, modeProjet, nomCsv, normaliserOpportunite, parametresNotes, parametresSuggestions, pointFragment, requeteProjet, zoneConcurrence } from "./logique.js";

// Le fond choisi est retenu par navigateur. Nouvelle clé quand Voronoï est devenu le fond des projets : chacun le voit d'abord.
const CLE_FOND = "terroir.fond.voronoi";
function initial() {
  let fond = "aucun", fondRetenu = false;
  try { fondRetenu = Boolean(localStorage.getItem(CLE_FOND)); fond = localStorage.getItem(CLE_FOND) || "aucun"; } catch { /* Le lien fonctionne aussi en navigation privée. */ }
  return { projet: null, ville: null, types: new Set(), evaluations: new Map(), suggestions: null, opportunites: null, voronoi: null,
    locaux: null, essais: [], selection: null, focus: null, version: 0, onglet: "adresses", plein: new URLSearchParams(location.search).get("vue") === "carte",
    fond: ["aucun", "notes", "habitants", "voronoi"].includes(fond) ? fond : "aucun", fondRetenu, notes: null, notesEnCours: false,
    coches: new Set(["rivaux", "restaurant", "fast_food", "cafe", "epicerie", "locaux", "loin"]), legende: true, comparateur: false,
    chargement: null, etapes: [], ecoule: "", annonce: "", villeErreur: "", ouvertureErreur: null, erreurs: {}, sauvegarde: "", toast: null,
    editeur: false, texte: "", compris: null, analyseErreur: "", analyseEnCours: false, catalogue: null, recherche: "", nomSaisi: "", astuce: true, cartePrete: false };
}

// Les callbacks de carte et les réponses différées lisent toujours le dernier état, sans recréer la carte.
export default function useTravail() {
  const [etat, setEtat] = useState(initial), courant = useRef(etat), carte = useRef(null), vivant = useRef(true);
  const temps = useRef({}), numeros = useRef({ suggestions: 0, adresses: 0, notes: 0, texte: 0, sauvegarde: 0 });
  const cache = useRef(new Map()), fileSauvegarde = useRef(Promise.resolve()), sale = useRef(false), ouverture = useRef(false), adressesEssais = useRef(new Map());
  function maj(changement) {
    if (!vivant.current) return;
    courant.current = { ...courant.current, ...(typeof changement === "function" ? changement(courant.current) : changement) };
    setEtat(courant.current);
  }
  function plusTard(cle, fn, delai) {
    clearTimeout(temps.current[cle]);
    temps.current[cle] = setTimeout(() => { if (vivant.current) fn(); }, delai);
  }
  useEffect(() => {
    vivant.current = true;
    const avertir = (e) => { if (sale.current) e.preventDefault(); };
    addEventListener("beforeunload", avertir);
    return () => { vivant.current = false; Object.values(temps.current).forEach(clearTimeout); removeEventListener("beforeunload", avertir); };
  }, []);
  function toast(texte, action, rappel) {
    maj({ toast: { texte, action, rappel, id: identifiant() } });
    plusTard("toast", () => maj({ toast: null }), action ? 7000 : 4000);
  }
  function enregistrer() {
    if (!courant.current.projet) return;
    const numero = ++numeros.current.sauvegarde;
    sale.current = true; maj({ sauvegarde: "Modifications…" });
    plusTard("sauvegarde", () => {
      // Une seule écriture à la fois : une réponse ancienne ne valide jamais une saisie plus récente.
      fileSauvegarde.current = fileSauvegarde.current.then(async () => {
        const { id, cree, modifie, ...donnees } = courant.current.projet;
        const corps = { ...donnees, types: [...courant.current.types] };
        if (numero === numeros.current.sauvegarde) maj({ sauvegarde: "Enregistrement…" });
        try {
          const nouveau = await envoyerJson(`/api/projets/${id}`, "PUT", corps);
          maj((s) => ({ projet: { ...s.projet, modifie: nouveau.modifie } }));
          if (numero === numeros.current.sauvegarde) { sale.current = false; maj({ sauvegarde: "Enregistré" }); }
        } catch (erreur) {
          if (numero !== numeros.current.sauvegarde) return;
          maj({ sauvegarde: "Non enregistré" });
          toast(`Enregistrement impossible : ${erreur.message}`, "Réessayer", enregistrer);
        }
      });
    }, 600);
  }
  function modifierProjet(patch) { maj((s) => ({ projet: { ...s.projet, ...patch } })); enregistrer(); }
  function montrerOnglet(onglet, focus = false) {
    maj({ onglet });
    requestAnimationFrame(() => {
      const el = document.getElementById(`onglet-${onglet}`);
      if (focus) el?.focus({ preventScroll: true });
      const rangee = document.getElementById("onglets");
      if (el && rangee && (el.offsetLeft < rangee.scrollLeft || el.offsetLeft + el.offsetWidth > rangee.scrollLeft + rangee.clientWidth)) rangee.scrollTo({ left: Math.max(0, el.offsetLeft - 16), behavior: carte.current?.calme() ? "auto" : "smooth" });
    });
  }
  function basculerPanneau(ouvrir) {
    const plein = ouvrir == null ? !courant.current.plein : !ouvrir;
    if (plein && document.getElementById("panneau")?.contains(document.activeElement)) document.getElementById("bascule-panneau")?.focus({ preventScroll: true });
    maj({ plein });
  }
  const evaluer = (points) => { const s = courant.current; return evaluerPoints(envoyerJson, s.projet, s.types, points); };
  function erreurListe(cle, texte) { maj((s) => ({ erreurs: { ...s.erreurs, [cle]: texte } })); }
  async function evaluerAdresses() {
    const s = courant.current, version = s.version, numero = ++numeros.current.adresses, adresses = [...s.projet.adresses];
    if (!s.ville || !adresses.length) return;
    try {
      const resultats = await evaluer(adresses);
      if (version !== courant.current.version || numero !== numeros.current.adresses) return;
      const evaluations = new Map(courant.current.evaluations);
      adresses.forEach((a, i) => { if (courant.current.projet.adresses.some((x) => x.id === a.id)) evaluations.set(a.id, resultats[i]); });
      maj({ evaluations }); erreurListe("adresses", "");
    } catch (e) { if (version === courant.current.version && numero === numeros.current.adresses) erreurListe("adresses", e.message); }
  }
  async function evaluerEssais() {
    const version = courant.current.version, liste = [...courant.current.essais];
    if (!liste.length) return;
    const numerosEssais = liste.map((e) => e.numero + 1);
    maj((s) => ({ essais: s.essais.map((e) => ({ ...e, numero: e.numero + 1 })) }));
    try {
      const resultats = await evaluer(liste);
      if (version !== courant.current.version) return;
      maj((s) => ({ essais: actualiserEssais(s.essais, liste, numerosEssais, resultats, version) }));
    } catch (erreur) {
      if (version !== courant.current.version) return;
      maj((s) => ({ essais: actualiserEssais(s.essais, liste, numerosEssais, [], version, erreur.message) }));
    }
  }
  async function evaluerLocaux() {
    const s = courant.current, locaux = s.ville?.locaux || [], version = s.version;
    if (!locaux.length) { maj({ locaux: [] }); return; }
    maj({ locaux: null }); erreurListe("locaux", "");
    try {
      const resultats = await evaluer(locaux);
      if (version === courant.current.version) maj({ locaux: resultats.map((ev, i) => ({ ...ev, local: locaux[i], i })) });
    } catch (e) { if (version === courant.current.version) { maj({ locaux: [] }); erreurListe("locaux", e.message); } }
  }
  async function suggerer() {
    const s = courant.current;
    if (!s.ville) return;
    const version = s.version, numero = ++numeros.current.suggestions, p = s.projet, projet = modeProjet(p);
    if (document.getElementById("suggestions")?.contains(document.activeElement) || document.activeElement?.closest(".pastille-suggestion")) document.getElementById("onglet-suggestions")?.focus({ preventScroll: true });
    maj({ suggestions: null, ...(s.selection?.genre === "suggestion" ? { selection: null } : {}) }); erreurListe("suggestions", "");
    try {
      const r = await lireJson(`/api/villes/${p.ville}/${projet ? "opportunites" : "recommandations"}?${projet ? `${requeteProjet(p)}&n=${p.n || 5}` : parametresSuggestions(p, s.types)}`);
      if (numero !== numeros.current.suggestions || version !== courant.current.version) return;
      maj({ suggestions: projet ? { sites: r.sites.map(normaliserOpportunite) } : r, ...(projet ? { opportunites: r } : {}) });
      if (projet) chargerVoronoi(numero, version);
    } catch (e) { if (numero === numeros.current.suggestions && version === courant.current.version) { maj({ suggestions: { sites: [] } }); erreurListe("suggestions", e.message); } }
  }
  // Le diagramme de Voronoï des concurrents du projet (mêmes concurrents, même ordre que /opportunites).
  async function chargerVoronoi(numero, version) {
    const p = courant.current.projet;
    try {
      const r = await lireJson(`/api/villes/${p.ville}/opportunites/voronoi?${requeteProjet(p)}`);
      if (numero === numeros.current.suggestions && version === courant.current.version) maj({ voronoi: r });
    } catch (e) { if (numero === numeros.current.suggestions) toast(`Le diagramme de Voronoï n'a pas pu être calculé : ${e.message}`); }
  }
  async function chargerNotes() {
    const s = courant.current;
    if (s.fond !== "notes" || !s.ville || !s.cartePrete) return;
    const params = modeProjet(s.projet) ? requeteProjet(s.projet) : parametresNotes(s.projet, s.types), cle = cleNotes(s.projet, params), numero = ++numeros.current.notes, version = s.version;
    let notes = cache.current.get(cle);
    if (!notes) {
      maj({ notesEnCours: true });
      try {
        notes = (await lireJson(`/api/villes/${s.projet.ville}/${modeProjet(s.projet) ? "opportunites/carreaux" : "notes"}?${params}`)).carreaux;
        cache.current.set(cle, notes);
        if (cache.current.size > 12) cache.current.delete(cache.current.keys().next().value);
      } catch (e) { if (numero === numeros.current.notes) toast(`La carte des notes n'a pas pu être calculée : ${e.message}`); return; }
      finally { if (numero === numeros.current.notes) maj({ notesEnCours: false }); }
    }
    if (numero === numeros.current.notes && version === courant.current.version && courant.current.fond === "notes") maj({ notes });
  }
  function changerFond(fond) {
    numeros.current.notes++;
    try { localStorage.setItem(CLE_FOND, fond); } catch { /* Préférence non retenue, sans conséquence. */ }
    maj({ fond, notesEnCours: false }); chargerNotes();
  }
  function reanalyser(immediat = false) {
    clearTimeout(temps.current.analyse); clearTimeout(temps.current.suggestions);
    if (!courant.current.ville) return;
    numeros.current.suggestions++; numeros.current.notes++;
    maj((s) => ({ version: s.version + 1, notes: null, notesEnCours: false }));
    plusTard("analyse", () => { chargerNotes(); evaluerAdresses(); evaluerEssais(); evaluerLocaux(); suggerer(); }, immediat ? 0 : 300);
  }
  function apresReglage(patch, types, suggestionsSeules = false) {
    if (!courant.current.projet) return;
    maj((s) => ({ projet: { ...s.projet, ...patch }, ...(types ? { types } : {}) })); enregistrer();
    if (suggestionsSeules) { numeros.current.suggestions++; plusTard("suggestions", suggerer, 300); }
    else reanalyser();
  }
  function changerZone(rayon_concurrence) { modifierProjet({ rayon_concurrence }); }
  function selectionner(genre, cle, centrer = false) {
    const s = courant.current, point = genre === "adresse" ? s.projet.adresses.find((a) => a.id === cle) : genre === "suggestion" ? s.suggestions?.sites[cle] : s.essais.find((e) => e.id === cle);
    if (!point) return;
    maj({ selection: { genre, cle }, focus: null, ...(genre === "point" ? { astuce: false } : {}) });
    if (centrer) {
      carte.current?.centrer(point.lat, point.lon);
      requestAnimationFrame(() => document.querySelector(genre === "adresse" ? `.fiche[data-id="${CSS.escape(cle)}"]` : `.fiche[data-i="${cle}"]`)?.scrollIntoView({ block: "nearest", behavior: carte.current?.calme() ? "auto" : "smooth" }));
    }
  }
  function fermerResultat() { maj({ selection: null, focus: null }); }
  async function inspecter(lat, lon, libelle, info) {
    const s = courant.current;
    if (!s.ville) return;
    const version = s.version, essai = { id: identifiant(), lat, lon, libelle: libelle || null, info: info || null, percentile: null, numero: 1 }, numero = essai.numero;
    maj({ essais: [...s.essais, essai], astuce: false, focus: null, selection: { genre: "point", cle: essai.id } });
    if (!libelle) adresseProche(lat, lon).then((adresse) => {
      const actuel = courant.current, gardee = actuel.projet.adresses.find((a) => a.id === adressesEssais.current.get(essai.id));
      adressesEssais.current.delete(essai.id);
      if (!actuel.essais.some((e) => e.id === essai.id) && !gardee) return;
      maj({ essais: actuel.essais.map((e) => e.id === essai.id ? { ...e, libelle: adresse } : e), ...(gardee ? { projet: { ...actuel.projet, adresses: actuel.projet.adresses.map((a) => a.id === gardee.id ? { ...a, libelle: adresse.slice(0, 200) } : a) } } : {}) });
      if (gardee) enregistrer();
    });
    try {
      const [ev] = await evaluer([essai]);
      const actuel = courant.current.essais.find((e) => e.id === essai.id);
      if (version !== courant.current.version || !actuel || numero !== actuel.numero) return;
      maj((s) => ({ essais: s.essais.map((e) => e.id === essai.id ? { ...e, ...ev, lat, lon, libelle: e.libelle, info: e.info, version, erreur: null } : e) }));
    } catch (erreur) {
      const actuel = courant.current.essais.find((e) => e.id === essai.id);
      if (version === courant.current.version && actuel?.numero === numero) maj((s) => ({ essais: s.essais.map((e) => e.id === essai.id ? { ...e, erreur: erreur.message } : e) }));
    }
  }
  function inspecterLocal(l) { if (l) { carte.current?.centrer(l.lat, l.lon); inspecter(l.lat, l.lon, l.adresse || (l.nom ? `Ex-${l.nom}` : null), histoireLocal(l)); } }
  function retirerEssais(ids) {
    const s = courant.current, retires = s.essais.filter((e) => ids.includes(e.id));
    const essais = s.essais.filter((e) => !ids.includes(e.id));
    const actif = document.activeElement, ligne = actif?.closest("#comparateur-liste li"), rang = ligne ? [...ligne.parentElement.children].indexOf(ligne) : -1;
    const remplacerFocus = ligne && ids.includes(s.essais[Number(ligne.dataset.i)]?.id);
    if (!essais.length && document.getElementById("comparateur")?.contains(document.activeElement)) document.getElementById("recherche-texte")?.focus({ preventScroll: true });
    maj({ essais, ...(s.selection?.genre === "point" && ids.includes(s.selection.cle) ? { selection: null } : {}), ...(!essais.length ? { comparateur: false } : {}) });
    if (essais.length && remplacerFocus) requestAnimationFrame(() => {
      const lignes = document.querySelectorAll("#comparateur-liste li");
      (lignes[Math.min(rang, lignes.length - 1)]?.querySelector(actif.dataset.action ? '[data-action="retirer"]' : ".comparateur-ligne") || document.getElementById("comparateur-resume"))?.focus({ preventScroll: true });
    });
    toast(ids.length === 1 ? "Point retiré." : `${ids.length} points effacés.`, "Annuler", () => { maj((s) => ({ essais: [...s.essais, ...retires] })); evaluerEssais(); });
  }
  function garder(point, ev) {
    const s = courant.current;
    if (s.projet.adresses.length >= 200) { toast("Une recherche garde au plus 200 adresses."); return; }
    const adresse = { id: identifiant(), lat: point.lat, lon: point.lon, libelle: (point.libelle || "Adresse sans nom").slice(0, 200), note: "", statut: "a_etudier" }, actuel = ev && ev.version === s.version;
    const evaluations = new Map(s.evaluations);
    if (actuel) evaluations.set(adresse.id, ev);
    maj({ projet: { ...s.projet, adresses: [...s.projet.adresses, adresse] }, evaluations, focus: null });
    // Le géocodeur peut encore être en vol : on garde le lien vers l'adresse sans modifier l'essai React.
    if (ev?.id && !ev.libelle) adressesEssais.current.set(ev.id, adresse.id);
    enregistrer(); montrerOnglet("adresses"); selectionner("adresse", adresse.id);
    if (!actuel) evaluerAdresses();
    toast("Adresse ajoutée à vos adresses."); return adresse;
  }
  function garderApercu() {
    const s = courant.current, ev = s.essais.find((e) => e.id === s.selection?.cle);
    if (!ev || ev.percentile == null) return;
    if (garder(ev, ev)) maj((s) => ({ essais: s.essais.filter((e) => e.id !== ev.id), ...(!s.essais.filter((e) => e.id !== ev.id).length ? { comparateur: false } : {}) }));
  }
  async function garderSuggestion(i) {
    const s = courant.current, ev = s.suggestions?.sites[i];
    if (!ev) return;
    const libelle = ev.local ? libelleLocal(ev.local) : `Zone ${await adresseProche(ev.lat, ev.lon)}`;
    garder({ ...ev, libelle }, modeProjet(s.projet) ? { ...ev, version: s.version } : undefined);
  }
  function supprimerAdresse(id) {
    const s = courant.current, i = s.projet.adresses.findIndex((a) => a.id === id), retiree = s.projet.adresses[i];
    if (!retiree) return;
    const evaluations = new Map(s.evaluations); evaluations.delete(id);
    maj({ projet: { ...s.projet, adresses: s.projet.adresses.filter((a) => a.id !== id) }, evaluations, ...(s.selection?.cle === id ? { selection: null } : {}) }); enregistrer();
    requestAnimationFrame(() => (document.querySelectorAll("#adresses .fiche-tete")[Math.min(i, courant.current.projet.adresses.length - 1)] || document.getElementById("onglet-adresses"))?.focus({ preventScroll: true }));
    toast("Adresse retirée.", "Annuler", () => {
      if (courant.current.projet.adresses.length >= 200) { toast("Une recherche garde au plus 200 adresses."); return; }
      const adresses = [...courant.current.projet.adresses]; adresses.splice(i, 0, retiree); modifierProjet({ adresses }); evaluerAdresses();
    });
  }
  function modifierAdresse(id, patch) { modifierProjet({ adresses: courant.current.projet.adresses.map((a) => a.id === id ? { ...a, ...patch } : a) }); }
  function ajouterAuReseau(ev) {
    const p = courant.current.projet;
    if (p.reseau.length >= 100) { toast("Une recherche compte au plus 100 restaurants."); return; }
    modifierProjet({ reseau: [...p.reseau, { id: identifiant(), lat: ev.lat, lon: ev.lon, nom: (ev.libelle || "Mon restaurant").slice(0, 120) }] });
    fermerResultat(); montrerOnglet("reseau"); toast("Restaurant ajouté à votre réseau. Les scores tiennent maintenant compte de lui."); reanalyser(true);
  }
  function retirerReseau(id) {
    const p = courant.current.projet, i = p.reseau.findIndex((r) => r.id === id), r = p.reseau[i];
    if (!r) return;
    modifierProjet({ reseau: p.reseau.filter((r) => r.id !== id) }); reanalyser(true);
    requestAnimationFrame(() => (document.querySelectorAll('#reseau [data-action="retirer"]')[Math.min(i, courant.current.projet.reseau.length - 1)] || document.getElementById("onglet-reseau"))?.focus({ preventScroll: true }));
    toast(`${r.nom} retiré de votre réseau.`, "Annuler", () => {
      if (courant.current.projet.reseau.length >= 100) { toast("Une recherche compte au plus 100 restaurants."); return; }
      const reseau = [...courant.current.projet.reseau]; reseau.splice(i, 0, r); modifierProjet({ reseau }); reanalyser(true);
    });
  }
  function exporter() {
    const s = courant.current;
    if (!s.projet.adresses.length) return;
    const concurrents = modeProjet(s.projet) ? s.opportunites?.concurrents || [] : (s.ville?.concurrents || []).filter((c) => correspond(c, s.types, s.projet.cuisine));
    const lien = document.createElement("a"), url = URL.createObjectURL(new Blob([exporterCsv(s.projet, s.evaluations, concurrents, zoneConcurrence(s.projet, s.opportunites))], { type: "text/csv;charset=utf-8" }));
    lien.href = url; lien.download = nomCsv(s.projet.nom, new Date()); document.body.append(lien); lien.click(); lien.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`${accord(s.projet.adresses.length, "adresse exportée", "adresses exportées")} dans un fichier CSV.`);
  }
  async function partager() {
    const lien = `${location.origin}/app.html?projet=${courant.current.projet.id}`;
    try { await navigator.clipboard.writeText(lien); toast("Lien copié. Toute personne qui l'a peut voir et modifier cette recherche."); }
    catch { prompt("Copiez ce lien :", lien); }
  }
  const libelleActivite = (cle) => courant.current.catalogue?.activites?.find((a) => a.cle === cle)?.libelle || courant.current.opportunites?.profil?.libelle || cle;
  function ouvrirEditeur(ouvrir) {
    numeros.current.texte++; clearTimeout(temps.current.texte);
    maj({ editeur: ouvrir, ...(ouvrir ? { texte: courant.current.projet.description || "", compris: null, analyseErreur: "" } : {}) });
    requestAnimationFrame(() => document.getElementById(ouvrir ? "projet-texte" : "projet-modifier")?.focus());
  }
  function saisirDescription(texte) {
    const numero = ++numeros.current.texte;
    maj({ texte, analyseErreur: "" }); clearTimeout(temps.current.texte);
    if (texte.trim().length < 4) { maj({ compris: null }); return; }
    plusTard("texte", async () => {
      try { const compris = await analyserProjet(texte.trim()); if (numero === numeros.current.texte) maj({ compris }); }
      catch { /* L'analyse finale affiche l'erreur au clic. */ }
    }, 350);
  }
  function appliquerAnalyse(texte, r) {
    const s = courant.current, p = s.projet, ville = s.ville?.nom || "";
    const automatique = p.nom === `Recherche ${ville}` || (p.activite && p.nom === `${libelleActivite(p.activite)} à ${ville}`);
    const patch = { description: texte.slice(0, 500), activite: r.activite, cuisine: (r.cuisine || []).join(",").slice(0, 60), clientele: (r.clientele || []).slice(0, 5), gamme: r.gamme || "", lieu: r.lieu || "" };
    if (automatique && ville) { patch.nom = `${r.libelle || libelleActivite(r.activite)} à ${ville}`; maj({ nomSaisi: patch.nom }); }
    cache.current.clear(); maj({ opportunites: null, voronoi: null }); modifierProjet(patch); ouvrirEditeur(false); basculerPanneau(true); montrerOnglet("suggestions"); reanalyser(true);
  }
  async function validerDescription() {
    const s = courant.current, texte = s.texte.trim();
    if (!texte) { maj({ analyseErreur: "Décrivez votre activité en une phrase, par exemple « une boulangerie artisanale »." }); return; }
    if (s.analyseEnCours) return;
    clearTimeout(temps.current.texte); numeros.current.texte++; maj({ analyseEnCours: true, analyseErreur: "" });
    try { const r = await analyserProjet(texte); if (r.activite) appliquerAnalyse(texte, r); else maj({ compris: r }); }
    catch (e) { maj({ analyseErreur: `L'analyse n'a pas abouti : ${e.message} Réessayez dans un instant.` }); }
    finally { maj({ analyseEnCours: false }); }
  }
  async function suivreChargement(code) {
    const debut = performance.now(); let faites = -1;
    async function suivre() {
      if (!vivant.current || !ouverture.current) return;
      try {
        const r = await lireJson(`/api/villes/${encodeURIComponent(code)}/chargement`);
        if (!ouverture.current) return;
        if (r?.etapes?.length) {
          const n = r.etapes.filter((e) => e.etat === "fait").length;
          maj({ etapes: r.etapes, ...(n !== faites ? { annonce: `${n} étape${n > 1 ? "s" : ""} terminée${n > 1 ? "s" : ""} sur ${r.etapes.length}.` } : {}) }); faites = n;
        }
      } catch { /* Un serveur sans suivi conserve la barre de chargement. */ }
      if (ouverture.current) { maj({ ecoule: `Depuis ${duree(performance.now() - debut)}` }); plusTard("suivi", suivre, 1000); }
    }
    suivre();
  }
  async function chargerVille(garderVue) {
    const p = courant.current.projet;
    ouverture.current = true;
    plusTard("chargement", () => {
      const titre = "Première ouverture de cette ville", texte = "Terroir rassemble ses restaurants, commerces, arrêts et habitants. Cela n'arrive qu'une fois : ensuite, la ville s'ouvre en quelques secondes.";
      maj({ chargement: { titre, texte }, annonce: `${titre}. ${texte}`, astuce: false }); suivreChargement(p.ville);
      if (!garderVue) lireJson(`https://geo.api.gouv.fr/communes/${encodeURIComponent(p.ville)}?fields=centre`).then((c) => {
        if (ouverture.current && !courant.current.ville && c?.centre?.coordinates) carte.current?.cadrerCentre(c.centre.coordinates);
      }).catch(() => {});
    }, 1500);
    try {
      const ville = await lireJson(`/api/villes/${encodeURIComponent(p.ville)}`);
      if (!vivant.current) return;
      maj({ ville, chargement: null, etapes: [], ecoule: "", villeErreur: "", astuce: true });
      if (!garderVue) carte.current?.cadrerVille(ville.emprise);
      reanalyser(true);
    } catch (e) {
      const titre = "Cette ville n'a pas pu être chargée", texte = `${e.message} Réessayez dans quelques minutes.`;
      maj({ villeErreur: e.message, suggestions: { sites: [] }, chargement: { titre, texte, erreur: true }, annonce: `${titre}. ${texte}`, astuce: false });
    } finally { ouverture.current = false; clearTimeout(temps.current.chargement); clearTimeout(temps.current.suivi); }
  }
  async function demarrer() {
    lireJson("/api/activites").then((catalogue) => maj({ catalogue })).catch(() => {});
    const adresse = new URLSearchParams(location.search); let id = adresse.get("projet");
    try {
      if (!id) {
        const ville = adresse.get("ville");
        if (!ville) { location.replace("/"); return; }
        id = (await creerProjet(ville, "Nouvelle recherche")).id;
        history.replaceState(null, "", `?projet=${id}${adresse.get("vue") === "carte" ? "&vue=carte" : ""}${location.hash}`);
      }
      const p = await lireJson(`/api/projets/${encodeURIComponent(id)}`);
      if (!vivant.current) return;
      retenirProjet(p.id);
      maj({ projet: { ...p, concept: p.concept || "passage" }, nomSaisi: p.nom, types: new Set(p.types), sauvegarde: "Enregistré", ...(modeProjet(p) ? { onglet: "suggestions", ...(!courant.current.fondRetenu ? { fond: "voronoi" } : {}) } : {}) });
    } catch (erreur) {
      if (erreur.statut === 404) retenirProjet(id, false);
      const titre = erreur.statut === 404 ? "Cette recherche n'existe plus" : "La recherche n'a pas pu être ouverte", texte = erreur.statut === 404 ? "Le lien est ancien ou la recherche a été supprimée. Vous pouvez en commencer une autre depuis l'accueil." : erreur.message;
      maj({ ouvertureErreur: { titre, texte: erreur.message }, chargement: { titre, texte, erreur: true }, annonce: `${titre}. ${texte}`, astuce: false }); return;
    }
    const point = pointFragment(location.hash);
    if (point) carte.current?.cadrerPoint(point);
    await chargerVille(Boolean(point));
    const cible = location.hash.match(/^#adresse=(.+)$/)?.[1];
    if (cible) { history.replaceState(null, "", location.pathname + location.search); try { selectionner("adresse", decodeURIComponent(cible), true); } catch { /* Fragment mal encodé : pas de sélection. */ } }
    if (point && courant.current.ville) { history.replaceState(null, "", location.pathname + location.search); carte.current?.centrer(point.lat, point.lon); inspecter(point.lat, point.lon, point.libelle); }
  }
  useEffect(() => { if (etat.projet) document.title = `${etat.projet.nom} · Terroir`; }, [etat.projet?.nom]);
  return { etat, courant, carte, maj, demarrer, toast, enregistrer, modifierProjet, montrerOnglet, basculerPanneau, apresReglage, changerZone, changerFond, chargerNotes, suggerer,
    inspecter, inspecterLocal, selectionner, fermerResultat, retirerEssais, garderApercu, garderSuggestion, supprimerAdresse, modifierAdresse, ajouterAuReseau, retirerReseau, exporter, partager,
    libelleActivite, ouvrirEditeur, saisirDescription, appliquerAnalyse, validerDescription };
}
